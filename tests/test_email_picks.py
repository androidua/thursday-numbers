"""The backup-schedule note in the email, and retrying when Brevo is briefly down."""

import pytest
import requests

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


def reply(status, body=b"{}"):
    response = requests.Response()
    response.status_code = status
    response._content = body
    return response


@pytest.fixture
def brevo(monkeypatch):
    """Send against a scripted list of Brevo replies; returns (payloads, waits)."""
    for var in ("BREVO_API_KEY", "EMAIL_RECIPIENT", "EMAIL_SENDER"):
        monkeypatch.setenv(var, "test@example.com")

    def send(*outcomes):
        queue, payloads, waits = list(outcomes), [], []

        def post(url, json, **kwargs):
            payloads.append(json)
            outcome = queue.pop(0)
            if isinstance(outcome, Exception):
                raise outcome
            return outcome

        monkeypatch.setattr(email_picks.requests, "post", post)
        monkeypatch.setattr(email_picks.time, "sleep", waits.append)
        send.payloads, send.waits = payloads, waits
        email_picks.send_email(PICKS, "<p>hi</p>", "hi")

    return send


DUPLICATE = b'{"code": "duplicate_parameter", "message": "duplicate"}'


@pytest.mark.parametrize("failure", [
    reply(522, b"<!DOCTYPE html><html></html>"), reply(429),
    requests.ConnectionError("refused"), requests.ReadTimeout("slow"),
])
def test_temporary_failure_is_retried_with_the_same_key(brevo, failure):
    brevo(failure, reply(201))
    keys = [p["headers"]["idempotencyKey"] for p in brevo.payloads]
    assert len(keys) == 2 and keys[0] == keys[1]
    assert brevo.waits == [email_picks.RETRY_DELAYS[0]]


def test_gives_up_after_the_last_retry(brevo, capsys):
    attempts = len(email_picks.RETRY_DELAYS) + 1
    with pytest.raises(SystemExit) as exit_info:
        brevo(*[reply(522, b"<!DOCTYPE html>") for _ in range(attempts)])
    assert exit_info.value.code == 1
    assert len(brevo.payloads) == attempts
    assert brevo.waits == list(email_picks.RETRY_DELAYS)
    assert "DOCTYPE" not in capsys.readouterr().err


def test_permanent_error_is_not_retried(brevo):
    with pytest.raises(SystemExit):
        brevo(reply(401, b'{"code": "unauthorized"}'))
    assert len(brevo.payloads) == 1


def test_duplicate_on_a_retry_means_the_first_attempt_got_through(brevo):
    brevo(requests.ReadTimeout("slow"), reply(400, DUPLICATE))
    assert len(brevo.payloads) == 2


def test_duplicate_on_the_first_attempt_is_an_error(brevo):
    with pytest.raises(SystemExit):
        brevo(reply(400, DUPLICATE))


def test_all_attempts_fit_inside_the_workflow_limit():
    attempts = len(email_picks.RETRY_DELAYS) + 1
    worst = sum(email_picks.RETRY_DELAYS) + attempts * sum(email_picks.REQUEST_TIMEOUT)
    assert worst < 8 * 60  # the job stops at 10 minutes, setup included
