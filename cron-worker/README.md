# cron-worker: on-time trigger for the Thursday email

A tiny [Cloudflare Worker](https://developers.cloudflare.com/workers/) that
starts the **Email Powerball Picks** GitHub Actions workflow at **2:07pm Sydney
time every Thursday**.

## Why it exists

GitHub's built-in `schedule:` trigger is best-effort. By November 2026 the picks
email was starting 3 to 6 hours late, and on 26 Nov and 3 Dec 2026 it never
started at all. Cloudflare's Cron Triggers run on time, and when you ask
GitHub to start a workflow through its API, it starts within seconds. So this
Worker wakes up on Thursday afternoon and asks GitHub to run the workflow now.

GitHub's own schedule is still in `email-picks.yml` as a **backup**. If both
start a run, `scripts/email_guard.py` makes the second one skip, so you get one
email. The backup covers you if this Worker, Cloudflare, or the token ever fails.

## How it works

| File | What it does |
|---|---|
| `wrangler.jsonc` | Worker settings: name, cron schedule, no public URL, logs on |
| `src/index.js` | Runs on each cron tick. If it's 2pm Thursday in Sydney, asks GitHub to run the workflow |
| `src/lib.js` | The time zone check and the GitHub API call |
| `test/index.test.js` | Tests, including a 5-year walk over every Thursday to check daylight saving |

Cloudflare crons only speak UTC, and 2:07pm Sydney is 03:07 UTC in summer
(AEDT) but 04:07 UTC in winter (AEST). The Worker wakes at **both** times and
only acts on the one that is 2pm in Sydney, so daylight-saving changes need
nothing from you.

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
3. **Expiration:** the longest option GitHub offers. GitHub emails you before it
   expires (see "When the token expires" below).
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
- `wrangler deploy` prints the cron schedule at the end. You should see
  `schedule: 7 3,4 * * THU`.

### 4. Test it (recommended, takes 2 minutes)

This runs the Worker on your Mac with your real token and pretends it's
2:07pm on a Thursday. It proves the token works *before* next Thursday.

> **Don't run this on a Thursday before 2pm.** On a Thursday the workflow's
> send window is open, so the test would send that day's email early. On any
> other day (or a Thursday after the email has gone out), the workflow starts,
> sees there's nothing to send, and skips. That's exactly what we want to see.

In Terminal, still inside `cron-worker`:

```bash
read -s GH_TOKEN          # paste the token, press Enter (nothing is shown)
npx wrangler dev --test-scheduled --var "GITHUB_TOKEN:$GH_TOKEN"
```

`read -s` keeps the token out of your Terminal history. Leave that running,
open a **second** Terminal tab (Cmd+T), and run:

```bash
curl "http://localhost:8787/cdn-cgi/local/scheduled?cron=7+3,4+*+*+THU&time=1796872020000"
```

(`time=1796872020000` is Thursday 10 Dec 2026, 03:07 UTC, i.e. 2:07pm Sydney.)

What to look for:

- The first tab prints `asked GitHub to run email-picks.yml (attempt 1)`.
- Your repo's **Actions** tab shows a new *Email Powerball Picks* run, started
  by `workflow_dispatch`. Open it: the **Check whether to send** step says it
  skipped (not Thursday, or already sent), and the job is green.

If you see `HTTP 401`, the token was pasted wrong or has expired. If you see
`HTTP 403` or `HTTP 404`, the token is missing **Actions: Read and write** or
wasn't given access to `thursday-numbers`. Fix it, then repeat this step.

Press **Ctrl+C** in the first tab to stop, then `unset GH_TOKEN`.

## Checking on it

- **Each Thursday:** the Actions tab should show an *Email Powerball Picks* run
  started by `workflow_dispatch` at about 2:07pm. A later run started by
  `schedule` that *skipped* is the backup doing its job.
- **Worker logs:** Cloudflare dashboard -> **Workers & Pages** ->
  **thursday-numbers-cron** -> **Logs** (some dashboards call this tab **Observability**). Each Thursday shows two entries:
  one dispatch and one "nothing to do" (the other daylight-saving slot).
- **Live:** `npm run logs` streams the Worker's logs while it's running.

## When the token expires

GitHub emails you about a week before. Until you replace it, the Worker fails
and the GitHub backup schedule still sends the email (possibly late). To replace it:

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

Nothing. One Worker running twice a week fits easily inside Cloudflare's
free Workers plan, which includes Cron Triggers.
