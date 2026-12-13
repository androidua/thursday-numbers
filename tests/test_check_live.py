"""The last step of the draw update: is the new draw actually on the site?"""

import re
from pathlib import Path

import requests

import check_live

ROOT = Path(__file__).parent.parent
OLD = {"draw": 1594, "date": "2026-12-03", "main": [1, 2, 3, 4, 5, 6, 7], "powerball": 1}
NEW = {"draw": 1595, "date": "2026-12-10", "main": [2, 3, 4, 5, 6, 7, 8], "powerball": 2}


def replies(*items):
    queue = list(items)

    def fetch():
        item = queue.pop(0) if len(queue) > 1 else queue[0]
        if isinstance(item, Exception):
            raise item
        return item
    return fetch


def test_waits_for_the_deploy_and_survives_a_network_blip():
    pauses = []
    fetch = replies(OLD, requests.ConnectionError("blip"), NEW)
    assert check_live.wait_until_live(NEW, 300, fetch=fetch, sleep=pauses.append)
    assert len(pauses) == 2


def test_gives_up_when_the_deploy_never_arrives():
    pauses = []
    assert not check_live.wait_until_live(NEW, 300, fetch=replies(OLD), sleep=pauses.append)
    assert sum(pauses) == 300


def test_the_draw_update_ends_with_the_live_check():
    workflow = (ROOT / ".github" / "workflows" / "powerball-update.yml").read_text()
    commands = re.findall(r"python (scripts/\S+\.py)", workflow)
    assert commands == ["scripts/scrape.py", "scripts/score_history.py",
                        "scripts/check_data.py", "scripts/check_live.py"]
