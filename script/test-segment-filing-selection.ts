/**
 * Vorher/Nachher der Segmentauswahl ohne API-Key.
 *   npx tsx script/test-segment-filing-selection.ts
 *
 * Vorher A: kuratierte Liste auf main f41dab6b, ohne YoY, alte Regel.
 * Vorher B: dieselben Filing-Beträge, alte 50-%-Regel. Zeigt den Auswahlfehler.
 * Nachher: Filing-Beträge und die datenbezogene Regel.
 * Management-Score nur als Fixture, übrige Teilscores neutral.
 * Gesamtscore und Rating werden nicht gemessen.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  computeCapitalScore,
  computeCredibilityScore,
  computeDeliveryScore,
  computeManagementScoreBreakdown,
  computeOldSegmentsGrowth,
  computeQualNewsScore,
  computeSegmentScore,
  identifyNewSegment,
  type SegmentScoreInput,
} from "../server/management-score";
import { computeMaterialSegmentGrowth } from "../server/thesis-strength";
import { generateTAMAnalysis, matchSegmentTAM } from "../server/sector-data";
import {
  CURATED_PRODUCT_FILINGS,
  curatedFilingForTicker,
  sharesFromFiling,
  type CuratedProductFiling,
} from "../server/curated-product-segments";

interface Row {
  name: string;
  revenue: number;
  percentage: number;
  growth?: number | null;
  prevRevenue?: number;
  prevPercentage?: number;
}

interface Picked {
  name: string;
  sharePct: number;
  sharePrevPct: number | null;
  growthPct: number | null;
}

/** Auswahl auf main f41dab6b. Eingefroren, damit das Vorher in CI nachrechenbar bleibt. */
function identifyNewSegmentAtMain(segments: Row[]): Picked | null {
  if (!Array.isArray(segments) || segments.length === 0) return null;
  const toResult = (segment: Row): Picked => ({
    name: segment.name,
    sharePct: segment.percentage,
    sharePrevPct: typeof segment.prevPercentage === "number" ? segment.prevPercentage : null,
    growthPct: typeof segment.growth === "number" && isFinite(segment.growth) ? segment.growth : null,
  });
  const prio1 = segments
    .filter((segment) =>
      typeof segment.growth === "number" && isFinite(segment.growth) && segment.growth > 0 &&
      typeof segment.prevPercentage === "number" &&
      segment.percentage > segment.prevPercentage &&
      segment.percentage < 50
    )
    .sort((a, b) => b.growth! - a.growth!)[0];
  if (prio1) return toResult(prio1);
  const prio2 = segments
    .filter((segment) => typeof segment.growth === "number" && isFinite(segment.growth) && segment.growth >= 15 && segment.percentage < 35)
    .sort((a, b) => b.growth! - a.growth!)[0];
  if (prio2) return toResult(prio2);
  const prio3 = segments.find((segment) => segment.revenue > 0 && segment.prevRevenue == null && segment.growth == null && segment.percentage >= 3);
  if (prio3) return toResult(prio3);
  return null;
}

const MAIN_CURATED: Record<string, Array<{ name: string; percentage: number }>> = {
  NVO: [
    { name: "GLP-1 Diabetes (Ozempic/Rybelsus)", percentage: 43.6 },
    { name: "Obesity Care (Wegovy/Saxenda)", percentage: 22.4 },
    { name: "Insulin & Other Diabetes", percentage: 25.7 },
    { name: "Rare Disease", percentage: 5.4 },
    { name: "Other", percentage: 2.9 },
  ],
  ASML: [
    { name: "EUV Lithography", percentage: 40 },
    { name: "ArFi Immersion", percentage: 26 },
    { name: "Installed Base Mgmt (Service)", percentage: 19 },
    { name: "KrF Lithography", percentage: 8 },
    { name: "ArF Dry", percentage: 4 },
    { name: "Metrology & Inspection", percentage: 3 },
  ],
  TSM: [
    { name: "HPC (AI & Data Center)", percentage: 51 },
    { name: "Smartphone", percentage: 35 },
    { name: "IoT", percentage: 6 },
    { name: "Automotive", percentage: 5 },
    { name: "Digital Consumer Electronics", percentage: 1 },
    { name: "Other", percentage: 2 },
  ],
  NSRGY: [
    { name: "Powdered & Liquid Beverages", percentage: 26 },
    { name: "PetCare", percentage: 21 },
    { name: "Nutrition & Health Science", percentage: 17 },
    { name: "Prepared Dishes & Cooking", percentage: 12 },
    { name: "Milk Products & Ice Cream", percentage: 10 },
    { name: "Confectionery", percentage: 8 },
    { name: "Water", percentage: 4 },
    { name: "Other", percentage: 2 },
  ],
  SAP: [
    { name: "Cloud", percentage: 45 },
    { name: "Software Licenses & Support", percentage: 40 },
    { name: "Services", percentage: 15 },
  ],
  LVMUY: [
    { name: "Fashion & Leather Goods", percentage: 48 },
    { name: "Selective Retailing", percentage: 21 },
    { name: "Watches & Jewelry", percentage: 13 },
    { name: "Perfumes & Cosmetics", percentage: 10 },
    { name: "Wines & Spirits", percentage: 8 },
  ],
  TM: [
    { name: "Automotive", percentage: 90 },
    { name: "Financial Services", percentage: 7 },
    { name: "Other", percentage: 3 },
  ],
};

const AAPL_10K: CuratedProductFiling = {
  fiscalYear: "2026",
  prevFiscalYear: "2025",
  currency: "USD",
  amountUnit: "USD million",
  sourceLabel: "Apple Form 10-K, year ended 26 September 2026, net sales by category",
  accession: "0000320193-26-000026",
  url: "https://www.sec.gov/Archives/edgar/data/320193/000032019326000026/aapl-20260926.htm",
  segments: [
    { name: "iPhone", revenue: 254098, prevRevenue: 209586 },
    { name: "Mac", revenue: 37929, prevRevenue: 33708 },
    { name: "iPad", revenue: 27929, prevRevenue: 28023 },
    { name: "Wearables, Home and Accessories", revenue: 35577, prevRevenue: 35686 },
    { name: "Services", revenue: 123301, prevRevenue: 109158 },
  ],
};

function rowsFromShares(filing: CuratedProductFiling): Row[] {
  return sharesFromFiling(filing).map((row) => ({
    name: row.name,
    revenue: 1,
    percentage: row.percentage,
    prevPercentage: row.prevPercentage,
    growth: row.growth,
  }));
}

function rowsFromMain(ticker: string): Row[] {
  return MAIN_CURATED[ticker].map((row) => ({
    name: row.name,
    revenue: 1,
    percentage: row.percentage,
    growth: null,
  }));
}

function scored(segments: Row[], picked: Picked | null): { name: string; sSegment: number; management: number } {
  const empty: SegmentScoreInput = {
    newSegmentSharePct: null,
    newSegmentSharePrevPct: null,
    newSegmentGrowthPct: null,
    oldSegmentsGrowthPct: null,
    newSegmentMarginPct: null,
    overallMarginPct: null,
    marginTrend: null,
    hasIdentifiableNewSegment: false,
  };
  const segment = picked
    ? computeSegmentScore({
        newSegmentSharePct: picked.sharePct,
        newSegmentSharePrevPct: picked.sharePrevPct,
        newSegmentGrowthPct: picked.growthPct,
        oldSegmentsGrowthPct: computeOldSegmentsGrowth(segments, picked.name),
        newSegmentMarginPct: null,
        overallMarginPct: null,
        marginTrend: null,
        hasIdentifiableNewSegment: true,
      })
    : computeSegmentScore(empty);
  const breakdown = computeManagementScoreBreakdown(
    computeDeliveryScore({ actualRevenueGrowthPct: null, guidanceRevenueGrowthPct: null, revenueGrowthTrend: null, marginTrend: null, epsOrFcfVsGuidancePct: null }),
    segment,
    computeCapitalScore({ roicPct: null, roic5YPct: null, waccPct: null, fcfMarginPct: null, fcfMarginTrend: null, cashConversionRatio: null, reinvestmentEfficiency: null }),
    computeCredibilityScore({ cashConversionRatio: null, workingCapitalTrend: null, accrualsLevel: null }),
    computeQualNewsScore({ qualBase: 0.35, adjustments: [] }),
  );
  return {
    name: picked?.name ?? "keins (S_Segment neutral)",
    sSegment: segment.score,
    management: breakdown.score1to10,
  };
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

const tickers = ["NVO", "ASML", "TSM", "NSRGY", "SAP", "LVMUY", "TM"] as const;
const lines: string[] = [];
lines.push("| Ticker | Vorher main ohne YoY | S | Mgmt | Harte Grenze <50 | S | Mgmt | Ausnahme Cap 0,50 / Hysterese 0,45 | S | Mgmt | Thesis-Material % |");
lines.push("| --- | --- | ---: | ---: | --- | ---: | ---: | --- | ---: | ---: | ---: |");

function materialPct(segments: Row[]): string {
  const material = computeMaterialSegmentGrowth(segments.map((row) => ({ name: row.name, percentage: row.percentage, growth: row.growth ?? null })));
  return material.materialGrowthPct == null ? "keins" : `${material.materialGrowthPct.toFixed(2)} (${material.source})`;
}

for (const ticker of tickers) {
  const filing = curatedFilingForTicker(ticker);
  assert.ok(filing, ticker);
  assert.ok(filing.url.startsWith("https://"));
  assert.match(filing.currency, /^[A-Z]{3}$/);
  const total = filing.segments.reduce((sum, row) => sum + row.revenue, 0);
  const prevTotal = filing.segments.reduce((sum, row) => sum + row.prevRevenue, 0);
  for (const share of sharesFromFiling(filing)) {
    const amount = filing.segments.find((row) => row.name === share.name);
    assert.ok(amount);
    assert.equal(share.percentage, round2((amount.revenue / total) * 100));
    assert.equal(share.prevPercentage, round2((amount.prevRevenue / prevTotal) * 100));
    assert.equal(share.growth, amount.prevRevenue > 0 ? round2((amount.revenue / amount.prevRevenue - 1) * 100) : null);
  }
  const mainRows = rowsFromMain(ticker);
  const filingRows = rowsFromShares(filing);
  const before = scored(mainRows, identifyNewSegmentAtMain(mainRows));
  const hard = scored(filingRows, identifyNewSegment(filingRows, "hard"));
  const after = scored(filingRows, identifyNewSegment(filingRows, "leader"));
  lines.push(`| ${ticker} | ${before.name} | ${before.sSegment.toFixed(2)} | ${before.management.toFixed(1)} | ${hard.name} | ${hard.sSegment.toFixed(2)} | ${hard.management.toFixed(1)} | ${after.name} | ${after.sSegment.toFixed(2)} | ${after.management.toFixed(1)} | ${materialPct(filingRows)} |`);
  if (ticker !== "TSM") {
    const oldLabels = MAIN_CURATED[ticker].map((row) => matchSegmentTAM(row.name).tamLabel).filter((label) => label != null).sort();
    const newLabels = filingRows.map((row) => matchSegmentTAM(row.name).tamLabel).filter((label) => label != null).sort();
    assert.deepEqual(newLabels, oldLabels, `${ticker} TAM-Treffer unverändert`);
  }
}

const aaplRows = rowsFromShares(AAPL_10K);
const aaplHard = scored(aaplRows, identifyNewSegment(aaplRows, "hard"));
const aaplNew = scored(aaplRows, identifyNewSegment(aaplRows, "leader"));
lines.push(`| AAPL Fixture 10-K | Live nicht gemessen | — | — | ${aaplHard.name} | ${aaplHard.sSegment.toFixed(2)} | ${aaplHard.management.toFixed(1)} | ${aaplNew.name} | ${aaplNew.sSegment.toFixed(2)} | ${aaplNew.management.toFixed(1)} | ${materialPct(aaplRows)} |`);
lines.push(`| MSFT | nicht gemessen | — | — | nicht gemessen | — | — | nicht gemessen | — | — | nicht gemessen |`);
lines.push("");
lines.push(`SEC-Anreicherung: OPENROUTER_API_KEY ${process.env.OPENROUTER_API_KEY ? "gesetzt" : "fehlt"}. Fehlt der Key, liefert callLLMJson no_key. Das Vorher ist der Lauf der main-Liste ohne YoY, nicht ein angenommener Wert.`);
lines.push(`FMP: ${process.env.FMP_API_KEY ? "Key gesetzt, Live-Lauf hier nicht ausgeführt" : "Key fehlt"}. Gesamtscore, Rating und DCF: nicht gemessen. Kein POST /api/analyze.`);
lines.push("Formel, nicht gemessen: ΔGesamt ≈ 1,5 × ΔS_Segment × Moat-Faktor. Moat-Faktor ohne Live-Lauf nicht bekannt. Management-Fixture hält die übrigen Teilscores auf 0,35.");
lines.push("Thesis-Evidence vollständig (Peer, EPS, Evidence-Zahl): nicht gemessen. Die Spalte ist nur computeMaterialSegmentGrowth, Schwelle 10 %.");
console.log(lines.join("\n"));

const tsmShares = sharesFromFiling(CURATED_PRODUCT_FILINGS.TSM);
const tsmFiling = rowsFromShares(CURATED_PRODUCT_FILINGS.TSM);
const lvmhFiling = rowsFromShares(CURATED_PRODUCT_FILINGS.LVMUY);
assert.equal(identifyNewSegment(tsmFiling, "leader")?.name, "High Performance Computing");
assert.equal(identifyNewSegment(tsmFiling, "hard")?.name, "Automotive");
assert.equal(identifyNewSegment(tsmFiling)?.name, "Automotive");
assert.equal(matchSegmentTAM("High Performance Computing").tamLabel, "Global AI/Data Center Infrastructure");
assert.equal(matchSegmentTAM("HPC (AI & Data Center)").tamLabel, "Global AI/Data Center Infrastructure");
const tsmForTam = tsmShares.map((row) => ({ name: row.name, revenue: row.percentage * 1e9, percentage: row.percentage, growth: row.growth }));
const tsmTam = generateTAMAnalysis("Technology", "Semiconductors", "semiconductor foundry", 100e9, 10, tsmForTam);
const hpc = tsmShares.find((row) => row.name === "High Performance Computing");
const auto = tsmShares.find((row) => row.name === "Automotive");
assert.ok(hpc && auto);
const expectedCoverage = Math.round((hpc.percentage + auto.percentage) * 100) / 100;
assert.equal(tsmTam.coveragePct, expectedCoverage);
assert.ok((tsmTam.coveragePct ?? 0) > 50, `TSM-Abdeckung über dem Automotive-Rest, ist ${tsmTam.coveragePct}`);
const oldTsm = [
  { name: "HPC (AI & Data Center)", revenue: 51e9, percentage: 51, growth: null },
  { name: "Smartphone", revenue: 35e9, percentage: 35, growth: null },
  { name: "IoT", revenue: 6e9, percentage: 6, growth: null },
  { name: "Automotive", revenue: 5e9, percentage: 5, growth: null },
  { name: "Digital Consumer Electronics", revenue: 1e9, percentage: 1, growth: null },
  { name: "Other", revenue: 2e9, percentage: 2, growth: null },
];
const oldCoverage = generateTAMAnalysis("Technology", "Semiconductors", "semiconductor foundry", 100e9, 10, oldTsm).coveragePct;
assert.equal(oldCoverage, 56);
console.log(`TSM-Abdeckung alt 56, neu ${tsmTam.coveragePct}`);
assert.equal(identifyNewSegment(tsmFiling)?.name, "Automotive");
assert.equal(identifyNewSegment(aaplRows, "leader")?.name, "iPhone");
assert.equal(identifyNewSegment(aaplRows)?.name ?? null, null);
assert.equal(identifyNewSegment(lvmhFiling)?.name, "Selective Retailing");
assert.equal(identifyNewSegmentAtMain(lvmhFiling)?.name, "Other activities and eliminations");
assert.equal(identifyNewSegment(rowsFromShares(CURATED_PRODUCT_FILINGS.NVO))?.name, "Obesity care");
assert.equal(identifyNewSegment(rowsFromShares(CURATED_PRODUCT_FILINGS.SAP), "leader")?.name, "Cloud");
assert.equal(identifyNewSegment(rowsFromShares(CURATED_PRODUCT_FILINGS.SAP)), null);
assert.equal(identifyNewSegment(rowsFromShares(CURATED_PRODUCT_FILINGS.ASML))?.name, "EUV EXE");
assert.equal(identifyNewSegment(rowsFromShares(CURATED_PRODUCT_FILINGS.NSRGY))?.name, "Confectionery");
assert.equal(identifyNewSegment(rowsFromShares(CURATED_PRODUCT_FILINGS.TM))?.name, "Financial Services");
assert.equal(identifyNewSegmentAtMain(rowsFromShares(CURATED_PRODUCT_FILINGS.TM))?.name, "All Other");
assert.equal(identifyNewSegment(aaplRows, "leader")?.name, "iPhone");
assert.notEqual(identifyNewSegment(aaplRows)?.name, "iPhone");
assert.equal(curatedFilingForTicker("AAPL"), undefined);

const glp = sharesFromFiling(CURATED_PRODUCT_FILINGS.NVO).find((row) => row.name === "GLP-1 diabetes");
assert.ok(glp);
assert.ok(Math.abs(glp.percentage - 43.6) > 1, "GLP-1 bleibt nicht der alte Marktanteil 43,6");

const zeroPrev = sharesFromFiling({
  fiscalYear: "2025",
  prevFiscalYear: "2024",
  currency: "EUR",
  amountUnit: "EUR million",
  sourceLabel: "Test",
  url: "https://example.com/filing",
  segments: [
    { name: "Neu", revenue: 10, prevRevenue: 0 },
    { name: "Alt", revenue: 5, prevRevenue: 10 },
  ],
});
assert.equal(zeroPrev.find((row) => row.name === "Neu")?.growth, null);

const analyze = readFileSync("server/analyze-route.ts", "utf8");
assert.match(analyze, /\.slice\(0, 8\)/);
assert.match(analyze, /source: "curated"/);
assert.match(analyze, /reportedCurrency: filing\.currency/);
assert.doesNotMatch(analyze, /const productFallback/);
assert.match(analyze, /impliedGStar \?\? 0/);

console.log("segment-filing-selection: ok");
