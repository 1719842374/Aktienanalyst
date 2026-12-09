/**
 * The recession score for a fixed Google Trends print stays byte-equal to the fixture.
 * fetchNote is not part of the score. Run: npx tsx script/test-recession-score-pin.ts
 */
import { readFileSync } from "node:fs";
import { GOOGLE_TRENDS_RATE_LIMIT_NA } from "../server/cache/google-trends-pytrends";
import {
  anchoredRecessionProbability,
  googleReading,
  probabilityFromNet,
  scoredTotals,
  vixReading,
  type IndicatorResult,
} from "../server/recession";

let failed = 0;
function check(name: string, condition: boolean, detail = "") {
  if (condition) console.log(`  ✅ ${name}`);
  else {
    failed++;
    console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

function scoreOf(reading: IndicatorResult) {
  return {
    value: reading.value,
    rawScore: reading.rawScore,
    weight: reading.weight,
    weightedScore: reading.weightedScore,
    maxWeighted: reading.maxWeighted,
    zone: reading.zone,
    available: reading.available !== false,
  };
}

function group(indicators: IndicatorResult[]) {
  const totals = scoredTotals(indicators);
  return { net: totals.net, max: totals.max, probability: probabilityFromNet(totals.net, totals.max) };
}

function pin() {
  const vix = vixReading(31);
  const source = "cached";
  const fresh = { ageHours: 30, isStale: true };
  return {
    google: {
      low: scoreOf(googleReading(20)),
      floor: scoreOf(googleReading(30)),
      normal: scoreOf(googleReading(59.1)),
      high: scoreOf(googleReading(60)),
      top: scoreOf(googleReading(75)),
      extreme: scoreOf(googleReading(80)),
      closed: scoreOf(googleReading(null)),
      reason: scoreOf(googleReading(null, "Google Trends (N/A)", undefined, GOOGLE_TRENDS_RATE_LIMIT_NA)),
    },
    vix31: scoreOf(vix),
    correction: {
      closed: group([vix, googleReading(null)]),
      neutral: group([vix, googleReading(50, source, fresh)]),
      panic: group([vix, googleReading(80)]),
      calm: group([vix, googleReading(20)]),
    },
    anchor: anchoredRecessionProbability(-6, 8, 12.5),
  };
}

const text = `${JSON.stringify(pin(), null, 2)}\n`;
const file = readFileSync(new URL("./fixtures/recession-score-pin.json", import.meta.url), "utf8");
console.log("\n=== recession score fixture ===");
check("the pinned score is byte-equal", text === file, text === file ? "" : "fixture differs");

const plain = googleReading(59.1, "cached", { ageHours: 20, isStale: false });
const noted = googleReading(59.1, "cached", { ageHours: 20, isStale: false }, undefined, GOOGLE_TRENDS_RATE_LIMIT_NA);
check("fetchNote does not change the Google Trends score", plain.rawScore === noted.rawScore && plain.weight === noted.weight && plain.weightedScore === noted.weightedScore && plain.maxWeighted === noted.maxWeighted && plain.value === noted.value && plain.zone === noted.zone && noted.fetchNote === GOOGLE_TRENDS_RATE_LIMIT_NA && plain.fetchNote == null);

console.log(failed ? `\n${failed} Fehler` : "\nrecession score pin green");
process.exit(failed ? 1 : 0);
