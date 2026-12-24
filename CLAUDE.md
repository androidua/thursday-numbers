# 🎱 Thursday Numbers Analyser — Claude Code Project

## Project Summary

This is a full-stack web tool and automated pipeline for analysing Australian Powerball
historical draw data, generating statistically-informed number picks, and emailing results
on a scheduled basis via GitHub Actions.

Tagline: *"Every Thursday, smarter numbers."*

The project lives at:
- **GitHub:** https://github.com/androidua/thursday-numbers
- **Live site:** https://thursdaynumbers.com (hosted on Cloudflare Pages)

---

## Current Version

**v1.10.2** — see `web/VERSION` file.

---

## Versioning Rules

Use semantic versioning: `MAJOR.MINOR.PATCH`

| Digit | When to increment | Examples |
|---|---|---|
| MAJOR (1st) | Major redesign or large new feature set | Full UI overhaul, new analysis engine |
| MINOR (2nd) | New features or meaningful improvements | New chart, new tab, new script capability |
| PATCH (3rd) | Small fixes, typos, config tweaks | Bug fix, copy update, cron change |

**Rules:**
- Update `web/VERSION`, `README.md`, `CLAUDE.md`, **and the hardcoded fallback in `web/index.html` footer (`id="footer-version"`)** whenever you make changes
- The footer fallback in `index.html` must always match `web/VERSION` — it shows before the async fetch completes and on fetch failure
- **Bump the cache-bust query strings in `web/index.html`** — both `<link rel="stylesheet" href="style.css?v=X.X.X">` and `<script src="app.js?v=X.X.X">` must match the new version. Without this, Cloudflare's edge cache + Safari's aggressive CSS caching can leave users on stale assets for days after a fix is deployed (this happened with the v1.7.19 mobile scoreboard fix). Treat these query strings as part of the release artefact, not as boilerplate.
- Mention the version in every commit message and README changelog
- **Create and push a git tag on every version bump:** `git tag vX.X.X && git push origin vX.X.X` — writing the version in the commit message does NOT create a tag; these are separate operations
- Always push directly to `main` — this is a solo project, no branches needed

---

## Deployment: Cloudflare Pages

The site is deployed via **Cloudflare Pages** (not GitHub Pages).

**How it works:**
- Cloudflare Pages is connected to the GitHub repo (`androidua/thursday-numbers`)
- Every push to `main` triggers an automatic Cloudflare Pages build + deploy
- Build settings: no build command, output directory = `web/`
- The domain `thursdaynumbers.com` is managed in Cloudflare Pages custom domain settings
- No A records or CNAME file needed — Cloudflare handles all DNS internally

**Setup steps (one-time):**
1. Cloudflare Dashboard → Pages → Create a project
2. Connect to GitHub → select `androidua/thursday-numbers`
3. Framework preset: None | Build command: (empty) | Output dir: `web`
4. Deploy
5. Pages project → Custom domains → Add `thursdaynumbers.com`
6. Cloudflare automatically creates the required DNS record

---

## Automation Schedule

Two separate GitHub Actions workflows run on schedule:

**`email-picks.yml`**: Thursday 2:07pm Sydney time (= 03:07 UTC in AEDT, 04:07 UTC in AEST). Started two ways since v1.9.0:
- **Primary:** the Cloudflare Worker in `cron-worker/` calls GitHub's `workflow_dispatch` API at 2:07pm Sydney. Cloudflare crons are UTC-only, so it fires at `7 3,4 * * THU` and acts only on the slot that is 2pm in Sydney.
- **Backup:** GitHub's own `cron: '7 14 * * 4'` + `timezone: "Australia/Sydney"` (v1.8.8). Best-effort: 3-6h late through Nov 2026, never fired on 2026-11-26 or 2026-12-03.

0. Runs `scripts/email_guard.py` first. It skips the run (green, with the reason in the job summary) if a `source: "cron"` entry from today's UTC date is already in `picks_history.json`, or if it isn't Thursday in both Sydney and UTC. The `force` input on manual runs overrides both. Every later step carries `if: steps.guard.outputs.send == 'true'`, and checkout uses `ref: main` so a run queued behind another sees its commit. Since v1.10.0 the guard **fails the run** when GitHub's backup starts too late to send and that Thursday has no email at all, so GitHub emails the failure (on 2026-12-10 that case showed green and went unnoticed)
1. Runs `scripts/generate_picks.py` — generates 18 fresh games (EWMA-weighted, full coverage, 18 distinct PBs)
2. Runs `scripts/email_picks.py` — sends HTML email via Brevo. Adds a note near the top when the backup schedule (not the Worker) started the run, the only visible sign that the Worker's token has expired
3. Commits `web/picks/picks_history.json` if updated — consumed by `score_history.py` (Scoreboard) and `automate_picks.py` (cart fill); NOT fetched by the web frontend

**`powerball-update.yml`**: started two ways since v1.10.0. The same Worker dispatches it at Thursday 19:07 UTC (= Friday 5:07am AEST / 6:07am AEDT). GitHub's own `0 18 * * 4` schedule stays as backup and free retry (it ran ~15h late on 2026-12-04 and 2026-12-11). Running twice is harmless: the second run commits nothing.
1. Runs `scripts/scrape.py` — fetches any new draws since last recorded from Lotterywest's CSV, falling back to australia.national-lottery.com per date (stops at the first failed Thursday, or a draw-number mismatch, to keep numbering contiguous)
2. Runs `scripts/score_history.py` — rescores picks history → `web/scoreboard.json` (left untouched when the scores haven't changed)
3. Updates `web/sitemap.xml` lastmod, only when a new draw arrived
4. Commits `web/data/powerball_draws.json`, `web/scoreboard.json`, `web/sitemap.xml` if changed
5. Runs `scripts/check_data.py --strict` AFTER the commit — a stale or corrupt data file turns the workflow red (GitHub emails on failure) without blocking the data commit
6. Runs `scripts/check_live.py` last — waits up to 5 minutes for the live site to show the newest draw, then fails the run. Cloudflare Pages auto-deploys on every push to `main` but tells nobody when a deploy fails

**Why the two-workflow split?** Email sends *before* the draw (2pm) using prior data. Scrape runs *after* the draw (early the next morning) to capture results. These are deliberately separate cron jobs.

**Actions versions (Node.js 24):** `actions/checkout@v5`, `actions/setup-python@v6`

---

## Project Structure

```
thursday-numbers/
├── CLAUDE.md                              ← this file
├── README.md                              ← public-facing project description
├── SETUP.md                               ← new-Mac setup, where each key lives, running a fork (rewritten v1.10.1)
├── requirements.txt                       ← Python dependencies
├── requirements-dev.txt                   ← dev-only dependencies (pytest)
├── Fill Powerball Numbers.command         ← macOS double-clickable shortcut → scripts/automate_picks.py (clears orphaned index.lock, syncs, then fills)
├── .github/
│   └── workflows/
│       ├── powerball-update.yml           ← GitHub Actions scrape (early Friday Sydney time; Worker-dispatched, schedule as backup)
│       ├── email-picks.yml               ← GitHub Actions email (Thursday 2pm Sydney time; Worker-dispatched, schedule as backup)
│       └── tests.yml                      ← CI: pytest + Worker `node --test` on every human push
├── cron-worker/                           ← Cloudflare Worker: starts email-picks.yml (v1.9.0) and powerball-update.yml (v1.10.0) on time; deployed by hand with `npx wrangler deploy`, NOT by pushing
│   ├── wrangler.jsonc                     ← name, `7 3,4 * * THU` (email) + `7 19 * * THU` (draws) crons, no public URL, logs on
│   ├── src/index.js                       ← scheduled() handler; must export ONLY the default handler
│   ├── src/lib.js                         ← which workflow is due (Sydney-time check) + GitHub dispatch with retry
│   ├── test/index.test.js                 ← node:test suite (DST walk, schedule consistency, dispatch)
│   └── README.md                          ← one-time setup: token, deploy, test, token renewal
├── scripts/
│   ├── scrape.py                          ← fetches new draws since last known draw (Lotterywest CSV first since v1.9.1)
│   ├── scrape_historical.py               ← one-time backfill: year-archive pages 1996–2018
│   ├── generate_picks.py                  ← generates 18 games — EWMA + coverage portfolio (seeded since v1.6.0)
│   ├── email_picks.py                     ← sends picks via Brevo REST API
│   ├── email_guard.py                     ← decides whether an email-picks run sends (once per Thursday; v1.9.0)
│   ├── score_history.py                   ← scores picks_history against draws → scoreboard.json (v1.6.0)
│   ├── automate_picks.py                  ← Playwright: log in to ozlotteries.com, fill 18 games, stop at cart (v1.7.0+); refuses anything but today's emailed picks (v1.8.2)
│   ├── run_all.py                         ← entry point: scrape → generate → email
│   ├── check_data.py                      ← data integrity + freshness validation (v1.8.0; --strict in CI)
│   ├── check_live.py                      ← confirms the live site shows the newest draw (v1.10.0)
│   └── bump_version.py                    ← updates every version stamp atomically (v1.8.0)
├── tests/                                 ← pytest suite (run: pytest -q); CI via .github/workflows/tests.yml
└── web/                                   ← served by Cloudflare Pages
    ├── VERSION                            ← current version number (read by app.js)
    ├── index.html                         ← static site
    ├── 404.html                           ← served with a real 404 status for unknown addresses (v1.10.0)
    ├── app.js                             ← vanilla JS analyser (loads data via fetch)
    ├── style.css                          ← dark-themed styles
    ├── _headers                           ← Cloudflare Pages HTTP security headers (CSP, HSTS, etc.)
    ├── robots.txt                         ← crawler policy + sitemap reference
    ├── sitemap.xml                        ← XML sitemap for search engine indexing
    ├── favicon.svg                        ← site icon, source of truth (v1.8.4; was web/option1.svg)
    ├── favicon.ico                        ← 16/32/48 raster fallback, generated from favicon.svg
    ├── apple-touch-icon.png               ← 180×180 iOS home-screen icon, opaque #0f1117 background
    ├── scoreboard.json                    ← pick-vs-draw performance log (v1.6.0); served to web app
    ├── data/
    │   └── powerball_draws.json           ← draw history; read/written by scripts; served to web app
    └── picks/
        └── picks_history.json             ← generated picks log; written by scripts; public but not fetched by the web app
```

**Single source of truth:** all scripts read from and write to `web/data/` and `web/picks/` directly. There is no separate root-level `data/` or `picks/` directory.

---

## What Has Been Built

### Data
- Complete history since #1 (1996-05-23), auto-appended weekly; current-format draws (Apr 2018+) are the analysis basis.
- Stored in `web/data/powerball_draws.json` (single location — no root-level copy)
- Format: `{"draw": 1144, "date": "2018-04-19", "main": [4,5,9,13,25,32,33], "powerball": 7}`
- Pre-2018 draws have fewer main balls (5 or 6); `app.js` filters to `main.length === 7` for all analysis

### Python Scripts
- `scrape.py` — finds missing Thursdays, reads each from Lotterywest's official CSV, falls back to australia.national-lottery.com per date
- `scrape_historical.py` — one-time backfill via year-archive pages; supports `--dry-run` and `--start-year`
- `generate_picks.py` — EWMA-weighted two-phase coverage portfolio: 18 games spanning all 35 mains and 18 distinct PBs (the original top-10-main/top-5-PB hot pool was replaced in v1.5.16/17)
- `email_picks.py` — HTML email via Brevo REST API with coloured ball layout (indigo main, purple PB)
- `run_all.py` — local convenience pipeline (scrape → generate → email) with `--dry-run`; NOT used by the workflows, which run the steps individually. No gap check.
- `automate_picks.py` — Playwright: opens Chrome, logs in to ozlotteries.com using `OZ_EMAIL`/`OZ_PASSWORD` from `.env`, switches to manual pick mode, selects 18 games, fills all from the latest `picks_history.json` entry, clicks Add to cart, leaves browser open for the user to complete payment. Aborts unless those picks are today's emailed set (dated today + `source: "cron"`) — see "load-bearing patterns" and "The picks gate" under Script Details; do not regress either

### Web App
- Dark-themed single-page app: Dashboard, Frequency, Recent Trends, Number Picker, Scoreboard, History
- Number Picker supports 1-game, 18-game, or PowerHit generation with 4 strategies (hot/cold/mixed/random)
- Game results displayed as card grid (3-col desktop, 2-col tablet, 1-col mobile)
- Chart.js from CDN with SRI integrity check — no build step
- Loads `data/powerball_draws.json`, `scoreboard.json`, and `VERSION` via `fetch()` (paths relative to `web/`)
- Version displayed in footer (read at runtime from `web/VERSION`)

---

## Script Details

### `scripts/scrape.py`
**Source 1 — Lotterywest CSV (v1.9.1):** `https://api.lotterywest.wa.gov.au/api/v1/games/5132/results-csv`
- WA's government lottery; one CSV with every Powerball draw since #1. Columns used: `Draw number`, `Draw date` (`DD/MM/YYYY`), `Winning Number 1`–`7` (in drawn order, so sorted on read), `Powerball Number`
- Official draw numbers match ours (verified for all 1,593 draws on 2026-12-11). Each Lotterywest draw must carry the number `collect_new_draws` would assign, or the run stops without saving. Don't drop this check: a mismatch means a missing or extra draw, and saving it would misnumber everything after
- A renamed or missing column makes `parse_lotterywest_csv` return `{}`, so the page scraper covers every date instead of guessing

**Source 2 — per-date fallback:** `https://australia.national-lottery.com/powerball/results/DD-MM-YYYY`
- Main balls: `<li class="ball medium pb ball">N</li>`
- Powerball: `<li class="ball medium pb powerball">N</li>`
- `time.sleep(0.5)` between requests; User-Agent: `Mozilla/5.0`
- Has refused connections from GitHub Actions runners since Dec 2026 (connect timeouts on 2026-12-04 and 2026-12-11; fine from home). It was the only source until v1.9.1, which left the data two draws stale. Don't make it the sole source again

### `scripts/generate_picks.py`
Two-phase EWMA generator (v1.5.16/17 replaced the original top-10-main/top-5-PB hot pool):
- **EWMA scoring** per ball (α=0.03, half-life ≈23 draws ≈ 6 months) + split-pot popularity prior (v1.5.23)
- **Phase 1 (games 1–5):** all 35 main balls sampled without replacement in EWMA order, partitioned into 5 games — every main ball appears in every weekly batch
- **Phase 2 (games 6–18):** EWMA-weighted sampling; a candidate is rejected if it shares >4 mains with any existing game
- **Powerballs:** 18 distinct PBs pre-sampled without replacement (18/20 = 90% weekly PB coverage)
- **Determinism:** seed `YYYY-MM-DD-<draw count>` (v1.6.0); `source: "cron" | "local"` provenance (v1.8.0)
- **Honesty check:** chi-squared uniformity test attached to every entry, scaled by 34/28 since v1.10.0 because 7 balls are drawn without replacement (entries before that show a lower χ² and a higher p) — `freq_significant` has been false on all real data (observed frequencies are consistent with a fair draw), so the "hot" labels are presentation, not signal
- **Structure rationale** (audited v1.8.1 with a 1M-week Monte Carlo of this module): per-game odds are strategy-invariant (1 in 44); P(≥1 prize per week) ≈ 40%, vs ≈16% for the old concentrated pool and ≈34% for 18 random games, at identical expected value. Re-checked in Dec 2026: the gain comes from the 18 distinct Powerballs (random mains with distinct PBs also give ≈40%); main-ball coverage adds variety, not odds

Output format per run:
```json
{
  "generated_at": "2026-07-16T02:03:33",
  "draws_analysed": 430,
  "data_range": "2018-04-19 to 2026-07-09",
  "ewma_alpha": 0.03,
  "popularity_prior": "v1.5.23",
  "seed": "2026-07-16-430",
  "source": "cron",
  "hot_main_balls": [1, 12, 15, 17, 22, 25, 27, 30, 32, 34],
  "hot_powerballs": [10, 14, 17, 18, 20],
  "freq_significant": false,
  "chi2_main": 26.23,
  "chi2_main_p": 0.8272,
  "chi2_pb": 23.49,
  "chi2_pb_p": 0.2165,
  "games": [
    {"game": 1, "main": [6, 14, 25, 29, 30, 32, 33], "powerball": 14}
  ]
}
```

### `scripts/email_picks.py`
- Subject: `Thursday Numbers — your weekly games (YYYY-MM-DD)`
- HTML email with coloured ball table + plain text fallback
- Retries temporary Brevo failures (no connection, timeout, 429, 5xx) up to 4 times, waiting 15/30/60/120s (v1.10.2, after a single 522 lost the 2026-12-24 email). Other 4xx errors fail at once. All attempts reuse one `idempotencyKey`, which Brevo remembers for 30 minutes, so a retry can't send a second email; a `duplicate_parameter` reply to a retry counts as sent. Keep the total wait inside the job's 10-minute limit
- Env vars: `BREVO_API_KEY`, `EMAIL_RECIPIENT`, `EMAIL_SENDER`

### `scripts/run_all.py`
- `--dry-run`: skip email send and data file writes
- Exits with code 1 on failure (GitHub Actions marks run as failed)

### `scripts/automate_picks.py` — load-bearing patterns
This script fills the Oz Lotteries cart end-to-end. Several patterns inside `select_numbers_for_game` and the cart-click block look like they could be simplified but are **load-bearing** — verified against the live DOM in v1.7.16-v1.7.18. **Do not "improve" or "simplify" them without re-verifying against the live page first.**

| Pattern | Why it's required |
|---|---|
| Click hidden `<input data-id="numberGrids_<numbers\|powerball>_hiddenCheckbox">`, never `<label for="N">` | The page emits `<input id="N">` twice per `N ∈ 1..20` (main grid + PB grid). HTML for/id resolution picks the first match — so PB `label[for="N"]` silently toggles the **main** grid's input. `data-id` uniquely scopes each grid. |
| `dispatch_event("click")`, never `.click()` | The hidden input is `opacity:0 absolute` on top of its label, AND `[data-id="lotterySubNavigation"]` is `sticky` covering the top ~114px. Both trip Playwright actionability checks on labels. `dispatch_event` fires a real DOM click React's onChange responds to, bypassing actionability. |
| Scope locators to `game_row = page.locator('[data-id="gameNumberSelect_gameRow"]').nth(game_index)` | The page's picker slide animation briefly mounts both old and new pickers, so global `input[id="N"]` matches 2 elements → strict-mode violation. |
| No `cellsContainer.click()` to switch games | Page auto-advances after PB click. Use a condition-based `wait_for(state="visible")` for `nth(game_index + 1)`'s picker; skip for the last game. |
| No `wait_for_url` after Add to cart | The waiter is set up after the click, misses the navigation event, times out at 15s, and the exception tears down the browser context — erasing the filled cart. Use `wait_for_load_state("domcontentloaded")` in try/except and print the final URL. |
| Confirm login by `LOGGED_IN_MARKER` (header `[data-id="mainNavigation_userNavIcon"][aria-labelledby="accountLabel"]`), never by the login form disappearing; re-check it on `/powerball` before filling | The email and password steps are separate components, so `#loginRegisterEmail_email` is gone *before* Login is clicked. The old check passed instantly and the next `goto` raced `POST /login`; when the API was slow the games went into a guest cart and checkout asked to log in again (v1.8.7). The marker renders only when the site's store has `customer.isAuthenticated`. |

Env vars: `OZ_EMAIL`, `OZ_PASSWORD` in `.env` at the repo root (gitignored). See `.env.example`. CLI flags: `--dry-run` prints picks without opening the browser; `--allow-stale` fills picks that are not today's emailed set. Triggered manually via `Fill Powerball Numbers.command` (macOS double-clickable).

#### The picks gate (v1.8.2) — do not weaken it
`automate_picks.py` is a **pure consumer**. Its job is to buy the numbers the Thursday email delivered, and it must have **no code path that generates numbers of its own.**

`picks_rejection_reason()` requires both:
- **dated today** — `email-picks.yml` generates and commits Thursday's picks at 2pm Sydney time on the day of the draw, so an older entry belongs to a draw already drawn
- **`source: "cron"`** — proof the entry came from the Actions run that actually sent the email

The second half is the non-obvious one. `generate_picks.py` seeds on `<date>-<draw count>`, so a checkout behind by even one draw yields a different seed and therefore **18 completely different games under today's date**. A `source: "local"` entry dated today is not "close enough" — it is a different portfolio.

**Why this exists (2026-07-30):** a `.git/index.lock` left by a crashed git 10 days earlier blocked every `git pull`, freezing the checkout 5 commits / 2 draws behind. The old code saw picks "14 days old", silently regenerated off 430 draws instead of 432, and filled the cart with 18 games matching no email. The user caught it only by comparing against the email screenshot. **Reintroducing "regenerate when stale" recreates a silent wrong-numbers bug — the worst failure this repo can have, because the output looks confident and correct.** `tests/test_automate_picks.py` pins this, including a test asserting no subprocess call can reach `generate_picks.py`.

Layering: `Fill Powerball Numbers.command` fixes the *cause* (clears an orphaned `index.lock`, sets aside `picks_history.json` edits that block the merge, pulls) and is deliberately **best-effort and non-fatal** — a dropped wifi connection must not block a legitimate run whose picks are already correct on disk. The **hard gate is in Python**, on the picks themselves, where no sync outcome can weaken it and no git success can let wrong numbers through. Don't move the gate into the shell wrapper.

---

## Environment Variables / GitHub Secrets

| Secret Name | Description |
|---|---|
| `BREVO_API_KEY` | Brevo API key with transactional email permission |
| `EMAIL_RECIPIENT` | Email address to receive picks |
| `EMAIL_SENDER` | Verified sender email in Brevo |

Repo → Settings → Secrets and variables → Actions → New repository secret

---

## Current Data Stats

Live counts change weekly — read them from the data, don't record them here:
- **Total / latest draw:** `python3 -c "import json; d=json.load(open('web/data/powerball_draws.json')); print(len(d), d[-1])"`
- **Format eras:** 5-ball 1–45 (1996–2013), 6-ball 1–40 (2013–2018), 7-ball 1–35 + PB 1–20 (Apr 2018–present, `main.length === 7` filter)
- Hot/cold lists are computed at runtime by `app.js` and per-run by `generate_picks.py`; they are never authoritative in docs.

---

## SEO & Security (v1.3.1+, current)

This is a **public GitHub repo**. All web assets are intentionally public — no secrets live in `web/`.

### SEO implemented
| Element | File | Detail |
|---|---|---|
| Title + meta description | `index.html` | Descriptive, keyword-rich |
| Canonical URL | `index.html` | `<link rel="canonical" href="https://thursdaynumbers.com/">` |
| Open Graph tags | `index.html` | `og:title`, `og:description`, `og:url`, `og:type`, `og:site_name`, `og:locale` |
| Twitter Card | `index.html` | `twitter:card=summary`, title, description |
| Schema.org JSON-LD | `index.html` | `WebApplication` type, applicationCategory, free offer. `FAQPage` was removed in v1.10.1: structured data must match text visitors can see, so don't re-add it without a visible FAQ |
| `<h1>` heading | `index.html` | Header logo promoted from `<div>` to `<h1>` |
| `robots.txt` | `web/robots.txt` | Allows all crawlers; references sitemap |
| `sitemap.xml` | `web/sitemap.xml` | Single URL, `changefreq=weekly` |
| External link safety | `index.html` | All external links use `rel="noopener noreferrer"` |

### Security implemented
| Header / Feature | Where | Detail |
|---|---|---|
| Content-Security-Policy | `web/_headers` | `default-src 'none'`; allows only local scripts/styles, jsDelivr CDN, Cloudflare Web Analytics (`static.cloudflareinsights.com`, v1.10.0; it reports to same-origin `/cdn-cgi/rum`), same-origin fetch. `img-src` is `'self'` only — `data:` was dropped in v1.8.4 when the inline data-URI emoji favicon was replaced by `/favicon.svg`. The site loads no other images, so don't re-add `data:` without a real consumer. |
| X-Frame-Options | `web/_headers` | `DENY` — prevents all iframe embedding (clickjacking) |
| X-Content-Type-Options | `web/_headers` | `nosniff` — prevents MIME-type confusion attacks |
| Referrer-Policy | `web/_headers` + `index.html` | `strict-origin-when-cross-origin` |
| Permissions-Policy | `web/_headers` | Blocks camera, mic, geolocation, payment, USB, fullscreen |
| HSTS | `web/_headers` | `max-age=31536000; includeSubDomains` (supplementary to Cloudflare's own HSTS) |
| SRI on Chart.js | `index.html` | `integrity="sha384-..."` + `crossorigin="anonymous"` — CDN tampering protection |
| Dependabot alerts | GitHub repo settings | On since v1.10.1. Alerts only; automatic fix PRs are off |
| No inline styles | `app.js` + `style.css` | Inline styles replaced with CSS classes; enables clean CSP without `unsafe-inline` |

### SRI maintenance rule
**If Chart.js version is ever upgraded**, the SRI hash in `index.html` must be recomputed:
```bash
curl -s "https://cdn.jsdelivr.net/npm/chart.js@VERSION/dist/chart.umd.min.js" | openssl dgst -sha384 -binary | base64
```
Then update the `integrity="sha384-..."` attribute in `index.html` to match.

Current locked version: `chart.js@4.4.0`
Current hash: `sha384-e6nUZLBkQ86NJ6TVVKAeSaK8jWa3NhkYWZFomE39AvDbQWeie9PlQqM3pmYW5d1g`

---

## Key Technical Decisions

| Decision | Choice | Reason |
|---|---|---|
| Hosting | Cloudflare Pages | Domain is on Cloudflare; auto-deploys on push; no A record setup needed |
| Email | Brevo REST API (via `requests`) | Free forever (300/day); no SDK needed; API key safe for public repos |
| Workflow triggers | Cloudflare Worker cron → `workflow_dispatch` (email v1.9.0, draws v1.10.0), GitHub `schedule:` kept as backup, `email_guard.py` dedupes the email | GitHub schedules are best-effort and were skipping whole Thursdays; Cloudflare crons are on time and dispatched runs start in seconds. The backup covers a Worker or token failure, and the guard turns "two triggers" into "one email" |
| Email schedule | Thursday 2pm Sydney via `timezone: "Australia/Sydney"` (`email-picks.yml`, v1.8.8) | Sends picks before that evening's draw; the timezone key tracks AEST/AEDT. Minute 7, off the top of the hour: the old midnight-UTC slot was GitHub's busiest and ran up to ~6h late. The UTC date stays Thursday in both seasons, which the seed and the cart-fill "dated today" gate rely on |
| Scrape schedule | Worker at Thursday 19:07 UTC, GitHub backup at 18:00 UTC (`powerball-update.yml`) | Early Friday in Sydney, after draw results are published. The late backup doubles as a retry |
| Draw source | Lotterywest's official CSV first, australia.national-lottery.com per-date fallback (v1.9.1) | The page site began blocking GitHub runners in Dec 2026. Lotterywest is the official operator's data, one request per run, and its draw numbers let the scraper prove contiguity |
| Number strategy | EWMA-weighted coverage portfolio (v1.5.16/17): all 35 mains covered, 18 distinct PBs, ≤4-ball inter-game overlap, split-pot prior (v1.5.23) | Per-game odds are fixed at 1-in-44 regardless of numbers — the structure raises P(≥1 prize per week) (~40% vs ~16% for the old top-10/top-5 hot pool) at identical EV. The distinct Powerballs do that; the split-pot prior is worth under 1% per win |
| Games per run | 18 | User buys 18 standard games per draw |
| Web framework | Vanilla JS + Chart.js CDN | No build step; Cloudflare Pages serves static files directly |
| Data storage | JSON files in repo | Simple, version-controlled, human-readable diffs |
| Branch strategy | Push directly to `main` | Solo project; no branching needed |
| Security headers | `web/_headers` file | Cloudflare Pages native approach — zero infrastructure, applied at edge |
| No inline styles in JS | CSS classes only | Keeps CSP clean (`style-src 'self'` with no `unsafe-inline`) |
| Oz Lotteries cart-fill clicks | `input[data-id="numberGrids_*_hiddenCheckbox"]` + `dispatch_event("click")` scoped to `gameRow.nth(i)` | Page has duplicate `id="N"` across main/PB grids (silent wrong-toggle on `label[for=N]`), input/sticky-nav occlude labels, and the picker animation briefly mounts two grids. See `automate_picks.py` script details. |
| Cart-fill picks source | Abort unless the newest entry is dated today AND `source: "cron"`; never generate locally | The seed is `<date>-<draw count>`, so a checkout behind on draws produces 18 different games under today's date. Regenerating on staleness fills the cart with numbers matching no email — and looks successful while doing it (2026-07-30). |
| Where the picks gate lives | Python (`automate_picks.py`), not the `.command` wrapper | The wrapper's sync is best-effort: an offline run whose picks are already correct must not be blocked. Only a check on the picks themselves is sound in every case. |

---

## Important Disclaimers

> Powerball is a game of pure chance. Each draw is independent and random.
> Past results have zero statistical influence on future draws.
> This tool is for entertainment only. Please gamble responsibly.
> For help with gambling: gamblinghelponline.org.au or call 1800 858 858.

---

## Notes for Claude Code

- Always read this file first before starting any task
- **Always update `VERSION`, `CLAUDE.md`, `README.md`, the `id="footer-version"` fallback in `web/index.html`, AND the `style.css?v=X.X.X` / `app.js?v=X.X.X` cache-bust query strings in `web/index.html` when making changes**
- **Always create and push a git tag on every version bump** — `git tag vX.X.X && git push origin vX.X.X` — the version in the commit message is NOT a tag
- **Always push directly to `main`** — no branches
- The `data/powerball_draws.json` file is the single source of truth — never overwrite, only append
- All scripts should be runnable standalone: `python scripts/scrape.py`
- Use `argparse` for CLI flags; `json.dumps(..., indent=2)` for all JSON writes
- Write clear `print()` statements so GitHub Actions logs are readable
- The web app needs an HTTP server to run locally (uses `fetch()` for JSON)
- **Never add inline `style="..."` attributes to JS-generated HTML** — use CSS classes to preserve the strict CSP
- **Scope mobile table-collapse rules to a table ID, not `.table-wrap`** — multiple tables (`#history-table`, `#scoreboard-table`) share the `.table-wrap` parent. A `@media` rule like `.table-wrap tbody tr { display: flex }` will silently leak across tables and beat lower-specificity defaults like `.scoreboard-detail { display: none }`. v1.7.19 fixed exactly this regression. When adding a new responsive table, use `#that-table tbody tr { ... }`.
- **Never fetch `style.css?v=X.X.X` / `app.js?v=X.X.X` to verify a deploy until `/VERSION` already reports the new version.** Cloudflare caches per exact URL including the query string, with `max-age` in the hours. Requesting the *new* versioned URL while the origin still serves the *old* build writes stale content into the edge cache under the new key — pinning the very URL `index.html` references to pre-deploy assets for the full TTL, and defeating the cache-bust entirely. This happened in v1.8.5: a verification curl fired ~20s after the push, and the site then served new HTML with old CSS (which looks *more* broken than not deploying at all, since new markup meets missing rules).
  **Correct order:** poll `/VERSION` until it flips → confirm the origin is current by fetching the asset with a *throwaway* query string (`style.css?zzz=<random>`, its own cache key, harmless to poison) → only then touch the real versioned URL. To recover from a poisoned key: purge that URL in the Cloudflare dashboard, or ship the next patch version so the URL changes.
- **After every visible fix, hard-refresh the live site** — Cloudflare Pages deploys in seconds, but iOS Safari aggressively caches `style.css` / `app.js` until next reload. The cache-bust query strings in `<link>` and `<script>` (bumped per release) are what makes returning users see the fix. If a user reports a fix isn't live, check the deployed `/VERSION` and the live CSS contents before re-debugging — it's usually their cache.
- **Keep the loading placeholders in step with the panels**: `.ball-standin` spans in `index.html` and the `min-height`s on `.chi-note:empty` / `#latest-draw-info` hold space until `app.js` fills them. They took mobile layout shift from 0.27 to 0.
- **If upgrading Chart.js**, recompute the SRI hash (see SRI maintenance rule above) and update `integrity` in `index.html`
- **Do not add a `?v=X.X.X` cache-bust to the favicon/icon links** — the CSS and JS query strings are managed by `bump_version.py` and enforced by `tests/test_version_consistency.py`; an icon stamp neither of them knows about would silently drift out of sync on the next release. Icons carry a 1-week `Cache-Control` in `web/_headers` instead. If an icon ever changes, rename the file or purge the Cloudflare cache.
- **Never put a `background-clip: text` gradient on an element that also contains emoji** — `-webkit-text-fill-color: transparent` suppresses a colour emoji's own bitmap, so the gradient shows through its silhouette and the emoji renders as a flat blob. This is what made the header 🎱 a plain orange circle until v1.8.5. Scope the effect to a span wrapping only the words (`.header-logo-text`), and keep decorative emoji in a sibling span marked `aria-hidden="true"`.
- **Icons are all generated from `web/favicon.svg`** — if you change the artwork, regenerate `favicon.ico` and `apple-touch-icon.png` from it rather than editing them separately, or the variants drift apart. The touch icon needs an opaque `#0f1117` background; iOS renders transparency as black.
- The `web/_headers` file controls all HTTP security headers — edit there, not in `index.html` meta tags (meta tags are a fallback only)
- **Workflow auto-commits must use `[skip actions]`, never `[skip ci]`** — Cloudflare Pages respects `[skip ci]` and will silently skip the deployment. `[skip actions]` prevents GitHub Actions re-runs without blocking Cloudflare Pages. Also, never mention `[skip ci]` anywhere in a commit message body, as Cloudflare Pages scans the full message.
- **Do not "simplify" the click strategy in `scripts/automate_picks.py`** — the `input[data-id="..."]` + `dispatch_event("click")` + per-row scoping is load-bearing (see Script Details for `automate_picks.py`). Reverting to `label[for=N].click()` silently breaks PB selection because the page has duplicate `id` attributes; reverting to `.click()` instead of `dispatch_event` re-introduces occlusion failures. Verify against the live page before changing any selector here.
- **Never let `automate_picks.py` generate picks** — it must fill the cart only with picks dated today and carrying `source: "cron"`, and abort otherwise (see "The picks gate" in Script Details). "Regenerate when the saved picks look stale" reads like a convenience and is actually a silent wrong-numbers bug: the seed is `<date>-<draw count>`, so a checkout one draw behind yields 18 entirely different games under the same date. This shipped and reached the cart on 2026-07-30.
- **When a git operation fails inside a user-facing script, do not `|| echo "continuing anyway"`** — verify the outcome (`HEAD` vs `origin/main`) rather than trusting an exit code, and make the downstream step prove its own inputs are right. A stale `.git/index.lock` silently froze this repo 5 commits back for 10 days because a failed pull was reported as a shrug.
- **For Playwright/DOM-integration bugs, inspect the live target before iterating** — v1.7.11-15 shipped five failed patches for the cart-fill because no one verified `pbsChecked` actually changed after a PB click. Use the Playwright MCP (`browser_navigate`, `browser_evaluate`) to read real state before forming a hypothesis.
- **Run `pytest -q` before every push** — the suite covers scraper parsing/numbering, scorer division mapping and dedupe, generator invariants, data validation, and version-stamp consistency
- **Use `python scripts/bump_version.py X.Y.Z` for version bumps** — it updates `web/VERSION`, both cache-bust query strings, the footer fallback, the README badge, and the CLAUDE.md version line atomically, and aborts if any stamp is missing. The changelog entry and git tag remain manual.
- **Both scheduled workflows have two triggers on purpose** (email v1.9.0, draws v1.10.0): the Cloudflare Worker is primary, GitHub's `schedule:` is the backup. Don't remove the backup because the Worker exists, and don't remove `email_guard.py` because duplicates "rarely happen": on any week GitHub's schedule does fire, it duplicates the Worker's run. Any new step added after the guard in `email-picks.yml` needs `if: steps.guard.outputs.send == 'true'`; `tests/test_email_guard.py` fails otherwise.
- **The send time lives in three places**: `SEND_HOUR_SYDNEY` in `cron-worker/src/lib.js`, the UTC hours in `cron-worker/wrangler.jsonc`, and the backup cron in `email-picks.yml`. The Worker tests fail if they disagree. Never go earlier than 11:07am Sydney: before that the UTC date is still Wednesday in AEDT, and the seed, scorer and cart-fill gate all key on the UTC date.
- **Writing the Worker is not deploying it.** v1.9.0 shipped the code but nobody ran `wrangler deploy`, so the 2026-12-10 email never went out. Confirm with `npx wrangler deployments list` in `cron-worker/`, and that `npx wrangler secret list` shows `GITHUB_TOKEN`.
- **Pushing to `main` does not deploy `cron-worker/`**: Cloudflare Pages only serves `web/`. After changing anything in `cron-worker/`, the user must run `npx wrangler deploy` from that folder. Say so whenever you change it.
- **`cron-worker/src/index.js` must export only the default handler.** The Workers runtime treats every named export of the main module as an entry point and refuses to start if one is a plain value (found in v1.9.0 with `export const REPO`; plain Node tests did not catch it). Put helpers and constants in `src/lib.js`, and smoke-test changes with `npx wrangler dev --test-scheduled`, not just `node --test`.
- **The Worker's GitHub token only ever lives in Cloudflare** (`npx wrangler secret put GITHUB_TOKEN`): fine-grained, this repo only, Actions read/write. `cron-worker/.dev.vars*` is gitignored; never write the token into a file in the repo.
