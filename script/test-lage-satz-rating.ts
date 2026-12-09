/**
 * Lage-Satz und Podcast-Ampel folgen biasFix.overallRating.
 * Gesamtscore, Rating, Entry und finalScore bleiben byte-gleich.
 * Kein Netz. Kein POST /api/analyze und kein POST /api/podcast/script.
 *
 *   env -u FMP_API_KEY -u FRED_API_KEY -u RENDER_API_KEY -u OPENROUTER_API_KEY -u XAI_API_KEY npx tsx --tsconfig script/tsconfig.jsx.json script/test-lage-satz-rating.ts
 */
import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { buildFazit } from "../server/exec-summary";
import { buildExecSummaryInputFromAnalysis, s17VerdictFromAnalysis } from "../server/exec-summary-attach";
import { buildPodcastFacts } from "../shared/podcast-facts";
import { buildBiasDecision, overallRatingFromScore } from "../shared/bias-fixes";
import { fazitEntryForExport } from "../shared/fazit-entry";

let failed = 0;
function check(name: string, cond: boolean, detail?: string) {
  if (cond) console.log(`  ok ${name}`);
  else {
    failed++;
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

function scorePin(a: any): string {
  return JSON.stringify({
    finalScore: a?.scoring?.finalScore ?? null,
    overallScore: a?.biasFix?.overallScore ?? null,
    overallRating: a?.biasFix?.overallRating ?? null,
    maxEntryCrv3: a?.maxEntryCrv3 ?? null,
  });
}

function entryPin(a: any): string {
  try {
    return JSON.stringify(fazitEntryForExport(a) ?? null);
  } catch (err: any) {
    return `throw:${err?.message ?? err}`;
  }
}

function firstClause(lage: string): string {
  const match = lage.match(/^[^.]*\./);
  return match ? match[0] : lage;
}

function lageOf(analysis: Record<string, unknown>): string {
  return buildFazit(buildExecSummaryInputFromAnalysis(analysis)).lage;
}

function ampelOf(analysis: Record<string, unknown>): string | null {
  const facts = buildPodcastFacts({
    ticker: String(analysis.ticker ?? "X"),
    day: "2026-12-09",
    generatedAt: "2026-12-09T18:00:00.000Z",
    analysis,
    pestelLlm: null,
    management: null,
    managementInterpret: null,
    earningsBrief: null,
    regulatory: null,
    thesisStrength: null,
    policyContext: null,
    timedOut: [],
    sections: {
      analyze: true, pestelLlm: false, policyContext: false, management: false,
      managementInterpret: false, earningsBrief: false, regulatory: false, thesisStrength: false,
    },
  } as never, new Date("2026-12-09T18:00:00.000Z"), null);
  const spoken = facts.values.ampel;
  const measured = facts.measures?.ampel ?? null;
  assert.equal(measured, spoken);
  return spoken;
}

console.log("\n=== Schwellen unverändert ===");
check("8 ist ATTRAKTIV", overallRatingFromScore(8) === "ATTRAKTIV");
check("6,5 ist LEICHT ATTRAKTIV", overallRatingFromScore(6.5) === "LEICHT ATTRAKTIV");
check("6,49 ist NEUTRAL", overallRatingFromScore(6.49) === "NEUTRAL");
check("4,5 ist NEUTRAL", overallRatingFromScore(4.5) === "NEUTRAL");
check("4,49 ist UNATTRAKTIV", overallRatingFromScore(4.49) === "UNATTRAKTIV");
check("3 ist UNATTRAKTIV", overallRatingFromScore(3) === "UNATTRAKTIV");
check("2,99 ist STARK UNATTRAKTIV", overallRatingFromScore(2.99) === "STARK UNATTRAKTIV");
const untouched = execSync("git diff --name-only origin/main -- shared/bias-fixes.ts shared/fazit-entry.ts shared/schema.ts server/analyze-route.ts client/src/lib/fazit-signal.ts server/researcher.ts").toString().trim();
check("Score-, Rating-, Entry-Dateien und researcher.ts ohne Diff", untouched === "", untouched);

console.log("\n=== Ableitung, ohne Marktlauf ===");
const base = { ticker: "AAPL", companyName: "Apple", currentPrice: 100, scoring: { finalScore: 70 }, maxEntryCrv3: 90 };
for (const rating of ["ATTRAKTIV", "LEICHT ATTRAKTIV", "NEUTRAL", "UNATTRAKTIV", "STARK UNATTRAKTIV"]) {
  const row = { ...base, biasFix: { overallRating: rating, overallScore: 1 } };
  const lage = lageOf(row);
  check(`${rating} im Lage-Satz`, lage.startsWith(`Apple ist ${rating.toLowerCase()}.`), lage);
  check(`${rating} in der Ampel`, ampelOf(row) === rating, String(ampelOf(row)));
  check(`${rating} lässt den Pin stehen`, scorePin(row) === scorePin({ ...base, biasFix: { overallRating: rating, overallScore: 1 } }));
}
const missing = { ticker: "AAPL", companyName: "Apple", currentPrice: 100 };
const missingLage = lageOf(missing);
check("ohne Rating sagt der Satz n/a", missingLage.startsWith("Apple ist n/a."), missingLage);
check("ohne Rating sagt der Satz nicht neutral", !/ist neutral/.test(missingLage), missingLage);
check("ohne Rating ist die Podcast-Ampel null und der Satz bleibt n/a", ampelOf(missing) === null && missingLage.startsWith("Apple ist n/a."), `${ampelOf(missing)} | ${missingLage}`);
const neutralRating = lageOf({ ...missing, biasFix: { overallRating: "NEUTRAL" } });
check("echtes NEUTRAL bleibt neutral", neutralRating.startsWith("Apple ist neutral."), neutralRating);
const injected = lageOf({ ...missing, s17Verdict: "GRÜN" });
check("ohne Rating bleibt ein gesetztes Urteil", injected.startsWith("Apple ist grün.") && ampelOf({ ...missing, s17Verdict: "GRÜN" }) === "GRÜN", injected);
const ratingWins = lageOf({ ...missing, s17Verdict: "GRÜN", biasFix: { overallRating: "UNATTRAKTIV" } });
check("ohne Rechnung gilt das gespeicherte Rating vor einem gesetzten Urteil", ratingWins.startsWith("Apple ist unattraktiv."), ratingWins);
check("leeres Rating fällt auf n/a", s17VerdictFromAnalysis({ biasFix: { overallRating: "  " } }) === "n/a");

console.log("\n=== Fixtures, byte-gleich ===");
function load(path: string): any {
  return JSON.parse(readFileSync(path, "utf8"));
}

function runFixture(label: string, path: string) {
  const raw = load(path);
  const before = scorePin(raw);
  const beforeEntry = entryPin(raw);
  const clone = structuredClone(raw);
  const lage = lageOf(clone);
  const ampel = ampelOf(clone);
  check(`${label}: Score-Pin byte-gleich nach Lage und Ampel`, scorePin(clone) === before && scorePin(raw) === before, `${before} / ${scorePin(clone)}`);
  check(`${label}: Entry byte-gleich`, entryPin(clone) === beforeEntry && entryPin(raw) === beforeEntry, entryPin(clone));
  return { raw, lage, ampel, before };
}

const shel = runFixture("SHEL.L", "script/fixtures/analysis-SHEL.L.json");
const shelBadge = buildBiasDecision(shel.raw).overallRating;
check("SHEL.L Fixture-Satz vorher ist neutral", String(shel.raw.execSummary?.fazit?.lage ?? "").startsWith("Shell plc ist neutral."));
check("SHEL.L Lage folgt dem Badge, nicht dem gespeicherten Feld", firstClause(shel.lage) === `Shell plc ist ${shelBadge.toLowerCase()}.`, `${shel.lage} / ${shelBadge} / ${shel.raw.biasFix.overallRating}`);
check("SHEL.L Ampel ist das Badge", shel.ampel === shelBadge, String(shel.ampel));
check("SHEL.L gespeichertes Rating bleibt byte-gleich", shel.raw.biasFix.overallRating === "LEICHT ATTRAKTIV");

const msft = runFixture("MSFT", "script/fixtures/analysis-MSFT.json");
const msftBadge = buildBiasDecision(msft.raw).overallRating;
check("MSFT Fixture ohne gespeichertes Rating", msft.raw.biasFix?.overallRating == null && msft.raw.s17Verdict == null);
check("MSFT Lage folgt dem Badge", firstClause(msft.lage) === `Microsoft Corporation ist ${msftBadge.toLowerCase()}.`, msft.lage);
check("MSFT Ampel ist das Badge", msft.ampel === msftBadge, String(msft.ampel));

const asml = structuredClone(msft.raw);
asml.ticker = "ASML";
asml.companyName = "ASML Holding N.V.";
asml.biasFix = { overallRating: "STARK UNATTRAKTIV", overallScore: 2.9 };
const asmlBefore = scorePin(asml);
const asmlBadge = buildBiasDecision(asml).overallRating;
const asmlLage = lageOf(asml);
check("ASML-Muster: Badge und gespeichertes Signal laufen auseinander", asmlBadge !== "STARK UNATTRAKTIV", asmlBadge);
check("ASML-Muster: Satz folgt dem Gesamtrating", asmlLage.startsWith(`ASML Holding N.V. ist ${asmlBadge.toLowerCase()}.`), asmlLage);
check("ASML-Muster: Satz übernimmt nicht STARK UNATTRAKTIV", !asmlLage.startsWith("ASML Holding N.V. ist stark unattraktiv."));
check("ASML-Muster: Ampel ist das Badge", ampelOf(asml) === asmlBadge, String(ampelOf(asml)));
check("ASML-Muster: Payload-Score bleibt byte-gleich", scorePin(asml) === asmlBefore, `${asmlBefore} / ${scorePin(asml)}`);
let uiRating = "nicht lauffähig";
try {
  uiRating = buildBiasDecision(structuredClone(msft.raw)).overallRating;
} catch (err: any) {
  uiRating = `nicht lauffähig (${err?.message ?? err})`;
}
console.log(`  MSFT UI-Nachrechnung buildBiasDecision (nicht in den Satz geschrieben, Payload hat kein biasFix): ${uiRating}`);
check("MSFT UI-Nachrechnung ändert den Payload nicht", scorePin(msft.raw) === msft.before);

console.log("\n=== Vorher/Nachher ===");
console.log("| Ticker | Rating | Lage vorher | Lage nachher | Ampel vorher | Ampel nachher | Score byte-gleich |");
console.log("| --- | --- | --- | --- | --- | --- | --- |");
const ampelCell = (v: string | null) => v ?? "leer";
console.log(`| SHEL.L (Zusatzfixture) | Badge ${shelBadge}, gespeichert ${shel.raw.biasFix.overallRating} | ${firstClause(String(shel.raw.execSummary.fazit.lage))} | ${firstClause(shel.lage)} | leer | ${ampelCell(shel.ampel)} | ja |`);
console.log(`| MSFT | Badge ${msftBadge}, kein biasFix | main-Fallback „ist neutral“ | ${firstClause(msft.lage)} | leer | ${ampelCell(msft.ampel)} | ja |`);
console.log(`| ASML-Muster (MSFT-Kursdaten, gespeichert STARK UNATTRAKTIV) | Badge ${asmlBadge} | wäre „ist stark unattraktiv.“ | ASML Holding N.V. ist ${asmlBadge.toLowerCase()}. | STARK UNATTRAKTIV | ${ampelCell(ampelOf(asml))} | ja |`);
for (const ticker of ["AAPL", "NVO", "ASML", "TM", "VOD.L", "SCOTF"]) {
  console.log(`| ${ticker} | nicht lauffähig | nicht lauffähig | nicht lauffähig | nicht lauffähig | nicht lauffähig | nicht lauffähig |`);
}

if (failed > 0) {
  console.error(`\n${failed} checks failed`);
  process.exit(1);
}
console.log("\nall checks passed");
