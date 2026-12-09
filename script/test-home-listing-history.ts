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
  homeExchangeForCountry,
  homeListingCandidates,
  isLondonSymbol,
  chooseHomeBook,
  medianCloseRatio,
  orderHomeCandidates,
  isCarriedPrint,
  isFlatOhlc,
  listingHistoryIsThin,
  ohlcValueCount,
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
const paris = homeListingCandidates("BOUYF", "Bouygues SA", [
  { symbol: "BOUYF", longname: "Bouygues SA", quoteType: "EQUITY", exchange: "PNK", exchDisp: "OTC Markets" },
  { symbol: "BYG.F", longname: "Bouygues SA", quoteType: "EQUITY", exchange: "FRA", exchDisp: "Frankfurt" },
  { symbol: "EN.PA", longname: "Bouygues SA", quoteType: "EQUITY", exchange: "PAR", exchDisp: "Paris" },
]);
const parisFirst = orderHomeCandidates(paris, "France");
check("Frankreich nimmt die Pariser Zeile, nicht Frankfurt", parisFirst[0]?.symbol === "EN.PA", parisFirst.map((h) => h.symbol).join(","));
const swiss = homeListingCandidates("SGSOF", "SGS SA", [
  { symbol: "SGSOF", longname: "SGS SA", quoteType: "EQUITY", exchange: "PNK", exchDisp: "OTC Markets" },
  { symbol: "SGSN.SW", longname: "SGS SA", quoteType: "EQUITY", exchange: "EBS", exchDisp: "Swiss" },
]);
check("kurzer Firmenkern SGS findet die Schweizer Zeile", swiss.length === 1 && swiss[0].symbol === "SGSN.SW" && homeExchangeForCountry("Switzerland") === "EBS");
const prefRatio = medianCloseRatio(
  [{ date: "2026-01-05", open: 80, high: 81, low: 79, close: 80, volume: 10, source: "fmp" }],
  [{ date: "2026-01-05", open: 79, high: 82, low: 78, close: 80.5, volume: 1000, source: "yahoo" }],
);
const commonRatio = medianCloseRatio(
  [{ date: "2026-01-05", open: 80, high: 81, low: 79, close: 80, volume: 10, source: "fmp" }],
  [{ date: "2026-01-05", open: 60, high: 62, low: 59, close: 61, volume: 1000, source: "yahoo" }],
);
check("Vorzug liegt näher an 1 als die Stammaktie", prefRatio != null && commonRatio != null && Math.abs(prefRatio - 1) < Math.abs(commonRatio - 1), `${prefRatio} vs ${commonRatio}`);
const noOverlap = medianCloseRatio(
  [{ date: "2026-01-05", open: 80, high: 81, low: 79, close: 80, volume: 10, source: "fmp" }],
  [{ date: "2024-01-05", open: 80, high: 81, low: 79, close: 80, volume: 10, source: "yahoo" }],
);
const keptBook = { symbol: "HEN3.DE", sessions: 1000, ratio: 1.08, band: 0 };
const emptyBook = { symbol: "LEER", sessions: 5000, ratio: null, band: 0 };
check("ohne gemeinsame Tage ist die Ratio nicht 1", noOverlap === null);
check("Kandidat ohne Überlappung wird nicht gewählt", chooseHomeBook(null, emptyBook) === null);
check("Kandidat ohne Überlappung verliert gegen einen Treffer", chooseHomeBook(keptBook, emptyBook)?.symbol === "HEN3.DE");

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

console.log("\n=== Flacher Schluss, unabhängig von der Zahl echter Tage ===");
const quiet = weekdays("2025-08-01", 40, (i) => 100 * (1 + i * 0.002));
const limit = referenceMoveLimit(quiet);
check("Referenzgrenze ist die größte eigene Tagesrendite", limit != null && limit < 0.01, String(limit));
const named = JSON.parse(readFileSync("script/fixtures/scotf-outlier-days.json", "utf8")) as {
  date: string; primary: number; reference: number; traded: boolean;
  open?: number; high?: number; low?: number; close?: number;
}[];
function flatAt(date: string, close: number): DailyBar {
  return { date, open: close, high: close, low: close, close, volume: 100, source: "fmp" };
}
function namedBar(row: (typeof named)[number]): DailyBar {
  if (row.open != null && row.high != null && row.low != null && row.close != null) {
    return { date: row.date, open: row.open, high: row.high, low: row.low, close: row.close, volume: 100, source: "fmp" };
  }
  return flatAt(row.date, row.primary);
}
const flatPrimary = named.filter((row) => !row.traded).map(namedBar);
const half = flatPrimary.find((b) => b.date === "2026-02-12")!;
check("12.02.2026 ist ein Zweipreis-Druck, keine flache Kerze", !isFlatOhlc(half) && isCarriedPrint(half) && ohlcValueCount(half) === 2);
const nov = flatPrimary.find((b) => b.date === "2025-11-05")!;
check("05.11.2025 ist der echte Zweipreis-Druck", !isFlatOhlc(nov) && isCarriedPrint(nov) && ohlcValueCount(nov) === 2 && nov.open === 117.72 && nov.close === 115.36);
const novDropped = fillCarriedAndGaps([nov], []);
check("05.11.2025 ohne Referenz fällt weg", novDropped.bars.every((b) => b.date !== nov.date) && novDropped.dropped === 1);
const flatHome = named.filter((row) => !row.traded).map((row) => bar(row.date, row.reference, 1000));
const feb: DailyBar = {
  date: "2022-02-02", open: 62.38903045654297, high: 62.65517044067383, low: 62.38903045654297,
  close: 62.641510009765625, volume: 1000, source: "fmp",
};
const orphan = flatAt("2023-03-15", 70);
const signatures: string[] = [];
for (const n of [0, 1, 2, 5]) {
  const extra = weekdays("2024-06-03", n, (i) => 100 + i);
  const filledN = fillCarriedAndGaps(
    [...extra, ...flatPrimary, feb, orphan],
    [...extra.map((b) => bar(b.date, b.close, 1000)), ...flatHome, bar(feb.date, feb.close, 1000)],
  );
  const closes = flatPrimary.map((b) => filledN.bars.find((x) => x.date === b.date)?.close);
  signatures.push(closes.join(","));
  for (const row of named.filter((item) => !item.traded)) {
    const got = filledN.bars.find((b) => b.date === row.date);
    check(`n=${n} ${row.date} ${row.primary} wird Referenz ${row.reference}`, got != null && got.close === row.reference, String(got?.close));
  }
  const keptGot = filledN.bars.find((b) => b.date === feb.date);
  check(`n=${n} 2022-02-02 mit drei Preisen bleibt ${feb.close}`, ohlcValueCount(feb) >= 3 && keptGot != null && keptGot.close === feb.close, String(keptGot?.close));
  check(`n=${n} weitere echte Tage bleiben`, extra.every((b) => filledN.bars.some((x) => x.date === b.date && x.close === b.close)));
  check(`n=${n} flacher Tag ohne Referenz fällt weg`, filledN.bars.every((b) => b.date !== orphan.date));
}
check("flache Bars sind bei n=0, 1, 2 und 5 gleich", signatures.every((s) => s === signatures[0]), signatures.join(" | "));

console.log("\n=== Drei Preise bleiben, auch über 2 % ===");
const sessions: { date: string; open: number; high: number; low: number; close: number; reference: number }[] = [
  { date: "2022-02-02", open: 62.38903045654297, high: 62.65517044067383, low: 62.38903045654297, close: 62.641510009765625, reference: 60.901912442350294 },
  { date: "2020-03-19", open: 48.9, high: 49.4, low: 48.2, close: 48.753, reference: 50 },
  { date: "2022-11-04", open: 101.4, high: 102.6, low: 101.1, close: 102.14, reference: 100 },
  { date: "2016-06-24", open: 98.1, high: 98.9, low: 97.4, close: 97.87, reference: 100 },
];
const sessionPrimary = sessions.map((row) => ({ date: row.date, open: row.open, high: row.high, low: row.low, close: row.close, volume: 1000, source: "fmp" as const }));
const sessionHome = sessions.map((row) => flatAt(row.date, row.reference));
const sessionFill = fillCarriedAndGaps(sessionPrimary, sessionHome);
for (const row of sessions) {
  const got = sessionFill.bars.find((b) => b.date === row.date);
  const src = sessionPrimary.find((b) => b.date === row.date)!;
  check(`${row.date} hat mindestens drei Preise und bleibt ${row.close}`, ohlcValueCount(src) >= 3 && got != null && got.close === row.close, String(got?.close));
}

console.log("\n=== Feiertag und Ausreißer ===");
const holidayHome = [
  flatAt("2015-12-25", 100),
  bar("2015-12-28", 101, 1000),
];
const holidayFill = fillCarriedAndGaps([flatAt("2015-12-25", 100), bar("2015-12-28", 101, 50)], holidayHome);
check("Börsenfeiertag ohne Spanne wird nicht aufgefüllt", holidayFill.bars.every((b) => b.date !== "2015-12-25"));
check("Handelstag daneben bleibt", holidayFill.bars.some((b) => b.date === "2015-12-28" && b.close === 101));
const quietHome = weekdays("2023-04-03", 8, (i) => 90 + i * 0.4);
const spikeDay = quietHome.find((b) => b.date === "2023-04-12") ?? quietHome[quietHome.length - 1];
const spikeBar: DailyBar = { date: spikeDay.date, open: 2200, high: 2233.28, low: 2100, close: 2233.28, volume: 10, source: "fmp" };
const spikedBook = fillCarriedAndGaps(
  [bar(quietHome[0].date, quietHome[0].close, 20), spikeBar],
  quietHome,
);
const spikeGot = spikedBook.bars.find((b) => b.date === spikeBar.date);
check("Spike über der größten Referenz-Tagesrendite wird der Referenzschluss", spikeGot != null && spikeGot.close === spikeDay.close, String(spikeGot?.close));
const stayed = spikedBook.bars.find((b) => b.date === quietHome[0].date);
check("echter Tag innerhalb der Referenzbewegung bleibt", stayed != null && stayed.close === quietHome[0].close);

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
        const fiveYears = repaired.bars.filter((b) => b.date >= "2021-12-09");
        const hi5 = fiveYears.reduce((a, b) => b.close > a.close ? b : a);
        const lo5 = fiveYears.reduce((a, b) => b.close < a.close ? b : a);
        const added = chart.bars.filter((b) => ohlcValueCount(b) === 2);
        console.log(`  clean kept=${repaired.kept} replaced=${repaired.replaced} dropped=${repaired.dropped} outliers=${repaired.outliers} inserted=${repaired.inserted} seam=${repaired.maxAdjacentRatio.toFixed(3)} source=${repaired.priceSource} ${repaired.note}`);
        console.log(`  zusätzlich Zweipreis ${added.length}: ${added.map((b) => `${b.date} O${b.open.toFixed(2)} H${b.high.toFixed(2)} L${b.low.toFixed(2)} C${b.close.toFixed(2)} n=${ohlcValueCount(b)}`).join(" | ") || "keine"}`);
        for (const date of ["2022-02-02", "2020-03-19", "2022-11-04", "2016-06-24"]) {
          const raw = chart.bars.find((b) => b.date === date);
          const got = repaired.bars.find((b) => b.date === date);
          console.log(`  sitzung ${date} n=${raw ? ohlcValueCount(raw) : "fehlt"} otc=${raw ? raw.close.toFixed(2) : "fehlt"} serie=${got ? got.close.toFixed(2) : "fehlt"} gleich=${raw && got ? got.close === raw.close : "n/a"}`);
        }
        const seriesPrice = analysisPrice(76.49, repaired.priceSource === "fmp" ? "fmp-home" : "yahoo-home", last.close);
        console.log(`  stichtage last ${last.date} ${last.close.toFixed(2)} analysisPrice ${seriesPrice.toFixed(2)} high ${hi.date} ${hi.close.toFixed(2)} low ${lo.date} ${lo.close.toFixed(2)} 5y-high ${hi5.date} ${hi5.close.toFixed(2)} 5y-low ${lo5.date} ${lo5.close.toFixed(2)}`);
        for (const date of ["2025-08-08", "2026-02-12", "2026-04-28"]) {
          const raw = chart.bars.find((b) => b.date === date);
          const got = repaired.bars.find((b) => b.date === date);
          console.log(`  tag ${date} otc=${raw ? raw.close.toFixed(2) : "fehlt"} flat=${raw ? raw.open === raw.close && raw.high === raw.close && raw.low === raw.close : "n/a"} serie=${got ? got.close.toFixed(2) : "fehlt"}`);
        }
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
