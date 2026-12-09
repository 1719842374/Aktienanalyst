/**
 * Nach dem S15-Klick darf Bias und Exec-Summary nicht auf die Heimatbörsen-Indikatoren wechseln.
 * Dichte Reihen (kein primaryTechnicalIndicators) bleiben auf technicalIndicators.
 *
 * Run: npx tsx --tsconfig script/tsconfig.jsx.json script/test-primary-technical-enrich.ts
 */
import { readFileSync } from "node:fs";
import { applyBiasFix } from "../shared/bias-fixes";
import { attachExecSummary } from "../server/exec-summary-attach";
import { buildStockChatContext } from "../shared/chat-context";
import { chartAmpelFromAnalysis } from "../shared/ta-phase";
import { conflictInputsFromAnalysis } from "../shared/conflict-matrix";
import { primaryTechnicalIndicators } from "../shared/primary-technical";
import type { TechnicalIndicators, TechnicalStatus } from "../shared/schema";

let failed = 0;
function check(name: string, cond: boolean, detail?: string) {
  if (cond) console.log(`  ok ${name}`);
  else {
    failed++;
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

function status(above: boolean): TechnicalStatus {
  return {
    priceAboveMA200: above,
    ma50AboveMA200: above,
    macdAboveZero: above,
    macdRising: above,
    buySignal: above,
    ma200Value: 100,
    ma50Value: above ? 110 : 90,
  };
}

function indicators(above: boolean): TechnicalIndicators {
  return { maData: [], macdData: [], signals: [], currentStatus: status(above) };
}

/** Gleicher Schritt wie /api/catalyst-enrich nach dem These-Refresh: applyBiasFix, dann attachExecSummary. */
function enrich(analysis: any) {
  const updated = { ...analysis, catalysts: analysis.catalysts };
  return attachExecSummary(applyBiasFix(updated));
}

function fingerprint(analysis: any) {
  return JSON.stringify({
    biasFix: analysis.biasFix,
    crossLine: analysis.execSummary?.crossLine,
    biasNarrative: analysis.execSummary?.biasNarrative,
  });
}

const msft = JSON.parse(readFileSync("script/fixtures/analysis-MSFT.json", "utf8"));
const primary = indicators(false);
const chart = indicators(true);

console.log("\n=== SCOTF-Form: Chart Golden, Score Death, Enrich bleibt auf der Primärreihe ===");
const before = enrich({ ...msft, ticker: "SCOTF", technicalIndicators: primary });
const stored = {
  ...msft,
  ticker: "SCOTF",
  technicalIndicators: chart,
  primaryTechnicalIndicators: primary,
};
const after = enrich(stored);
check("Bias und Exec-Summary vor und nach Enrich identisch", fingerprint(before) === fingerprint(after), fingerprint(after));
check("Enrich liest die Primärreihe, nicht das Buy-Signal des Charts", after.biasFix.technicalComponent === before.biasFix.technicalComponent && after.biasFix.technicalComponent !== 0.5);

const broken = enrich({ ...msft, ticker: "SCOTF", technicalIndicators: chart });
check("ohne Primärfeld würde der Chart-Status den Bias ändern", fingerprint(broken) !== fingerprint(before));

console.log("\n=== AAPL, NVO, ASML, TM: eine Reihe, Enrich byte-gleich ===");
for (const ticker of ["AAPL", "NVO", "ASML", "TM"]) {
  const base = { ...msft, ticker, technicalIndicators: primary };
  const first = enrich(JSON.parse(JSON.stringify(base)));
  const second = enrich(JSON.parse(JSON.stringify(first)));
  const strip = (row: any) => {
    const copy = JSON.parse(JSON.stringify(row));
    delete copy.biasFix;
    delete copy.execSummary;
    delete copy.catalysts;
    delete copy.catalystsSource;
    return copy;
  };
  check(`${ticker} ohne Extra-Feld bleibt ohne primaryTechnicalIndicators`, first.primaryTechnicalIndicators == null);
  check(`${ticker} zweites Enrich ändert Bias und Exec-Summary nicht`, fingerprint(first) === fingerprint(second));
  check(`${ticker} übrige Analyse bleibt`, JSON.stringify(strip(base)) === JSON.stringify(strip(first)));
}

console.log("\n=== Leser der Primärreihe ===");
const split = { ...msft, technicalIndicators: chart, primaryTechnicalIndicators: primary };
check("Helfer nimmt das Primärfeld", primaryTechnicalIndicators(split)?.currentStatus.buySignal === false);
check("Helfer ohne Extra-Feld nimmt technicalIndicators", primaryTechnicalIndicators({ technicalIndicators: chart })?.currentStatus.buySignal === true);
check("Chat-Kontext MA50", buildStockChatContext(split as any).sections.find(s => s.id === 12)?.facts.ma50UeberMA200 === false);
check("Konfliktmatrix Technik", conflictInputsFromAnalysis(split, null, null).technical?.ma50AboveMA200 === false);
check("Phasen-Badge", chartAmpelFromAnalysis(split as any).buyScore === 0);

const route = readFileSync("server/analyze-route.ts", "utf8");
const swapAt = route.indexOf("if (chartPoints !== scorePoints)");
const assignAt = route.indexOf("analysis.primaryTechnicalIndicators = scoreIndicators");
check("primaryTechnicalIndicators nur im Chart-Tausch", swapAt > 0 && assignAt > swapAt);

if (failed > 0) {
  console.error(`\n${failed} checks failed`);
  process.exit(1);
}
console.log("\nall checks passed");
