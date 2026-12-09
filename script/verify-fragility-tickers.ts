/**
 * Tabelle für NVDA, AAPL, NVO, ASML, TM aus dem eingefrorenen Set und dem Filing.
 * K1 kuratiert, wo die Analyse das so macht, sonst die XBRL-Aufteilung.
 * K4 bleibt leer: der Porter-Score entsteht erst im Analyse-Lauf.
 * Kein Schlüssel im Output.
 */
import { readFileSync } from "node:fs";
import { curatedFilingForTicker } from "../server/curated-product-segments";
import { loadFilingConcentration } from "../server/fragility-filing";
import { buildFragilityShell } from "../server/fragility-attach";
import { buildBiasDecision } from "../shared/bias-fixes";
import type { StockAnalysis } from "../shared/schema";
import { measureMix } from "../shared/fragility-measure";

const tickers = ["NVDA", "AAPL", "NVO", "ASML", "TM"] as const;

for (const ticker of tickers) {
  const filing = await loadFilingConcentration(ticker);
  const curated = curatedFilingForTicker(ticker);
  const product = curated
    ? curated.segments.map((segment) => ({ name: segment.name, revenue: segment.revenue, percentage: 0, source: "curated" as const }))
    : (filing?.product?.lines ?? []).map((line) => ({ name: line.name, revenue: line.revenue, percentage: 0, source: "fmp" as const }));
  const geo = (filing?.geo?.lines ?? []).map((line) => ({ name: line.name, revenue: line.revenue, percentage: 0 }));
  const fragility = buildFragilityShell({
    ticker,
    revenueSegments: product,
    revenueSegmentsSource: curated ? "curated" : "fmp",
    geoSegments: geo,
    customers: filing?.customers ?? [],
    customerSourceLabel: filing?.sourceLabel ?? null,
    customerReason: filing?.customerReason ?? "Kein Filing",
    porterForces: [],
  });
  const k1 = measureMix(product);
  const k2 = measureMix(geo);
  console.log(`\n== ${ticker} ${filing?.sourceLabel ?? "kein Filing"} ==`);
  console.log(`K1 ${fragility.components.k1.percentile ?? "n/a"} ${fragility.components.k1.reason ?? ""} | ${k1.shares?.map((share) => `${share.name} ${share.pct.toFixed(1)}%`).join(", ") || k1.reason}`);
  console.log(`K2 ${fragility.components.k2.percentile ?? "n/a"} ${fragility.components.k2.reason ?? ""} | ${k2.shares?.map((share) => `${share.name} ${share.pct.toFixed(1)}%`).join(", ") || k2.reason}`);
  console.log(`K3 ${fragility.components.k3.percentile ?? "n/a"} ${fragility.components.k3.reason ?? ""} | ${(filing?.customers ?? []).map((customer) => `${customer.name} ${customer.pct.toFixed(1)}%${customer.distributor ? " Großhändler" : ""}`).join(", ") || filing?.customerReason}`);
  console.log(`K4 ${fragility.components.k4.reason ?? fragility.components.k4.percentile}`);
  console.log(`Abdeckung ${(fragility.coverage * 100).toFixed(0)} %  Index ${fragility.value ?? "n/a"}  Stufe ${fragility.level ?? "n/a"}  ${fragility.naReason ?? ""}`);
}

const msft = JSON.parse(readFileSync("script/fixtures/analysis-MSFT.json", "utf8")) as StockAnalysis;
const before = buildBiasDecision(msft);
const after = buildBiasDecision({ ...msft, fragility: buildFragilityShell({ porterForces: msft.moatAssessment?.porterForces, reference: null }) });
console.log(`\nMSFT-Score vorher ${before.overallScore} nachher ${after.overallScore} gleich ${before.overallScore === after.overallScore}`);
