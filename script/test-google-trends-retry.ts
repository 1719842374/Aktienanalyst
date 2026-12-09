/**
 * F3-04 / #371: bounded SerpApi retry, then the existing pytrends path.
 * A 429 that still has a print inside 48h keeps that score and sets the n/a reason.
 * Run: npx tsx script/test-google-trends-retry.ts
 */
import { readFileSync } from "node:fs";
import {
  fetchGoogleTrendsWithRetry,
  googleTrendsBackoffMs,
  GOOGLE_TRENDS_BACKOFF_CAP_MS,
  GOOGLE_TRENDS_COOLDOWN_MS,
  GOOGLE_TRENDS_MAX_ATTEMPTS,
  GOOGLE_TRENDS_TOTAL_BUDGET_MS,
  resetGoogleTrendsRetryState,
} from "../server/cache/google-trends-retry";
import { GOOGLE_TRENDS_RATE_LIMIT_NA } from "../server/cache/google-trends-pytrends";
import {
  readGoogleTrendsCache,
  resetGoogleTrendsCache,
  writeGoogleTrendsCache,
} from "../server/cache/google-trends-cache";
import {
  googleReading,
  scoreGoogleTrendsForTests,
  setGoogleTrendsSleepForTests,
  setGoogleTrendsTransportForTests,
} from "../server/recession";

let failed = 0;
let total = 0;
function check(name: string, condition: boolean, detail = "") {
  total++;
  if (condition) console.log(`  ✅ ${name}`);
  else {
    failed++;
    console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

const OK_BODY = JSON.stringify({
  interest_over_time: {
    timeline_data: [
      { values: [{ extracted_value: 50 }] },
      { values: [{ extracted_value: 70 }] },
    ],
  },
});
const EMPTY_BODY = JSON.stringify({ interest_over_time: { timeline_data: [] } });

async function run(statuses: Array<[number, string, string?, number?]>, clock = { t: 0 }) {
  let i = 0;
  const sleeps: number[] = [];
  const timeouts: number[] = [];
  const out = await fetchGoogleTrendsWithRetry(
    timeoutMs => {
      const [status, body, retryAfter, dur] = statuses[Math.min(i, statuses.length - 1)];
      i += 1;
      timeouts.push(timeoutMs);
      if (dur) clock.t += Math.min(dur, timeoutMs);
      return { status, body, ...(retryAfter ? { retryAfter } : {}) };
    },
    ms => {
      sleeps.push(ms);
      clock.t += ms;
    },
    () => clock.t,
  );
  return { out, calls: i, sleeps, timeouts };
}

async function main(): Promise<void> {
console.log("\n=== bounded retry ===");
check("budget: 3 attempts, cap 2000 ms, total 15 s", GOOGLE_TRENDS_MAX_ATTEMPTS === 3 && GOOGLE_TRENDS_BACKOFF_CAP_MS === 2000 && GOOGLE_TRENDS_TOTAL_BUDGET_MS === 15_000);
check("backoff is 400 then 800", googleTrendsBackoffMs(1) === 400 && googleTrendsBackoffMs(2) === 800);

resetGoogleTrendsRetryState();
let res = await run([[200, OK_BODY]]);
check("200 first try → ok, 1 call, no sleep", res.out.reason === "ok" && res.out.status === 200 && res.calls === 1 && res.sleeps.length === 0);

resetGoogleTrendsRetryState();
res = await run([[429, ""], [429, ""], [200, OK_BODY]]);
check("429, 429, 200 → body after 3 calls", res.out.reason === "ok" && res.out.body === OK_BODY && res.calls === 3, JSON.stringify(res.out));
check("pauses are 400 ms then 800 ms", JSON.stringify(res.sleeps) === "[400,800]", JSON.stringify(res.sleeps));

resetGoogleTrendsRetryState();
const clock = { t: 0 };
res = await run([[429, ""]], clock);
check("429 × 3 → exhausted, exactly 3 calls", res.out.reason === "exhausted" && res.out.status === 429 && res.calls === 3);
res = await run([[200, OK_BODY]], clock);
check("next request inside cooldown → 0 SerpApi calls", res.calls === 0 && res.out.reason === "cooldown");
clock.t += GOOGLE_TRENDS_COOLDOWN_MS;
res = await run([[200, OK_BODY]], clock);
check("after 15 min cooldown → SerpApi is asked again", res.calls === 1 && res.out.reason === "ok");

resetGoogleTrendsRetryState();
res = await run([[0, ""], [503, ""], [200, OK_BODY]]);
check("timeout and 503 are retried", res.calls === 3 && res.out.reason === "ok");

resetGoogleTrendsRetryState();
res = await run([[200, EMPTY_BODY]]);
check("200 with an empty timeline is not retried", res.calls === 1 && res.out.reason === "ok" && res.out.body === EMPTY_BODY);
res = await run([[200, OK_BODY]]);
check("an empty 200 sets no cooldown", res.calls === 1 && res.out.reason === "ok");

resetGoogleTrendsRetryState();
res = await run([[401, "{\"error\":\"Invalid API key\"}"]]);
check("401 is not retried", res.calls === 1 && res.out.reason === "ok" && res.out.status === 401);

resetGoogleTrendsRetryState();
let budgetClock = { t: 0 };
res = await run([[0, "", undefined, 60_000]], budgetClock);
check("a hanging attempt stays inside the 15 s budget", budgetClock.t <= 15_000, `elapsed=${budgetClock.t}`);
check("the first timeout is 12 s and later ones shrink", res.timeouts[0] === 12_000 && res.timeouts.every(t => t <= 15_000));

resetGoogleTrendsRetryState();
res = await run([[429, "", "3"], [200, OK_BODY]]);
check("Retry-After 3 s on 429 is used inside the budget", res.calls === 2 && JSON.stringify(res.sleeps) === "[3000]" && res.out.body === OK_BODY, JSON.stringify(res.sleeps));

resetGoogleTrendsRetryState();
budgetClock = { t: Date.parse("2026-10-25T12:00:00Z") };
res = await run([[503, "", "Sun, 25 Oct 2026 12:00:05 GMT"], [200, OK_BODY]], budgetClock);
check("Retry-After HTTP-date on 503 waits 5 s", res.calls === 2 && JSON.stringify(res.sleeps) === "[5000]" && res.out.reason === "ok", JSON.stringify(res.sleeps));

resetGoogleTrendsRetryState();
budgetClock = { t: 0 };
res = await run([[429, "", "60"], [200, OK_BODY]], budgetClock);
check("Retry-After 60 s over the budget does not sleep", res.calls === 1 && res.sleeps.length === 0 && res.out.reason === "retry-after-over-budget", JSON.stringify(res));
check("Retry-After over the budget starts the cooldown", (await run([[200, OK_BODY]], budgetClock)).out.reason === "cooldown");

resetGoogleTrendsRetryState();
let nested: string | null = null;
let nestedCall: Promise<{ reason: string }> | null = null;
await fetchGoogleTrendsWithRetry(() => {
  nestedCall = fetchGoogleTrendsWithRetry(() => ({ status: 200, body: OK_BODY }), () => {});
  return { status: 200, body: OK_BODY };
}, () => {});
nested = nestedCall ? (await nestedCall).reason : null;
check("a nested call while one is in flight is busy", nested === "busy");

console.log("\n=== 429 keeps a 20h last-good and sets the n/a reason ===");
{
  const savedKey = process.env.SERPAPI_KEY;
  const savedAlt = process.env.SERPAPI_API_KEY;
  process.env.SERPAPI_KEY = "test-not-a-secret";
  delete process.env.SERPAPI_API_KEY;
  resetGoogleTrendsRetryState();
  resetGoogleTrendsCache();
  const hour = 60 * 60 * 1000;
  writeGoogleTrendsCache({
    value: 59.1,
    timestamp: Date.now() - 20 * hour,
    source: "Google Trends via SerpApi (7d Ø=59.1, Latest=53, Peak=100)",
  });
  const plain = googleReading(59.1, "Google Trends via SerpApi (7d Ø=59.1, Latest=53, Peak=100)", { ageHours: 20, isStale: false });
  let serp = 0;
  const sleeps: number[] = [];
  setGoogleTrendsSleepForTests(ms => { sleeps.push(ms); });
  setGoogleTrendsTransportForTests(url => {
    if (url.includes("serpapi.com")) serp += 1;
    return { status: 429, body: "Too Many Requests" };
  });
  const reading = await scoreGoogleTrendsForTests();
  check("three SerpApi attempts, then pytrends, pauses 400 and 800", serp === 3 && JSON.stringify(sleeps) === "[400,800]", `serp=${serp} sleeps=${JSON.stringify(sleeps)}`);
  check("the last-good score matches googleReading and the n/a reason is set", reading.value === plain.value && reading.rawScore === plain.rawScore && reading.weight === plain.weight && reading.weightedScore === plain.weightedScore && reading.maxWeighted === plain.maxWeighted && reading.fetchNote === GOOGLE_TRENDS_RATE_LIMIT_NA && reading.available !== false, `${reading.value} ${reading.fetchNote}`);
  check("the cache still holds 59.1 and not the n/a reason", readGoogleTrendsCache()?.value === 59.1 && readGoogleTrendsCache()?.naReason == null);
  setGoogleTrendsTransportForTests(null);
  setGoogleTrendsSleepForTests(null);
  resetGoogleTrendsRetryState();
  resetGoogleTrendsCache();
  if (savedKey === undefined) delete process.env.SERPAPI_KEY;
  else process.env.SERPAPI_KEY = savedKey;
  if (savedAlt === undefined) delete process.env.SERPAPI_API_KEY;
  else process.env.SERPAPI_API_KEY = savedAlt;
}

console.log("\n=== wiring stays on the one score function ===");
{
  const src = readFileSync(new URL("../server/recession.ts", import.meta.url), "utf8");
  const body = src.slice(src.indexOf("function scoreGoogleTrends"), src.indexOf("function scoreCrowdLeg"));
  check("scoreGoogleTrends awaits the retry", src.includes("async function scoreGoogleTrends(): Promise<IndicatorResult>") && body.includes("await fetchGoogleTrendsWithRetry"));
  check("the SerpApi call still goes through trendsGet", body.includes("trendsGet(url, timeoutMs)") && body.includes("serpapi.com/search.json"));
  check("pytrends still follows a SerpApi miss", body.indexOf("readPytrendsOutcome") > body.indexOf("fetchGoogleTrendsWithRetry"));
}

console.log("\n=== the retry pause leaves the event loop free ===");
{
  resetGoogleTrendsRetryState();
  let ticked = false;
  setTimeout(() => { ticked = true; }, 0);
  const started = Date.now();
  const out = await fetchGoogleTrendsWithRetry(
    () => ({ status: 429, body: "" }),
    ms => new Promise(resolve => setTimeout(resolve, ms)),
    () => Date.now(),
  );
  const elapsed = Date.now() - started;
  check("budget and attempt count stay 3 inside 15 s", out.attempts === GOOGLE_TRENDS_MAX_ATTEMPTS && out.reason === "exhausted" && elapsed < GOOGLE_TRENDS_TOTAL_BUDGET_MS, `attempts=${out.attempts} elapsed=${elapsed}`);
  check("a timer ran during the retry pause", ticked === true && elapsed >= 1_200, `ticked=${ticked} elapsed=${elapsed}`);
  resetGoogleTrendsRetryState();
}

console.log(`\n${total - failed}/${total} passed`);
if (failed) process.exit(1);
}

main();
