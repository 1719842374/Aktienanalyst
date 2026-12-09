/**
 * Lage-Satz folgt der #562-Rechnung (Badge, sonst gespeichertes Rating, sonst n/a).
 * signal_v1 bleibt nur auf gefüllten Heimatbörsen-Reihen. Keine neue Formel.
 *
 * Run: npx tsx --tsconfig script/tsconfig.jsx.json script/test-lage-signal-pass.ts
 */
import { buildFazit } from "../server/exec-summary";
import { s17VerdictFromAnalysis } from "../server/exec-summary-attach";
import { deriveSignalV1, signalV1ForResponse } from "../server/backtest/signal";
import { overallRatingFromScore } from "../shared/bias-fixes";

let failed = 0;
function check(name: string, cond: boolean, detail?: string) {
  if (cond) console.log(`  ok ${name}`);
  else {
    failed++;
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

function lage(analysis: Record<string, unknown>): string {
  return buildFazit({
    ticker: String(analysis.ticker),
    companyName: String(analysis.companyName),
    price: 100,
    s17Verdict: s17VerdictFromAnalysis(analysis),
  }).lage;
}

console.log("\n=== SCOTF: Rating in den Lage-Satz ===");
const scotf = {
  ticker: "SCOTF",
  companyName: "Scout24",
  historyDataSource: "yahoo-home",
  biasFix: { overallRating: overallRatingFromScore(6.6), overallScore: 6.6 },
};
check("6,60 ist LEICHT ATTRAKTIV", scotf.biasFix.overallRating === "LEICHT ATTRAKTIV");
const scotfLage = lage(scotf);
check("SCOTF sagt das Rating, nicht neutral", scotfLage.startsWith("Scout24 ist leicht attraktiv.") && !/ist neutral/.test(scotfLage), scotfLage);
const scotfOhne = lage({ ticker: "SCOTF", companyName: "Scout24", historyDataSource: "yahoo-home" });
check("gefüllte Reihe ohne Rating sagt n/a", scotfOhne.startsWith("Scout24 ist n/a.") && !/ist neutral/.test(scotfOhne), scotfOhne);

console.log("\n=== Ungefüllte Ticker: Satz aus dem gespeicherten Rating, kein Signal-Feld ===");
for (const ticker of ["AAPL", "NVO", "ASML", "TM", "VOD.L", "SPY"]) {
  const sentence = lage({ ticker, companyName: ticker, historyDataSource: "fmp", biasFix: { overallRating: "ATTRAKTIV" } });
  check(`${ticker} Lage-Satz nimmt das gespeicherte Rating`, sentence.startsWith(`${ticker} ist attraktiv.`), sentence);
  check(`${ticker} kein Signal-Feld`, signalV1ForResponse("fmp", {
    dataComplete: { overall: true }, dcfApplicable: true, invDcf: 80, price: 100,
    fiscalQualifies: false, cappedBy: null, cappedBySeverity: null, crv: 1.2,
  }) === undefined);
  check(`${ticker} yahoo bleibt ohne Signal-Feld`, signalV1ForResponse("yahoo", {
    dataComplete: { overall: true }, dcfApplicable: true, invDcf: 80, price: 100,
    fiscalQualifies: false, cappedBy: null, cappedBySeverity: null, crv: 1.2,
  }) === undefined);
}

console.log("\n=== gespeichertes Rating vor gesetztem Urteil, Formel unangetastet ===");
const pinned = lage({ ticker: "AAPL", companyName: "Apple", historyDataSource: "yahoo-home", s17Verdict: "NEUTRAL", biasFix: { overallRating: "LEICHT ATTRAKTIV" } });
check("gespeichertes Rating gewinnt vor explizitem NEUTRAL", pinned.startsWith("Apple ist leicht attraktiv."), pinned);
const explicitOnly = lage({ ticker: "AAPL", companyName: "Apple", s17Verdict: "NEUTRAL" });
check("ohne Rating bleibt ein gesetztes NEUTRAL", explicitOnly.startsWith("Apple ist neutral."), explicitOnly);
check("Schwelle 6,5 unverändert", overallRatingFromScore(6.49) === "NEUTRAL" && overallRatingFromScore(6.5) === "LEICHT ATTRAKTIV");

console.log("\n=== signal_v1: dieselbe Regel, nur durchgereicht ===");
const avoidInput = {
  dataComplete: { overall: true }, dcfApplicable: true, invDcf: 80, price: 100,
  fiscalQualifies: false, cappedBy: null, cappedBySeverity: null as const, crv: 3,
};
check("Regel bleibt Avoid", deriveSignalV1(avoidInput) === "Avoid");
const published = signalV1ForResponse("yahoo-home", avoidInput);
check("gefüllte Reihe zeigt Avoid", published?.value === "Avoid" && published.reason === null, JSON.stringify(published));
const gap = signalV1ForResponse("fmp-home", {
  dataComplete: { overall: false }, dcfApplicable: false, invDcf: null, price: 100,
  fiscalQualifies: false, cappedBy: null, cappedBySeverity: null, crv: null,
});
check("fehlende Eingaben sind n/a mit Grund", gap?.value === null && gap?.reason === "Reverse-DCF und CRV fehlt", gap?.reason);

if (failed > 0) {
  console.error(`\n${failed} checks failed`);
  process.exit(1);
}
console.log("\nall checks passed");
