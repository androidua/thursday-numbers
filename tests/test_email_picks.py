"""The email says so when the backup schedule sent it instead of the Worker."""

import email_picks

PICKS = {
    "generated_at": "2026-12-17T08:30:00", "draws_analysed": 452,
    "data_range": "2018-04-19 to 2026-12-10",
    "hot_main_balls": [1, 2], "hot_powerballs": [3],
    "games": [{"game": 1, "main": [1, 2, 3, 4, 5, 6, 7], "powerball": 8}],
}


def test_backup_run_is_flagged_in_both_versions(monkeypatch):
    monkeypatch.setenv("GITHUB_EVENT_NAME", "schedule")
    note = email_picks.backup_note()
    assert "Worker" in note
    assert note in email_picks.build_html(PICKS, note)
    assert note in email_picks.build_plaintext(PICKS, note)


def test_normal_run_has_no_note(monkeypatch):
    monkeypatch.setenv("GITHUB_EVENT_NAME", "workflow_dispatch")
    note = email_picks.backup_note()
    assert note == ""
    assert "backup schedule" not in email_picks.build_html(PICKS, note)
    assert "NOTE" not in email_picks.build_plaintext(PICKS, note)
