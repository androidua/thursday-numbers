# 🎱 Thursday Numbers

> **Every Thursday, smarter numbers.**

Statistical analysis of Australian Powerball historical draw data. Generates 18 EWMA-weighted, full-coverage game picks and emails them weekly via Brevo — all driven by a free GitHub Actions workflow.

🌐 **Live site:** [thursdaynumbers.com](https://thursdaynumbers.com) — hosted on Cloudflare Pages

**Current version: v1.10.2**

---

## What it does

| Feature | Detail |
|---|---|
| 📊 Web dashboard | Frequency charts, hot/cold numbers, recent trends, full draw history |
| 🎯 Number picker | 18 games per run — EWMA-weighted with full ball coverage (7 main + 1 Powerball each) |
| 🤖 Auto-update | GitHub Actions fetches the results early every Friday (Sydney time) and checks they reached the live site |
| 📧 Email delivery | HTML email via Brevo with all 18 games beautifully formatted |
| 📂 Data | Complete draw history since May 1996, auto-appended weekly; analysis uses current-format draws (2018–present) |

---

## How the number generation works

1. **EWMA scoring** — each ball's score is updated draw-by-draw using an Exponentially Weighted Moving Average (α=0.03, half-life ≈23 draws / 6 months). Recent appearances count more without arbitrarily discarding older history.
2. **Chi-squared test** — the dashboard shows whether observed frequencies significantly deviate from a fair uniform distribution. With ~415 draws the answer is typically "no" — hot/cold labels are entertainment, not prediction.
3. **Greedy portfolio coverage (games 1–5)** — all 35 main balls are sampled without replacement in EWMA-probability order and partitioned into 5 games of 7, guaranteeing every ball appears at least once in the weekly batch.
4. **Diverse fill (games 6–18)** — EWMA-weighted random sampling with pair-diversity rejection: no two games share more than 4 main balls, preventing redundant near-duplicate picks.
5. **Powerball spread** — all 18 Powerballs are pre-sampled without replacement, so each weekly batch covers 18 of the 20 possible Powerballs. That spread is what gives about a 40% chance of winning *something* in a given week, against about 34% for 18 fully random games (simulated). The main-ball coverage adds variety, not odds. Nothing here changes the fixed per-game odds (1 in 44).

> ⚠️ **Important disclaimer:** Powerball is a game of pure chance. Each draw is completely independent. Past frequencies have **zero** influence on future draws. This tool is for entertainment only. If gambling is causing you problems, contact [Gambling Help Online](https://www.gamblinghelponline.org.au) or call **1800 858 858**.

---

## Project structure

```
thursday-numbers/
├── scripts/
│   ├── scrape.py                     ← Fetch new draws from the web
│   ├── generate_picks.py             ← Generate 18 EWMA-weighted coverage games
│   ├── email_picks.py                ← Send picks via Brevo
│   ├── email_guard.py                ← Decides if an email run should send (one per Thursday)
│   ├── score_history.py              ← Score emailed picks vs actual draws → scoreboard.json
│   ├── automate_picks.py             ← Playwright cart-fill for ozlotteries.com
│   ├── check_data.py                 ← Data integrity + freshness validation
│   ├── check_live.py                 ← Confirms the live site shows the newest draw
│   ├── bump_version.py               ← Atomic version-stamp updater
│   └── run_all.py                    ← Full pipeline entry point
├── web/                              ← Served by Cloudflare Pages
│   ├── VERSION                       ← Current version number
│   ├── index.html                    ← Static site
│   ├── 404.html                      ← Page for unknown addresses
│   ├── app.js                        ← Vanilla JS analyser
│   ├── style.css                     ← Dark-themed styles
│   ├── _headers                      ← Cloudflare Pages HTTP security headers
│   ├── robots.txt                    ← Crawler policy
│   ├── sitemap.xml                   ← XML sitemap
│   ├── scoreboard.json               ← Public pick-performance record
│   ├── data/
│   │   └── powerball_draws.json      ← Draw data served to the web app
│   └── picks/
│       └── picks_history.json        ← Pick history log (scorer + cart-fill input)
├── .github/workflows/
│   ├── powerball-update.yml          ← GitHub Actions scrape (early Friday Sydney time)
│   ├── email-picks.yml               ← GitHub Actions email (Thursday 2pm Sydney time)
│   └── tests.yml                     ← CI: pytest + Worker tests on every push
├── cron-worker/                      ← Cloudflare Worker that starts both workflows on time (see its README)
├── tests/                            ← pytest suite
├── SETUP.md                          ← New-Mac setup and where each key lives
├── requirements-dev.txt
└── requirements.txt
```

---

## Running locally

```bash
git clone https://github.com/androidua/thursday-numbers.git
cd thursday-numbers

pip install -r requirements.txt

# Scrape any new draws
python scripts/scrape.py

# Generate picks (prints to console without saving)
python scripts/generate_picks.py --dry-run

# Full pipeline dry-run (no email sent, no files written)
python scripts/run_all.py --dry-run
```

The web app loads data via `fetch()`, so it needs HTTP — it won't work from `file://`. Use any simple server:

```bash
cd web
python -m http.server 8080
# Then open http://localhost:8080
```

---

## Setting up your own fork

### 1. Fork & clone

```bash
gh repo fork androidua/thursday-numbers --clone
cd thursday-numbers
```

### 2. Get a Brevo API key (free forever)

1. Sign up at [brevo.com](https://brevo.com) — free tier = 300 emails/day, no expiry
2. Top-right menu → your name → **SMTP & API → API Keys tab**
3. Click **"Generate a new API key"** → name it → Generate
4. Copy the key (shown once)
5. **Settings → Senders & IP Addresses → Senders → Add a new sender** — verify your sender email

### 3. Add GitHub Secrets

**Repo → Settings → Secrets and variables → Actions → New repository secret**

| Secret name | Value |
|---|---|
| `BREVO_API_KEY` | Your Brevo API key |
| `EMAIL_RECIPIENT` | Email address to receive picks |
| `EMAIL_SENDER` | Verified Brevo sender email |

### 4. Deploy with Cloudflare Pages

This project is designed for **Cloudflare Pages** (not GitHub Pages — no A records needed).

1. **Cloudflare Dashboard → Workers & Pages → Create → Pages → Connect to Git**
2. Select your forked `thursday-numbers` repo
3. Configure the build:
   - Framework preset: **None**
   - Build command: *(leave empty)*
   - Build output directory: `web`
4. Click **Save and Deploy**
5. Once deployed, go to **Custom domains → Add a domain** → enter your domain
6. Cloudflare automatically creates the DNS record — no manual A records required

Every push to `main` triggers an automatic Cloudflare Pages redeploy.

---

## Automation schedule

Two separate GitHub Actions workflows run on a schedule:

**`email-picks.yml`**: Thursday 2:07pm Sydney time, started two ways:
- **Primary:** a Cloudflare Worker ([`cron-worker/`](cron-worker/README.md)) asks GitHub to run the workflow at 2:07pm Sydney. Cloudflare's cron runs on time, and dispatched runs start within seconds.
- **Backup:** GitHub's own schedule (cron `7 14 * * 4` with `timezone: Australia/Sydney`). GitHub treats schedules as best-effort, so this is often hours late or skipped entirely.
- Whichever starts first sends. `scripts/email_guard.py` makes the other skip, and refuses to send outside Thursday. If the backup starts too late and nothing went out that Thursday, the run fails so GitHub emails you. To resend by hand: **Actions → Email Powerball Picks → Run workflow**, tick **force**.
- Generates 18 fresh picks (EWMA-weighted, full coverage) from current draw data
- Sends a formatted HTML email via Brevo
- Commits updated `web/picks/picks_history.json` (consumed by the scorer and the cart-fill script; not fetched by the web app)

**`powerball-update.yml`**: early Friday Sydney time, also started two ways:
- **Primary:** the same Worker, at Thursday 19:07 UTC (Friday 5:07am AEST / 6:07am AEDT)
- **Backup:** GitHub's own schedule, which often runs hours later and so doubles as a retry
- Scrapes any new draws published after Thursday evening's draw
- Commits updated `web/data/powerball_draws.json`; Cloudflare Pages auto-deploys on every push
- Fails (so GitHub emails you) if the draw is missing, or if it hasn't reached the live site within 5 minutes

---

## Data source

New draws come from [Lotterywest](https://www.lotterywest.wa.gov.au/games/powerball)'s official results CSV, with [australia.national-lottery.com](https://australia.national-lottery.com/powerball) as a per-draw fallback (and the source of the 1996–2018 backfill). Complete history from draw #1 (May 1996) through present; all 1,593 draws on file at v1.9.1 match Lotterywest's file exactly.

Three format eras are stored in the data:
- **1996–2013** — 5 main balls from 1–45
- **2013–2018** — 6 main balls from 1–40
- **2018–present** — 7 main balls from 1–35, Powerball from 1–20 (current format)

All frequency analysis, charts, hot/cold picks, and trends use **current-format draws only** to avoid cross-era statistical pollution.

---

## Security & SEO

### SEO

| Practice | Implementation |
|---|---|
| Primary meta tags | `<title>`, `<meta name="description">`, `<meta name="robots">` |
| Canonical URL | `<link rel="canonical" href="https://thursdaynumbers.com/">` |
| Open Graph | `og:type`, `og:title`, `og:description`, `og:url`, `og:site_name`, `og:locale` |
| Twitter / X Card | `twitter:card`, `twitter:title`, `twitter:description` |
| Schema.org JSON-LD | `WebApplication` structured data (name, URL, description, free offer) |
| Semantic HTML | Page title is an `<h1>`; logical heading hierarchy throughout |
| Sitemap | `web/sitemap.xml` — referenced in `robots.txt` |
| Crawler policy | `web/robots.txt` — `Allow: /` with sitemap pointer |

### Security

All HTTP security headers are applied at the Cloudflare edge via `web/_headers`:

| Header | Value / Purpose |
|---|---|
| `Content-Security-Policy` | `default-src 'none'`; allowlist-only for scripts, styles, images, and fetch — no `unsafe-inline` |
| `X-Frame-Options` | `DENY` — prevents clickjacking |
| `X-Content-Type-Options` | `nosniff` — prevents MIME-sniffing attacks |
| `Referrer-Policy` | `strict-origin-when-cross-origin` |
| `Permissions-Policy` | Disables camera, mic, geolocation, payment, USB, and fullscreen |
| `Strict-Transport-Security` | `max-age=31536000; includeSubDomains` — enforces HTTPS |

Additional hardening:
- **Subresource Integrity (SRI)** — Chart.js CDN locked to a SHA-384 hash; tampered files are rejected by the browser
- **`rel="noopener noreferrer"`** on all external links — prevents `window.opener` access and referrer leakage
- **No inline styles in JS** — all dynamic styles use CSS classes, enabling a strict `style-src 'self'` CSP with no `unsafe-inline`
- **Dependabot alerts** — GitHub reports known vulnerabilities in the Python and Node packages used here
- **No secrets in repo** — Brevo API key and email addresses are GitHub Secrets only; `web/` contains zero credentials

---

## Tech stack

| Layer | Choice | Reason |
|---|---|---|
| Hosting | Cloudflare Pages | Domain on Cloudflare; auto-deploys on push; no extra DNS setup |
| Frontend | Vanilla HTML/CSS/JS + Chart.js (CDN) | No build step — static files only |
| Scraping | Python + requests + BeautifulSoup | Simple, reliable |
| Email | Brevo REST API (via requests) | Free forever tier; no extra SDK needed |
| Automation | GitHub Actions, started on time by a Cloudflare Worker cron | Free, serverless; GitHub's own cron kept as a backup |
| Data | JSON files in repo | Simple, version-controlled |

---

## Changelog

### v1.10.2
- **Fix (missed email):** on 2026-12-24 Brevo's API timed out once (error 522) and that week's email failed, because `email_picks.py` only tried once. It now tries up to 5 times over about 4 minutes when Brevo is unreachable, busy or returns a server error. Problems a retry can't fix, such as a bad API key, still fail straight away.
- Every attempt carries the same `idempotencyKey`, so if a timed-out attempt did get through, Brevo refuses the repeat instead of sending a second email.
- A failed send no longer fills the log with Brevo's whole HTML error page.

### v1.10.1
- Removed the FAQ structured data from `index.html`. Its questions were never visible on the page, and Google asks for structured data to match what visitors see.
- Rewrote `SETUP.md`: it still described the first build (SendGrid, GitHub Pages, folders that no longer exist). It now covers a new Mac, the cart-fill shortcut, where each key lives, and running your own copy.
- Turned on GitHub's Dependabot alerts, so GitHub reports known security holes in the packages this project uses.

### v1.10.0
A reliability, accuracy and accessibility release, from a full audit on 2026-12-13.
- **Alerts (missed email):** no picks email went out on 2026-12-10. The Cloudflare Worker from v1.9.0 had never been deployed, and GitHub's backup started 15 hours late, skipped, and showed green. `email_guard.py` now fails the run when the backup is too late and that Thursday had no email, so GitHub emails you. An email sent by the backup also says so near the top, because that means the Worker didn't run.
- **On-time draw update:** the Worker now starts `powerball-update.yml` too, at Thursday 19:07 UTC. GitHub's schedule (15 hours late on 4 and 11 December) stays as the backup and retry.
- **Alerts (failed deploy):** new `scripts/check_live.py` ends the draw update by checking that the live site shows the newest draw. Cloudflare Pages doesn't report failed deploys.
- The draw update no longer commits a new sitemap date and scoreboard timestamp in weeks with no new draw.
- **Fix (dashboard):** "Hottest Main Ball" showed the lowest-numbered ball in the top ten (3, drawn 96 times) instead of the most-drawn one (9, drawn 105 times).
- **Fix (statistics):** the fairness test didn't allow for 7 different balls being drawn at once, so its p-value was too high (0.955 instead of 0.837). The conclusion is the same: the draws look fair. The picks are unaffected.
- **Corrected claims:** avoiding popular numbers is worth under 1% per win, not 10–30%. The ~40% weekly chance of any prize comes from the 18 different Powerballs, not the main-ball coverage.
- **Analytics:** the security policy now allows Cloudflare Web Analytics, which it had been blocking, so visits are counted. Dropped the obsolete `interest-cohort` header.
- **Accessibility:** scoreboard weeks open from the keyboard, tabs follow the standard pattern (arrow keys, announced state), charts have text equivalents, the History dropdown is labelled, faint text is readable, links in text are underlined, and the page has one `<h1>`.
- **Loading:** panels keep their space while data loads, so the page no longer jumps (layout shift on mobile 0.27 → 0). If the charts or data can't load, the page says so plainly.
- Unknown addresses now return a real 404 page instead of the homepage.

### v1.9.2
- Site footer links to the maker's personal site, [dmytrobondarenko.dev](https://dmytrobondarenko.dev/).

### v1.9.1
- **Fix (draws stopped updating):** the weekly scrape failed on 2026-12-04 and 2026-12-11, so draws #1594 (3 Dec) and #1595 (10 Dec) never arrived and `check_data.py --strict` turned the workflow red. australia.national-lottery.com stopped accepting connections from GitHub Actions runners: every attempt was a 15s connect timeout, while the same URL answered in under a second from home. Retrying can't fix a block.
- **Fix:** `scrape.py` now reads [Lotterywest](https://www.lotterywest.wa.gov.au/games/powerball)'s official Powerball results CSV first (`api.lotterywest.wa.gov.au/api/v1/games/5132/results-csv`, one request per run). It lists every draw since #1 with official draw numbers. Before switching, all 1,593 draws on file were compared with it, across all three format eras: draw number, date, mains and PB matched with zero differences. The two missing draws also matched australia.national-lottery.com.
- **Integrity:** each draw taken from Lotterywest must carry the draw number the scraper would assign. If they disagree, a draw is missing or extra, and the run stops without saving rather than misnumbering everything after it. The CSV is ignored if a column we rely on is renamed. australia.national-lottery.com remains a per-date fallback for any draw Lotterywest doesn't have yet. The stop-at-first-failure rule is unchanged.
- Tests: 9 new cases in `tests/test_scrape.py` (CSV parsing from real rows, invalid and old-era rows, format change, source fallback, draw-number mismatch).
- Site footer credits Lotterywest alongside australia.national-lottery.com.

### v1.9.0
- **Feature (on-time email):** a Cloudflare Worker (`cron-worker/`) now starts the picks email at 2:07pm Sydney every Thursday by calling GitHub's `workflow_dispatch` API. Moving the GitHub schedule off midnight UTC in v1.8.8 didn't help: on 2026-12-03, its first Thursday, GitHub hadn't started the run by 4:24pm and it had to be triggered by hand, as on 2026-11-26. Cloudflare Cron Triggers run on time, and dispatched runs start within seconds.
- The Worker's crons are UTC-only, so it wakes at 03:07 and 04:07 UTC and acts only on whichever is 2pm in Sydney. Daylight saving needs no changes. A Node test walks every Thursday to 2030 to prove exactly one slot fires, and checks the Worker and the GitHub backup schedule aim at the same time. The Worker has no public URL; its only secret is a fine-grained GitHub token limited to Actions on this repo. Setup steps: `cron-worker/README.md`.
- **Feature (no duplicate emails):** GitHub's schedule stays as a backup, so two runs can start on the same Thursday. New `scripts/email_guard.py` runs first and makes a run skip when a `source: "cron"` entry from today is already in `picks_history.json` (it's only committed after Brevo accepts the email), or when it isn't Thursday in both Sydney and UTC (the picks are keyed to the UTC date). Manual runs get a **force** tickbox to override. Every later step obeys the guard, and checkout now reads the newest `main` so a queued second run sees the first run's commit. `tests/test_email_guard.py` pins the rules and the workflow wiring.
- CI: `tests.yml` also runs the Worker's tests (`node --test`, no dependencies needed).

### v1.8.8
- **Schedule:** the picks email now goes out at **Thursday 2pm Sydney time** all year, instead of 00:00 UTC (10am AEST / 11am AEDT). `email-picks.yml` uses GitHub's `timezone:` schedule key (`cron: '7 14 * * 4'`, `timezone: "Australia/Sydney"`), so the daylight-saving switch is handled for us.
- **Why:** midnight UTC is GitHub Actions' busiest scheduling slot. Runs there drifted from ~3h late in October to ~5.5h late by November, and on 2026-11-26 the run hadn't started 5h50m in, so it had to be triggered by hand. The new slot is minute 7, off the top of the hour, where GitHub's delays are worst.
- The UTC date of the run is still Thursday in both AEST and AEDT, so the picks seed (`<date>-<draw count>`) and `automate_picks.py`'s "dated today" gate are unchanged. Updated the schedule comments in `generate_picks.py`, `score_history.py`, `automate_picks.py`, and the Scoreboard blurb on the site.

### v1.8.7
- **Fix (cart filled while logged out):** `automate_picks.py` sometimes printed "Logged in.", filled all 18 games, then hit a second login prompt at checkout. Its login check waited for the email field to disappear, but Oz Lotteries renders the email step and the password step as separate components, so that field is already gone before Login is clicked. The check passed instantly, and the `page.goto` to `/powerball` that followed raced the in-flight `POST /login`. When the API was slower than the ~250ms gap, the navigation aborted it and the games went into a guest cart (`anonymous_cart_token`), which only showed up at checkout.
- **Fix:** login is now confirmed positively by the header's account button (`[data-id="mainNavigation_userNavIcon"][aria-labelledby="accountLabel"]`, rendered only when the site's store has `customer.isAuthenticated`). It is checked again on `/powerball` before any game is filled. If either check fails, the script fills nothing and stops with the likely causes (credentials, a 2FA prompt, a slow site), leaving the browser open so you can see what the site said. Previously a wrong password also printed "Logged in.".
- Tests: 5 new cases in `tests/test_automate_picks.py` use a fake page in which the email field is gone but no session exists. On the old code that run exits 0 after filling all 18 games.

### v1.8.6
- Fix (deploy hygiene): ships the v1.8.5 header fix for real. The v1.8.5 deploy served correct HTML with **stale CSS** — a verification request for `style.css?v=1.8.5` fired ~20s after the push, while the origin was still on the previous build, which wrote pre-deploy CSS into Cloudflare's edge cache under the new key with a 4-hour TTL. The result looked worse than no deploy: new markup (`.header-logo-emoji` / `.header-logo-text` spans) with none of the rules that style it. Bumping the version mints a fresh cache key and resolves it.
- Docs: recorded the rule in CLAUDE.md — never fetch a versioned asset URL to verify a deploy until `/VERSION` already reports the new version. Verify the origin with a throwaway query string (`?zzz=<random>`, its own disposable cache key) first. Recovery from a poisoned key is a dashboard purge or the next patch release.

### v1.8.5
- Fix: the 🎱 in the header logo rendered as a flat orange circle instead of a pool ball. `.header-logo` carried the gradient text effect (`-webkit-background-clip: text` + `-webkit-text-fill-color: transparent`), which applies to *every* glyph in the element — including colour emoji, whose own bitmap gets suppressed so the gradient shows through the silhouette. The gradient now lives on a `.header-logo-text` span wrapping only the words; the emoji sits in its own span and renders natively. The emoji span is `aria-hidden="true"`, since it is decorative and was previously read out as part of the page's `<h1>`.

### v1.8.4
- Feature: real favicon replacing the inline data-URI 🎱 emoji. `web/favicon.svg` (the former `option1.svg` — indigo ball, purple→pink orbit arc, amber accent, matching the header gradient) plus `favicon.ico` (16/32/48) and `apple-touch-icon.png` (180×180), both rasterised from the same SVG so every variant is identical artwork. The touch icon is composited on an opaque `#0f1117` (`--bg`) because iOS renders transparency as black on the home screen.
- Security: dropped `data:` from the `img-src` CSP directive in `web/_headers`. The emoji favicon was its only consumer — the site loads no other images (no `<img>` tags, no CSS `url()`, no JS-created images, and Chart.js draws to `<canvas>`, which `img-src` does not govern). Verified by loading the page under the exact production policy: `/favicon.svg` fetched 200 with zero CSP violations.
- Note: icons are deliberately **not** cache-busted with a `?v=` query string like `style.css`/`app.js`. Those two are bumped by `bump_version.py` and enforced by `test_version_consistency.py`; a third stamp neither knows about would silently drift. Icons get a 1-week `Cache-Control` instead — rename or purge the edge cache if one ever changes.

### v1.8.3
- Chore: repo hygiene only — **no site or script changes**. Removed two stale Playwright debug screenshots (`login_debug.png`, `powerball_debug.png`, left over from the v1.7.x cart-fill work) and a stray `.DS_Store`. Gitignored three sets of files that are kept on disk but deliberately untracked: `docs/superpowers/` (implementation plans and specs for already-shipped work — not published to the public repo), `doc/banner/` (5 unused banner candidates), and `web/option*.svg` (3 unused logo/favicon candidates — `web/` is the Cloudflare Pages deploy root, so tracking them would publish dead assets). `git status` is now clean.

### v1.8.2
- **Fix (wrong numbers in the cart):** `automate_picks.py` regenerated picks locally whenever the saved set looked ≥6 days old. Because `generate_picks.py` seeds on `<date>-<draw count>`, a checkout behind on draws produced a different seed and therefore 18 entirely different games — so the cart got filled with numbers that appeared in no email. Observed 2026-07-30: a stale `.git/index.lock` from 10 days earlier had blocked every `git pull`, freezing the checkout 5 commits / 2 draws back; the script regenerated off 430 draws instead of 432 and every game differed from the emailed set.
- **Fix:** the local-regeneration path is gone. `automate_picks.py` is now a pure consumer — it fills the cart only with picks dated today *and* carrying `source: "cron"` (proof they came from the GitHub Actions run that sent the email). Anything else aborts with a diagnosis (what is on disk, how many commits behind `origin/main`, the exact commands to fix it) and fills nothing. `--allow-stale` is the single explicit opt-out.
- **Fix:** `Fill Powerball Numbers.command` clears a provably-orphaned `.git/index.lock` (unowned per `lsof` *and* older than 60s, so a live git is never disturbed), sets aside local `picks_history.json` edits that would block the merge, and reports sync state instead of swallowing a failed pull. Sync is deliberately best-effort and non-fatal — the authoritative check is the picks gate downstream, which a network hiccup cannot weaken.
- **Fix:** closing the browser mid-fill now prints one clear line instead of a 40-line `TargetClosedError` traceback; genuine Playwright failures still raise with a full traceback.
- Feature: the run header prints `Analysis : N draws (range)` — the same line as the picks email header, so the two can be compared at a glance.
- Tests: `tests/test_automate_picks.py` (11 cases) covers the gate, including a regression test built from the exact 2026-07-30 incident entry and one asserting no code path can shell out to `generate_picks.py`.

### v1.8.1
- Docs: corrected pick-generator description drift — CLAUDE.md (automation summary, project tree, script list, Script Details output example, Key Technical Decisions) and README one-liners still described the pre-v1.5.16 generator ("top-10 hot mains + top-5 hot PBs" / "hot-number games"). Replaced with the actual algorithm shipped in v1.5.16/17: EWMA scoring (α=0.03, ≈23-draw half-life), two-phase full-coverage generation, ≤4-ball pair diversity, 18 distinct Powerballs per batch, split-pot prior (v1.5.23), chi-squared uniformity reporting. Also fixed the README claim that `picks_history.json` powers the History tab (it is consumed by the scorer and cart-fill script, not fetched by the web app).
- No code changes. Backed by a 1M-week Monte Carlo audit of the production generator (P(≥1 prize/week) ≈ 40% now vs ≈16% pre-rewrite; per-game odds strategy-invariant at 1-in-44) and an independent re-score of all 17 scoreboard weeks (0 mismatches).

### v1.8.0
- Fix: `scrape.py` now stops at the first failed Thursday instead of continuing — continuing assigned later draws the failed draw's number and permanently orphaned the failed date. Data file numbering can no longer silently corrupt.
- Feature: `scripts/check_data.py` validates draw-file integrity (contiguous numbering, ascending dates, valid ranges) and freshness; `powerball-update.yml` runs it with `--strict` AFTER the data commit, so a broken scrape turns the workflow red (GitHub emails on failure) without blocking data.
- Feature: pytest suite (`tests/`) covering scraper parsing/numbering, scorer division mapping and double-count guard, generator invariants (coverage, diversity, uniqueness), data validation, and version-stamp consistency; new `tests.yml` CI workflow runs it on every human push.
- Feature: picks entries now record `source: "cron" | "local"`; `score_history.py` uses it (with a weekday fallback for legacy entries) plus a same-draw dedupe guard, eliminating the scoreboard double-count risk from local Thursday runs.
- Feature: Scoreboard shows the pure-chance baseline (~1-in-44 per game) next to actual prize wins.
- Feature: `scripts/bump_version.py` updates all six version stamps atomically; a consistency test fails the suite if any stamp drifts.
- Fix: strategy explainer copy updated to match the actual algorithms (EWMA half-life, adaptive sum bounds, consecutive-pair constraint; removed the false "avoids popular combinations" claim on True Random); scoreboard fetch-error placeholder colSpan corrected; stale "GitHub Pages" error message replaced.
- Chore: removed stale tracked root-level `powerball_draws.json`, `picks/`, and `VERSION` (frozen since v1.5.x); `requests` bumped past CVE-2024-35195/CVE-2024-47081; `git pull --rebase` before push in both workflows; docs truth pass on CLAUDE.md/README (removed volatile stats, fixed run_all/email-subject/tab-list/fetch-list drift).

### v1.7.26 — 2026-07-02
- Fix: `scripts/automate_picks.py` no longer uses `page.wait_for_load_state("networkidle")`. The Oz Lotteries Powerball page runs continuous background requests (live jackpot poll, analytics), so it never reaches a 500ms network-idle window and Playwright timed out at 30s while "Navigating to Powerball...". Replaced all three `networkidle` waits (login page ×2, Powerball page) with `domcontentloaded` plus condition-based `wait_for(state="visible")` on the elements the script actually interacts with (password field, manual-pick label). `networkidle` is discouraged by Playwright for exactly this reason. Script-only change; no site/asset behaviour changes.

### v1.7.25 — 2026-05-30
- Docs: removed the stale `X-XSS-Protection` row from the README and CLAUDE.md security tables — the header was retired in v1.5.4 and is absent from `web/_headers` and the live response, so listing it as an applied header was inaccurate (and the legacy filter is deprecated; a strict CSP is the correct replacement). No site or asset behaviour changes.

### v1.7.24 — 2026-05-30
- Reliability: `app.js` — charts now wait for the async Chart.js library before rendering (`ensureChart` guard on the Frequency, Trends, and Scoreboard charts). Previously a fast tab-click on a slow connection could call `new Chart()` before the CDN script finished loading, throwing and leaving the chart blank until a full page reload. No behaviour change when Chart.js is already loaded.
- Security/CSP: `<noscript>` fallback no longer relies on inline `<style>` / `style=` attributes (which the strict `style-src 'self'` CSP silently blocked) — switched to a `.no-js` class pattern styled from `style.css`, so the JS-disabled message renders correctly with no CSP violation and no flash for JS-enabled users.
- Chore: pinned `playwright==1.59.0` and `python-dotenv==1.2.2` in `requirements.txt` (previously unpinned).

### v1.7.23 — 2026-05-30
- Fix: ball 13 was being penalised by the split-pot prior — swept into the 1–31 date-cluster down-weight (0.90) — even though both the web app and the email pipeline carry a comment stating it should stay at 1.00. Players avoid 13 (unlucky-number superstition), so it is an *underpicked* number the strategy should keep in play, not steer away from. Exempted 13 back to weight 1.00 in `web/app.js` and `scripts/generate_picks.py`, so the code now matches its documented intent across the Hot and Balanced strategies and the seeded weekly email picks.

### v1.7.22 — 2026-05-30
- Number Picker: replaced `Math.random()` with a `crypto.getRandomValues`-based `secureRandom()` across all sampling (hot/cold/mixed/random strategies + Powerball selection). This makes the existing "cryptographically-uniform" comment accurate and upgrades every strategy to a true CSPRNG. No change to win odds — purely a randomness-quality and honesty fix.
- Number Picker: Balanced Draw now applies the split-pot avoidance prior (`POPULARITY_PENALTY_MAIN`) to its main-ball pool, so it also steers away from the numbers humans over-pick (calendar dates, lucky 7/11) while keeping its sum / odds / lows / consecutive shape constraints. Previously only the Hot strategy benefited from this higher-expected-payout prior. The seeded email pipeline (`generate_picks.py`) is intentionally left unchanged — it already applies the prior and must stay deterministic for reproducible weekly picks.

### v1.7.21
- Number Picker: added PowerHit mode — generates 7 main numbers only; Powerball omitted for Oz Lotteries PowerHit entries.

### v1.7.20 — 2026-05-18
- Chore: Added cache-bust query strings to `<link href="style.css?v=X.X.X">` and `<script src="app.js?v=X.X.X">` in `index.html`. Without this, Cloudflare Pages deploys correctly but iOS Safari keeps serving the old CSS/JS from local cache — users reported the v1.7.19 scoreboard fix as "still broken" while the bytes on the wire were already correct. Bumping the query string per release forces a clean fetch. Documented as a mandatory version-bump step in CLAUDE.md and MEMORY.md so this never recurs.
- Docs: Captured two project-specific lessons in CLAUDE.md — (a) scope mobile table-collapse rules to a table ID, never `.table-wrap`, to prevent specificity collisions between sibling tables; (b) check `/VERSION` and live CSS before re-debugging a user-reported regression, since 9/10 of "still broken" reports on this site are stale-cache.

### v1.7.19 — 2026-05-16
- Fix: Scoreboard detail rows were expanded by default on phones (≤600px). Root cause was a CSS specificity collision — the History tab's mobile row-collapse rule `.table-wrap tbody tr { display: flex; ... }` (specificity 0,0,1,2) was overriding `.scoreboard-detail { display: none; }` (0,0,1,0), because both tables share the `.table-wrap` wrapper. Scoped the History mobile block to `#history-table` so its rules no longer leak into the Scoreboard. Wider mobile audit of the other five tabs found no further issues — charts are responsive, the Picker grid reflows 3→2→1 col cleanly, and the nav strip already has an edge-fade hint at ≤700px.

### v1.7.18 — 2026-05-16
- Fix: `wait_for_url` after Add to cart was set up after the click, so it missed the navigation event and timed out — the resulting crash closed the browser context and erased the just-filled cart. Replaced with `wait_for_load_state("domcontentloaded")` + a brief settle; the script no longer enforces a specific destination URL (oz lotteries may route through `/cart`, `/cart/checkout`, or a transitional page) and prints whatever URL we ended up at. Removed the now-unused `CART_URL` constant.

### v1.7.17 — 2026-05-16
- Fix: strict-mode violation on game 3+ in `automate_picks.py` — during the page's picker slide animation the previous game's picker briefly stays mounted while the new one renders, so `input[id="N"]` matched two elements. Scoped all selectors to the current game's `nth(game_index)` row via `game_row.locator(...)`.

### v1.7.16 — 2026-05-16
- Fix: Powerball number entry on ozlotteries.com — three compounded defects identified by live DOM inspection:
  1. **PB selection silently toggled the wrong checkbox** since the feature was first written. The page emits two `<input id="N">` per `N ∈ 1..20` (main grid + PB grid); HTML for/id resolution hits the first match, so `label[data-id="numberGrids_powerball_numberItem"][for="N"]` always toggled the MAIN grid's input.
  2. Hidden `<input>` (opacity:0, absolute, same rect as the label) intercepts pointer events, tripping Playwright's actionability check on `label.click()`.
  3. Sticky `lotterySubNavigation` covers the top ~114px of viewport, blocking scrolled-into-view labels.
- Switched to `input[data-id="numberGrids_<type>_hiddenCheckbox"][id="N"]` selectors with `dispatch_event("click")`, which targets the correct grid and fires a real DOM click that React's onChange picks up while bypassing actionability checks.
- Removed now-redundant `cellsContainer.click()` accordion call — the page auto-advances after the 8th selection (PB). Added a condition-based wait for the next game's picker to render before the loop continues; skipped for the last game.

### v1.7.15 — 2026-05-16
- Fix: game 1 timeout caused by "Play favourite numbers" tooltip overlaying the number picker — Playwright's occlusion check blocked all label clicks until the tooltip cleared; now explicitly clicks the tooltip X button before the fill loop (Escape was unreliable); `[data-id="tooltipInfo_root"] button[type="button"]` with 3s timeout, no-op if tooltip absent

### v1.7.14 — 2026-05-16
- Fix: game 1 picker timeout — remove `is_visible()` guard + explicit `wait_for` in `select_numbers_for_game`; for game 0 skip accordion click entirely (picker pre-opened on page load); for games 2–18 click `gameNumberSelect_gameRowCellsContainer` header instead of full row; rely on Playwright click() actionability auto-wait throughout

### v1.7.13 — 2026-05-16
- Fix: replace 800ms fixed wait after game-count select with condition-based wait (`nth(17).wait_for(visible)`) — fixes game 1 and 2 picker timeouts caused by React re-render not finishing in time; replace fragile `[class*="NumberPickerWrapper"]` selector with stable `label[data-id="numberGrids_numbers_numberItem"]` wait; handle game 0 accordion defensively

### v1.7.12 — 2026-05-16
- Fix: switch number clicks from JS `element.click()` to Playwright `locator.click()` — JS synthetic click only fires the `click` event and misses React's `onPointerDown`/`onMouseDown` handlers; Playwright fires the full native mouse event sequence (pointerdown, mousedown, mouseup, click); also fix Add to Cart selector to `[data-id="addToCart_button"]` to avoid strict-mode ambiguity with a second button on the page

### v1.7.11 — 2026-05-16
- Fix: PB grid uses a different `data-id` from main-ball grid (35 main labels confirmed, PB labels have a different attribute); `click_pb()` now tries `data-id="numberGrids_powerball_numberItem"` first, then falls back to text-matching across all non-main labels and reports the actual `data-id` found; `click_main()` split into separate function for clarity

### v1.7.10 — 2026-05-16
- Fix: Oz Lotteries lazy-renders pickers — only the open game's `NumberPickerWrapper` is mounted (always exactly 1, not 18); `wait_for_function` now checks `!!querySelector(...)` (1 picker) not `length >= 18`; game row accordion is explicitly clicked for games 2-18 before filling; `querySelector` replaces index-based `pickers[N]` lookup; PB "ok:1" warning added to detect single-label edge case

### v1.7.9 — 2026-05-15
- Fix: number-filling rewritten to use game-index-scoped DOM targeting instead of offsetHeight visibility check; `offsetHeight > 0` is unreliable when the site uses `overflow:hidden` collapse (all 18 pickers appear open); direct `picker[N].querySelector(label)` bypasses accordion state entirely; JS `element.click()` still fires React events on hidden elements via event delegation; added per-click success/failure return and first-game diagnostic showing picker count and open count

### v1.7.8 — 2026-05-15
- Fix: number-filling rewritten to use JS-based clicking scoped to the currently open picker (offsetHeight > 0), bypassing React remount timing and multi-picker DOM ambiguity; games auto-advance so accordion management removed entirely; tooltip dismissed with Escape before filling

### v1.7.7 — 2026-05-14
- Fix: password step now uses `input[type="password"]` selector instead of `#loginRegisterEmail_password` — avoids React remount timing issue where the ID-based locator fails during component re-render after email submit; final login button corrected to data-id selector

### v1.7.6 — 2026-05-14
- Fix: login now waits for `networkidle` after email submit before looking for the password field — gives Oz Lotteries' email-check API call time to complete and the password step to render

### v1.7.5 — 2026-05-14
- Fix: `Fill Powerball Numbers.command` now runs `git pull origin main` on every launch — no more manual pulls needed after fixes

### v1.7.4 — 2026-05-14
- Fix: login "Continue" button now targeted by `data-id="loginRegisterEmail_submit"` instead of role+name — eliminates strict mode violation caused by "Continue with Apple" button also matching the role/name selector

### v1.7.3 — 2026-05-14
- Fix: `automate_picks.py` now auto-generates fresh picks if the latest entry is 6+ days old, so the script always enters this week's numbers regardless of whether the GitHub Actions workflow has already run
- Fix: login flow — final submit button after password step corrected to "Continue" (matching Oz Lotteries two-step login UI)

### v1.7.2 — 2026-05-14
- Fix: Oz Lotteries login updated for two-step ("email-first") flow — email is now submitted first, then the script waits for the password field to become visible before filling it and clicking "Log in"

### v1.7.1 — 2026-05-14
- Fix: Added `Cache-Control: no-cache` for `index.html` in `web/_headers` — browsers now always revalidate the HTML before serving from cache, so new deployments surface immediately without requiring a hard refresh. Reduced `stale-while-revalidate` on `app.js`/`style.css` from 24h to 1h to limit stale JS exposure after deployments

### v1.7.0 — 2026-05-14
- Feature: **Oz Lotteries Powerball automation** — new `scripts/automate_picks.py` reads the latest 18 picks from `picks_history.json`, opens Chrome via Playwright, logs in to ozlotteries.com, switches to "Pick your numbers" mode, selects 18 games, fills every ball for all 18 games, and stops at the cart for manual payment. `Fill Powerball Numbers.command` at the project root is a double-clickable macOS launcher. `.env.example` added as credential template. Local one-time setup: `pip install playwright python-dotenv && playwright install chromium`

### v1.6.2 — 2026-05-14
- Copy: Scoreboard page reframed from personal ("your picks") to public-facing — panel now describes the site's automated Thursday workflow emailing 18 picks to its creator, with the scoreboard as the public track record. Removed all "your/you" language. Stat label renamed to "Prize Wins"; column header to "Best Result"; division chart and weekly breakdown subtitles updated to match

### v1.6.1 — 2026-05-14
- Scoreboard reframed as personal — "Your Personal Scoreboard" with copy clarifying these are the 18 games delivered to the user's Thursday email, scored against the actual draw. Stat labels updated: Emails Tracked / Games Played / Your Prize Hits / Best Result. Footnote: "Auto-updates every Friday morning AEST after the draw is announced"
- Scoreboard rows are now expandable — clicking a week reveals all 18 emailed picks for that draw, with main balls rendered green when they matched the actual winning numbers and the PB ringed in green when it matched
- Scoreboard now filters to Thursday-cron email runs only — the 8 dev/test entries from 2026-03-15 (Sunday) that were written while the v1.5.5 commit-after-email fix was being developed are no longer scored. `scripts/score_history.py` adds an `is_email_run()` helper using day-of-week, and surfaces the excluded count via a new `skipped_non_email` field on the scoreboard payload. Real emailed weeks tracked: 8 (since 2026-03-19)
- `scoreboard.json` now embeds each game's emailed picks (`main` + `powerball`) alongside the match summary, so the UI can render the actual numbers without a second fetch of `picks_history.json`
- Verified: all four recent emails (2026-04-16, 2026-04-23, 2026-04-30, 2026-05-07) match `picks_history.json` byte-for-byte — picks emailed = picks stored = picks scored

### v1.6.0 — 2026-05-13
- Feature: **Scoreboard tab** — new `scripts/score_history.py` joins `picks_history.json` against `powerball_draws.json`, maps each game to its Australian Powerball division (Div 1–9), and produces `web/scoreboard.json`. New "🏆 Scoreboard" tab on the site shows weeks scored, total games, any-prize count and rate, best division ever hit, a division-hits bar chart, and a per-week breakdown table. Auto-refreshes via `powerball-update.yml` every Thursday evening AEST after the scrape. Backfills all existing 16 weeks (288 games) on first run. Picks-vs-draw matching uses the earliest draw with `date >= generated_at[:10]` (handles same-day Thursday match and degrades gracefully); entries generated after the most recent recorded draw are flagged "pending"
- Feature: **Seeded determinism** in `scripts/generate_picks.py` — seed derived from `YYYY-MM-DD-<len(draws)>` so the same UTC date + same dataset produces byte-identical picks. Lets the user reproduce the emailed batch locally from the public data with no hidden state. Seed value included in `picks_history.json` for transparency. Web app deliberately remains non-deterministic (the site is for experimentation)
- Improvement: **Web app coverage parity** — `generateGamesLocal()` in `web/app.js` now matches the Python script's two-phase generator for `hot` and `mixed` modes at 18 games. Phase 1 (games 1–5) guarantees every main ball 1–35 appears at least once; Phase 2 (games 6–18) enforces pair-diversity (no two games share more than 4 main balls). `cold` and `random` strategies unchanged (coverage doesn't apply by design)
- Workflow: `powerball-update.yml` now runs `score_history.py` after the scrape and commits `web/scoreboard.json` alongside the draws JSON
- Headers: `web/_headers` — added short-cache + SWR rule for `/scoreboard.json` matching the existing pattern for data/picks JSON

### v1.5.23 — 2026-04-17
- Statistical: add split-pot avoidance prior to EWMA scoring. Multiplicatively down-weights numbers 1–31 (dates) by 0.90 and "lucky" 7/11 by 0.85. Does not change win probability — Powerball is random — but raises expected payout ~10–30% per win by reducing pot-split dilution *(corrected in v1.10.0: the real effect is under 1%)*. 13 and 32–35 unchanged (underpicked in practice). Applied in `scripts/generate_picks.py` (`compute_ewma_scores`) and `web/app.js` (`computeEwmaWeights`), so both the Thursday email and the "Hot Numbers" / "Balanced Draw" picker strategies inherit the bias. "Cold" and "True Random" strategies unaffected. Dashboard hot-ball display uses raw counts and remains an honest record of observed history.

### v1.5.22 — 2026-04-17
- Performance: add explicit `Cache-Control` rules in `_headers` (short + SWR for JSON data, long for static assets) — fewer revalidation round-trips
- Performance: `preconnect` + `dns-prefetch` to jsdelivr CDN — ~100–200ms faster first chart render on cold networks
- Performance: convert `og-image.png` (109KB) → `og-image.webp` (24KB) — 77% size reduction; PNG preserved on disk as fallback
- Security: add `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Resource-Policy: same-origin` headers (defence-in-depth)
- Reliability: `app.js` — add `fetchWithRetry()` (2 attempts, 500ms backoff) around draws and VERSION fetches; matches the retry discipline already present in `scrape.py`
- Reliability: `app.js` — add global error handlers (`error` + `unhandledrejection`) so uncaught exceptions surface to console instead of failing silently
- Reliability: `scrape.py` — reject out-of-range or duplicate balls before append (main 1–35, PB 1–20) — data-integrity safety net for the append-only draws file
- Reliability: both workflows — add `timeout-minutes: 10`, shared `concurrency` group (`cancel-in-progress: false`), and `set -euo pipefail` on all multi-line shell steps — prevents hung runners and silent cascading failures
- Reliability: workflow commit steps now use explicit `if/else` around the no-staged-changes branch so intent is auditable in logs

### v1.5.21 — 2026-04-09
- powerball-update.yml: auto-update sitemap.xml lastmod on every successful data scrape
- index.html: add FAQPage schema.org JSON-LD (5 Q&As) for Google rich results eligibility

### v1.5.20 — 2026-04-09
- app.js: replace all innerHTML on JSON-sourced data with safe DOM construction (textContent); add JSON structure validation after fetch
- scrape.py: add 3-attempt exponential backoff retry (2s/4s/8s) on network errors

### v1.5.19 — 2026-04-09
- CSP: add explicit `object-src 'none'`; HSTS: add `preload` directive
- generate_picks.py + scrape.py: guard against empty data file with early exit and clear error message
- Chart.js script tag: add `async` to remove render-blocking on initial page load

### v1.5.18 — 2026-04-09
- Security/reliability hardening: pin scipy upper bound (<2.0), fix latent HTTPError variable scope bug in email_picks.py, add theme-color meta tag, noscript fallback, aria-label on history search input, update sitemap lastmod

### v1.5.17 — 2026-04-02
- Add Powerball diversity: pre-sample 18 distinct PBs without replacement (EWMA-weighted) across all 18 games, covering 90% of the PB pool every week vs old formula's fixed 5 PBs (25% coverage)

### v1.5.16 — 2026-04-02
- Upgrade statistical formula: replace raw frequency counting with EWMA scoring (α=0.03, half-life ≈23 draws/6 months) in both `generate_picks.py` and `app.js`
- Upgrade game generation: two-phase greedy portfolio coverage — games 1–5 guarantee all 35 main balls appear in every weekly batch; games 6–18 use EWMA-weighted sampling with pair-diversity rejection
- Add chi-squared goodness-of-fit test: dashboard now shows whether ball frequency distribution significantly deviates from uniform (p-value displayed inline)
- Improve mixed-mode picker: sum bounds now use data-adaptive empirical 5th/95th percentiles instead of hardcoded constants; add consecutive-pair constraint (covers 98.1% of historical draws)

### v1.5.15 — 2026-03-20
- Fix: change `[skip ci]` to `[skip actions]` in workflow commit messages so Cloudflare Pages deploys auto-commits (draw data + picks history)

### v1.5.14 — 2026-03-15
- Fix: increase CSS specificity of `.hist-pb-col { display: none }` so it correctly overrides the more specific `.table-wrap tbody td { display: block }` rule on mobile — removes duplicate powerball in history rows

### v1.5.13 — 2026-03-15
- Fix: nav tabs wrapped in `.nav-tabs` sub-div so donate button is always visible on mobile (not scrolled off-screen)
- Fix: CSS mask-gradient fade on nav right edge hints there are more tabs on mobile
- Fix: `.ball-pair` wrapper keeps each ball+frequency count together in flex-wrap layouts
- Fix: history table converts to flex card layout on mobile; PB shown inline with main balls

### v1.5.12 — 2026-03-15
- Feature: Ko-fi donation button added to sticky nav bar (right-aligned on desktop, hidden on mobile <480px)

### v1.5.11 — 2026-03-15
- Fix: wrap ball numbers in no-href `<a>` tags — prevents Apple Mail iOS from auto-linking numbers as phone numbers
- Fix: add 16px left padding to Powerball column for visual separation from main balls

### v1.5.10 — 2026-03-15
- Fix: add `x-apple-data-detectors="false"` to ball `<td>` elements — stops Apple Mail iOS treating numbers as phone links
- Fix: center games table via `align="center"` on wrapper cell and `margin:0 auto` on inner table

### v1.5.9 — 2026-03-15
- Fix: remove `width="100%"` from inner games table — Powerball column no longer pushed to far right; table now sizes to ball content
- Fix: add `<meta name="format-detection">` — suppresses Apple Mail iOS auto-linking ball numbers as phone numbers (was causing blue underlined text)

### v1.5.8 — 2026-03-15
- Fix: email now renders correctly on mobile (Apple Mail iOS, Yahoo Mail iOS)
- Added `<meta name="viewport">` to HTML email template (was missing)
- Added `<style>` block with `@media (max-width:600px)` — shrinks balls to 28px, reduces padding
- Changed container from fixed `width="600"` to `max-width:600px; width:100%` so email scales to viewport
- Added CSS classes (`ball`, `game-label`, `game-row`) alongside inline styles for media query targeting

### v1.5.7 — 2026-03-15
- Legal: replaced footer helpline with a full disclaimer panel (entertainment only, not legal/financial/gambling advice, gamble responsibly, helpline) added to all five tabs — Dashboard, Frequency, Trends, Picker, History

### v1.5.6 — 2026-03-15
- Legal: added gambling helpline link (gamblinghelponline.org.au + 1800 858 858) to the site footer — now visible on every tab, not just the Picker tab

### v1.5.5 — 2026-03-15
- Fix: `email-picks.yml` now commits `web/picks/picks_history.json` after each run — picks history was being generated but discarded; the History tab now updates weekly
- Fix: removed stale root `data/` directory (was one draw behind and unused by any script; scripts already read/write `web/data/powerball_draws.json` directly)
- Docs: corrected CLAUDE.md and README project structure to remove misleading dual-directory references

### v1.5.4 — 2026-03-15
- SEO: added `<lastmod>` to sitemap.xml; added `og:image:alt` and `og:image:type` meta tags; expanded meta description to ~160 chars; added `<link rel="preload">` for draw data JSON
- Security: removed deprecated `X-XSS-Protection` header; added `fullscreen=()` to `Permissions-Policy`
- Reliability: loading indicator shown while draw data fetches; removed unused `PICKS_URL` constant and dead `renderSingleGame` function
- Performance: Frequency and Trends charts now render lazily on first tab activation instead of at page load
- Repo: fixed stale SendGrid reference in README project tree; expanded `.gitignore`; removed stray `au_powerball_analyzer.jsx` from repo root

### v1.5.3 — 2026-03-14
- Added `og:image` (1200×630 branded preview) and `twitter:image` tags for iMessage / social link previews
- Upgraded Twitter card type to `summary_large_image`

### v1.5.2 — 2026-03-14
- Reverted email layout to previous light theme (white body, dark header)
- Replaced rainbow main ball colours with uniform indigo `#6366f1` (matches website `.ball-sm.main`)
- Replaced old powerball colour with `#a855f7` (matches website `.ball-sm.pb`)

### v1.5.1 — 2026-03-14
- Email redesigned to match website dark theme exactly: `#0f1117` background, `#1a1d27`/`#22263a` cards, `#2d3148` borders
- Main balls now use indigo gradient (`#6366f1→#4f46e5`) matching `.ball-sm.main` CSS
- Powerball now uses purple gradient (`#a855f7→#7e22ce`) matching `.ball-sm.pb` CSS
- Removed rainbow ball colours; replaced with consistent single-colour scheme
- Alternating row shading for readability across 18 games

### v1.5.0 — 2026-03-14
- Switched email provider from SendGrid (60-day trial) to Brevo (free forever, 300/day)
- Rewrote `email_picks.py` to use Brevo REST API via `requests` — no new SDK dependency
- Removed `sendgrid` from `requirements.txt`
- Added new `email-picks.yml` GitHub Actions workflow — runs Thursday 00:00 UTC (10am AEST), generates fresh picks and sends email
- Updated README setup instructions to reflect Brevo secrets (`BREVO_API_KEY`)

### v1.4.2 — 2026-03-14
- Schedule changed from Friday midnight UTC to Friday 4am AEST (Thursday 18:00 UTC)
- Workflow now calls `scrape.py` directly — email is a separate, not-yet-configured workflow
- Upgraded GitHub Actions to Node.js 24: `actions/checkout@v5`, `actions/setup-python@v6`

### v1.4.1 — 2026-03-12
- Number Picker: Hot strategy replaced with recency-weighted sampling across all 35 balls (linear weight: newest draw = 2×, oldest = 1×, all balls eligible)
- Number Picker: Mix Strategy replaced with Balanced Draw — rejection sampling against hypergeometric distribution constraints (sum in [87,165], 2–5 odd, 2–5 low)
- Number Picker: Cold strategy now uses cold Powerballs pool for PB selection
- Strategy card and explainer text updated to reflect new algorithms

### v1.4.0 — 2026-03-12
- Scraped complete historical dataset: draw #1 (1996-05-23) through #1555 (2026-03-05) — 1,555 draws total
- Added `scripts/scrape_historical.py` — one-time year-archive backfill script (23 HTTP requests for 28 years)
- Multi-era awareness: frequency analysis, trends, hot/cold picks, and number picker all filter to current-format draws only (7-ball, 1–35, 2018–present)
- Dashboard "Historical Draws" stat shows full 1,555-draw count; all analysis panels clarify they use 412 current-format draws
- Updated History tab to display all 1,555 draws

### v1.3.1 — 2026-03-12
- SEO: Open Graph, Twitter Card, canonical URL, robots meta, Schema.org JSON-LD structured data
- SEO: Page header promoted to `<h1>`; sitemap.xml and robots.txt added
- Security: Cloudflare Pages `_headers` file — CSP, X-Frame-Options, X-Content-Type-Options, Referrer-Policy, Permissions-Policy, HSTS
- Security: SRI + crossorigin added to Chart.js CDN script tag
- Security: `rel="noopener noreferrer"` on all external links; inline styles in app.js replaced with CSS classes to enable strict CSP

### v1.3.0 — 2026-03-12
- Number Picker: complete game card redesign — vertical card layout with header, main balls section, and visually separated powerball row
- Replaced flat single-row layout with 3-column CSS Grid of cards for better readability at 18 games

### v1.2.5 — 2026-03-11
- Fix powerball clipped on game cards (remove overflow:hidden, widen card min-width to 370px)

### v1.2.4 — 2026-03-11
- Game cards: all balls on a single row (no wrapping), smaller ball size for compact layout

### v1.2.3 — 2026-03-11
- Number Picker: no results shown on load — results only appear after clicking Generate

### v1.2.2 — 2026-03-11
- Fix spacing between game count toggle and generate button

### v1.2.1 — 2026-03-11
- Number Picker: added 1-game / 18-games toggle below strategy selector

### v1.2.0 — 2026-03-11
- Number Picker redesigned to match JSX reference: dark strategy cards with explicit hex colors, full-width purple→pink gradient generate button
- Fixed strategy card white/unstyled rendering on iOS Safari (replaced `appearance: none` with `all: unset` + explicit hex values)
- Removed 1-game/18-game quantity toggle — picker always generates 18 games
- Updated strategy card descriptions to shorter, text-left layout
- Updated explainer section to paragraph format with colored labels

### v1.1.0 — 2026-03-11
- Number Picker redesign: strategy selector (Hot/Cold/Mix/Random), 1 or 18 game toggle
- Fixed strategy card and button styling (appearance: none reset for all browsers)
- Fixed "How Each Strategy Works" emoji inline alignment
- Header upgrade: deep indigo-to-purple gradient background, amber-orange-pink gradient title text, "Australia" eyebrow label

### v1.0.0 — 2026-03-11
- Initial release
- 412 draws (Apr 2018 – Mar 2026)
- Static web app: Dashboard, Frequency, Trends, Picker, History tabs
- Python pipeline: scrape → generate → email via SendGrid
- GitHub Actions: Friday midnight UTC cron, 3-week gap check
- Deployed on Cloudflare Pages

---

*Built with [Claude Code](https://claude.ai/code) · For entertainment only · Gamble responsibly*
