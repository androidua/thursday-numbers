# cron-worker: on-time trigger for the email and the draw update

A tiny [Cloudflare Worker](https://developers.cloudflare.com/workers/) that
starts two GitHub Actions workflows on time every week:

| Workflow | When (Sydney time) |
|---|---|
| **Email Powerball Picks** (`email-picks.yml`) | Thursday 2:07pm |
| **Powerball Auto-Update** (`powerball-update.yml`) | Friday 5:07am (AEST) / 6:07am (AEDT) |

## Why it exists

GitHub's built-in `schedule:` trigger is best-effort. By November 2026 the picks
email was starting 3 to 6 hours late, and on 26 Nov and 3 Dec 2026 it never
started at all. In December the draw update was about 15 hours late. Cloudflare's Cron Triggers run on time, and when you ask
GitHub to start a workflow through its API, it starts within seconds. So this
Worker wakes up at the right times and asks GitHub to run the workflow now.

GitHub's own schedules are still in both workflows as a **backup**. If both
start an email run, `scripts/email_guard.py` makes the second one skip, so you
get one email. A second draw update finds nothing new and changes nothing, or
retries if the first one found no results yet.

**How you'd know the Worker stopped working:** an email sent by the backup says
so near the top. If the backup starts too late to send, its run fails and GitHub
emails you.

## How it works

| File | What it does |
|---|---|
| `wrangler.jsonc` | Worker settings: name, cron schedule, no public URL, logs on |
| `src/index.js` | Runs on each cron tick and asks GitHub to run whichever workflow is due |
| `src/lib.js` | Works out which workflow is due, and calls the GitHub API |
| `test/index.test.js` | Tests, including a 5-year walk over every Thursday to check daylight saving |

Cloudflare crons only speak UTC, and 2:07pm Sydney is 03:07 UTC in summer
(AEDT) but 04:07 UTC in winter (AEST). The Worker wakes at **both** times and
only acts on the one that is 2pm in Sydney, so daylight-saving changes need
nothing from you. The draw update just needs to be well after the draw, so it
uses one UTC time (Thursday 19:07) all year.

## One-time setup (about 10 minutes)

You need: your Mac, your Cloudflare login, and your GitHub login.

### 1. Check Node.js

Wrangler (Cloudflare's command-line tool) needs Node.js 22.12 or newer.
In Terminal:

```bash
node --version
```

If that prints `v22.12.0` or higher, you're set. If it prints an older version
or `command not found`, install the current LTS from
[nodejs.org](https://nodejs.org/) (or `brew install node` if you use Homebrew),
then open a new Terminal window.

### 2. Create a GitHub token for the Worker

The Worker needs permission to start your workflow. A *fine-grained* token can
be limited to exactly that: Actions on this one repository. It can't read your
secrets or change your code.

1. Go to **github.com -> your avatar -> Settings -> Developer settings ->
   Personal access tokens -> Fine-grained tokens -> Generate new token**
   (direct link: <https://github.com/settings/personal-access-tokens/new>).
2. **Token name:** `thursday-numbers cron worker`
3. **Expiration:** one year (*Custom* if it isn't in the list). GitHub emails you
   before it expires (see "When the token expires" below).
4. **Repository access:** *Only select repositories* -> `androidua/thursday-numbers`
5. **Permissions -> Repository permissions -> Actions:** *Read and write*.
   Leave everything else as it is (GitHub adds *Metadata: Read-only* itself).
6. Click **Generate token** and copy it. GitHub only shows it once.
   Keep it on your clipboard for step 3; don't save it in a file or paste it
   anywhere else.

### 3. Deploy the Worker

In Terminal, from wherever the repo lives on your Mac:

```bash
cd path/to/thursday-numbers      # your local copy of the repo
git pull                         # get the cron-worker folder
cd cron-worker
npm ci                           # install Wrangler (exact versions from package-lock.json)
npx wrangler login               # opens your browser: log in to Cloudflare and click Allow
npx wrangler deploy              # uploads the Worker and turns on its cron schedule
npx wrangler secret put GITHUB_TOKEN
```

The last command asks you to paste a value: paste the GitHub token and press
Enter. Nothing shows as you paste, which is normal. Cloudflare stores it
encrypted; it never appears in the repo or in the dashboard.

What each part is for:

- `npm ci` installs exactly the versions recorded in `package-lock.json`,
  so you get the same Wrangler that was tested here.
- `npx` runs a tool from the local `node_modules` folder without installing it
  globally.
- `wrangler deploy` prints the cron schedules at the end. You should see
  `schedule: 7 3,4 * * THU` and `schedule: 7 19 * * THU`.

### 4. Test it (recommended, takes 2 minutes)

This runs the Worker on your Mac with your real token and pretends it's time for
the Friday draw update. That run is harmless on any day: with no new draw it
changes nothing. The email uses the same token, so this proves both will work.

In Terminal, still inside `cron-worker`:

```bash
read -s GH_TOKEN          # paste the token, press Enter (nothing is shown)
npx wrangler dev --test-scheduled --var "GITHUB_TOKEN:$GH_TOKEN"
```

`read -s` keeps the token out of your Terminal history. Leave that running,
open a **second** Terminal tab (Cmd+T), and run:

```bash
curl "http://localhost:8787/cdn-cgi/local/scheduled?cron=7+19+*+*+THU&time=1796929620000"
```

(`time=1796929620000` is Thursday 10 Dec 2026, 19:07 UTC. Don't use an email
time here on a Thursday before 2pm: it would send that day's email early.)

What to look for:

- The first tab prints `asked GitHub to run powerball-update.yml (attempt 1)`.
- Your repo's **Actions** tab shows a new *Powerball Auto-Update* run, started
  by `workflow_dispatch`, and it finishes green.

If you see `HTTP 401`, the token was pasted wrong or has expired. If you see
`HTTP 403` or `HTTP 404`, the token is missing **Actions: Read and write** or
wasn't given access to `thursday-numbers`. Fix it, then repeat this step.

Press **Ctrl+C** in the first tab to stop, then `unset GH_TOKEN`.

## Checking on it

- **Each Thursday:** the Actions tab should show an *Email Powerball Picks* run
  started by `workflow_dispatch` at about 2:07pm. A later run started by
  `schedule` that *skipped* is the backup doing its job.
- **Each Friday:** the same for *Powerball Auto-Update*, at about 5am or 6am.
- **Worker logs:** Cloudflare dashboard -> **Workers & Pages** ->
  **thursday-numbers-cron** -> **Logs** (some dashboards call this tab **Observability**). Each week shows three entries:
  two dispatches and one "nothing to do" (the other daylight-saving slot).
- **Live:** `npm run logs` streams the Worker's logs while it's running.

## When the token expires

GitHub emails you about a week before. Until you replace it, the Worker fails
and GitHub's backup schedules take over: late, and sometimes too late to send
the email at all. To replace it:

1. Create a new token exactly as in step 2.
2. `cd cron-worker && npx wrangler secret put GITHUB_TOKEN` and paste it.

No redeploy is needed for a new secret.

## Changing the send time

Three places must agree. The tests (`npm test` here, `pytest` at the repo root)
fail if they don't:

1. `SEND_HOUR_SYDNEY` in `src/lib.js`
2. The UTC hours in `wrangler.jsonc` (`crons`): the Sydney hour minus 11 (AEDT)
   and minus 10 (AEST). Keep the minute at `7`.
3. The backup `cron:` line in `.github/workflows/email-picks.yml`

Then run `npx wrangler deploy`. Pushing to GitHub does **not** deploy this
Worker: Cloudflare Pages only deploys the `web/` folder.

Don't go earlier than 11:07am Sydney. Before that, the UTC date is still
Wednesday during daylight saving, and the picks are keyed to the UTC date.

## Cost

Nothing. One Worker running three times a week fits easily inside Cloudflare's
free Workers plan, which includes Cron Triggers.
