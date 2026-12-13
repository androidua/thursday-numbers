/* =============================================
   Thursday Numbers — Vanilla JS App
   ============================================= */

"use strict";

// Remove the no-JS guard class as early as possible (before first paint) so the
// JS-disabled fallback (styled via .no-js in style.css) never flashes for JS users.
document.documentElement.classList.remove("no-js");

// ─── Data paths (relative to web/ folder) ───────────────────────────────────
const DATA_URL       = "data/powerball_draws.json";
const SCOREBOARD_URL = "scoreboard.json";
const VERSION_URL    = "VERSION";

// Probability that a single game wins ANY division, from the hypergeometric
// distribution for 7-from-35 mains and a 1-in-20 Powerball:
//   P(k matches) = C(7,k)·C(28,7−k) / C(35,7),  C(35,7) = 6,724,520
//   P(any prize) = P(7) + P(6) + P(5) + [P(4) + P(3) + P(2)] / 20 ≈ 0.02274
// (Divisions 1-4 and 7 don't require the PB; divisions 6, 8, 9 do.)
// ≈ 1-in-44 — matches the game's published overall odds.
const P_ANY_PRIZE = 0.02274;

// ─── State ──────────────────────────────────────────────────────────────────
let draws = [];         // ALL draws (1996–present, all formats)
let currentDraws = [];  // Current-format only: 7 main from 1–35, PB from 1–20 (Apr 2018+)
let mainFreq = {};   // { ball: count }
let pbFreq   = {};
let hotMain  = [];   // sorted list of top-10 most frequent
let coldMain = [];   // sorted list of bottom-10 least frequent
let hotPb    = [];   // top-5
// The single most-drawn ball of each kind. Kept separately because hotMain and
// hotPb are sorted by ball number for display, so their first entry is the
// lowest-numbered hot ball, not the hottest (the dashboard got this wrong until v1.10.0).
let hottestMain = null;
let hottestPb   = null;

let recencyWeightsArr   = []; // [{ball, w}] — EWMA-weighted main ball probabilities
let pbRecencyWeightsArr = []; // [{ball, w}] — EWMA-weighted PB probabilities
let coldPb = [];              // bottom-5 least-frequent powerballs

// Adaptive sum bounds for balanced-draw mode (empirical 5th/95th percentiles)
let sumP5  = 87;
let sumP95 = 165;

// Chi-squared significance (computed in computeFrequencies)
let chiSquaredMainP  = null;   // p-value for main ball distribution test
let chiSquaredMainStat = null; // χ² statistic

let charts = {};     // cache Chart.js instances so we can destroy/rebuild
let dataLoaded = false;                       // true once draws are ready
const tabsRendered = new Set(["dashboard"]);  // tracks which tabs have been rendered

// Split-pot avoidance prior (v1.5.23). Multiplicative penalties applied to
// EWMA scores before normalization, biasing the picker away from numbers
// humans overpick (dates 1–31, "lucky" 7/11). Doesn't change win probability;
// it slightly lowers the chance of sharing a prize (worth under 1% per win).
// 13 left at 1.00 (underpicked — unlucky superstition); 32–35 at 1.00 too.
const POPULARITY_PENALTY_MAIN = {};
for (let b = 1; b <= 31; b++) POPULARITY_PENALTY_MAIN[b] = 0.90;
POPULARITY_PENALTY_MAIN[7]  = 0.85;
POPULARITY_PENALTY_MAIN[11] = 0.85;
POPULARITY_PENALTY_MAIN[13] = 1.00;  // exempt: 13 is underpicked (unlucky superstition), so keep it in play

const POPULARITY_PENALTY_PB = {};
for (let b = 1; b <= 20; b++) POPULARITY_PENALTY_PB[b] = 0.95;
POPULARITY_PENALTY_PB[7]  = 0.90;
POPULARITY_PENALTY_PB[11] = 0.90;

// Penalty-only weight pool for Balanced Draw (v1.7.22). Lets generateBalancedMain
// bias away from over-picked numbers (split-pot avoidance) without using EWMA
// recency — balanced mode targets a typical *shape*, not "hot" numbers.
const SPLIT_POT_WEIGHTS_MAIN = [];
for (let b = 1; b <= 35; b++)
  SPLIT_POT_WEIGHTS_MAIN.push({ ball: b, w: POPULARITY_PENALTY_MAIN[b] || 1.0 });

let histPage = 1;
let histPerPage = 20;
let histFiltered = [];

// ─── Bootstrap ──────────────────────────────────────────────────────────────
document.addEventListener("DOMContentLoaded", () => {
  setupGlobalErrorHandlers();
  setupTabs();
  loadVersion();
  loadData();
});

// Surfaces any uncaught runtime error or unhandled promise rejection to the
// console — without these, exceptions outside the loadData try/catch fail silently in prod.
function setupGlobalErrorHandlers() {
  window.addEventListener("error", (ev) => {
    console.error("[thursday-numbers] uncaught error:", ev.error || ev.message);
  });
  window.addEventListener("unhandledrejection", (ev) => {
    console.error("[thursday-numbers] unhandled promise rejection:", ev.reason);
  });
}

// Two attempts with 500ms backoff. Retries only on network failure or non-OK response,
// not on AbortError. Returns the Response; caller handles .json()/.text() parsing.
async function fetchWithRetry(url, options = {}, maxAttempts = 2) {
  let lastErr;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const resp = await fetch(url, options);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      return resp;
    } catch (e) {
      lastErr = e;
      if (e.name === "AbortError" || attempt === maxAttempts) break;
      await new Promise(r => setTimeout(r, 500));
    }
  }
  throw lastErr;
}

// ─── Version ────────────────────────────────────────────────────────────────
async function loadVersion() {
  try {
    const resp = await fetchWithRetry(VERSION_URL);
    const ver = (await resp.text()).trim();
    const el = document.getElementById("footer-version");
    if (el) el.textContent = `v${ver}`;
  } catch (_) { /* version display is non-critical */ }
}

// ─── Tab navigation ─────────────────────────────────────────────────────────
// Follows the standard ARIA tabs pattern: Tab reaches the selected tab, the
// arrow keys (and Home/End) move between tabs.
function setupTabs() {
  const tabs = [...document.querySelectorAll(".tab-btn")];

  function select(btn) {
    for (const b of tabs) {
      const on = b === btn;
      b.classList.toggle("active", on);
      b.setAttribute("aria-selected", String(on));
      b.tabIndex = on ? 0 : -1;
      document.getElementById("tab-" + b.dataset.tab).classList.toggle("active", on);
    }
    if (dataLoaded) maybeRenderTab(btn.dataset.tab);
  }

  tabs.forEach((btn, i) => {
    btn.addEventListener("click", () => select(btn));
    btn.addEventListener("keydown", (ev) => {
      const target = {
        ArrowRight: tabs[(i + 1) % tabs.length],
        ArrowLeft:  tabs[(i - 1 + tabs.length) % tabs.length],
        Home:       tabs[0],
        End:        tabs[tabs.length - 1],
      }[ev.key];
      if (!target) return;
      ev.preventDefault();
      target.focus();
      select(target);
    });
  });
}

// Render a tab's charts the first time it's activated (lazy loading).
// Dashboard is rendered eagerly in loadData(); all others wait for first click.
function maybeRenderTab(tab) {
  if (tabsRendered.has(tab)) return;
  tabsRendered.add(tab);
  if (tab === "frequency") renderFrequency();
  else if (tab === "trends") renderTrends();
  else if (tab === "scoreboard") loadScoreboard();
}

// ─── Data loading ────────────────────────────────────────────────────────────
async function loadData() {
  showLoading();
  try {
    const resp = await fetchWithRetry(DATA_URL);
    draws = await resp.json();
    if (!Array.isArray(draws) || draws.length === 0 ||
        !Array.isArray(draws[0].main) || !("powerball" in draws[0])) {
      throw new Error("Draw data format is invalid");
    }
  } catch (e) {
    // Developers: fetch() can't read local files, so serve web/ over HTTP
    // (python3 -m http.server) rather than opening index.html directly.
    console.error("[thursday-numbers] could not load draw data:", e);
    showError("The draw data didn't load. Check your connection, then refresh the page.");
    return;
  }
  hideLoading();

  // Filter to draws using the current game format (7 main balls 1–35, PB 1–20)
  // Pre-2018 used different formats (5 or 6 balls from wider pools) and must not
  // be mixed into frequency analysis for the current game.
  currentDraws = draws.filter(d => d.main.length === 7);

  computeFrequencies();
  renderDashboard();
  setupPicker();
  setupHistory();
  dataLoaded = true;

  // If user clicked a non-dashboard tab while data was loading, render it now.
  const activeTab = document.querySelector(".tab-btn.active")?.dataset.tab;
  if (activeTab) maybeRenderTab(activeTab);
}

// ─── Frequency analysis ──────────────────────────────────────────────────────
function computeFrequencies() {
  mainFreq = {};
  pbFreq   = {};

  for (let n = 1; n <= 35; n++) mainFreq[n] = 0;
  for (let n = 1; n <= 20; n++) pbFreq[n]   = 0;

  // Use currentDraws only — pre-2018 formats used different ball pools
  for (const d of currentDraws) {
    for (const b of d.main) mainFreq[b]++;
    pbFreq[d.powerball]++;
  }

  const mainSorted = Object.entries(mainFreq)
    .map(([k, v]) => ({ ball: +k, count: v }))
    .sort((a, b) => b.count - a.count);

  hottestMain = mainSorted[0].ball;
  hotMain  = mainSorted.slice(0, 10).map(x => x.ball).sort((a, b) => a - b);
  coldMain = mainSorted.slice(-10).map(x => x.ball).sort((a, b) => a - b);

  const pbSorted = Object.entries(pbFreq)
    .map(([k, v]) => ({ ball: +k, count: v }))
    .sort((a, b) => b.count - a.count);

  hottestPb = pbSorted[0].ball;
  hotPb = pbSorted.slice(0, 5).map(x => x.ball).sort((a, b) => a - b);

  coldPb = Object.entries(pbFreq)
    .map(([k, v]) => ({ ball: +k, count: v }))
    .sort((a, b) => a.count - b.count)
    .slice(0, 5)
    .map(x => x.ball)
    .sort((a, b) => a - b);

  computeEwmaWeights();
  computeAdaptiveBounds();
  computeChiSquared();
}

// ─── EWMA-weighted frequency ─────────────────────────────────────────────────
// Each ball's score is updated each draw using an Exponentially Weighted
// Moving Average (EWMA):
//
//   s_b[t] = α × 1[b ∈ draw_t] + (1−α) × s_b[t−1]
//
// Initial value: s_b[0] = 7/35 (expected base rate).
// α = 0.03  →  half-life ≈ 23 draws ≈ 6 months at weekly cadence.
//
// EWMA is stationary (adding draws doesn't reshape old weights), has an
// interpretable half-life parameter, and is better-motivated than the old
// linear w = 1 + idx/(n−1) scheme whose 2:1 weight ratio was arbitrary.
function computeEwmaWeights() {
  const alpha = 0.03;
  const n = currentDraws.length;
  if (n === 0) return;

  const mainScores = {}, pbScores = {};
  for (let b = 1; b <= 35; b++) mainScores[b] = 7 / 35;
  for (let b = 1; b <= 20; b++) pbScores[b]   = 1 / 20;

  for (const draw of currentDraws) {
    const drawSet = new Set(draw.main);
    for (let b = 1; b <= 35; b++) {
      mainScores[b] = alpha * (drawSet.has(b) ? 1 : 0) + (1 - alpha) * mainScores[b];
    }
    for (let b = 1; b <= 20; b++) {
      pbScores[b] = alpha * (draw.powerball === b ? 1 : 0) + (1 - alpha) * pbScores[b];
    }
  }

  // Apply split-pot avoidance prior before normalization. Raw mainFreq/pbFreq
  // used by the Dashboard and chi-squared test are unaffected (computed above
  // from observed draws), so the "Hot main balls" panel still reflects reality.
  for (let b = 1; b <= 35; b++) mainScores[b] *= (POPULARITY_PENALTY_MAIN[b] || 1.0);
  for (let b = 1; b <= 20; b++) pbScores[b]   *= (POPULARITY_PENALTY_PB[b]   || 1.0);

  const mainTotal = Object.values(mainScores).reduce((s, v) => s + v, 0);
  recencyWeightsArr = [];
  for (let b = 1; b <= 35; b++) recencyWeightsArr.push({ ball: b, w: mainScores[b] / mainTotal });

  const pbTotal = Object.values(pbScores).reduce((s, v) => s + v, 0);
  pbRecencyWeightsArr = [];
  for (let b = 1; b <= 20; b++) pbRecencyWeightsArr.push({ ball: b, w: pbScores[b] / pbTotal });
}

// ─── Adaptive sum bounds for balanced mode ───────────────────────────────────
// Compute empirical 5th and 95th percentiles of main-ball sums from the
// actual draw history, rather than using hardcoded constants.  These bounds
// update automatically as more draws are added to the dataset.
function computeAdaptiveBounds() {
  if (currentDraws.length === 0) return;
  const sums = currentDraws
    .map(d => d.main.reduce((a, b) => a + b, 0))
    .sort((a, b) => a - b);
  sumP5  = sums[Math.floor(0.05 * sums.length)];
  sumP95 = sums[Math.floor(0.95 * sums.length)];
}

// ─── Chi-squared significance test ───────────────────────────────────────────
// Tests whether the observed main-ball frequency distribution significantly
// deviates from the expected uniform distribution.
//
// H₀: each ball has probability 7/35 = 0.2 of appearing in any draw.
// χ² = Σ (Observed − Expected)² / Expected × 34/28,  with df = 34.
// Critical value at p=0.05, df=34: 48.6.
//
// Why 34/28? The 7 balls in a draw are always different, which makes the counts
// more even than 7 separate draws would: without the correction the statistic
// averages 35 − 7 = 28 for a fair draw, not 34, and the test would hardly ever
// flag an unfair one. Mirrors chi_squared_test() in scripts/generate_picks.py.
//
// For a fair draw the statistic averages 34. Ours has always been well below the
// critical value, which means the "hot/cold" labels are entertainment-only; no
// ball is statistically distinguishable from a fair draw.
function computeChiSquared() {
  const n = currentDraws.length;
  if (n === 0) { chiSquaredMainP = null; chiSquaredMainStat = null; return; }

  const expected = n * 7 / 35;
  let stat = 0;
  for (let b = 1; b <= 35; b++) {
    const diff = (mainFreq[b] || 0) - expected;
    stat += (diff * diff) / expected;
  }
  stat *= (35 - 1) / (35 - 7);
  chiSquaredMainStat = stat;

  // Approximate p-value using the regularised incomplete gamma function.
  // For df=34 the critical value at p=0.05 is 48.6; at p=0.01 it's 56.1.
  // We store the statistic and compare against the df=34 critical value.
  // (A full CDF isn't feasible in vanilla JS without a library; we set
  //  chiSquaredMainP to a readable label instead.)
  const df = 34;
  // Use the Wilson–Hilferty cube-root approximation for chi-squared CDF:
  //   Z ≈ ((χ²/df)^(1/3) − (1 − 2/(9·df))) / sqrt(2/(9·df))
  const wh = (Math.pow(stat / df, 1 / 3) - (1 - 2 / (9 * df))) /
             Math.sqrt(2 / (9 * df));
  // Approximate standard-normal CDF via Abramowitz & Stegun:
  const p = chiApproxPValue(wh);
  chiSquaredMainP = p;
}

// ─── Dashboard ───────────────────────────────────────────────────────────────
function renderDashboard() {
  const latest      = draws[draws.length - 1];
  const first       = draws[0];
  const firstCurrent = currentDraws[0];

  // Stats — total historical draws and date range of full archive
  document.getElementById("stat-draws").textContent = draws.length;
  document.getElementById("stat-range").textContent =
    first.date.slice(0, 4) + "–" + latest.date.slice(0, 4);

  // Hottest ball stats are based on current-format draws only
  document.getElementById("stat-hottest").textContent =
    `${hottestMain} (${mainFreq[hottestMain]}x)`;
  document.getElementById("stat-hot-pb").textContent =
    `${hottestPb} (${pbFreq[hottestPb]}x)`;

  // Panel sub-heading: clarify that frequency counts use current-format draws only
  document.getElementById("dash-draws").textContent = currentDraws.length;

  // Hot main, cold main, hot PBs — renderBallRow uses DOM to avoid innerHTML on JSON data
  renderBallRow(document.getElementById("hot-main-balls"),  hotMain,  "ball-main", mainFreq);
  renderBallRow(document.getElementById("cold-main-balls"), coldMain, "ball-cold", mainFreq);
  renderBallRow(document.getElementById("hot-pb-balls"),    hotPb,    "ball-pb",   pbFreq);

  // Chi-squared significance note
  const chiEl = document.getElementById("chi-squared-note");
  if (chiEl && chiSquaredMainStat !== null) {
    const stat = chiSquaredMainStat.toFixed(2);
    const pStr = chiSquaredMainP !== null ? chiSquaredMainP.toFixed(3) : "n/a";
    const significant = chiSquaredMainP !== null && chiSquaredMainP < 0.05;
    if (significant) {
      chiEl.textContent =
        `Statistical note: frequency distribution significantly deviates from uniform (χ²=${stat}, p=${pStr}). Hot/cold labels are statistically supported.`;
      chiEl.className = "chi-note chi-significant";
    } else {
      chiEl.textContent =
        `Statistical note: frequency distribution is consistent with a fair draw (χ²=${stat}, p=${pStr}, df=34). Hot/cold labels are for entertainment only — no ball is statistically distinguishable from any other.`;
      chiEl.className = "chi-note chi-not-significant";
    }
  }

  // Latest draw — DOM construction avoids innerHTML on JSON-sourced strings (date, draw number)
  const hotSet = new Set(hotMain);
  const infoEl = document.getElementById("latest-draw-info");
  infoEl.innerHTML = "";
  const latestWrap = document.createElement("div");
  latestWrap.className = "latest-draw";

  const numDiv = document.createElement("div");
  numDiv.className = "latest-draw-num";
  numDiv.textContent = `Draw #${latest.draw}`;

  const dateDiv = document.createElement("div");
  dateDiv.className = "latest-draw-date";
  dateDiv.textContent = formatDate(latest.date);

  const ballsWrap = document.createElement("div");
  ballsWrap.className = "draw-balls";
  for (const b of latest.main) {
    const s = document.createElement("span");
    s.className = hotSet.has(b) ? "draw-ball hot" : "draw-ball";
    s.textContent = b;
    ballsWrap.appendChild(s);
  }
  const sepSpan = document.createElement("span");
  sepSpan.className = "draw-separator";
  sepSpan.textContent = "│";
  ballsWrap.appendChild(sepSpan);
  const pbSpan = document.createElement("span");
  pbSpan.className = "draw-ball pb-ball";
  pbSpan.textContent = latest.powerball;
  ballsWrap.appendChild(pbSpan);

  const noteDiv = document.createElement("div");
  noteDiv.className = "draw-hot-note";
  noteDiv.textContent = "🔥 Highlighted = hot numbers";

  latestWrap.appendChild(numDiv);
  latestWrap.appendChild(dateDiv);
  latestWrap.appendChild(ballsWrap);
  latestWrap.appendChild(noteDiv);
  infoEl.appendChild(latestWrap);
}

// ─── Frequency tab ───────────────────────────────────────────────────────────
function renderFrequency() {
  if (!window.Chart) { ensureChart(renderFrequency); return; }

  // Main ball frequency bar chart
  const mainLabels = Array.from({ length: 35 }, (_, i) => i + 1);
  const mainData   = mainLabels.map(n => mainFreq[n]);
  const hotSet     = new Set(hotMain);

  destroyChart("main-freq");
  const ctx1 = document.getElementById("chart-main-freq").getContext("2d");
  charts["main-freq"] = new Chart(ctx1, {
    type: "bar",
    data: {
      labels: mainLabels,
      datasets: [{
        label: "Times drawn",
        data: mainData,
        backgroundColor: mainLabels.map(n => hotSet.has(n) ? "#f97316cc" : "#6366f166"),
        borderColor:     mainLabels.map(n => hotSet.has(n) ? "#f97316" : "#6366f1"),
        borderWidth: 1,
      }]
    },
    options: chartOptions("Main ball frequency (1–35)", "Ball number", "Times drawn"),
  });
  describeChart("chart-main-freq", "times each main ball has been drawn", mainLabels, mainData);

  // Powerball frequency
  const pbLabels = Array.from({ length: 20 }, (_, i) => i + 1);
  const pbData   = pbLabels.map(n => pbFreq[n]);
  const hotPbSet = new Set(hotPb);

  destroyChart("pb-freq");
  const ctx2 = document.getElementById("chart-pb-freq").getContext("2d");
  charts["pb-freq"] = new Chart(ctx2, {
    type: "bar",
    data: {
      labels: pbLabels,
      datasets: [{
        label: "Times drawn",
        data: pbData,
        backgroundColor: pbLabels.map(n => hotPbSet.has(n) ? "#a855f7cc" : "#6366f166"),
        borderColor:     pbLabels.map(n => hotPbSet.has(n) ? "#a855f7" : "#6366f1"),
        borderWidth: 1,
      }]
    },
    options: chartOptions("Powerball frequency (1–20)", "Powerball number", "Times drawn"),
  });
  describeChart("chart-pb-freq", "times each Powerball has been drawn", pbLabels, pbData);
}

// ─── Trends tab ──────────────────────────────────────────────────────────────
function renderTrends() {
  if (!window.Chart) { ensureChart(renderTrends); return; }

  // Use currentDraws so we're always looking at current-format draws (7/35)
  const recent = currentDraws.slice(-20);

  // Count appearances in last 20 current-format draws
  const recentCount = {};
  for (let n = 1; n <= 35; n++) recentCount[n] = 0;
  for (const d of recent) for (const b of d.main) recentCount[b]++;

  const rc = Object.entries(recentCount)
    .filter(([, v]) => v > 0)
    .sort(([, a], [, b]) => b - a);

  destroyChart("recent-main");
  const ctx3 = document.getElementById("chart-recent-main").getContext("2d");
  charts["recent-main"] = new Chart(ctx3, {
    type: "bar",
    data: {
      labels: rc.map(([k]) => k),
      datasets: [{
        label: "Appearances in last 20 draws",
        data: rc.map(([, v]) => v),
        backgroundColor: "#38bdf866",
        borderColor: "#38bdf8",
        borderWidth: 1,
      }]
    },
    options: chartOptions("Appearances in last 20 draws", "Ball", "Count"),
  });
  describeChart("chart-recent-main", "appearances of each main ball in the last 20 draws",
                rc.map(([k]) => k), rc.map(([, v]) => v));

  // Draws since last appearance (within current-format draws only)
  const sinceMap = {};
  for (let n = 1; n <= 35; n++) sinceMap[n] = currentDraws.length; // default: never seen

  for (let n = 1; n <= 35; n++) {
    let found = false;
    for (let i = currentDraws.length - 1; i >= 0; i--) {
      if (currentDraws[i].main.includes(n)) { sinceMap[n] = currentDraws.length - 1 - i; found = true; break; }
    }
    if (!found) sinceMap[n] = currentDraws.length;
  }

  const sl = Object.entries(sinceMap).sort(([, a], [, b]) => a - b);

  destroyChart("since-last");
  const ctx4 = document.getElementById("chart-since-last").getContext("2d");
  charts["since-last"] = new Chart(ctx4, {
    type: "bar",
    data: {
      labels: sl.map(([k]) => k),
      datasets: [{
        label: "Draws since last appearance",
        data: sl.map(([, v]) => v),
        backgroundColor: sl.map(([, v]) => v <= 4 ? "#22c55e88" : v <= 10 ? "#f9731688" : "#6366f166"),
        borderColor:     sl.map(([, v]) => v <= 4 ? "#22c55e" : v <= 10 ? "#f97316" : "#6366f1"),
        borderWidth: 1,
      }]
    },
    options: chartOptions("Draws since last appearance", "Ball", "Draws"),
  });
  describeChart("chart-since-last", "draws since each main ball last appeared",
                sl.map(([k]) => k), sl.map(([, v]) => v));
}

// ─── Picker tab ──────────────────────────────────────────────────────────────
let pickerMode      = "hot";   // hot | cold | mixed | random
let pickerGameCount = 18;      // 1 | 18
let pickerPowerHit  = false;   // true when PowerHit mode is active

function setupPicker() {
  // Strategy card selection
  document.querySelectorAll(".strategy-card").forEach(card => {
    card.addEventListener("click", () => {
      document.querySelectorAll(".strategy-card").forEach(c => {
        c.classList.toggle("active", c === card);
        c.setAttribute("aria-pressed", String(c === card));
      });
      pickerMode = card.dataset.mode;
    });
  });

  // Game count toggle
  document.querySelectorAll(".count-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".count-btn").forEach(b => {
        b.classList.remove("active");
        b.classList.remove("active-ph");
        b.setAttribute("aria-pressed", String(b === btn));
      });
      if (btn.dataset.count === "powerhit") {
        btn.classList.add("active-ph");
        pickerGameCount = 1;
        pickerPowerHit  = true;
      } else {
        btn.classList.add("active");
        pickerGameCount = parseInt(btn.dataset.count, 10);
        pickerPowerHit  = false;
      }
    });
  });

  // Generate button
  document.getElementById("btn-generate").addEventListener("click", () => {
    renderPickerResult(generateGamesLocal(pickerMode, pickerGameCount, pickerPowerHit));
  });
}

function generateGameWithStrategy(mode, powerHit = false) {
  let main, pb;

  if (mode === "hot") {
    // Recency-weighted sampling from all 35 balls — balls that appeared more
    // frequently in recent draws get proportionally higher selection probability.
    main = weightedSample(recencyWeightsArr, 7).sort((a, b) => a - b);
    pb   = powerHit ? null : weightedSample(pbRecencyWeightsArr, 1)[0];

  } else if (mode === "cold") {
    // Flat frequency cold pool for main; cold Powerballs for PB.
    main = sample([...coldMain], 7).sort((a, b) => a - b);
    pb   = powerHit ? null : coldPb[Math.floor(secureRandom() * coldPb.length)];

  } else if (mode === "mixed") {
    // Balanced Draw: rejection sampling against the hypergeometric distribution.
    main = generateBalancedMain();
    pb   = powerHit ? null : weightedSample(pbRecencyWeightsArr, 1)[0];

  } else {
    // True Random: cryptographically-uniform over all valid combinations.
    main = sample(Array.from({ length: 35 }, (_, i) => i + 1), 7).sort((a, b) => a - b);
    pb   = powerHit ? null : Math.floor(secureRandom() * 20) + 1;
  }

  return { main, powerball: pb };
}

// Rejection sampling for a statistically balanced main-ball pick.
// Draws from a split-pot-weighted pool (SPLIT_POT_WEIGHTS_MAIN) so the pick also
// avoids the numbers humans overpick — the same split-pot prior the hot
// strategy uses — while the rejection constraints below keep the pick's shape
// typical. EWMA recency is intentionally NOT used here: balanced ≠ hot.
// Constraints and their statistical basis (all derived from draw history):
//
//   Sum  in [sumP5, sumP95]  — empirical 5th/95th percentiles of observed draw sums.
//                              Bounds adapt automatically as the dataset grows,
//                              replacing the old hardcoded [87, 165] constants.
//                              E[sum] = 126.0, SD ≈ 24.3 (hypergeometric).
//
//   Odds in [2, 5]           — covers 92.8% of historical draws.
//                              18 odd numbers in 1–35; hypergeometric distribution.
//
//   Lows in [2, 5]           — covers 93.3% of historical draws.
//                              17 "low" balls = 1–17, 18 "high" = 18–35.
//
//   Consecutive pairs ≤ 3    — 74.2% of draws contain ≥1 consecutive pair;
//                              only 1.9% have more than 3.  Added constraint
//                              ensures balanced mode reflects the actual draw
//                              distribution (previously this was unconstrained).
function generateBalancedMain() {
  for (let attempt = 0; attempt < 5000; attempt++) {
    const pick  = weightedSample(SPLIT_POT_WEIGHTS_MAIN, 7).sort((a, b) => a - b);
    const sum   = pick.reduce((a, b) => a + b, 0);
    const odds  = pick.filter(n => n % 2 !== 0).length;
    const lows  = pick.filter(n => n <= 17).length;
    const consec = pick.filter((v, i, a) => i > 0 && v === a[i - 1] + 1).length;
    if (
      sum >= sumP5 && sum <= sumP95 &&
      odds >= 2 && odds <= 5 &&
      lows >= 2 && lows <= 5 &&
      consec <= 3
    ) {
      return pick;
    }
  }
  return weightedSample(SPLIT_POT_WEIGHTS_MAIN, 7).sort((a, b) => a - b); // fallback (essentially impossible)
}

// Pair-diversity check (v1.6.0): true if candidate shares ≤ maxShared balls
// with every existing game. Mirrors pair_diverse() in scripts/generate_picks.py.
function pairDiverse(candidate, existing, maxShared = 4) {
  const c = new Set(candidate);
  for (const g of existing) {
    let shared = 0;
    for (const b of g.main) if (c.has(b)) shared++;
    if (shared > maxShared) return false;
  }
  return true;
}

// Two-phase 18-game generator (v1.6.0): brings the web app to parity with
// scripts/generate_picks.py for hot/mixed strategies at count ≥ 5.
//
//   Phase 1 — coverage:  sample all 35 main balls in EWMA-probability order,
//     partition into the first 5 games of 7. Guarantees every main ball
//     appears at least once across the batch.
//   Phase 2 — diverse fill: EWMA-weighted strategy sampling with pair-diversity
//     rejection (no two games share more than 4 main balls).
//
// For cold/random strategies, or single-game generation, Phase 1 is skipped
// (cold deliberately samples from bottom-10 only; random covers in expectation).
function generateGamesLocal(mode = "hot", count = 1, powerHit = false) {
  const games = [];
  const seen  = new Set();

  // Pre-sample diverse Powerballs (up to count PBs without replacement from 20).
  // Skipped entirely in PowerHit mode — no Powerball is generated.
  const diversePbs = powerHit ? [] : weightedSample(pbRecencyWeightsArr, Math.min(count, 20));
  let pbIdx = 0;

  // Phase 1 — coverage guarantee for hot/mixed batches of 5+ games.
  // Never triggers in PowerHit mode (count is always 1).
  const useTwoPhase = !powerHit && count >= 5 && (mode === "hot" || mode === "mixed");
  if (useTwoPhase) {
    const allMain = weightedSample(recencyWeightsArr, 35);  // EWMA-ordered, all 35
    for (let i = 0; i < 5; i++) {
      const main = allMain.slice(i * 7, i * 7 + 7).sort((a, b) => a - b);
      const pb   = pbIdx < diversePbs.length
        ? diversePbs[pbIdx]
        : weightedSample(pbRecencyWeightsArr, 1)[0];
      const key  = main.join(",") + "|" + pb;
      seen.add(key);
      pbIdx++;
      games.push({ game: games.length + 1, main, powerball: pb });
    }
  }

  // Phase 2 — diverse fill.
  for (let i = 0; i < count * 1000 && games.length < count; i++) {
    const g = generateGameWithStrategy(mode, powerHit);
    if (!powerHit && pbIdx < diversePbs.length) g.powerball = diversePbs[pbIdx];
    const key = g.main.join(",") + "|" + g.powerball;
    if (seen.has(key)) continue;
    if (useTwoPhase && !pairDiverse(g.main, games)) continue;
    seen.add(key);
    if (!powerHit) pbIdx++;
    games.push({ game: games.length + 1, ...g });
  }

  return {
    generated_at:   new Date().toISOString().slice(0, 19),
    draws_analysed: currentDraws.length,
    data_range:     `${currentDraws[0].date} to ${currentDraws[currentDraws.length - 1].date}`,
    strategy:       mode,
    hot_main_balls: hotMain,
    hot_powerballs: hotPb,
    power_hit:      powerHit ? true : undefined,
    games,
  };
}

function renderPickerResult(result) {
  const container = document.getElementById("picker-result");
  container.innerHTML = "";
  renderGamesGrid(container, result);
}

const STRATEGY_LABELS = {
  hot:    "🔥 Hot Numbers",
  cold:   "❄️ Cold Numbers",
  mixed:  "⚖️ Balanced Draw",
  random: "🎲 True Random",
};

function renderGamesGrid(container, result) {
  const label = STRATEGY_LABELS[result.strategy] || "";
  const panel = document.createElement("div");
  panel.className = "panel";

  const sub = document.createElement("p");
  sub.className = "panel-sub";
  sub.textContent = `${label} · ${result.draws_analysed} draws analysed · ${result.generated_at.slice(0, 10)}`;
  if (result.power_hit) {
    const chip = document.createElement("span");
    chip.className = "ph-tag";
    chip.textContent = "PowerHit";
    sub.appendChild(chip);
  }
  panel.appendChild(sub);

  const grid = document.createElement("div");
  grid.className = "games-grid";
  for (const g of result.games) {
    const card = document.createElement("div");
    card.className = "game-card";

    const gcHeader = document.createElement("div");
    gcHeader.className = "gc-header";
    if (result.power_hit) {
      const gameLabel = document.createElement("span");
      gameLabel.textContent = `Game ${g.game}`;
      const badge = document.createElement("span");
      badge.className = "ph-tag";
      badge.textContent = "PowerHit";
      gcHeader.appendChild(gameLabel);
      gcHeader.appendChild(badge);
    } else {
      gcHeader.textContent = `Game ${g.game}`;
    }

    const gcMain = document.createElement("div");
    gcMain.className = "gc-main";
    for (const b of g.main) {
      const s = document.createElement("span");
      s.className = "ball-sm main";
      s.textContent = b;
      gcMain.appendChild(s);
    }

    card.appendChild(gcHeader);
    card.appendChild(gcMain);

    if (g.powerball !== null) {
      const gcPb = document.createElement("div");
      gcPb.className = "gc-pb";
      const gcPbLabel = document.createElement("span");
      gcPbLabel.className = "gc-pb-label";
      gcPbLabel.textContent = "Powerball";
      const gcPbBall = document.createElement("span");
      gcPbBall.className = "ball-sm pb";
      gcPbBall.textContent = g.powerball;
      gcPb.appendChild(gcPbLabel);
      gcPb.appendChild(gcPbBall);
      card.appendChild(gcPb);
    } else {
      const noPb = document.createElement("div");
      noPb.className = "gc-no-pb";
      noPb.textContent = "Powerball picked by Oz Lotteries";
      card.appendChild(noPb);
    }

    grid.appendChild(card);
  }

  panel.appendChild(grid);
  container.appendChild(panel);
}

// ─── Scoreboard tab (v1.6.0) ─────────────────────────────────────────────────
// Loads web/scoreboard.json (produced by scripts/score_history.py) and renders
// summary stats + division-hit chart + per-week table.
// All DOM construction goes through textContent / createElement — no innerHTML
// on JSON-sourced data, per the security rule established in v1.5.20.

const DIVISION_LABELS = {
  "1": "Div 1 (7+PB)",
  "2": "Div 2 (7)",
  "3": "Div 3 (6+PB)",
  "4": "Div 4 (6)",
  "5": "Div 5 (5+PB)",
  "6": "Div 6 (4+PB)",
  "7": "Div 7 (5)",
  "8": "Div 8 (3+PB)",
  "9": "Div 9 (2+PB)",
};

async function loadScoreboard() {
  try {
    const resp = await fetchWithRetry(SCOREBOARD_URL);
    const sb   = await resp.json();
    if (typeof sb !== "object" || !Array.isArray(sb.weeks)) {
      throw new Error("Scoreboard JSON shape invalid");
    }
    renderScoreboard(sb);
  } catch (e) {
    // Scoreboard is non-critical — show a friendly placeholder rather than
    // breaking the page if the file is missing on a fresh deploy.
    const tbody = document.getElementById("scoreboard-tbody");
    if (tbody) {
      tbody.innerHTML = "";
      const tr = document.createElement("tr");
      const td = document.createElement("td");
      td.colSpan = 6;
      td.className = "scoreboard-empty";
      td.textContent = "Scoreboard data not yet available. It updates every Friday morning after each draw.";
      tr.appendChild(td);
      tbody.appendChild(tr);
    }
    console.error("[thursday-numbers] could not load scoreboard:", e);
  }
}

function renderScoreboard(sb) {
  // Summary stat cards
  const agg = sb.aggregate || {};
  document.getElementById("sb-weeks").textContent  = sb.weeks_scored ?? "—";
  document.getElementById("sb-games").textContent  = sb.games_scored ?? "—";

  const prizeCount = agg.any_prize_games ?? 0;
  const prizeRate  = agg.any_prize_rate  ?? 0;
  document.getElementById("sb-prizes").textContent = `${prizeCount} (${(prizeRate * 100).toFixed(1)}%)`;

  const best = agg.best_week;
  document.getElementById("sb-best").textContent =
    best && best.best_division ? `Div ${best.best_division}` : "—";

  // Pending notice (entries generated after the latest known draw)
  const pendEl = document.getElementById("sb-pending");
  if (pendEl) {
    pendEl.textContent = "";
    if (Array.isArray(sb.pending_weeks) && sb.pending_weeks.length > 0) {
      pendEl.textContent =
        `${sb.pending_weeks.length} pick batch(es) generated after the most recent recorded draw — waiting for the next draw to score.`;
    }
  }

  // Pure-chance baseline: what a random player buying the same number of
  // games would expect. Matching it is the expected outcome — the whole
  // point of publishing this scoreboard.
  const baselineEl = document.getElementById("sb-baseline");
  if (baselineEl) {
    const games = sb.games_scored ?? 0;
    if (games > 0) {
      const expected = (games * P_ANY_PRIZE).toFixed(1);
      baselineEl.textContent =
        `Pure-chance baseline: ~${expected} prize wins expected from ${games} games ` +
        `(≈1-in-44 odds per game). Actual: ${prizeCount}. Tracking the baseline is the ` +
        `expected result — no pick strategy changes the odds.`;
    } else {
      baselineEl.textContent = "";
    }
  }

  renderDivisionChart(agg.division_hits || {});
  renderScoreboardTable(sb.weeks || []);
}

function renderDivisionChart(divisionHits) {
  if (!window.Chart) { ensureChart(() => renderDivisionChart(divisionHits)); return; }

  const labels = ["1", "2", "3", "4", "5", "6", "7", "8", "9"];
  const data   = labels.map(d => divisionHits[d] || 0);

  destroyChart("divisions");
  const canvas = document.getElementById("chart-divisions");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");

  charts["divisions"] = new Chart(ctx, {
    type: "bar",
    data: {
      labels: labels.map(d => DIVISION_LABELS[d] || `Div ${d}`),
      datasets: [{
        label: "Games won at this division",
        // Higher divisions (Div 1 best) shaded warmer; lower divisions cooler.
        // Mirrors the hot/cold colour vocabulary used elsewhere in the app.
        backgroundColor: ["#fbbf24cc", "#f97316cc", "#ef4444cc", "#ec4899cc",
                          "#a855f7cc", "#8b5cf6cc", "#6366f1cc", "#3b82f6cc", "#38bdf8cc"],
        borderColor:     ["#fbbf24",   "#f97316",   "#ef4444",   "#ec4899",
                          "#a855f7",   "#8b5cf6",   "#6366f1",   "#3b82f6",   "#38bdf8"],
        borderWidth: 1,
        data,
      }]
    },
    options: chartOptions("Division hits", "Division", "Games"),
  });
  describeChart("chart-divisions", "prize wins by division", labels.map(d => `Division ${d}`), data);
}

function renderScoreboardTable(weeks) {
  const tbody = document.getElementById("scoreboard-tbody");
  if (!tbody) return;
  tbody.innerHTML = "";

  if (weeks.length === 0) {
    const tr = document.createElement("tr");
    const td = document.createElement("td");
    td.colSpan = 6;
    td.className = "scoreboard-empty";
    td.textContent = "No weeks scored yet — the first email goes out Thursday.";
    tr.appendChild(td);
    tbody.appendChild(tr);
    return;
  }

  // Newest first
  const sorted = [...weeks].sort((a, b) =>
    (b.matched_draw?.date || "").localeCompare(a.matched_draw?.date || "")
  );

  for (const w of sorted) {
    const summaryRow = buildScoreboardSummaryRow(w);
    const detailRow  = buildScoreboardDetailRow(w);
    summaryRow.addEventListener("click", () => {
      const expanded = detailRow.classList.toggle("expanded");
      summaryRow.classList.toggle("expanded", expanded);
      summaryRow.querySelector(".scoreboard-chevron").setAttribute("aria-expanded", String(expanded));
    });
    tbody.appendChild(summaryRow);
    tbody.appendChild(detailRow);
  }
}

// One scannable row per week. The chevron is a real button, so the keyboard and
// screen readers can open a week too. The click handler is on the whole row (the
// button's click bubbles up to it), so clicking anywhere on the row works.
function buildScoreboardSummaryRow(w) {
  const tr = document.createElement("tr");
  tr.className = "scoreboard-row";

  const tdChevron = document.createElement("td");
  const chevron = document.createElement("button");
  chevron.type = "button";
  chevron.className = "scoreboard-chevron";
  chevron.textContent = "▸";
  chevron.setAttribute("aria-expanded", "false");
  chevron.setAttribute("aria-label", `Picks emailed for the ${formatDate(w.matched_draw.date)} draw`);
  tdChevron.appendChild(chevron);

  const tdDate = document.createElement("td");
  tdDate.textContent = formatDate(w.matched_draw.date);

  const tdNum = document.createElement("td");
  const strong = document.createElement("strong");
  strong.textContent = `#${w.matched_draw.draw}`;
  tdNum.appendChild(strong);

  const tdBalls = document.createElement("td");
  const ballsWrap = document.createElement("div");
  ballsWrap.className = "draw-balls";
  for (const b of w.matched_draw.main) {
    const s = document.createElement("span");
    s.className = "draw-ball draw-ball-actual";
    s.textContent = b;
    ballsWrap.appendChild(s);
  }
  const sep = document.createElement("span");
  sep.className = "draw-separator";
  sep.textContent = "│";
  ballsWrap.appendChild(sep);
  const pbBall = document.createElement("span");
  pbBall.className = "draw-ball pb-ball";
  pbBall.textContent = w.matched_draw.powerball;
  ballsWrap.appendChild(pbBall);
  tdBalls.appendChild(ballsWrap);

  const tdDiv = document.createElement("td");
  const divBadge = document.createElement("span");
  if (w.best_division) {
    divBadge.className = "div-badge div-win";
    divBadge.textContent = `Div ${w.best_division}`;
  } else {
    divBadge.className = "div-badge div-none";
    divBadge.textContent = "—";
  }
  tdDiv.appendChild(divBadge);

  const tdAny = document.createElement("td");
  tdAny.textContent = `${w.any_prize_count} / ${w.games.length}`;

  tr.appendChild(tdChevron);
  tr.appendChild(tdDate);
  tr.appendChild(tdNum);
  tr.appendChild(tdBalls);
  tr.appendChild(tdDiv);
  tr.appendChild(tdAny);
  return tr;
}

// Initially hidden — expanded via the .expanded class on the parent row.
// Shows the actual 18 picks emailed for that draw, with main balls rendered
// green when they matched the drawn balls, and the PB rendered with a green
// ring when it matched. This is the visible answer to "where did these
// numbers come from?" — they came from the site's Thursday email workflow.
function buildScoreboardDetailRow(w) {
  const tr = document.createElement("tr");
  tr.className = "scoreboard-detail";

  const td = document.createElement("td");
  td.colSpan = 6;

  const drawnMain = new Set(w.matched_draw.main);

  const header = document.createElement("p");
  header.className = "scoreboard-detail-header";
  header.textContent =
    `The 18 picks emailed for the ${formatDate(w.matched_draw.date)} draw. ` +
    `Green = a picked ball matched the actual winning number.`;
  td.appendChild(header);

  const grid = document.createElement("div");
  grid.className = "scoreboard-picks-grid";

  for (const g of w.games) {
    const card = document.createElement("div");
    card.className = "scoreboard-pick-card";

    const label = document.createElement("span");
    label.className = "scoreboard-pick-game";
    label.textContent = `Game ${g.game}`;

    const ballsWrap = document.createElement("div");
    ballsWrap.className = "scoreboard-pick-balls";

    for (const b of g.main) {
      const ball = document.createElement("span");
      ball.className = drawnMain.has(b) ? "ball-sm main matched" : "ball-sm main";
      ball.textContent = b;
      ballsWrap.appendChild(ball);
    }

    const sep = document.createElement("span");
    sep.className = "scoreboard-pick-sep";
    sep.textContent = "│";
    ballsWrap.appendChild(sep);

    const pbBall = document.createElement("span");
    pbBall.className = g.pb_match ? "ball-sm pb matched" : "ball-sm pb";
    pbBall.textContent = g.powerball;
    ballsWrap.appendChild(pbBall);

    const divBadge = document.createElement("span");
    if (g.division) {
      divBadge.className = "div-badge div-win";
      divBadge.textContent = `Div ${g.division}`;
    } else {
      divBadge.className = "div-badge div-none";
      const matchSummary = g.main_matches + (g.pb_match ? " main + PB" : " main");
      divBadge.textContent = matchSummary;
    }

    card.appendChild(label);
    card.appendChild(ballsWrap);
    card.appendChild(divBadge);
    grid.appendChild(card);
  }

  td.appendChild(grid);
  tr.appendChild(td);
  return tr;
}

// ─── History tab ─────────────────────────────────────────────────────────────
function setupHistory() {
  histFiltered = [...draws].reverse(); // newest first
  document.getElementById("hist-total").textContent = draws.length;

  document.getElementById("hist-search").addEventListener("input", e => {
    const q = e.target.value.toLowerCase();
    histFiltered = draws.filter(d =>
      String(d.draw).includes(q) ||
      d.date.includes(q) ||
      d.main.some(b => String(b) === q.trim())
    ).reverse();
    histPage = 1;
    renderHistoryTable();
  });

  document.getElementById("hist-per-page").addEventListener("change", e => {
    histPerPage = +e.target.value;
    histPage = 1;
    renderHistoryTable();
  });

  renderHistoryTable();
}

function renderHistoryTable() {
  const hotSet = new Set(hotMain);
  const start  = (histPage - 1) * histPerPage;
  const page   = histFiltered.slice(start, start + histPerPage);
  const tbody  = document.getElementById("history-tbody");

  tbody.innerHTML = "";
  for (const d of page) {
    const tr = document.createElement("tr");

    const tdNum = document.createElement("td");
    const strong = document.createElement("strong");
    strong.textContent = `#${d.draw}`;
    tdNum.appendChild(strong);

    const tdDate = document.createElement("td");
    tdDate.textContent = formatDate(d.date);

    const tdBalls = document.createElement("td");
    const drawBalls = document.createElement("div");
    drawBalls.className = "draw-balls";
    for (const b of d.main) {
      const s = document.createElement("span");
      s.className = hotSet.has(b) ? "draw-ball hot" : "draw-ball";
      s.textContent = b;
      drawBalls.appendChild(s);
    }
    const histSep = document.createElement("span");
    histSep.className = "draw-separator hist-pb-inline";
    histSep.textContent = "│";
    drawBalls.appendChild(histSep);
    const pbInline = document.createElement("span");
    pbInline.className = "draw-ball pb-ball hist-pb-inline";
    pbInline.textContent = d.powerball;
    drawBalls.appendChild(pbInline);
    tdBalls.appendChild(drawBalls);

    const tdPb = document.createElement("td");
    tdPb.className = "hist-pb-col";
    const pbCol = document.createElement("span");
    pbCol.className = "draw-ball pb-ball";
    pbCol.textContent = d.powerball;
    tdPb.appendChild(pbCol);

    tr.appendChild(tdNum);
    tr.appendChild(tdDate);
    tr.appendChild(tdBalls);
    tr.appendChild(tdPb);
    tbody.appendChild(tr);
  }

  renderPagination();
}

function renderPagination() {
  const total = Math.ceil(histFiltered.length / histPerPage);
  const pag   = document.getElementById("hist-pagination");

  pag.innerHTML = "";
  if (total <= 1) return;

  const pages = [];
  if (histPage > 1) pages.push({ label: "←", p: histPage - 1, name: "Previous page" });
  for (let p = Math.max(1, histPage - 2); p <= Math.min(total, histPage + 2); p++) {
    pages.push({ label: String(p), p, active: p === histPage });
  }
  if (histPage < total) pages.push({ label: "→", p: histPage + 1, name: "Next page" });

  for (const { label, p, active, name } of pages) {
    const btn = document.createElement("button");
    btn.className = `page-btn${active ? " active" : ""}`;
    btn.dataset.p = p;
    btn.textContent = label;
    btn.setAttribute("aria-label", name || `Page ${label}`);
    if (active) btn.setAttribute("aria-current", "page");
    btn.addEventListener("click", () => {
      histPage = +btn.dataset.p;
      renderHistoryTable();
      document.getElementById("tab-history").scrollIntoView({ behavior: "smooth", block: "start" });
    });
    pag.appendChild(btn);
  }
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

// Approximate p-value from a standard-normal Z score (upper tail).
// Uses the Abramowitz & Stegun rational approximation (max error 7.5e-8).
// Used by computeChiSquared() via the Wilson–Hilferty transformation.
function chiApproxPValue(z) {
  if (z < -6) return 1;
  if (z >  6) return 0;
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const poly = t * (0.319381530 +
               t * (-0.356563782 +
               t * (1.781477937 +
               t * (-1.821255978 +
               t * 1.330274429))));
  const pdf = Math.exp(-0.5 * z * z) / Math.sqrt(2 * Math.PI);
  const upper = pdf * poly;
  return z >= 0 ? upper : 1 - upper;
}

// Cryptographically-uniform float in [0, 1) via crypto.getRandomValues.
// A full 32-bit integer divided by 2^32 maps each outcome to an equal-width bin
// (no modulo bias); residual bias is below 2^-32 — immaterial, and a genuine
// upgrade over the Math.random() PRNG it replaces.
function secureRandom() {
  return crypto.getRandomValues(new Uint32Array(1))[0] / 4294967296; // 2^32
}

// Weighted sampling without replacement (probability proportional to .w field).
// pool: [{ball, w}, ...]; returns array of n ball numbers.
function weightedSample(pool, n) {
  const p = pool.map(x => ({ ball: x.ball, w: x.w }));
  const result = [];
  while (result.length < n && p.length > 0) {
    const total = p.reduce((s, x) => s + x.w, 0);
    let r = secureRandom() * total;
    for (let i = 0; i < p.length; i++) {
      r -= p[i].w;
      if (r <= 0 || i === p.length - 1) {
        result.push(p[i].ball);
        p.splice(i, 1);
        break;
      }
    }
  }
  return result;
}

function sample(arr, n) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(secureRandom() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a.slice(0, n);
}

function formatDate(iso) {
  const [y, m, d] = iso.split("-");
  return `${d}/${m}/${y}`;
}

function chartOptions(title, xLabel, yLabel) {
  return {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: { display: false },
      title: { display: false },
      tooltip: {
        backgroundColor: "#22263a",
        borderColor: "#2d3148",
        borderWidth: 1,
        titleColor: "#e2e8f0",
        bodyColor: "#8892a4",
      }
    },
    scales: {
      x: {
        ticks: { color: "#8892a4", font: { size: 11 } },
        grid:  { color: "#1e2235" },
        title: { display: true, text: xLabel, color: "#8892a4", font: { size: 12 } },
      },
      y: {
        ticks: { color: "#8892a4", font: { size: 11 } },
        grid:  { color: "#1e2235" },
        title: { display: true, text: yLabel, color: "#8892a4", font: { size: 12 } },
        beginAtZero: true,
      },
    },
  };
}

// Chart.js loads async; defer chart rendering until it's available so a fast
// tab-click on a slow connection can't throw + leave a permanently blank chart.
// When Chart.js is already loaded (the normal case), cb runs immediately — no
// behaviour change. Otherwise poll and render as soon as it arrives. After 10s,
// say so on the page, but keep checking in case it's only a slow connection.
function ensureChart(cb) {
  if (window.Chart) { cb(); return; }
  let waited = 0;
  const iv = setInterval(() => {
    if (window.Chart) { clearInterval(iv); showChartsMissing(false); cb(); }
    else if ((waited += 100) === 10000) showChartsMissing(true);
    else if (waited >= 60000) clearInterval(iv);  // give up after a minute
  }, 100);
}

function showChartsMissing(missing) {
  document.querySelectorAll(".chart-missing").forEach(el => el.remove());
  if (!missing) return;
  document.querySelectorAll(".chart-wrap").forEach(wrap => {
    const p = document.createElement("p");
    p.className = "chart-missing";
    p.textContent = "This chart couldn't load. Try refreshing the page.";
    wrap.appendChild(p);
  });
}

// Screen readers can't see a canvas, so give it the same values as text.
function describeChart(canvasId, what, labels, values) {
  document.getElementById(canvasId).setAttribute("aria-label",
    `Bar chart: ${what}. ` + labels.map((label, i) => `${label}: ${values[i]}`).join(", "));
}

function destroyChart(key) {
  if (charts[key]) { charts[key].destroy(); delete charts[key]; }
}

// Render a list of balls with frequency counts into a container element.
// Uses DOM construction rather than innerHTML to safely handle JSON-sourced data.
function renderBallRow(el, balls, cssClass, freqMap) {
  el.innerHTML = "";
  for (const b of balls) {
    const pair = document.createElement("span");
    pair.className = "ball-pair";
    const ballEl = document.createElement("span");
    ballEl.className = `ball ${cssClass}`;
    ballEl.textContent = b;
    const freqEl = document.createElement("span");
    freqEl.className = "ball ball-freq";
    freqEl.textContent = `${freqMap[b]}x`;
    pair.appendChild(ballEl);
    pair.appendChild(freqEl);
    el.appendChild(pair);
  }
}

function showLoading() {
  const el = document.createElement("div");
  el.id = "loading-indicator";
  el.className = "loading-indicator";
  el.setAttribute("role", "status");
  el.textContent = "Loading draw data…";
  document.body.appendChild(el);  // floats over the page (see style.css), so nothing moves
}

function hideLoading() {
  const el = document.getElementById("loading-indicator");
  if (el) el.remove();
}

function showError(msg) {
  hideLoading();
  const main = document.querySelector("main");
  main.innerHTML = "";
  const div = document.createElement("div");
  div.className = "error-msg";
  div.setAttribute("role", "alert");
  div.textContent = `⚠️ ${msg}`;
  main.appendChild(div);
}
