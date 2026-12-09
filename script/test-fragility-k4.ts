/**
 * K4 = Porter-Avg.-Score aus S13, Abbildung auf 0–100.
 * Kein Live-Call. Ausführen: npx tsx script/test-fragility-k4.ts
 */
import { readFileSync } from "node:fs";
import type { PorterForce, StockAnalysis } from "../shared/schema";
import {
  fragilityToPorterThreat,
  porterAverageThreat,
  porterFragilityFromForces,
  porterThreatToFragility,
} from "../shared/fragility-k4";
import { attachFragility, buildFragilityShell } from "../server/fragility-attach";
import {
  FRAGILITY_PORTER_MISSING,
  FRAGILITY_REFERENCE_MISSING,
  FRAGILITY_SEC_LLM_APPROVED,
  FRAGILITY_SEC_LLM_REASON,
  fragilityIndexValue,
  mapRevenueSegmentSource,
  naComponent,
} from "../shared/fragility-contract";

let failed = 0;
function check(name: string, condition: boolean, detail?: string) {
  if (condition) console.log(`  ✅ ${name}`);
  else {
    failed++;
    console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

function forces(scores: number[]): PorterForce[] {
  return scores.map((score, i) => ({
    name: `Kraft ${i + 1}`,
    rating: score <= 2 ? "Low" : score <= 3 ? "Medium" : "High",
    score,
    reasoning: "Fixture",
  }));
}

console.log("\n=== K4 Porter-Abbildung ===");
check("Bedrohung 1 → Fragilität 0", porterThreatToFragility(1) === 0);
check("Bedrohung 3 → Fragilität 50", porterThreatToFragility(3) === 50);
check("Bedrohung 5 → Fragilität 100", porterThreatToFragility(5) === 100);
check("Außerhalb der Skala ist kein Wert", porterThreatToFragility(0) === null && porterThreatToFragility(7) === null);
check("Leere Kräfte → n/a", porterFragilityFromForces([]) === null && porterFragilityFromForces(undefined) === null);

const avg = porterAverageThreat(forces([2, 2, 3, 2, 3]));
const mapped = avg == null ? null : porterThreatToFragility(avg);
check("Mittel 2,4 wie in S13 vor der Rundung", avg === 2.4, String(avg));
check("Mittel 2,4 → 35", mapped === 35, String(mapped));
check("Rückrechnung trifft das Mittel", mapped != null && fragilityToPorterThreat(mapped) === 2.4);

const strong = porterFragilityFromForces(forces([1, 1, 1, 1, 2]));
const weak = porterFragilityFromForces(forces([4, 5, 5, 4, 5]));
check(
  "Starke Position (niedrige Bedrohung) ist weniger fragil als Vulnerable",
  strong != null && weak != null && strong.fragility < weak.fragility,
  `${strong?.fragility} vs ${weak?.fragility}`,
);

console.log("\n=== Hülle ohne Referenzset ===");
const shell = buildFragilityShell({
  porterForces: forces([2, 2, 3, 2, 3]),
  revenueSegmentsSource: "fmp",
  revenueSegments: [{ name: "iPhone", revenue: 1, percentage: 50, source: "fmp" }],
  reference: null,
});
check("Index bleibt n/a", shell.status === "na" && shell.value === null && shell.level === null);
check("Grund ist das fehlende Set", shell.naReason === FRAGILITY_REFERENCE_MISSING);
check("Schwellen sind null, n ist 0", shell.reference.thresholds === null && shell.reference.n === 0 && shell.reference.asOf === null);
check("K4 trägt die Abbildung und zählt im Gewicht", shell.components.k4.status === "ok" && shell.components.k4.percentile === 35 && shell.weights.k4 === 0.25);
check("K4 ohne Diagnose-Felder", !("diagnosticOnly" in shell.components.k4) && !("raw" in shell.components.k4));
check("K1 ohne Perzentil", shell.components.k1.status === "na" && shell.components.k1.percentile === null);

const missingPorter = buildFragilityShell({ porterForces: [], reference: null });
check("Ohne Porter-Score ist K4 n/a mit Grund", missingPorter.components.k4.status === "na" && missingPorter.components.k4.reason === FRAGILITY_PORTER_MISSING);

const llm = buildFragilityShell({
  revenueSegmentsSource: "sec",
  revenueSegments: [{ name: "A", revenue: 1, percentage: 100, source: "sec" }],
  porterForces: forces([3, 3, 3, 3, 3]),
  reference: null,
});
check("sec wird zu sec-llm", mapRevenueSegmentSource("sec") === "sec-llm" && llm.components.k1.source === "sec-llm");
check("sec-llm ist nicht freigegeben", FRAGILITY_SEC_LLM_APPROVED === false && llm.components.k1.reason === FRAGILITY_SEC_LLM_REASON && llm.components.k1.percentile === null);
check("Auch dann bleibt der Index beim fehlenden Set", llm.naReason === FRAGILITY_REFERENCE_MISSING && llm.value === null);
const llmLive = buildFragilityShell({
  revenueSegmentsSource: "sec",
  revenueSegments: [{ name: "A", revenue: 1, percentage: 100, source: "sec" }],
  porterForces: forces([3, 3, 3, 3, 3]),
});
check(
  "Auch mit Set bleibt sec-llm ohne Perzentil",
  llmLive.components.k1.source === "sec-llm" && llmLive.components.k1.percentile === null && llmLive.components.k1.reason === FRAGILITY_SEC_LLM_REASON,
);
check("Soll-Satz exakt", FRAGILITY_REFERENCE_MISSING === "n/a – Referenzset v1 fehlt");

const withoutK1 = fragilityIndexValue({
  k1: naComponent("n/a"),
  k2: { status: "ok", source: null, percentile: 0 },
  k3: { status: "ok", source: null, percentile: 0 },
  k4: { status: "ok", source: null, percentile: 100 },
});
check("K2–K4 mit Abdeckung 0,75 ergeben einen Wert, K1 ist keine Sonderregel", withoutK1 != null && Math.abs(withoutK1 - 100 / 3) < 1e-9, String(withoutK1));
const onlyK4 = fragilityIndexValue({
  k1: naComponent("n/a"),
  k2: naComponent("n/a"),
  k3: naComponent("n/a"),
  k4: { status: "ok", source: null, percentile: 35 },
});
check("Nur K4 bleibt unter 0,75 und damit null", onlyK4 === null);

console.log("\n=== Fehlerisolation ===");
const blown = attachFragility({}, {
  build() {
    throw new Error("boom\n    at secretStack");
  },
});
check("Geworfene Ausnahme wird status error", blown.status === "error" && blown.value === null && blown.level === null);
check("Fehlertext ohne Zeilenumbruch", typeof blown.error === "string" && !blown.error.includes("\n") && blown.error.includes("boom"));
check("Hülle wirft nicht", true);

console.log("\n=== MSFT-Fixture, falls Porter-Kräfte drin sind ===");
{
  const raw = JSON.parse(readFileSync("script/fixtures/analysis-MSFT.json", "utf8")) as StockAnalysis;
  const porter = raw.moatAssessment?.porterForces;
  const fromFixture = porterFragilityFromForces(porter);
  if (!porter || porter.length === 0 || !fromFixture) {
    console.log("  · MSFT-Fixture ohne verwendbaren Porter-Score");
  } else {
    const shown = fromFixture.averageThreat.toFixed(1);
    console.log(`  · MSFT Porter-Avg. ${shown} / 5 → K4 ${fromFixture.fragility.toFixed(1)} (Kräfte ${fromFixture.forceCount})`);
    const via = buildFragilityShell({ porterForces: porter, reference: null });
    check("MSFT-K4 folgt der Abbildung", via.components.k4.percentile === fromFixture.fragility);
  }
}

console.log("\n=== AAPL, NVO, ASML, TM ===");
for (const ticker of ["AAPL", "NVO", "ASML", "TM"]) {
  const path = `script/fixtures/analysis-${ticker}.json`;
  try {
    const raw = JSON.parse(readFileSync(path, "utf8")) as StockAnalysis;
    const fromFixture = porterFragilityFromForces(raw.moatAssessment?.porterForces);
    if (!fromFixture) {
      console.log(`  · ${ticker}: Fixture ohne Porter-Score`);
      continue;
    }
    console.log(`  · ${ticker} Porter-Avg. ${fromFixture.averageThreat.toFixed(1)} / 5 → K4 ${fromFixture.fragility.toFixed(1)}`);
    check(`${ticker} K4 aus der Fixture`, buildFragilityShell({ porterForces: raw.moatAssessment?.porterForces, reference: null }).components.k4.percentile === fromFixture.fragility);
  } catch {
    console.log(`  · ${ticker}: keine Analyse-Fixture im Repo, kein Live-Lauf`);
  }
}

if (failed > 0) {
  console.error(`\n${failed} Checks fehlgeschlagen`);
  process.exit(1);
}
console.log("\nAlle K4-Checks grün");
