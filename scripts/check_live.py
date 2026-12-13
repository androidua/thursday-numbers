#!/usr/bin/env python3
"""
check_live.py: confirm the live site is serving the newest draw.

powerball-update.yml runs this last. Pushing the data is not the end of the
job: Cloudflare Pages still has to deploy it, and nothing else reports a failed
deploy. If the live file doesn't show our newest draw within a few minutes, this
exits 1, the workflow goes red, and GitHub emails you.

Usage:
    python scripts/check_live.py             # wait up to 5 minutes
    python scripts/check_live.py --wait 0    # check once
"""

import argparse
import json
import sys
import time
from pathlib import Path

import requests

DATA_FILE = Path(__file__).parent.parent / "web" / "data" / "powerball_draws.json"
LIVE_URL  = "https://thursdaynumbers.com/data/powerball_draws.json"
PAUSE_S   = 15


def live_newest_draw():
    """The last draw in the live data file. Raises if the site can't be read."""
    # The throwaway query string gets a fresh copy and never touches the cache
    # entry visitors use (see the cache rule in CLAUDE.md).
    response = requests.get(LIVE_URL, params={"check": time.time_ns()}, timeout=15,
                            headers={"User-Agent": "thursday-numbers-live-check"})
    response.raise_for_status()
    return response.json()[-1]


def wait_until_live(expected, wait_s, fetch=live_newest_draw, sleep=time.sleep):
    """Poll until the live newest draw equals `expected`. Returns True or False."""
    for attempt in range(wait_s // PAUSE_S + 1):
        if attempt:
            sleep(PAUSE_S)
        try:
            live = fetch()
        except (requests.RequestException, ValueError, LookupError) as e:
            print(f"  Could not read the live data: {e}")
            continue
        if live == expected:
            return True
        print(f"  Live site shows draw #{live.get('draw')}, waiting for #{expected['draw']}")
    return False


def main():
    parser = argparse.ArgumentParser(description="Is the newest draw live on the site?")
    parser.add_argument("--wait", type=int, default=300, metavar="SECONDS",
                        help="How long to wait for the deploy (default: 300)")
    args = parser.parse_args()

    print("=== Live Site Check ===")
    with open(DATA_FILE) as f:
        expected = json.load(f)[-1]

    if not wait_until_live(expected, args.wait):
        print(f"::error title=Live site is out of date::{LIVE_URL} does not show draw "
              f"#{expected['draw']} ({expected['date']}). The data was pushed, so check the "
              f"latest deployment in Cloudflare Pages.")
        sys.exit(1)
    print(f"  Live site is up to date: draw #{expected['draw']} ({expected['date']})")
    print("=== Done ===")


if __name__ == "__main__":
    main()
