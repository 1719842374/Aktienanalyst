/**
 * Fazit-Entscheidungsbasis = Risk-Adjusted Target der Karte 10.
 * Score, Rating und Max-Entry (CRV 3:1) bleiben die bestehende Rechnung.
 * Ausführen: npx tsx script/test-fazit-section10-basis.ts
 *
 * Kein POST /api/analyze. NVO, AAPL, ASML und TM sind Offline-Fixtures
 * (dieselbe Form wie script/test-bias-fixes.ts), plus die gespeicherte MSFT-Payload.
 */
import { readFileSync } from "node:fs";
import type { StockAnalysis } from "../shared/schema";
import { buildBiasDecision } from "../shared/bias-fixes";
import { computeFazitEntry } from "../shared/fazit-entry";
import { formatCurrency } from "../shared/currency-format";
import {
  section10DecisionBasisSentence,
  section10RiskAdjustedTarget,
  section10TargetFromAnalysis,
  sumExpectedDamage,
} from "../shared/section10-risk-target";
import { buildFazitSignal, prepareFazitMetrics } from "../client/src/lib/fazit-signal";
import { publishSection10Target, readSection10Target, resetSection10Target } from "../client/src/lib/section10TargetBus";

let failed = 0;
function check(name: string, condition: boolean, detail?: string) {
  if (condition) console.log(`  ✅ ${name}`);
  else {
    failed++;
    console.log(`  ❌ ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

const realRandom = Math.random;
function seeded<T>(fn: () => T): T {
  let s = 42;
  Math.random = () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
  try { return fn(); } finally { Math.random = realRandom; }
}

function fixture(over: Partial<StockAnalysis>): StockAnalysis {
  const prices = Array.from({ length: 40 }, (_, i) => ({
    date: `2024-01-${String((i % 28) + 1).padStart(2, "0")}`,
    open: 50, high: 51, low: 49, close: 50, volume: 1,
  }));
  return {
    ticker: "TEST",
    companyName: "Test Co",
    exchange: "X",
    sector: "Technology",
    industry: "Software",
    description: "A software platform with switching costs and patents.",
    currentPrice: 50,
    priceTimestamp: "",
    currency: "USD",
    marketCap: 5e9,
    sharesOutstanding: 1e8,
    analystPT: { low: 40, median: 55, high: 70, consensus: "Buy", count: 1 },
    ratings: { strongBuy: 1, buy: 0, hold: 0, sell: 0, strongSell: 0 },
    epsTTM: 2,
    epsAdjFY: 2,
    epsConsensusNextFY: 2.2,
    epsGrowth5Y: 10,
    peRatio: 20,
    forwardPE: 18,
    pegRatio: 1,
    evEbitda: 12,
    beta5Y: 1,
    fcfTTM: 2e8,
    fcfMargin: 20,
    revenue: 1e9,
    totalDebt: 1e8,
    cashEquivalents: 2e8,
    operatingIncome: 2e8,
    ebitda: 2.5e8,
    fcfHaircut: 0,
    moatRating: "Wide",
    governmentExposure: 5,
    growthThesis: "",
    structuralTrends: [],
    cycleClassification: "",
    politicalCycle: "",
    sectorMaxDrawdown: 30,
    sectorProfile: {
      cycleClass: "growth",
      politicalCycle: "neutral",
      waccScenarios: { kons: 8, avg: 9, opt: 7 },
      growthAssumptions: { g1: 12, g2: 8, terminal: 2.5 },
      macroSensitivity: {
        interestUp: { wacc: "", dcf: "" }, interestDown: { wacc: "", dcf: "" },
        fiscalUp: "", fiscalDown: "", geoUp: "", geoDown: "",
      },
      regulatoryNotes: "",
    },
    catalysts: [{ name: "Growth", timeline: "12M", pos: 50, bruttoUpside: 10, einpreisungsgrad: 20, nettoUpside: 8, gb: 4 }],
    risks: [{ name: "Mild", category: "Gradual", ew: 10, impact: 10, expectedDamage: 5 }],
    govExposureDetail: "",
    maxDrawdownHistory: "",
    maxDrawdownYear: "",
    historicalPrices: prices,
    financialStatements: { incomeStatement: { grossMargin: 70, revenue: 1e9, operatingIncome: 2e8, operatingMargin: 20, revenueGrowth: 12, grossProfit: 7e8, ebitda: 2.5e8, netIncome: 1e8, eps: 2 } } as StockAnalysis["financialStatements"],
    fcfMarginYoyPp: 1,
    fcfMarginYoyAvailable: true,
    peerComparison: {
      subject: { roic5Y: 25 },
      peers: [{ ticker: "AAA", name: "A", pe: 1, peg: 1, ps: 1, pb: 1, epsGrowth1Y: 1, epsGrowth5Y: 1, marketCap: 1, revenueGrowth: 1, roic5Y: 10 }],
    } as StockAnalysis["peerComparison"],
    pestelAnalysis: { factors: [], overallExposure: "Niedrig", macroSummary: "", geopoliticalScore: 2, interestRateOutlook: "", capitalCostImpact: "" },
    llmMode: false,
    ...over,
  } as StockAnalysis;
}

const stressed = {
  sector: "Healthcare",
  industry: "Drug Manufacturers",
  description: "Generic drug manufacturer.",
  governmentExposure: 40,
  currentPrice: 80,
  currency: "USD",
  financialStatements: { incomeStatement: { grossMargin: 20, revenue: 1e9, operatingIncome: 2e8, operatingMargin: 10, revenueGrowth: 2, grossProfit: 2e8, ebitda: 2e8, netIncome: 1e8, eps: 1 } } as StockAnalysis["financialStatements"],
  fcfMarginYoyPp: -5,
  peerComparison: { subject: { roic5Y: 4 }, peers: [{ ticker: "AAA", name: "A", pe: 1, peg: 1, ps: 1, pb: 1, epsGrowth1Y: 1, epsGrowth5Y: 1, marketCap: 1, revenueGrowth: 1, roic5Y: 12 }] } as StockAnalysis["peerComparison"],
  moatRating: "Narrow" as const,
  pestelAnalysis: {
    factors: [{ category: "Political", categoryDE: "Politisch", icon: "", factors: [], regionalOutlook: "", exposureRating: "Hoch" }],
    overallExposure: "Hoch" as const,
    macroSummary: "",
    geopoliticalScore: 9,
    interestRateOutlook: "",
    capitalCostImpact: "",
  },
  llmMode: true,
  catalystsSource: "llm" as const,
  growthThesisGeneratedAt: "2026-08-14T12:00:00Z",
  catalysts: [
    { name: "Pipeline", timeline: "12M", pos: 40, bruttoUpside: 12, einpreisungsgrad: 20, nettoUpside: 9.6, gb: 3.8 },
    { name: "K5", timeline: "6M", pos: 30, bruttoUpside: 8, einpreisungsgrad: 10, nettoUpside: 7.2, gb: 0.87, flag: "▼" },
  ],
};

function run(data: StockAnalysis) {
  return seeded(() => {
    const metrics = prepareFazitMetrics(data);
    const fazit = buildFazitSignal({ data, ...metrics });
    const again = buildFazitSignal({ data, ...metrics });
    const bias = buildBiasDecision(data);
    const entry = computeFazitEntry(data);
    return { metrics, fazit, again, bias, entry };
  });
}

console.log("\n=== Formel wie Karte 10 (Screenshot NVO: PT 40, Abschlag 44,6 %) ===");
{
  const damage = 44.59;
  const target = section10RiskAdjustedTarget(40, damage);
  check("44,59 % ergibt Faktor 0,5541 und Label 44.6", target.status === "value" && target.factor.toFixed(4) === "0.5541" && damage.toFixed(1) === "44.6");
  check("40 × 0,5541 = 22,164", target.status === "value" && Math.abs(target.value - 22.164) < 1e-9, target.status === "value" ? String(target.value) : target.reason);
  const sentence = section10DecisionBasisSentence(target, "USD");
  check("Satz nennt $22.16, $40.00, 44.6% und 0.5541", sentence.includes("$22.16") && sentence.includes("$40.00") && sentence.includes("44.6%") && sentence.includes("0.5541"), sentence);
  check("Satz ist kein gehärteter Inverse-DCF", !sentence.includes("Gehärteter Inverse-DCF") && !sentence.includes("Unadjusted"));
  const missing = section10RiskAdjustedTarget(0, damage);
  check("PT 0 ist n/a mit Grund", missing.status === "na" && missing.reason === "kein Analysten-Kursziel");
  const naSentence = section10DecisionBasisSentence(missing, "USD");
  check("n/a-Satz nennt den Grund und keinen Ersatzbetrag", naSentence.startsWith("Entscheidungsbasis: n/a — kein Analysten-Kursziel.") && !naSentence.includes("$"), naSentence);
  check("nicht endlicher Schaden ist n/a", section10RiskAdjustedTarget(40, Number.NaN).status === "na");
  check("leere Risiken = 0 Schaden", sumExpectedDamage([]) === 0);
  check("ein NaN-Posten macht die Summe unbrauchbar", sumExpectedDamage([{ expectedDamage: Number.NaN }]) === null);
}

console.log("\n=== NVO, AAPL, ASML, TM und MSFT: Satz folgt der Karte, Score/Rating/Entry bleiben ===");
const cases: StockAnalysis[] = [
  fixture({
    ...stressed,
    ticker: "NVO",
    companyName: "Novo Nordisk",
    analystPT: { low: 35, median: 40, high: 48, consensus: "Hold", count: 12 },
    risks: [
      { name: "Policy", category: "Binary", ew: 50, impact: 50, expectedDamage: 25 },
      { name: "Pricing", category: "Gradual", ew: 40, impact: 48.975, expectedDamage: 19.59 },
    ],
  }),
  fixture({
    ticker: "AAPL",
    companyName: "Apple",
    currentPrice: 230,
    currency: "USD",
    analystPT: { low: 200, median: 250, high: 280, consensus: "Buy", count: 20 },
    risks: [
      { name: "Demand", category: "Gradual", ew: 30, impact: 40, expectedDamage: 12 },
      { name: "Regulation", category: "Binary", ew: 20, impact: 50, expectedDamage: 10 },
    ],
  }),
  fixture({
    ticker: "ASML",
    companyName: "ASML Holding",
    currentPrice: 900,
    currency: "EUR",
    analystPT: { low: 800, median: 1100, high: 1300, consensus: "Buy", count: 15 },
    risks: [{ name: "Export", category: "Binary", ew: 25, impact: 40, expectedDamage: 10 }],
  }),
  fixture({
    ticker: "TM",
    companyName: "Toyota",
    currentPrice: 200,
    currency: "USD",
    analystPT: { low: 0, median: 0, high: 0, consensus: "Hold", count: 0 },
    risks: [{ name: "FX", category: "Gradual", ew: 20, impact: 15, expectedDamage: 8 }],
  }),
];

const msft = JSON.parse(readFileSync(new URL("./fixtures/analysis-MSFT.json", import.meta.url), "utf8")) as StockAnalysis;
cases.push(msft);

const rows: string[] = [];
for (const data of cases) {
  const { metrics, fazit, again, bias, entry } = run(data);
  const card = section10TargetFromAnalysis(data);
  const expectedSentence = section10DecisionBasisSentence(card, data.currency);
  const oldBasis = bias.switched
    ? `Entscheidungsbasis: ${bias.valuationBaseLabel} (${formatCurrency(bias.decisionPerShare, 2, "USD")}). Unadjusted / Extrapolative: ${formatCurrency(bias.unadjustedPerShare, 2, "USD")}.`
    : `Basis: ${bias.valuationBaseLabel}.`;
  check(`${data.ticker}: Satz enthält die Karten-Herleitung`, fazit.fazitSatz.includes(expectedSentence), fazit.fazitSatz);
  check(`${data.ticker}: kein gehärteter DCF als Entscheidungsbasis`, !fazit.fazitSatz.includes(`Entscheidungsbasis: ${bias.valuationBaseLabel}`));
  check(`${data.ticker}: Score zweimal gleich und = Positiv minus Negativ`, fazit.score === again.score && fazit.score === fazit.positive.length - fazit.negative.length, `${fazit.score}`);
  check(`${data.ticker}: Rating zweimal gleich`, fazit.rating === again.rating, fazit.rating);
  const metricsAgain = seeded(() => prepareFazitMetrics(data));
  check(`${data.ticker}: Max-Entry (Fazit, CRV 3:1) ist stabil`, Math.abs(metrics.dcfBeiCRV3 - metricsAgain.dcfBeiCRV3) < 1e-9, `${metrics.dcfBeiCRV3}`);
  check(`${data.ticker}: PDF-Entry bleibt endlich`, Number.isFinite(entry.dcfBeiCRV3));
  check(`${data.ticker}: Gesamtscore bleibt buildBiasDecision`, Math.abs(bias.overallScore - buildBiasDecision(data).overallScore) < 1e-12);
  if (fazit.fazitSatz.includes("Abwarten bis")) {
    // Max-Entry steht in Statement-Währung (hier USD), nicht in der Listing-Währung des Risk-Adjusted Target.
    const stmtLabel = formatCurrency(metrics.dcfBeiCRV3, 2, "USD");
    check(`${data.ticker}: Abwarten-bis bleibt der CRV-3:1-Max-Entry`, fazit.fazitSatz.includes(`Abwarten bis ${stmtLabel}`), stmtLabel);
  }
  if (card.status === "value") {
    check(`${data.ticker}: Betrag ist PT × (1 − Schaden/100)`, Math.abs(card.value - card.analystPt * (1 - card.damagePct / 100)) < 1e-9);
  } else {
    check(`${data.ticker}: n/a ohne Ersatzzahl`, expectedSentence.startsWith("Entscheidungsbasis: n/a —") && !/\$\d/.test(expectedSentence));
  }
  if (bias.modeLabel) check(`${data.ticker}: Katalysator-Modus bleibt im Satz`, fazit.fazitSatz.includes(bias.modeLabel));
  rows.push([
    data.ticker,
    String(fazit.score),
    fazit.rating,
    bias.overallScore.toFixed(4),
    bias.overallRating,
    metrics.dcfBeiCRV3.toFixed(2),
    card.status === "value" ? card.value.toFixed(4) : "n/a",
    oldBasis,
    expectedSentence,
  ].join("\t"));
}

console.log("\n=== Vorher/Nachher (Score und Entry unverändert, nur der Basis-Satz) ===");
console.log(["ticker", "fazitScore", "fazitRating", "overallScore", "overallRating", "maxEntry", "s10Target", "basisVorher", "basisNachher"].join("\t"));
for (const row of rows) console.log(row);

console.log("\n=== Karte und Fazit teilen die veröffentlichte Quelle ===");
{
  resetSection10Target();
  const data = cases[0]!;
  const other = section10RiskAdjustedTarget(40, 10);
  publishSection10Target(data.ticker, other);
  check("Bus liefert den veröffentlichten Wert", readSection10Target("NVO")?.status === "value" && readSection10Target("AAPL") === null);
  const metrics = seeded(() => prepareFazitMetrics(data));
  const fromData = seeded(() => buildFazitSignal({ data, ...metrics }));
  const fromCard = seeded(() => buildFazitSignal({ data, ...metrics, section10Target: readSection10Target(data.ticker) }));
  check("veröffentlichter Kartenwert steht im Fazit", fromCard.fazitSatz.includes(section10DecisionBasisSentence(other, data.currency)));
  check("Score und Rating bleiben bei anderem Kartenwert gleich", fromData.score === fromCard.score && fromData.rating === fromCard.rating && fromData.fazitSatz !== fromCard.fazitSatz);
  check("Max-Entry im Satz bleibt, wenn Abwarten-bis vorkommt", !fromCard.fazitSatz.includes("Abwarten bis") || fromCard.fazitSatz.includes(`Abwarten bis ${formatCurrency(metrics.dcfBeiCRV3, 2, "USD")}`));
  resetSection10Target();
}

console.log("\n=== Quelltext: eine Funktion, kein alter Entscheidungsbasis-Satz ===");
{
  const section8 = readFileSync(new URL("../client/src/components/sections/Section8.tsx", import.meta.url), "utf8");
  const fazit = readFileSync(new URL("../client/src/lib/fazit-signal.ts", import.meta.url), "utf8");
  const summary = readFileSync(new URL("../client/src/components/sections/SummarySection.tsx", import.meta.url), "utf8");
  check("Section8 ruft section10RiskAdjustedTarget", section8.includes("section10RiskAdjustedTarget("));
  check("Section8 zeigt bei Wert rat.value", /const riskAdjTarget = rat\.status === "value"\s*\?\s*rat\.value/.test(section8));
  check("Fazit baut den Satz über section10DecisionBasisSentence", fazit.includes("section10DecisionBasisSentence("));
  check("alter Entscheidungsbasis-Satz ist weg", !fazit.includes("Entscheidungsbasis: ${bias.valuationBaseLabel}"));
  check("Summary reicht den Kartenwert an buildFazitSignal", summary.includes("section10Target"));
}

console.log(failed === 0 ? "\n✅ Fazit-Sektion-10-Basis bestanden" : `\n❌ ${failed} Test(s) fehlgeschlagen`);
process.exit(failed === 0 ? 0 : 1);
