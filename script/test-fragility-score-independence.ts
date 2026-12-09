/**
 * Score, Rating, Fazit-Ampel und Entry bleiben gleich, ob fragility dranhängt oder nicht.
 * Kein Live-Call. Ausführen: npx tsx script/test-fragility-score-independence.ts
 */
import { existsSync, readFileSync } from "node:fs";
import type { StockAnalysis } from "../shared/schema";
import { buildBiasDecision } from "../shared/bias-fixes";
import { buildFazitSignal, prepareFazitMetrics } from "../client/src/lib/fazit-signal";
import { execEntryLinesFromFazit } from "../client/src/lib/execEntryFromFazit";
import { fazitEntryForExport } from "../shared/fazit-entry";
import { buildFragilityShell, responseWithFragility } from "../server/fragility-attach";

let failed = 0;
function check(name: string, condition: boolean, detail?: string) {
  if (condition) console.log(`  ✅ ${name}`);
  else {
    failed++;
    console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

const SCORE_FILES = [
  "shared/bias-fixes.ts",
  "server/management-score.ts",
  "client/src/lib/fazit-signal.ts",
  "client/src/lib/execEntryFromFazit.ts",
  "shared/fazit-entry.ts",
];

console.log("\n=== Import-Verbot ===");
for (const file of SCORE_FILES) {
  const src = readFileSync(file, "utf8");
  check(`${file} enthält kein fragility`, !src.includes("fragility"));
}

const NEW_FILES = [
  "shared/fragility-k4.ts",
  "shared/fragility-contract.ts",
  "server/fragility-attach.ts",
];
console.log("\n=== Keine Ersatz-Eins ===");
for (const file of NEW_FILES) {
  const src = readFileSync(file, "utf8");
  check(`${file} ohne ?? 1`, !src.includes("?? 1"));
  check(`${file} ohne catch-Ersatz 1`, !src.includes(".catch(() => 1)") && !src.includes(".catch(() => 1)"));
}

console.log("\n=== Cache-Treffer hängt nur die Hülle an ===");
{
  const route = readFileSync("server/analyze-route.ts", "utf8");
  check("L1-Treffer", route.includes("return res.json(responseWithFragility(cached!.result))"));
  check("Disk-Treffer", route.includes("return res.json(responseWithFragility(served))"));
  check("Cache-Treffer wartet nicht auf responseWithFragility", !route.includes("await responseWithFragility"));
  const disk = readFileSync("server/disk-cache.ts", "utf8");
  check("CACHE_SCHEMA_VERSION unangetastet", disk.includes('CACHE_SCHEMA_VERSION = "2026-08-29-v2"'));
  const moatFn = route.slice(route.indexOf("function scoreMoat"), route.indexOf("function scoreMoat") + 2500);
  check("scoreMoat liest fragility nicht", !moatFn.includes("fragility"));
}

console.log("\n=== MSFT mit und ohne Feld ===");
{
  const raw = JSON.parse(readFileSync("script/fixtures/analysis-MSFT.json", "utf8")) as StockAnalysis;
  const before = JSON.stringify(raw);
  const fragility = buildFragilityShell({
    porterForces: raw.moatAssessment?.porterForces,
    revenueSegments: raw.revenueSegments,
    geoSegments: raw.geoSegments,
    revenueSegmentsSource: raw.revenueSegmentsSource,
    ticker: raw.ticker,
    sector: raw.sector,
  });
  const withField = { ...raw, fragility };
  check("Fixture selbst unverändert", JSON.stringify(raw) === before);
  const biasA = buildBiasDecision(raw);
  const biasB = buildBiasDecision(withField);
  check("buildBiasDecision deep-equal", JSON.stringify(biasA) === JSON.stringify(biasB));
  check("Gesamtscore gleich", biasA.overallScore === biasB.overallScore, `${biasA.overallScore} vs ${biasB.overallScore}`);
  check("Rating gleich", biasA.overallRating === biasB.overallRating, `${biasA.overallRating} vs ${biasB.overallRating}`);

  const metricsA = prepareFazitMetrics(raw);
  const metricsB = prepareFazitMetrics(withField);
  const fazitA = buildFazitSignal({ data: raw, ...metricsA });
  const fazitB = buildFazitSignal({ data: withField, ...metricsB });
  check("buildFazitSignal deep-equal", JSON.stringify(fazitA) === JSON.stringify(fazitB));
  check("S17-Ampel gleich", fazitA.rating === fazitB.rating, `${fazitA.rating} vs ${fazitB.rating}`);

  const entryA = JSON.stringify(execEntryLinesFromFazit(raw));
  const entryB = JSON.stringify(execEntryLinesFromFazit(withField));
  check("Entry-Zeilen gleich", entryA === entryB);
  check("PDF-Entry gleich", JSON.stringify(fazitEntryForExport(raw as never)) === JSON.stringify(fazitEntryForExport(withField as never)));
  check("scoring.finalScore unberührt", raw.scoring?.finalScore === withField.scoring?.finalScore);
  console.log(`  · MSFT Score ${biasA.overallScore} · Rating ${biasA.overallRating} · Ampel ${fazitA.rating}`);
  let customerLoads = 0;
  const cacheStarted = Date.now();
  const wrapped = responseWithFragility(raw, {
    loadCustomers: async () => {
      customerLoads += 1;
      await new Promise((resolve) => setTimeout(resolve, 55_000));
      return { customers: [], sourceLabel: null, reason: "Test ohne Filing" };
    },
  });
  check("Cache-Hülle blockiert nicht auf dem Filing", Date.now() - cacheStarted < 50 && customerLoads === 0, `${Date.now() - cacheStarted} ms, Aufrufe ${customerLoads}`);
  const { fragility: _added, ...rest } = wrapped;
  check("Cache-Hülle lässt alle übrigen Felder byte-gleich", JSON.stringify(rest) === before);
}

console.log("\n=== Weitere Fixtures, soweit vorhanden ===");
for (const ticker of ["AAPL", "NVO", "ASML", "TM"]) {
  const path = `script/fixtures/analysis-${ticker}.json`;
  if (!existsSync(path)) {
    console.log(`  · ${ticker}: keine Analyse-Fixture, kein Live-Lauf`);
    continue;
  }
  const raw = JSON.parse(readFileSync(path, "utf8")) as StockAnalysis;
  const before = JSON.stringify(raw);
  const wrapped = responseWithFragility(raw);
  const { fragility: _added, ...rest } = wrapped;
  check(`${ticker} übrige Felder byte-gleich`, JSON.stringify(rest) === before);
  check(`${ticker} Score gleich`, JSON.stringify(buildBiasDecision(raw)) === JSON.stringify(buildBiasDecision(wrapped)));
}

if (failed > 0) {
  console.error(`\n${failed} Checks fehlgeschlagen`);
  process.exit(1);
}
console.log("\nScore-Unabhängigkeit grün");
