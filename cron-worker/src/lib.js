/**
 * The logic behind the Worker in index.js, kept in its own module because the
 * Workers runtime treats every named export of the main module as an entry
 * point and refuses to start if one is a plain value like REPO.
 */

export const REPO = "androidua/thursday-numbers";
export const EMAIL_WORKFLOW = "email-picks.yml";
export const DRAW_WORKFLOW = "powerball-update.yml";
// Keep in step with the backup `cron: '7 14 * * 4'` in email-picks.yml.
// cron-worker/test/index.test.js fails if the two drift apart.
export const SEND_HOUR_SYDNEY = 14;
export const SEND_WEEKDAY_SYDNEY = "Thu";

// The draw update runs at 19:07 UTC on Thursday: Friday 5:07am in Sydney in
// winter, 6:07am in summer. Either is well after the draw, so unlike the email
// it can stay on one UTC hour all year.
export const DRAW_UPDATE_HOUR_UTC = 19;
const THURSDAY = 4; // Date.getUTCDay()

// Attempts and the pause before each retry, for errors worth retrying
// (GitHub hiccups and network blips). A bad or expired token is not retried.
const RETRY_DELAYS_MS = [5_000, 20_000];

/** Weekday ("Thu") and hour (0-23) in Sydney for a given moment. */
export function sydneyTime(date) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Australia/Sydney",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const part = (type) => parts.find((p) => p.type === type).value;
  return { weekday: part("weekday"), hour: Number(part("hour")), minute: Number(part("minute")) };
}

/** True when `date` falls in the Thursday 2pm hour in Sydney. */
export function isSendTime(date) {
  const { weekday, hour } = sydneyTime(date);
  return weekday === SEND_WEEKDAY_SYDNEY && hour === SEND_HOUR_SYDNEY;
}

/** Which workflow is due at `date`, or null for the other daylight-saving slot. */
export function workflowDue(date) {
  if (isSendTime(date)) return EMAIL_WORKFLOW;
  if (date.getUTCDay() === THURSDAY && date.getUTCHours() === DRAW_UPDATE_HOUR_UTC) return DRAW_WORKFLOW;
  return null;
}

/** A failure that retrying won't fix, such as a wrong or expired token. */
class PermanentError extends Error {}

/** Ask GitHub to run a workflow once. Throws on any non-2xx reply. */
export async function dispatchWorkflow(token, workflow, fetchImpl = fetch) {
  const url = `https://api.github.com/repos/${REPO}/actions/workflows/${workflow}/dispatches`;
  const response = await fetchImpl(url, {
    method: "POST",
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "X-GitHub-Api-Version": "2022-11-28",
      "Content-Type": "application/json",
      // GitHub rejects API requests that carry no User-Agent.
      "User-Agent": "thursday-numbers-cron-worker",
    },
    body: JSON.stringify({ ref: "main" }),
  });

  if (response.ok) return; // GitHub answers 204 No Content on success.

  const detail = (await response.text()).slice(0, 300);
  const message = `GitHub refused the dispatch: HTTP ${response.status} ${detail}`;
  // 401: token wrong or expired. 403: token lacks "Actions: write" for this repo.
  // 404: wrong repo/workflow name, or the token can't see the repo. 422: bad ref.
  // None of these get better by asking again.
  if ([401, 403, 404, 422].includes(response.status)) throw new PermanentError(message);
  throw new Error(message);
}

/** dispatchWorkflow, retried a couple of times for transient failures. */
export async function dispatchWithRetry(token, workflow, { fetchImpl = fetch, sleep = defaultSleep } = {}) {
  for (let attempt = 0; ; attempt++) {
    try {
      await dispatchWorkflow(token, workflow, fetchImpl);
      return attempt + 1;
    } catch (error) {
      if (error instanceof PermanentError || attempt >= RETRY_DELAYS_MS.length) throw error;
      console.warn(`Attempt ${attempt + 1} failed (${error.message}); retrying.`);
      await sleep(RETRY_DELAYS_MS[attempt]);
    }
  }
}

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
