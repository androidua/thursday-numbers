/**
 * Thursday Numbers: on-time trigger for the weekly picks email and draw update.
 *
 * GitHub Actions' own `schedule:` trigger is best-effort. By November 2026 the
 * picks email was starting 3-6 hours late, and on 2026-11-26 and 2026-12-03 it
 * never started at all. Cloudflare's Cron Triggers do run on time, and GitHub
 * starts a workflow you dispatch through its API within seconds. So this Worker
 * wakes up on Thursday afternoon and asks GitHub to run email-picks.yml now, and
 * again early on Friday to run powerball-update.yml, which fetches the results.
 *
 * GitHub's schedules stay in both workflows as a backup. When both start an email
 * run, scripts/email_guard.py makes the second one stand down, so only one email
 * goes. A second draw update finds nothing new and changes nothing.
 *
 * Why two cron times for the email (see wrangler.jsonc)? Cloudflare crons are UTC-only, and
 * 2:07pm in Sydney is 03:07 UTC in summer (AEDT, UTC+11) but 04:07 UTC in
 * winter (AEST, UTC+10). The Worker wakes at both and only dispatches on the one
 * that is 2pm in Sydney, so daylight saving needs no manual changes.
 *
 * Needs one secret, GITHUB_TOKEN: a fine-grained GitHub token limited to this
 * repository with "Actions: Read and write". Setup steps: cron-worker/README.md.
 */

import { REPO, dispatchWithRetry, sydneyTime, workflowDue } from "./lib.js";

// Only the default export here: see the note at the top of lib.js.
export default {
  async scheduled(controller, env) {
    // scheduledTime is when this run was due (03:07:00 UTC, say), not when it
    // actually started, so a few seconds' lag can't tip it out of the hour.
    const due = new Date(controller.scheduledTime);
    const sydney = sydneyTime(due);
    const label = `${due.toISOString()} (${sydney.weekday} ${String(sydney.hour).padStart(2, "0")}:${String(sydney.minute).padStart(2, "0")} Sydney)`;

    const workflow = workflowDue(due);
    if (!workflow) {
      console.log(`${label}: not 2pm Thursday in Sydney, nothing to do (this is the other daylight-saving slot).`);
      return;
    }
    if (!env.GITHUB_TOKEN) {
      throw new Error("GITHUB_TOKEN secret is missing. Set it with: npx wrangler secret put GITHUB_TOKEN");
    }

    const attempts = await dispatchWithRetry(env.GITHUB_TOKEN, workflow);
    console.log(
      `${label}: asked GitHub to run ${workflow} (attempt ${attempts}). ` +
        `Check https://github.com/${REPO}/actions/workflows/${workflow}`,
    );
  },
};
