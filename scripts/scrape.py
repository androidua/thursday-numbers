#!/usr/bin/env python3
"""
scrape.py — Fetch new Australian Powerball draw results and append to data file.

Sources, in order:
  1. Lotterywest's official results CSV (every Powerball draw, with official
     draw numbers). One request per run; each draw's number is checked against
     the number this script would assign, so a gap or extra draw stops the run.
  2. australia.national-lottery.com, one results page per date — only for a
     draw Lotterywest doesn't have (not yet published, or the CSV unreachable).
     This was the only source until v1.9.1; it began refusing connections from
     GitHub Actions runners in Dec 2026 (connect timeouts on 2026-12-04 and
     2026-12-11, while still reachable from home), which left the data stale.

Usage:
    python scripts/scrape.py
    python scripts/scrape.py --dry-run   # Print what would be fetched, don't save
"""

import argparse
import csv
import io
import json
import sys
import time
from datetime import date, datetime, timedelta
from pathlib import Path

import requests
from bs4 import BeautifulSoup

DATA_FILE = Path(__file__).parent.parent / "web" / "data" / "powerball_draws.json"
BASE_URL = "https://australia.national-lottery.com/powerball/results/{}"
LOTTERYWEST_CSV_URL = "https://api.lotterywest.wa.gov.au/api/v1/games/5132/results-csv"
LOTTERYWEST_COLUMNS = (
    ["Draw number", "Draw date", "Powerball Number"]
    + [f"Winning Number {i}" for i in range(1, 8)]
)
HEADERS = {"User-Agent": "Mozilla/5.0"}


def load_draws():
    with open(DATA_FILE) as f:
        return json.load(f)


def save_draws(draws):
    with open(DATA_FILE, "w") as f:
        json.dump(draws, f, indent=2)
    print(f"  Saved {len(draws)} total draws to {DATA_FILE}")


def last_thursday_on_or_before(d: date) -> date:
    """Return the most recent Thursday on or before date d."""
    days_since_thursday = (d.weekday() - 3) % 7
    return d - timedelta(days=days_since_thursday)


def thursdays_between(start: date, end: date):
    """Yield every Thursday strictly after start, up to and including end."""
    d = start + timedelta(days=1)
    d = d + timedelta(days=(3 - d.weekday()) % 7)
    while d <= end:
        yield d
        d += timedelta(weeks=1)


def is_valid_current_draw(main_balls, powerball):
    """True for a current-format draw: 7 unique mains in 1-35, PB in 1-20."""
    return (
        len(main_balls) == 7
        and len(set(main_balls)) == 7
        and all(1 <= b <= 35 for b in main_balls)
        and powerball is not None
        and 1 <= powerball <= 20
    )


def parse_draw_page(html):
    """Extract (sorted_main_balls, powerball) from a results page, or None.

    Validates the current-format ranges (7 unique mains in 1-35, PB 1-20) —
    corrupt or partial pages must never append silently into the data file.
    """
    soup = BeautifulSoup(html, "html.parser")

    main_balls = []
    powerball = None

    for li in soup.find_all("li"):
        classes = li.get("class", [])
        text = li.get_text(strip=True)
        if not text.isdigit():
            continue
        val = int(text)
        if "powerball" in classes and "ball" in classes:
            powerball = val
        elif "ball" in classes and "pb" in classes and "powerball" not in classes:
            main_balls.append(val)

    if not is_valid_current_draw(main_balls, powerball):
        return None

    return sorted(main_balls), powerball


def get_with_retries(url, label):
    """GET url, retrying up to 3 times with backoff (2s, 4s). Returns the
    response, or None after the last failure."""
    for attempt in range(1, 4):
        try:
            resp = requests.get(url, headers=HEADERS, timeout=15)
            resp.raise_for_status()
            return resp
        except requests.RequestException as e:
            if attempt < 3:
                delay = 2 ** attempt  # 2s, 4s
                print(f"  WARNING: Attempt {attempt}/3 failed for {label}: {e}. Retrying in {delay}s...")
                time.sleep(delay)
            else:
                print(f"  WARNING: All 3 attempts failed for {label}: {e}")
    return None


def parse_lotterywest_csv(text):
    """Parse Lotterywest's Powerball results CSV into
    {draw_date: (official_draw_number, sorted_main_balls, powerball)}.

    Only current-format draws that pass validation are kept; older eras
    (5 or 6 mains) and malformed rows are skipped. Returns {} if the header
    lacks a column we rely on, so a format change falls back to the page
    scraper instead of guessing.
    """
    reader = csv.DictReader(io.StringIO(text.lstrip("\ufeff")))
    missing = [c for c in LOTTERYWEST_COLUMNS if c not in (reader.fieldnames or [])]
    if missing:
        print(f"  WARNING: Lotterywest CSV is missing columns {missing} — ignoring it.")
        return {}

    table = {}
    for row in reader:
        try:
            draw_num = int(row["Draw number"])
            draw_date = datetime.strptime(row["Draw date"].strip(), "%d/%m/%Y").date()
            mains = [int(row[f"Winning Number {i}"]) for i in range(1, 8)]
            powerball = int(row["Powerball Number"])
        except (TypeError, ValueError):
            continue  # pre-2018 rows have blank 6th/7th balls
        if is_valid_current_draw(mains, powerball):
            table[draw_date] = (draw_num, sorted(mains), powerball)
    return table


def fetch_lotterywest():
    """Download Lotterywest's results CSV. Returns the parsed table, or {} if
    it can't be fetched or parsed (the page scraper then covers every date)."""
    resp = get_with_retries(LOTTERYWEST_CSV_URL, "Lotterywest results CSV")
    if resp is None:
        return {}
    table = parse_lotterywest_csv(resp.text)
    if table:
        newest = max(table)
        print(f"  Lotterywest CSV: {len(table)} current-format draws, "
              f"newest #{table[newest][0]} on {newest}")
    return table


def make_fetcher(lotterywest_table, page_fetch=None):
    """Return fetch(draw_date) that reads Lotterywest's table first and falls
    back to the results page. Lotterywest hits are (main, pb, official_number)
    so collect_new_draws can check the numbering."""
    page_fetch = page_fetch or fetch_draw

    def fetch(draw_date):
        hit = (lotterywest_table or {}).get(draw_date)
        if hit is not None:
            draw_num, main_balls, powerball = hit
            print(" [Lotterywest]", end="", flush=True)
            return main_balls, powerball, draw_num
        print(" [national-lottery.com]", end="", flush=True)
        return page_fetch(draw_date)

    return fetch


def fetch_draw(draw_date: date):
    """Fetch a single draw from the results page. Returns (main_balls, powerball) or None.
    Retries up to 3 times with backoff on transient errors.
    """
    url = BASE_URL.format(draw_date.strftime("%d-%m-%Y"))
    resp = get_with_retries(url, draw_date)
    if resp is None:
        return None

    time.sleep(0.5)  # politeness delay between page fetches

    result = parse_draw_page(resp.text)
    if result is None:
        print(f"  WARNING: Unexpected or invalid data for {draw_date}")
    return result


def collect_new_draws(missing_thursdays, last_draw_num, fetch_fn):
    """Fetch draws in date order, assigning consecutive draw numbers.

    fetch_fn returns (main, pb), (main, pb, official_draw_number), or None.

    STOPS at the first failure and returns (new_draws, failed_date). Continuing
    past a failure would assign the next draw the failed draw's number, and the
    failed date — then older than the newest saved date — would never be
    retried. Stopping keeps the file contiguous; the next run self-heals.

    Also stops when a source's official draw number disagrees with the number
    this run would assign: that means a draw is missing or extra, and saving
    it would misnumber every draw after it.
    """
    new_draws = []
    next_num = last_draw_num + 1
    for draw_date in missing_thursdays:
        print(f"  Fetching draw for {draw_date}...", end="", flush=True)
        result = fetch_fn(draw_date)
        if result is None:
            print(" ✗  failed")
            return new_draws, draw_date
        main_balls, powerball, *official = result
        if official and official[0] != next_num:
            print(f" ✗  source says draw #{official[0]}, expected #{next_num} "
                  f"— not saving; check the data file for a missing or extra draw")
            return new_draws, draw_date
        new_draws.append({
            "draw": next_num,
            "date": draw_date.isoformat(),
            "main": main_balls,
            "powerball": powerball,
        })
        print(f" ✓  #{next_num}: main={main_balls}, pb={powerball}")
        next_num += 1
    return new_draws, None


def main():
    parser = argparse.ArgumentParser(description="Scrape new Powerball draws")
    parser.add_argument("--dry-run", action="store_true", help="Don't save results")
    args = parser.parse_args()

    print("=== Powerball Scraper ===")
    draws = load_draws()
    if not draws:
        print("ERROR: Data file is empty. Cannot determine last draw number or date.", file=sys.stderr)
        sys.exit(1)
    print(f"  Loaded {len(draws)} existing draws")

    last_date = datetime.strptime(draws[-1]["date"], "%Y-%m-%d").date()
    last_draw_num = draws[-1]["draw"]
    print(f"  Last known draw: #{last_draw_num} on {last_date}")

    today = date.today()
    target_end = last_thursday_on_or_before(today)
    missing_thursdays = list(thursdays_between(last_date, target_end))

    if not missing_thursdays:
        print("  No new draws to fetch. Already up to date.")
        return

    print(f"  Fetching {len(missing_thursdays)} draw(s)...")

    fetch = make_fetcher(fetch_lotterywest())
    new_draws, failed_date = collect_new_draws(missing_thursdays, last_draw_num, fetch)
    if failed_date is not None:
        print(f"\n  WARNING: Stopped at {failed_date} — this and any later Thursdays "
              f"will be retried on the next run (keeps draw numbering contiguous).")

    if new_draws:
        print(f"\n  Found {len(new_draws)} new draw(s).")
        if args.dry_run:
            print("  [dry-run] Would have saved — skipping write.")
        else:
            draws.extend(new_draws)
            save_draws(draws)
    else:
        print("  No new draws were successfully fetched.")

    print("=== Done ===")


if __name__ == "__main__":
    main()
