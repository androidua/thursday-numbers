# Setup

What to do to get this project running, depending on what you need:

| You want to | Go to |
|---|---|
| Work on it from a new Mac | [Set up a new Mac](#set-up-a-new-mac) |
| Fill the Oz Lotteries cart from that Mac | [Cart-fill shortcut](#cart-fill-shortcut-optional) |
| Replace a key or rebuild a service | [Where everything lives](#where-everything-lives) |
| Run your own copy | [Your own copy](#your-own-copy) |

The site, the weekly email and the draw updates all run in the cloud. They don't
need your Mac to be on, or set up at all.

## Set up a new Mac

You need Git, Python 3.11 or newer, and Node.js 22.12 or newer (only for the
Cloudflare Worker).

```bash
git clone https://github.com/androidua/thursday-numbers.git
cd thursday-numbers
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt -r requirements-dev.txt
```

The `.venv` folder keeps this project's Python packages apart from the rest of
your Mac. Run the `source` line again in each new Terminal window.

Check that it works. Neither command sends an email or changes any files:

```bash
pytest -q
python scripts/run_all.py --dry-run
```

To see the site locally, run this, then open <http://localhost:8080>:

```bash
python -m http.server 8080 --directory web
```

Before changing anything, read [CLAUDE.md](CLAUDE.md): it has the release steps
and the parts of the code that look odd but must stay as they are.

## Cart-fill shortcut (optional)

`Fill Powerball Numbers.command` opens a browser and puts Thursday's emailed
games in your Oz Lotteries cart. You check them and pay yourself.

```bash
playwright install chromium
cp .env.example .env
```

Then open `.env` and fill in your Oz Lotteries login. Git ignores that file, so
it stays on your Mac. To try it without opening a browser:

```bash
python scripts/automate_picks.py --dry-run
```

It only accepts picks from today's email, so it stops with a message on any
other day.

## Where everything lives

| Service | What it does | Keys and settings |
|---|---|---|
| GitHub Actions | Sends the email, fetches draws, runs the tests | `BREVO_API_KEY`, `EMAIL_RECIPIENT` and `EMAIL_SENDER`, under repo **Settings > Secrets and variables > Actions** |
| Brevo | Delivers the email | API key and verified sender ([README, step 2](README.md#2-get-a-brevo-api-key-free-forever)) |
| Cloudflare Pages | Hosts the site; deploys on every push to `main` | No build command, output folder `web` ([README, step 4](README.md#4-deploy-with-cloudflare-pages)) |
| Cloudflare Worker | Starts the email and the draw update on time | `GITHUB_TOKEN`, stored only in Cloudflare ([cron-worker/README.md](cron-worker/README.md)) |

**The Worker's GitHub token expires**, after a year if you followed the guide.
GitHub emails you first. To replace it, follow
[When the token expires](cron-worker/README.md#when-the-token-expires). If you're
away from your Mac, you can paste the new token into Cloudflare's website
instead: **Workers & Pages > thursday-numbers-cron > Settings > Variables and
Secrets**. Edit `GITHUB_TOKEN`, keep the type as **Secret**, then **Deploy**.

## Your own copy

Follow [Setting up your own fork](README.md#setting-up-your-own-fork) in the
README, then:

1. Open your fork's **Actions** tab and enable workflows. GitHub turns them off
   in new forks.
2. Set up the Worker with [cron-worker/README.md](cron-worker/README.md). First
   change `REPO` in `cron-worker/src/lib.js` to your fork, and the same address
   in `cron-worker/test/index.test.js`.
3. Replace `thursdaynumbers.com` with your own address in `web/index.html`,
   `web/robots.txt`, `web/sitemap.xml`, `scripts/check_live.py` and
   `scripts/email_picks.py`.
