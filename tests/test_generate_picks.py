import random

import generate_picks


def test_run_source_cron_under_github_actions(monkeypatch):
    monkeypatch.setenv("GITHUB_ACTIONS", "true")
    assert generate_picks.run_source() == "cron"


def test_run_source_local_otherwise(monkeypatch):
    monkeypatch.delenv("GITHUB_ACTIONS", raising=False)
    assert generate_picks.run_source() == "local"


def test_generated_games_satisfy_all_invariants():
    random.seed("invariant-test")
    draws = generate_picks.load_draws()
    main_scores, pb_scores, _, _ = generate_picks.compute_ewma_scores(draws)
    games = generate_picks.generate_games(main_scores, pb_scores)

    assert len(games) == 18
    keys = set()
    for g in games:
        assert len(g["main"]) == 7 and len(set(g["main"])) == 7
        assert all(1 <= b <= 35 for b in g["main"])
        assert 1 <= g["powerball"] <= 20
        keys.add((tuple(g["main"]), g["powerball"]))
    assert len(keys) == 18  # no duplicate games

    # Phase 1 (games 1-5) covers every main ball exactly once
    covered = [b for g in games[:5] for b in g["main"]]
    assert sorted(covered) == list(range(1, 36))

    # Pair diversity: no two games share more than 4 main balls
    for i in range(18):
        for j in range(i + 1, 18):
            shared = set(games[i]["main"]) & set(games[j]["main"])
            assert len(shared) <= 4, f"games {i+1} and {j+1} share {len(shared)} balls"


# ── fairness test calibration (v1.10.0) ──────────────────────────────────────

def test_fairness_statistic_averages_34_for_a_fair_draw():
    # 7 different balls per draw make the counts more even than the textbook test
    # assumes. Without the correction this average is 28 and p-values are too high.
    rng = random.Random("fair-draws")
    stats = []
    for _ in range(400):
        counts = {b: 0 for b in range(1, 36)}
        for _ in range(450):
            for b in rng.sample(range(1, 36), 7):
                counts[b] += 1
        stats.append(generate_picks.compute_chi_squared(counts, 450, 35, 7)[0])
    assert 32.5 < sum(stats) / len(stats) < 35.5


def test_powerball_fairness_test_needs_no_correction():
    counts = {b: 22 for b in range(1, 21)}
    counts[1], counts[2] = 32, 12
    stat, _ = generate_picks.compute_chi_squared(counts, 440, 20, 1)
    assert abs(stat - 200 / 22) < 1e-9
