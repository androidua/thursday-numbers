// Run with `npm test` from cron-worker/. Uses Node's built-in test runner.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import worker from "../src/index.js";
import {
  DRAW_WORKFLOW,
  EMAIL_WORKFLOW,
  SEND_HOUR_SYDNEY,
  dispatchWithRetry,
  dispatchWorkflow,
  isSendTime,
  workflowDue,
} from "../src/lib.js";

const read = (relative) => readFileSync(new URL(relative, import.meta.url), "utf8");

// wrangler.jsonc allows // comments; ours are all on their own lines.
const wranglerConfig = JSON.parse(
  read("../wrangler.jsonc")
    .split("\n")
    .filter((line) => !line.trim().startsWith("//"))
    .join("\n"),
);
const [workerCron, drawCron] = wranglerConfig.triggers.crons;
const [cronMinute, cronHours, , , cronDay] = workerCron.split(" ");
const workerHoursUtc = cronHours.split(",").map(Number);

function fakeFetch(...statuses) {
  const calls = [];
  const fn = async (url, options) => {
    calls.push({ url, options });
    const status = statuses[Math.min(calls.length - 1, statuses.length - 1)];
    return { ok: status >= 200 && status < 300, status, text: async () => `status ${status}` };
  };
  fn.calls = calls;
  return fn;
}

const noSleep = async () => {};

// ─── Picking the right moment ────────────────────────────────────────────────

test("summer (AEDT): 03:07 UTC Thursday is 2:07pm in Sydney, 04:07 is not", () => {
  assert.equal(isSendTime(new Date("2026-12-10T03:07:00Z")), true);
  assert.equal(isSendTime(new Date("2026-12-10T04:07:00Z")), false); // 3:07pm
});

test("winter (AEST): 04:07 UTC Thursday is 2:07pm in Sydney, 03:07 is not", () => {
  assert.equal(isSendTime(new Date("2026-06-11T04:07:00Z")), true);
  assert.equal(isSendTime(new Date("2026-06-11T03:07:00Z")), false); // 1:07pm
});

test("not on other days", () => {
  assert.equal(isSendTime(new Date("2026-12-09T03:07:00Z")), false); // Wednesday
});

test("every Thursday for five years, exactly one cron slot lands on 2pm Sydney", () => {
  // Walks every Thursday through several daylight-saving switches (first
  // Sunday of October and April), so a wrong cron hour can't hide.
  const day = new Date("2026-01-01T00:00:00Z");
  while (day.getUTCDay() !== 4) day.setUTCDate(day.getUTCDate() + 1);
  let thursdays = 0;
  for (; day.getUTCFullYear() < 2031; day.setUTCDate(day.getUTCDate() + 7)) {
    const hits = workerHoursUtc.filter((hour) => {
      const slot = new Date(day);
      slot.setUTCHours(hour, Number(cronMinute));
      return isSendTime(slot);
    });
    assert.equal(hits.length, 1, `Thursday ${day.toISOString().slice(0, 10)}: ${hits.length} slots`);
    thursdays++;
  }
  assert.ok(thursdays > 250);
});

test("Worker and the GitHub backup schedule aim at the same time", () => {
  const workflow = read("../../.github/workflows/email-picks.yml");
  const match = workflow.match(/cron: '(\d+) (\d+) \* \* 4'\s*\n\s*timezone: "Australia\/Sydney"/);
  assert.ok(match, "email-picks.yml should have a Thursday cron with timezone Australia/Sydney");
  const [, minute, hour] = match;
  assert.equal(Number(hour), SEND_HOUR_SYDNEY);
  assert.equal(minute, cronMinute);
  assert.equal(cronDay, "THU");
});

test("the draw update cron lands early on Friday in Sydney, summer and winter", () => {
  const [minute, hour, , , day] = drawCron.split(" ");
  assert.equal(day, "THU");
  for (const date of ["2026-12-10", "2026-06-11"]) {
    const slot = new Date(`${date}T${hour}:${minute.padStart(2, "0")}:00Z`);
    assert.equal(workflowDue(slot), DRAW_WORKFLOW);
    assert.match(
      slot.toLocaleString("en-AU", { timeZone: "Australia/Sydney", weekday: "short", hour: "numeric" }),
      /Fri.*[56]/,
    );
  }
});

test("each cron time starts the right workflow, and the spare slot starts nothing", () => {
  assert.equal(workflowDue(new Date("2026-12-10T03:07:00Z")), EMAIL_WORKFLOW);
  assert.equal(workflowDue(new Date("2026-12-10T04:07:00Z")), null);
  assert.equal(workflowDue(new Date("2026-12-11T19:07:00Z")), null); // Friday UTC
});

test("both workflows exist and can be started by the API", () => {
  for (const workflow of [EMAIL_WORKFLOW, DRAW_WORKFLOW]) {
    assert.match(read(`../../.github/workflows/${workflow}`), /^  workflow_dispatch:/m);
  }
});

test("the Worker has no public URL", () => {
  assert.equal(wranglerConfig.workers_dev, false);
  assert.equal(wranglerConfig.preview_urls, false);
  assert.equal(wranglerConfig.routes, undefined);
});

// ─── Talking to GitHub ───────────────────────────────────────────────────────

test("dispatch calls GitHub's workflow_dispatch API for main", async () => {
  const fetch = fakeFetch(204);
  await dispatchWorkflow("tok", EMAIL_WORKFLOW, fetch);

  assert.equal(fetch.calls.length, 1);
  const { url, options } = fetch.calls[0];
  assert.equal(
    url,
    "https://api.github.com/repos/androidua/thursday-numbers/actions/workflows/email-picks.yml/dispatches",
  );
  assert.equal(options.method, "POST");
  assert.equal(options.headers.Authorization, "Bearer tok");
  assert.ok(options.headers["User-Agent"]);
  assert.deepEqual(JSON.parse(options.body), { ref: "main" });
});

test("retries when GitHub has a hiccup", async () => {
  const fetch = fakeFetch(502, 204);
  const attempts = await dispatchWithRetry("tok", EMAIL_WORKFLOW, { fetchImpl: fetch, sleep: noSleep });
  assert.equal(attempts, 2);
});

test("gives up after three tries if GitHub stays down", async () => {
  const fetch = fakeFetch(503);
  await assert.rejects(dispatchWithRetry("tok", EMAIL_WORKFLOW, { fetchImpl: fetch, sleep: noSleep }), /HTTP 503/);
  assert.equal(fetch.calls.length, 3);
});

test("does not retry a bad or expired token", async () => {
  const fetch = fakeFetch(401);
  await assert.rejects(dispatchWithRetry("tok", EMAIL_WORKFLOW, { fetchImpl: fetch, sleep: noSleep }), /HTTP 401/);
  assert.equal(fetch.calls.length, 1);
});

// ─── The scheduled handler end to end ────────────────────────────────────────

test("handler dispatches at 2pm Sydney and stays quiet in the other slot", async (t) => {
  t.mock.method(console, "log", () => {});
  const fetch = fakeFetch(204);
  t.mock.method(globalThis, "fetch", fetch);
  const env = { GITHUB_TOKEN: "tok" };

  await worker.scheduled({ scheduledTime: Date.parse("2026-12-10T04:07:00Z") }, env); // 3:07pm
  assert.equal(fetch.calls.length, 0);

  await worker.scheduled({ scheduledTime: Date.parse("2026-12-10T03:07:00Z") }, env); // 2:07pm
  assert.equal(fetch.calls.length, 1);
  assert.match(fetch.calls[0].url, /email-picks\.yml/);

  await worker.scheduled({ scheduledTime: Date.parse("2026-12-10T19:07:00Z") }, env); // Friday 6:07am
  assert.equal(fetch.calls.length, 2);
  assert.match(fetch.calls[1].url, /powerball-update\.yml/);
});

test("handler fails loudly when the token secret is missing", async (t) => {
  t.mock.method(console, "log", () => {});
  await assert.rejects(
    worker.scheduled({ scheduledTime: Date.parse("2026-12-10T03:07:00Z") }, {}),
    /GITHUB_TOKEN secret is missing/,
  );
});
