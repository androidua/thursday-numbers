"""The guard that stops the picks email going out twice (or on the wrong day).

Since v1.9.0 a Cloudflare Worker starts email-picks.yml at 2:07pm Sydney, and
GitHub's own schedule still starts it too, as a backup that is often hours late.
Whichever run comes second must stand down. These tests pin the rules in
scripts/email_guard.py and the wiring in the workflow file that depends on them.
"""

import re
from datetime import datetime, timezone
from pathlib import Path

import email_guard

ROOT = Path(__file__).parent.parent


def utc(*args):
    return datetime(*args, tzinfo=timezone.utc)


def entry(generated_at, source="cron", seed="2026-12-10-451"):
    return {"generated_at": generated_at, "source": source, "seed": seed, "games": []}


# 2026-12-10 is a Thursday. Sydney is on AEDT (UTC+11) then, so 2:07pm Sydney
# is 03:07 UTC. 2026-06-11 is a Thursday on AEST (UTC+10): 2:07pm is 04:07 UTC.
WORKER_TIME_AEDT = utc(2026, 12, 10, 3, 7)
WORKER_TIME_AEST = utc(2026, 6, 11, 4, 7)


# ─── Normal Thursdays ────────────────────────────────────────────────────────

def test_sends_on_thursday_afternoon_when_nothing_sent_yet():
    send, reason = email_guard.decide([], WORKER_TIME_AEDT)
    assert send is True


def test_sends_on_thursday_afternoon_in_winter_too():
    send, _ = email_guard.decide([], WORKER_TIME_AEST)
    assert send is True


def test_last_weeks_email_does_not_count_as_today():
    history = [entry("2026-12-03T05:25:52", seed="2026-12-03-450")]
    send, _ = email_guard.decide(history, WORKER_TIME_AEDT)
    assert send is True


# ─── The point of the guard: no second email ─────────────────────────────────

def test_late_backup_run_stands_down_after_the_worker_sent():
    history = [entry("2026-12-10T03:07:41")]
    github_backup_five_hours_late = utc(2026, 12, 10, 8, 30)  # 7:30pm Sydney
    send, reason = email_guard.decide(history, github_backup_five_hours_late)
    assert send is False
    assert "already emailed" in reason
    assert "2026-12-10-451" in reason  # names the seed so you can match the email


def test_todays_real_case_a_late_github_run_after_a_manual_dispatch():
    # 2026-12-03: GitHub's schedule never fired by 4:24pm, so the run was
    # dispatched by hand at 05:25 UTC. If GitHub's run turns up later that
    # day, it must not send a second copy.
    history = [entry("2026-12-03T05:25:52", seed="2026-12-03-450")]
    send, _ = email_guard.decide(history, utc(2026, 12, 3, 9, 0))
    assert send is False


def test_a_local_run_today_does_not_count_as_sent():
    # source "local" means someone ran generate_picks.py on their own machine;
    # no email went out, so the real run must still send.
    history = [entry("2026-12-10T01:00:00", source="local")]
    send, _ = email_guard.decide(history, WORKER_TIME_AEDT)
    assert send is True


def test_finds_todays_cron_entry_even_with_a_local_entry_after_it():
    history = [entry("2026-12-10T03:07:41"), entry("2026-12-10T04:00:00", source="local")]
    send, _ = email_guard.decide(history, WORKER_TIME_AEDT)
    assert send is False


# ─── The Thursday window ─────────────────────────────────────────────────────

def test_skips_when_github_starts_the_backup_after_midnight_sydney():
    # Thursday 14:00 UTC is 1am Friday in Sydney: tonight's draw is over.
    send, reason = email_guard.decide([], utc(2026, 12, 10, 14, 0))
    assert send is False
    assert "Friday" in reason


def test_skips_thursday_morning_sydney_while_utc_is_still_wednesday():
    # 10:30am Thursday AEDT is 23:30 Wednesday UTC. Picks made now would be
    # seeded and dated Wednesday, so automate_picks.py would reject them.
    send, _ = email_guard.decide([], utc(2026, 12, 9, 23, 30))
    assert send is False


def test_window_opens_at_10am_sydney_in_winter():
    # AEST: 00:30 UTC Thursday is 10:30am Thursday in Sydney. Both are Thursday.
    send, _ = email_guard.decide([], utc(2026, 6, 11, 0, 30))
    assert send is True


def test_skips_on_other_days_so_a_test_dispatch_is_harmless():
    send, _ = email_guard.decide([], utc(2026, 12, 7, 3, 7))  # Monday
    assert send is False


# ─── force ───────────────────────────────────────────────────────────────────

def test_force_sends_even_if_already_sent():
    history = [entry("2026-12-10T03:07:41")]
    send, _ = email_guard.decide(history, utc(2026, 12, 10, 5, 0), force=True)
    assert send is True


def test_force_sends_outside_the_window():
    send, _ = email_guard.decide([], utc(2026, 12, 7, 3, 7), force=True)
    assert send is True


# ─── main(): what GitHub Actions reads ───────────────────────────────────────

def test_main_writes_the_step_output_and_summary(tmp_path, monkeypatch, capsys):
    output = tmp_path / "output"
    summary = tmp_path / "summary"
    monkeypatch.setenv("GITHUB_OUTPUT", str(output))
    monkeypatch.setenv("GITHUB_STEP_SUMMARY", str(summary))
    monkeypatch.setenv("FORCE", "true")

    assert email_guard.main([]) == 0
    assert output.read_text() == "send=true\n"
    assert "Email guard" in summary.read_text()
    assert "SEND" in capsys.readouterr().out


def test_main_skips_without_failing_the_job(tmp_path, monkeypatch):
    output = tmp_path / "output"
    monkeypatch.setenv("GITHUB_OUTPUT", str(output))
    monkeypatch.delenv("FORCE", raising=False)
    monkeypatch.setattr(email_guard, "load_history", lambda: [entry("2026-12-10T03:07:41")])

    # Standing down is a normal outcome: exit 0, so the run shows green.
    assert email_guard.main(["--event", "schedule"], now=utc(2026, 12, 10, 8, 30)) == 0
    assert output.read_text() == "send=false\n"


# ─── A missed Thursday must not look like a normal skip (v1.10.0) ────────────

def run_main(monkeypatch, history, now, event="schedule"):
    for var in ("FORCE", "GITHUB_OUTPUT", "GITHUB_STEP_SUMMARY"):
        monkeypatch.delenv(var, raising=False)
    monkeypatch.setattr(email_guard, "load_history", lambda: history)
    return email_guard.main(["--event", event], now=now)


def test_the_missed_email_of_10_december_fails_the_run(monkeypatch, capsys):
    # What really happened: nothing sent on the day, then GitHub's backup started
    # at 17:58 UTC (4:58am Friday in Sydney), skipped, and showed green.
    history = [entry("2026-12-03T05:25:52", seed="2026-12-03-450")]
    assert run_main(monkeypatch, history, utc(2026, 12, 10, 17, 58)) == 1
    out = capsys.readouterr().out
    assert "MISSED" in out and "2026-12-10" in out
    assert "::error" in out  # shows as an annotation on the run


def test_a_backup_that_starts_a_day_late_still_reports_the_missed_thursday(monkeypatch):
    history = [entry("2026-12-03T05:25:52")]
    assert run_main(monkeypatch, history, utc(2026, 12, 11, 4, 0)) == 1


def test_a_late_backup_is_green_when_that_thursdays_email_went_out(monkeypatch):
    history = [entry("2026-12-10T03:07:41")]
    assert run_main(monkeypatch, history, utc(2026, 12, 10, 17, 58)) == 0
    assert run_main(monkeypatch, history, utc(2026, 12, 11, 4, 0)) == 0


def test_a_manual_test_run_on_another_day_stays_green(monkeypatch):
    assert run_main(monkeypatch, [], utc(2026, 12, 14, 3, 7), event="workflow_dispatch") == 0


# ─── The workflow wiring the guard depends on ────────────────────────────────

WORKFLOW = (ROOT / ".github" / "workflows" / "email-picks.yml").read_text()


def steps_after_guard():
    """Each step block that comes after the guard step, as raw text."""
    blocks = re.split(r"\n(?=      - name: )", WORKFLOW)
    names = [re.search(r"- name: (.+)", b).group(1) if "- name: " in b else "" for b in blocks]
    guard_index = next(i for i, b in enumerate(blocks) if "id: guard" in b)
    return list(zip(names, blocks))[guard_index + 1:]


def test_every_step_after_the_guard_obeys_it():
    later = steps_after_guard()
    assert later, "expected steps after the guard"
    for name, block in later:
        assert "if: steps.guard.outputs.send == 'true'" in block, (
            f"step {name!r} runs even when the guard said skip, so a duplicate "
            f"run could still generate, email or commit"
        )


def test_checkout_reads_the_newest_main_not_the_trigger_commit():
    # Two runs can be queued at once (Worker + GitHub backup). The second must
    # see the picks the first one committed, so checkout must fetch the tip of
    # main when the job starts, not the commit recorded when it was queued.
    checkout = WORKFLOW.split("uses: actions/checkout", 1)[1].split("- name:", 1)[0]
    assert re.search(r"ref:\s*main", checkout)


def test_manual_runs_offer_a_force_option():
    assert re.search(r"workflow_dispatch:[^\n]*\n\s*inputs:\s*\n\s*force:", WORKFLOW)
    assert "FORCE: ${{ inputs.force }}" in WORKFLOW
