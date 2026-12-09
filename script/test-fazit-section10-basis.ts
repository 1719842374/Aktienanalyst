/**
 * Fazit nennt den Risk-Adjusted Target der Karte 10 zusätzlich.
 * DCF-Basis, Unadjusted / Extrapolative und „Basis: valuationBaseLabel“ bleiben.
 * Ohne Analyst-PT kein neuer Satz. Upside, CRV und Max-Entry bleiben.
 * Ausführen: npx tsx script/test-fazit-section10-basis.ts
 *
 * Kein POST /api/analyze. NVO, AAPL, ASML, TM und MSFT: Offline-Fixtures.
 */
import { readFileSync } from "node:fs";
import type { StockAnalysis } from "../shared/schema";
import { buildBiasDecision } from "../shared/bias-fixes";
import { cardMoneyLabel, riskAdjustedTarget, shownCardTargetFromAnalysis } from "../shared/risk-adjusted-target";
import { formatCurrency, statementCurrency } from "../shared/currency-format";
import { buildFazitSignal, prepareFazitMetrics } from "../client/src/lib/fazit-signal";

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
    return { metrics, fazit, again, bias };
  });
}

function cardSentence(data: StockAnalysis): string | null {
  const shown = shownCardTargetFromAnalysis(data);
  if (!shown) return null;
  const ra = riskAdjustedTarget(shown.analystPt, shown.totalDamagePct, shown.price);
  const money = (n: number) => cardMoneyLabel(n, shown.currency);
  return `Entscheidungsbasis: Risk-Adjusted Target (${money(ra.target)}) = Analyst PT (${money(shown.analystPt)}) × (1 − ${shown.totalDamagePct.toFixed(1)}% Risikoabschlag) = ${money(shown.analystPt)} × ${ra.factor.toFixed(4)}.`;
}

console.log("\n=== Formel wie Karte 10 (PT 40, Schaden 44,59) ===");
{
  const damage = 44.59;
  const ra = riskAdjustedTarget(40, damage, 80);
  check("Faktor 0.5541 und Ziel 22.164", ra.factor.toFixed(4) === "0.5541" && Math.abs(ra.target - 22.164) < 1e-9);
  check("cardMoneyLabel $22.16 in Listing-Währung", cardMoneyLabel(ra.target, "USD") === "$22.16");
  const nanSum = [{ expectedDamage: 10 }, { expectedDamage: Number.NaN }].reduce((s, r) => s + r.expectedDamage, 0);
  const nanRa = riskAdjustedTarget(40, nanSum, 80);
  check("nicht endlicher Einzelposten macht die Summe NaN, Betrag wie die Karte $0.00", Number.isNaN(nanSum) && cardMoneyLabel(nanRa.target, "USD") === "$0.00");
}

console.log("\n=== NVO, AAPL, ASML, TM, MSFT ===");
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
  JSON.parse(readFileSync(new URL("./fixtures/analysis-MSFT.json", import.meta.url), "utf8")) as StockAnalysis,
];

const rows: string[] = [];
for (const data of cases) {
  const { metrics, fazit, again, bias } = run(data);
  const againMetrics = seeded(() => prepareFazitMetrics(data));
  const dcfCcy = statementCurrency(data);
  const kept = bias.switched
    ? `Entscheidungsbasis: ${bias.valuationBaseLabel} (${formatCurrency(bias.decisionPerShare, 2, dcfCcy)}). Unadjusted / Extrapolative: ${formatCurrency(bias.unadjustedPerShare, 2, dcfCcy)}.`
    : `Basis: ${bias.valuationBaseLabel}.`;
  const card = cardSentence(data);
  check(`${data.ticker}: DCF-Zeile bleibt`, fazit.fazitSatz.includes(kept), kept);
  check(`${data.ticker}: Score und Rating stabil`, fazit.score === again.score && fazit.rating === again.rating && fazit.score === fazit.positive.length - fazit.negative.length);
  check(`${data.ticker}: Max-Entry stabil`, Math.abs(metrics.dcfBeiCRV3 - againMetrics.dcfBeiCRV3) < 1e-9 && Math.abs(metrics.crvConservative - againMetrics.crvConservative) < 1e-9);
  if (fazit.fazitSatz.includes("Abwarten bis")) {
    const label = formatCurrency(metrics.dcfBeiCRV3, 2, dcfCcy);
    check(`${data.ticker}: Abwarten-bis bleibt Max-Entry`, fazit.fazitSatz.includes(`Abwarten bis ${label}`), label);
  }
  if (card) {
    check(`${data.ticker}: Karten-Satz mit targetCcy`, fazit.fazitSatz.includes(card), card);
    const ra = riskAdjustedTarget(data.analystPT.median, data.risks.reduce((s, r) => s + r.expectedDamage, 0), data.currentPrice);
    check(`${data.ticker}: Betrag ist riskAdjustedTarget`, card.includes(cardMoneyLabel(ra.target, data.currency)));
  } else {
    check(`${data.ticker}: ohne PT kein neuer Satz`, !fazit.fazitSatz.includes("Risk-Adjusted Target") && !fazit.fazitSatz.includes("Entscheidungsbasis: n/a"));
  }
  if (bias.modeLabel) check(`${data.ticker}: Katalysator-Modus bleibt`, fazit.fazitSatz.includes(bias.modeLabel));
  rows.push([
    data.ticker,
    String(fazit.score),
    fazit.rating,
    bias.overallScore.toFixed(4),
    bias.overallRating,
    metrics.dcfBeiCRV3.toFixed(2),
    metrics.crvConservative.toFixed(2),
    card ? "Karte + bisherige Basis" : "nur bisherige Basis",
  ].join("\t"));
}

console.log("\n=== Tabelle ===");
console.log(["ticker", "fazitScore", "fazitRating", "overallScore", "overallRating", "maxEntry", "crv", "satz"].join("\t"));
for (const row of rows) console.log(row);

console.log("\n=== Live-Prop überschreibt nur den Karten-Satz ===");
{
  const data = cases[0]!;
  const metrics = seeded(() => prepareFazitMetrics(data));
  const fromData = seeded(() => buildFazitSignal({ data, ...metrics }));
  const fromCard = seeded(() => buildFazitSignal({
    data,
    ...metrics,
    cardTarget: { analystPt: 40, totalDamagePct: 10, price: data.currentPrice, currency: data.currency },
  }));
  const none = seeded(() => buildFazitSignal({ data, ...metrics, cardTarget: null }));
  check("Prop ändert den Satz, nicht Score/Rating/Max-Entry", fromData.score === fromCard.score && fromData.rating === fromCard.rating && fromCard.fazitSatz.includes("× 0.9000") && fromData.fazitSatz !== fromCard.fazitSatz);
  check("Prop null lässt die DCF-Zeile und streicht den Karten-Satz", none.fazitSatz.includes("Unadjusted / Extrapolative") && !none.fazitSatz.includes("Risk-Adjusted Target") && none.score === fromData.score);
}

console.log("\n=== Quelltext ===");
{
  const section8 = readFileSync(new URL("../client/src/components/sections/Section8.tsx", import.meta.url), "utf8");
  const fazit = readFileSync(new URL("../client/src/lib/fazit-signal.ts", import.meta.url), "utf8");
  check("Section8 behält cardRa, riskAdjustedTarget und onCardValuation", /const cardRa = hasPT \? riskAdjustedTarget\(/.test(section8) && section8.includes("onCardValuation?.("));
  check("Section8 meldet den Zielwert im Effect", section8.includes("onShownTarget?.(") && !section8.includes("publishSection10Target"));
  check("Fazit importiert nur risk-adjusted-target", fazit.includes('from "../../../shared/risk-adjusted-target"') && !fazit.includes("section10-risk-target"));
  check("alte DCF-Zeile steht im Fazit", fazit.includes("Unadjusted / Extrapolative:"));
  check("Modul-Bus ist weg", !readFileSync(new URL("../client/src/components/sections/SummarySection.tsx", import.meta.url), "utf8").includes("section10TargetBus"));
}

console.log(failed === 0 ? "\n✅ Fazit-Sektion-10-Basis bestanden" : `\n❌ ${failed} Test(s) fehlgeschlagen`);
process.exit(failed === 0 ? 0 : 1);
