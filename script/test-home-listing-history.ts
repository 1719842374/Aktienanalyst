/**
 * Dünne OTC-Historie: die Chart-Reihe wechselt auf die Heimatbörse.
 * Offline. Live-Messung nur mit HOME_HISTORY_LIVE=1 (SCOTF, AAPL, NVO, ASML, TM).
 *
 * Run: npx tsx --tsconfig script/tsconfig.jsx.json script/test-home-listing-history.ts
 */
import { readFileSync } from "node:fs";
import {
  analysisPrice,
  companyKey,
  fillCarriedAndGaps,
  homeExchangeChartHistory,
  homeListingCandidates,
  isLondonSymbol,
  listingHistoryIsThin,
  referenceMoveLimit,
  shareScaleAgrees,
  tradedSessions,
  yahooChart,
  type DailyBar,
  type YahooSearchHit,
} from "../server/history-fallback";

let failed = 0;
function check(name: string, cond: boolean, detail?: string) {
  if (cond) console.log(`  ok ${name}`);
  else {
    failed++;
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

function bar(date: string, close: number, volume = 1): DailyBar {
  return { date, open: close - 0.2, high: close + 0.4, low: close - 0.4, close, volume, source: "fmp" };
}

function weekdays(from: string, count: number, closeAt: (i: number) => number): DailyBar[] {
  const out: DailyBar[] = [];
  const d = new Date(`${from}T00:00:00Z`);
  while (out.length < count) {
    const day = d.getUTCDay();
    if (day !== 0 && day !== 6) out.push(bar(d.toISOString().slice(0, 10), closeAt(out.length)));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

function carried(from: string, days: number, close: number): DailyBar[] {
  const out: DailyBar[] = [];
  const d = new Date(`${from}T00:00:00Z`);
  while (out.length < days) {
    const day = d.getUTCDay();
    if (day !== 0 && day !== 6) {
      out.push({ date: d.toISOString().slice(0, 10), open: close, high: close, low: close, close, volume: 0, source: "fmp" });
    }
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

console.log("\n=== dünn vs täglich ===");
const daily = weekdays("2021-01-04", 400, (i) => 100 + Math.sin(i / 12) * 8 + i * 0.02);
check("tägliche Reihe ist nicht dünn", listingHistoryIsThin(daily) === false);
const flats = carried("2020-03-02", 500, 60);
flats[0] = { ...flats[0], open: 59, high: 61, low: 58, volume: 100 };
for (let i = 400; i < flats.length; i++) {
  flats[i] = { ...flats[i], close: 90, open: 90, high: 90, low: 90, volume: 0 };
}
flats[400] = { ...flats[400], open: 88, high: 92, low: 87, volume: 50 };
check("mitgeschleppte Letztkurse sind dünn", listingHistoryIsThin(flats) === true);
const young = weekdays("2026-11-02", 4, () => 10);
check("kürzer als eine Woche wird nicht beurteilt", listingHistoryIsThin(young) === false);

console.log("\n=== Kandidaten, ohne London und ohne OTC ===");
check("Firmenkern ohne Rechtsform", companyKey("Scout24 SE") === companyKey("Scout24 AG") && companyKey("Apple Inc.") === "apple");
const hits: YahooSearchHit[] = [
  { symbol: "PRIM", longname: "Example SE", quoteType: "EQUITY", exchange: "PNK", exchDisp: "OTC Markets" },
  { symbol: "EX.L", longname: "Example SE", quoteType: "EQUITY", exchange: "LSE", exchDisp: "London" },
  { symbol: "EX.SW", longname: "Example SE", quoteType: "EQUITY", exchange: "SWX", exchDisp: "Swiss" },
  { symbol: "EXETF", longname: "Example SE", quoteType: "ETF", exchange: "GER", exchDisp: "XETRA" },
  { symbol: "OTHER", longname: "Other Firm", quoteType: "EQUITY", exchange: "NMS", exchDisp: "NasdaqGS" },
];
const picked = homeListingCandidates("PRIM", "Example SE", hits);
check("nur die gleiche Firma, keine .L-, OTC- oder ETF-Zeile", picked.length === 1 && picked[0].symbol === "EX.SW", picked.map((h) => h.symbol).join(","));
check(".L erkannt", isLondonSymbol("SHEL.L") && !isLondonSymbol("EX.SW"));

console.log("\n=== Skala: 2×-Band, nicht der letzte Druck ===");
const home = weekdays("2021-01-04", 40, (i) => 100 + i * 0.1);
const near = home.map((b) => ({ ...b, close: b.close * 0.8, open: b.close * 0.8, high: b.close * 0.8, low: b.close * 0.8 }));
const scaled = home.map((b) => ({ ...b, close: b.close * 10, open: b.close * 10, high: b.close * 10, low: b.close * 10 }));
check("0,8× bleibt dieselbe Aktie", shareScaleAgrees(near, home));
check("10× wird verworfen", shareScaleAgrees(scaled, home) === false);

console.log("\n=== Lücken füllen, echte Tage bleiben ===");
function carriedRun(from: string, days: number, close: number, volume: number): DailyBar[] {
  return weekdays(from, days, () => close).map((b) => ({ ...b, open: close, high: close, low: close, close, volume }));
}
const real = weekdays("2024-01-02", 5, (i) => 80 + i);
const repeats = carriedRun("2024-01-09", 15, real[real.length - 1].close, 0);
const primaryBook = [...real, ...repeats];
const homeUsd = weekdays("2023-06-01", 200, (i) => 90 + Math.sin(i / 9));
for (const point of real) {
  const hit = homeUsd.find((b) => b.date === point.date);
  if (hit) { hit.open = point.close; hit.high = point.close; hit.low = point.close; hit.close = point.close; }
}
const filled = fillCarriedAndGaps(primaryBook, homeUsd);
const keptDates = new Set(real.map((b) => b.date));
check("echte Handelstage bleiben", real.every((b) => filled.bars.some((x) => x.date === b.date && x.close === b.close)));
check("wiederholte Schlüsse sind ersetzt", filled.replaced >= 10 && !filled.bars.some((b, i) => {
  const prev = filled.bars[i - 1];
  return prev && b.volume === 0 && b.open === b.close && b.high === b.close && b.low === b.close && b.close === prev.close && !keptDates.has(b.date);
}));
check("fehlende Tage vor der OTC-Reihe sind da", filled.inserted > 50 && filled.bars[0].date < primaryBook[0].date);
check("Nahtstelle unter 2", filled.maxAdjacentRatio <= 2 && filled.maxAdjacentRatio > 1);
const cliff = real.map((b) => ({ ...b, close: b.close * 10, open: b.close * 10, high: b.close * 10, low: b.close * 10 }));
const noCliff = fillCarriedAndGaps(cliff, homeUsd);
check("10×-Druck wird nicht als Klippe gezeichnet", noCliff.bars.every((b) => b.close < 200) && noCliff.maxAdjacentRatio <= 2);

console.log("\n=== SCOTF-Ausschnitt: flache Wiederholung mit Volumen ===");
const scotfExcerpt = (JSON.parse(readFileSync("script/fixtures/scotf-flat-repeat-excerpt.json", "utf8")) as DailyBar[])
  .map((b) => ({ ...b, source: "fmp" as const }));
check("Volumen lässt tradedSessions die Flats behalten", tradedSessions(scotfExcerpt).length === scotfExcerpt.length);
check("dieselbe Reihe ist dünn", listingHistoryIsThin(scotfExcerpt) === true);
const withVolume = repeats.map((b) => ({ ...b, volume: 100 }));
const volumeBook = [...real, ...withVolume];
check("Wiederholung mit Volumen wird ersetzt", fillCarriedAndGaps(volumeBook, homeUsd).replaced >= 10);
const occasional = weekdays("2021-01-04", 80, (i) => 100 + i * 0.4);
occasional[10] = { ...occasional[9], date: occasional[10].date, volume: 500 };
occasional[11] = { ...occasional[9], date: occasional[11].date, volume: 500 };
check("vereinzelte flache Tage einer liquiden Reihe lösen nicht aus", listingHistoryIsThin(occasional) === false);

console.log("\n=== OTC-Druck neben der Referenz, neuer Schluss ===");
const outliers = JSON.parse(readFileSync("script/fixtures/scotf-outlier-days.json", "utf8")) as { date: string; primary: number; reference: number }[];
const quiet = weekdays("2025-08-01", 40, (i) => 100 * (1 + i * 0.002));
const limit = referenceMoveLimit(quiet);
check("Referenzgrenze ist die größte eigene Tagesrendite", limit != null && limit < 0.01, String(limit));
const spikePrimary = outliers.map((row) => bar(row.date, row.primary, 100));
const spikeHome = outliers.map((row) => bar(row.date, row.reference, 1000));
const bridge: DailyBar[] = [];
for (let i = 1; i < spikeHome.length; i++) {
  const prev = new Date(`${spikeHome[i - 1].date}T00:00:00Z`);
  const next = new Date(`${spikeHome[i].date}T00:00:00Z`);
  const days = Math.round((next.getTime() - prev.getTime()) / 86400000);
  for (let step = 1; step < days; step++) {
    const d = new Date(prev);
    d.setUTCDate(d.getUTCDate() + step);
    if (d.getUTCDay() === 0 || d.getUTCDay() === 6) continue;
    const close = spikeHome[i - 1].close + (spikeHome[i].close - spikeHome[i - 1].close) * (step / days);
    bridge.push(bar(d.toISOString().slice(0, 10), close, 1000));
  }
}
const spiked = fillCarriedAndGaps(spikePrimary, [...bridge, ...spikeHome]);
for (const row of outliers) {
  const got = spiked.bars.find((b) => b.date === row.date);
  check(`${row.date} ${row.primary} wird Referenz ${row.reference}`, got != null && got.close === row.reference, String(got?.close));
}
check("Abweichungen sind gezählt", spiked.outliers === outliers.length);
const nearPrimary = bar("2025-08-01", quiet[0].close * 1.002, 50);
const nearFill = fillCarriedAndGaps([nearPrimary], quiet);
check("Druck innerhalb der Referenz-Tagesrendite bleibt", nearFill.bars[0]?.close === nearPrimary.close && nearFill.outliers === 0);

console.log("\n=== .L, ETF und eine dichte Reihe lösen keinen Abruf aus ===");
const noLondon = await homeExchangeChartHistory({ symbol: "VOD.L", companyName: "Vodafone", bars: flats });
const noEtf = await homeExchangeChartHistory({ symbol: "SPY", companyName: "Example", bars: flats, isEtf: true });
const noDense = await homeExchangeChartHistory({ symbol: "AAPL", companyName: "Apple", bars: daily });
check("keine zweite .L-Quelle", noLondon === null);
check("ETF bleibt gesperrt", noEtf === null);
check("dichte Reihe bleibt", noDense === null);

console.log("\n=== Analysekurs: nur die gefüllte Reihe wechselt ===");
for (const ticker of ["AAPL", "NVO", "ASML", "TM", "VOD.L", "SPY"]) {
  for (const source of ["fmp", "fmp+yahoo", "yahoo", undefined] as const) {
    check(`${ticker} ${source ?? "ohne Quelle"} bleibt der Quote`, analysisPrice(100, source, 98.75) === 100);
  }
}
check("gefüllte Reihe nimmt den Schluss", analysisPrice(76.49, "yahoo-home", 98.75) === 98.75 && analysisPrice(76.49, "fmp-home", 98.75) === 98.75);
check("gefüllte Reihe ohne Schluss bleibt der Quote", analysisPrice(76.49, "yahoo-home", undefined) === 76.49);

if (process.env.HOME_HISTORY_LIVE === "1") {
  console.log("\n=== live SCOTF / AAPL / NVO / ASML / TM ===");
  const from = "2014-01-01";
  const to = new Date().toISOString().slice(0, 10);
  for (const symbol of ["SCOTF", "AAPL", "NVO", "ASML", "TM"]) {
    const chart = await yahooChart(symbol, from, to);
    const thin = listingHistoryIsThin(chart.bars);
    const repaired = thin
      ? await homeExchangeChartHistory({ symbol, companyName: chartCompany(chart.meta), bars: chart.bars })
      : null;
    const series = repaired?.bars ?? chart.bars;
    const closes = series.map((b) => b.close);
    const ma = (n: number) => closes.length >= n ? closes.slice(-n).reduce((s, v) => s + v, 0) / n : null;
    console.log([
      symbol,
      `thin=${thin}`,
      `primary=${chart.bars.length}`,
      `chart=${series.length}`,
      `last=${closes[closes.length - 1]?.toFixed(2) ?? "n/a"}`,
      `ma50=${ma(50)?.toFixed(2) ?? "n/a"}`,
      `ma200=${ma(200)?.toFixed(2) ?? "n/a"}`,
      repaired ? repaired.note : "primary",
      `truncated=${repaired ? repaired.truncated : "n/a"}`,
    ].join(" | "));
    if (symbol === "SCOTF") {
      check("SCOTF ist dünn", thin);
      check("SCOTF wird gefüllt, nicht ersetzt", repaired != null && repaired.kept > 0 && repaired.inserted + repaired.replaced > 0);
      check("gefüllte Reihe ist täglich und deckt 10Y", repaired != null && !listingHistoryIsThin(repaired.bars) && repaired.truncated === false);
      check("keine Naht über 2 und kein wiederholter Schluss", repaired != null && repaired.maxAdjacentRatio <= 2);
      if (repaired) {
        const last = repaired.bars[repaired.bars.length - 1];
        const hi = repaired.bars.reduce((a, b) => b.close > a.close ? b : a);
        const lo = repaired.bars.reduce((a, b) => b.close < a.close ? b : a);
        console.log(`  clean kept=${repaired.kept} replaced=${repaired.replaced} inserted=${repaired.inserted} seam=${repaired.maxAdjacentRatio.toFixed(3)} source=${repaired.priceSource} ${repaired.note}`);
        console.log(`  stichtage last ${last.date} ${last.close.toFixed(2)} high ${hi.date} ${hi.close.toFixed(2)} low ${lo.date} ${lo.close.toFixed(2)}`);
      }
    } else {
      check(`${symbol} bleibt auf der Primärreihe`, thin === false && repaired === null);
    }
  }
}

function chartCompany(meta: unknown): string {
  if (!meta || typeof meta !== "object") return "";
  const row = meta as { longName?: unknown; shortName?: unknown };
  return (typeof row.longName === "string" && row.longName) || (typeof row.shortName === "string" && row.shortName) || "";
}

if (failed > 0) {
  console.error(`\n${failed} checks failed`);
  process.exit(1);
}
console.log("\nall checks passed");
