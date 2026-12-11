from datetime import date

import scrape


def li(classes, n):
    return f'<li class="{classes}">{n}</li>'


def page(mains, pb):
    lis = "".join(li("ball medium pb ball", n) for n in mains)
    if pb is not None:
        lis += li("ball medium pb powerball", pb)
    return f"<html><body><ul>{lis}</ul></body></html>"


def test_parse_valid_page():
    html = page([33, 4, 13, 25, 9, 5, 32], 7)
    assert scrape.parse_draw_page(html) == ([4, 5, 9, 13, 25, 32, 33], 7)


def test_parse_missing_powerball_returns_none():
    assert scrape.parse_draw_page(page([1, 2, 3, 4, 5, 6, 7], None)) is None


def test_parse_wrong_ball_count_returns_none():
    assert scrape.parse_draw_page(page([1, 2, 3, 4, 5, 6], 7)) is None


def test_parse_duplicate_main_ball_returns_none():
    assert scrape.parse_draw_page(page([1, 2, 3, 4, 5, 6, 6], 7)) is None


def test_parse_out_of_range_returns_none():
    assert scrape.parse_draw_page(page([1, 2, 3, 4, 5, 6, 36], 7)) is None
    assert scrape.parse_draw_page(page([1, 2, 3, 4, 5, 6, 7], 21)) is None


THURSDAYS = [date(2026, 6, 11), date(2026, 6, 18), date(2026, 6, 25)]


def test_collect_all_success_numbers_consecutively():
    fetch = lambda d: ([1, 2, 3, 4, 5, 6, 7], 9)
    new, failed = scrape.collect_new_draws(THURSDAYS, 1568, fetch)
    assert failed is None
    assert [d["draw"] for d in new] == [1569, 1570, 1571]
    assert [d["date"] for d in new] == ["2026-06-11", "2026-06-18", "2026-06-25"]


def test_collect_stops_at_first_failure():
    def fetch(d):
        if d == date(2026, 6, 18):
            return None                       # middle Thursday fails
        return ([1, 2, 3, 4, 5, 6, 7], 9)

    new, failed = scrape.collect_new_draws(THURSDAYS, 1568, fetch)
    assert failed == date(2026, 6, 18)
    # Only the draw BEFORE the failure is kept — never the one after,
    # which would otherwise be misnumbered and orphan the failed date.
    assert [d["draw"] for d in new] == [1569]


def test_collect_accepts_matching_official_number():
    fetch = lambda d: ([1, 2, 3, 4, 5, 6, 7], 9, {date(2026, 6, 11): 1569,
                                                  date(2026, 6, 18): 1570,
                                                  date(2026, 6, 25): 1571}[d])
    new, failed = scrape.collect_new_draws(THURSDAYS, 1568, fetch)
    assert failed is None
    assert [d["draw"] for d in new] == [1569, 1570, 1571]


def test_collect_stops_when_official_number_disagrees():
    # Source says 1571 for the second Thursday, but we'd assign 1570:
    # a draw is missing or extra, so nothing from that date on is saved.
    numbers = {date(2026, 6, 11): 1569, date(2026, 6, 18): 1571, date(2026, 6, 25): 1572}
    fetch = lambda d: ([1, 2, 3, 4, 5, 6, 7], 9, numbers[d])
    new, failed = scrape.collect_new_draws(THURSDAYS, 1568, fetch)
    assert failed == date(2026, 6, 18)
    assert [d["draw"] for d in new] == [1569]


# --- Lotterywest CSV (source 1 since v1.9.1) ---------------------------------

LW_HEADER = (
    "Draw number,Draw date,Winning Number 1,Winning Number 2,Winning Number 3,"
    "Winning Number 4,Winning Number 5,Winning Number 6,Winning Number 7,"
    "Powerball Number,Division 1 winners,Division 1 amount"
)
# Real rows from the live file (prize columns trimmed), plus a 1996 5-ball row.
LW_CSV = "\n".join([
    LW_HEADER,
    "1595,10/12/2026,35,23,32,31,12,4,8,8,0,0.00",
    "1594,03/12/2026,8,1,2,21,5,33,10,15,2,75000000.00",
    "1,23/05/1996,2,8,27,30,42,,,3",
])


def test_parse_lotterywest_csv_keys_by_date_with_official_number():
    table = scrape.parse_lotterywest_csv(LW_CSV)
    assert table == {
        date(2026, 12, 10): (1595, [4, 8, 12, 23, 31, 32, 35], 8),
        date(2026, 12, 3): (1594, [1, 2, 5, 8, 10, 21, 33], 15),
    }


def test_parse_lotterywest_csv_handles_byte_order_mark():
    assert date(2026, 12, 10) in scrape.parse_lotterywest_csv("﻿" + LW_CSV)


def test_parse_lotterywest_csv_skips_invalid_rows():
    rows = "\n".join([
        LW_HEADER,
        "1600,14/01/2027,1,2,3,4,5,6,36,8,0,0",     # main out of range
        "1601,21/01/2027,1,2,3,4,5,6,6,8,0,0",      # duplicate main
        "1602,28/01/2027,1,2,3,4,5,6,7,21,0,0",     # PB out of range
        "1603,not-a-date,1,2,3,4,5,6,7,8,0,0",
    ])
    assert scrape.parse_lotterywest_csv(rows) == {}


def test_parse_lotterywest_csv_rejects_unknown_format():
    # A renamed column must not be guessed at: return nothing so the page
    # scraper covers every date instead.
    renamed = LW_CSV.replace("Powerball Number", "PB")
    assert scrape.parse_lotterywest_csv(renamed) == {}


def test_fetcher_prefers_lotterywest_and_falls_back_to_page():
    table = scrape.parse_lotterywest_csv(LW_CSV)
    page_calls = []

    def page_fetch(d):
        page_calls.append(d)
        return ([3, 6, 9, 12, 15, 18, 21], 4)

    fetch = scrape.make_fetcher(table, page_fetch)
    assert fetch(date(2026, 12, 10)) == ([4, 8, 12, 23, 31, 32, 35], 8, 1595)
    assert page_calls == []
    assert fetch(date(2026, 12, 17)) == ([3, 6, 9, 12, 15, 18, 21], 4)
    assert page_calls == [date(2026, 12, 17)]


def test_fetcher_uses_page_when_lotterywest_unavailable():
    fetch = scrape.make_fetcher({}, lambda d: ([1, 2, 3, 4, 5, 6, 7], 9))
    assert fetch(date(2026, 12, 10)) == ([1, 2, 3, 4, 5, 6, 7], 9)


def test_lotterywest_then_page_numbers_stay_contiguous():
    # Lotterywest has the first Thursday only; the page covers the rest.
    table = {date(2026, 6, 11): (1569, [1, 2, 3, 4, 5, 6, 7], 9)}
    fetch = scrape.make_fetcher(table, lambda d: ([2, 3, 4, 5, 6, 7, 8], 10))
    new, failed = scrape.collect_new_draws(THURSDAYS, 1568, fetch)
    assert failed is None
    assert [(d["draw"], d["date"]) for d in new] == [
        (1569, "2026-06-11"), (1570, "2026-06-18"), (1571, "2026-06-25")]
