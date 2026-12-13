#!/usr/bin/env python3
"""
email_guard.py: decide whether this run of email-picks.yml should send.

Since v1.9.0 two things start the email workflow every Thursday:

  1. The Cloudflare Worker in cron-worker/ (on time, to the minute)
  2. GitHub's own `schedule:` trigger (kept as a backup; often hours late,
     and on 2026-11-26 and 2026-12-03 it never fired at all)

Whichever starts first sends the email. When the other one starts later,
this script tells it to stand down, so you get one email, not two.

Rules, checked in order:

  * force        A manual run with "force" ticked always sends.
  * window       Only send on Thursday in Sydney AND Thursday in UTC, which is
                 Thursday from 10am (AEST) or 11am (AEDT) until midnight Sydney
                 time. generate_picks.py seeds on the UTC date, the scorer
                 matches picks to draws by UTC date, and automate_picks.py
                 checks for today's date, so an email outside that window would
                 carry picks keyed to the wrong day.
  * once a day   If picks_history.json already holds an entry from today
                 (UTC date) with source "cron", today's email already went out:
                 the workflow only commits that entry after Brevo accepted the
                 email, so its presence is proof of delivery.

A skipped run is normally green. The exception (v1.10.0): when GitHub's own
schedule starts too late to send AND that Thursday has no picks email at all,
the script exits 1, so the run goes red and GitHub emails you. On 2026-12-10
exactly that happened, the run showed green, and nobody noticed.

Usage (in the workflow):
    python scripts/email_guard.py              # reads GITHUB_EVENT_NAME, FORCE
Usage (locally, to see what it would decide):
    python scripts/email_guard.py --event schedule
    python scripts/email_guard.py --force

Writes `send=true|false` to $GITHUB_OUTPUT and the reason to
$GITHUB_STEP_SUMMARY when those are set (they are inside GitHub Actions).
"""

import argparse
import json
import os
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

PICKS_FILE = Path(__file__).parent.parent / "web" / "picks" / "picks_history.json"
SYDNEY = ZoneInfo("Australia/Sydney")
THURSDAY = 3  # datetime.weekday(): Monday=0 … Thursday=3 … Sunday=6


def sent_on(history, day_utc):
    """The newest entry that proves an email went out on that UTC date, or None."""
    for entry in reversed(history):
        if (entry.get("source") == "cron"
                and (entry.get("generated_at") or "")[:10] == day_utc.isoformat()):
            return entry
    return None


def missed_thursday(history, now_utc):
    """The latest Thursday (UTC date) if no picks email went out on it, else None."""
    today = now_utc.date()
    thursday = today - timedelta(days=(today.weekday() - THURSDAY) % 7)
    return None if sent_on(history, thursday) else thursday


def decide(history, now_utc, force=False):
    """Return (send: bool, reason: str). `now_utc` must be timezone-aware."""
    if force:
        return True, "Manual run with force ticked: sending regardless of the checks."

    sydney = now_utc.astimezone(SYDNEY)
    if sydney.weekday() != THURSDAY or now_utc.weekday() != THURSDAY:
        return False, (
            f"Not sending: it is {sydney:%A %H:%M} in Sydney "
            f"({now_utc:%A %H:%M} UTC). The picks email only goes out on Thursday, "
            f"from 10am (AEST) or 11am (AEDT) until midnight Sydney time, because the "
            f"picks are keyed to the UTC date. To send anyway, run the workflow "
            f"manually with 'force' ticked."
        )

    earlier = sent_on(history, now_utc.date())
    if earlier:
        return False, (
            f"Not sending: today's picks were already emailed "
            f"(generated {earlier['generated_at']} UTC, seed {earlier.get('seed', 'unknown')}). "
            f"Skipping so you don't get a duplicate. To resend, run the workflow "
            f"manually with 'force' ticked."
        )

    return True, "No picks email has gone out today yet: sending."


def load_history(path=PICKS_FILE):
    if not path.exists():
        return []
    with open(path) as f:
        return json.load(f)


def write_github_file(var, text):
    """Append to a file GitHub Actions names in an env var, if we're in Actions."""
    target = os.environ.get(var)
    if target:
        with open(target, "a") as f:
            f.write(text)


def main(argv=None, now=None):
    parser = argparse.ArgumentParser(description="Should this email-picks run send?")
    parser.add_argument("--event", default=os.environ.get("GITHUB_EVENT_NAME", "local"),
                        help="What started the run (default: $GITHUB_EVENT_NAME)")
    parser.add_argument("--force", action="store_true",
                        default=os.environ.get("FORCE", "").lower() == "true",
                        help="Send regardless of the checks (default: $FORCE == 'true')")
    args = parser.parse_args(argv)

    now = now or datetime.now(timezone.utc)
    history = load_history()
    send, reason = decide(history, now, force=args.force)

    # Only GitHub's own schedule counts as "too late". A run started by hand on
    # another day (a test) skips quietly, as before.
    missed = None
    if not send and args.event == "schedule":
        missed = missed_thursday(history, now)
    if missed:
        reason = (f"MISSED: no picks email went out for Thursday {missed}. The Cloudflare "
                  f"Worker didn't start a run, and GitHub's backup only started now, too late "
                  f"to send. Check the Worker and its GitHub token (cron-worker/README.md). "
                  f"{reason}")

    print("=== Email guard ===")
    print(f"  Started by : {args.event}")
    print(f"  Now        : {now:%Y-%m-%d %H:%M} UTC / "
          f"{now.astimezone(SYDNEY):%Y-%m-%d %H:%M %Z} Sydney")
    decision = "SEND" if send else "MISSED" if missed else "SKIP"
    print(f"  Decision   : {decision}")
    print(f"  Why        : {reason}")

    write_github_file("GITHUB_OUTPUT", f"send={'true' if send else 'false'}\n")
    write_github_file("GITHUB_STEP_SUMMARY",
                      f"### Email guard: {decision}\n\n{reason}\n")
    if missed:
        print(f"::error title=Picks email missed::{reason}")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
