/**
 * Rechenkern K1–K3. Kein Netz. Ausführen: npx tsx script/test-fragility-measure.ts
 */
import { readFileSync } from "node:fs";
import { parseFilingConcentration } from "../server/fragility-filing";
import { FRAGILITY_SEC_LLM_APPROVED } from "../shared/fragility-contract";
import { buildFragilityShell } from "../server/fragility-attach";
import { FRAGILITY_REFERENCE_MISSING } from "../shared/fragility-contract";
import {
  customerHhiFloor,
  empiricalCdfPercent,
  measureMix,
  normalizedHhi,
} from "../shared/fragility-measure";

let failed = 0;
function check(name: string, condition: boolean, detail?: string) {
  if (condition) console.log(`  ✅ ${name}`);
  else {
    failed++;
    console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

console.log("\n=== Normiertes HHI ===");
check("gleiche zwei Zeilen sind 0", normalizedHhi([50, 50]) === 0);
check("eine Zeile ist 1", normalizedHhi([100]) === 1);
const nvdaCoarse = normalizedHhi([193737, 16042, 3191, 2349, 619]);
check("NVDA-Plattform F* 0,7635", nvdaCoarse != null && Math.abs(nvdaCoarse - 0.7635129459190612) < 1e-9, String(nvdaCoarse));
const aapl = measureMix([
  { name: "iPhone", revenue: 531 },
  { name: "Services", revenue: 258 },
  { name: "Mac", revenue: 79 },
  { name: "Wearables", revenue: 74 },
  { name: "iPad", revenue: 58 },
]);
check("Fünf Produktzeilen sind berechenbar", aapl.status === "ok" && aapl.measure != null && aapl.measure > 0 && aapl.measure < 1);

console.log("\n=== Kunden ===");
const floor = customerHhiFloor([0.22, 0.14]);
check("NVDA-Kundenuntergrenze 0,068", floor != null && Math.abs(floor - (0.22 ** 2 + 0.14 ** 2)) < 1e-12, String(floor));
check("Summe über 100 % ist kein Wert", customerHhiFloor([0.7, 0.5]) === null);
check("Perzentil braucht die Mindestzahl", empiricalCdfPercent(0.5, [0.1, 0.2, 0.3]) === null);
check("Größter Wert ist 100", empiricalCdfPercent(0.9, [0.1, 0.2, 0.3, 0.4, 0.5, 0.6]) === 100);

console.log("\n=== Filing, Summenzeile fällt weg ===");
const html = `<?xml version="1.0"?>
<xbrli:context id="t"><xbrli:period><xbrli:startDate>2025-01-27</xbrli:startDate><xbrli:endDate>2026-01-25</xbrli:endDate></xbrli:period></xbrli:context>
<xbrli:context id="dc"><xbrli:entity><xbrli:segment><xbrldi:explicitMember dimension="srt:ProductOrServiceAxis">nvda:DataCenterMember</xbrldi:explicitMember></xbrli:segment></xbrli:entity><xbrli:period><xbrli:startDate>2025-01-27</xbrli:startDate><xbrli:endDate>2026-01-25</xbrli:endDate></xbrli:period></xbrli:context>
<xbrli:context id="c"><xbrli:entity><xbrli:segment><xbrldi:explicitMember dimension="srt:ProductOrServiceAxis">nvda:ComputeMember</xbrldi:explicitMember></xbrli:segment></xbrli:entity><xbrli:period><xbrli:startDate>2025-01-27</xbrli:startDate><xbrli:endDate>2026-01-25</xbrli:endDate></xbrli:period></xbrli:context>
<xbrli:context id="n"><xbrli:entity><xbrli:segment><xbrldi:explicitMember dimension="srt:ProductOrServiceAxis">nvda:NetworkingMember</xbrldi:explicitMember></xbrli:segment></xbrli:entity><xbrli:period><xbrli:startDate>2025-01-27</xbrli:startDate><xbrli:endDate>2026-01-25</xbrli:endDate></xbrli:period></xbrli:context>
<xbrli:context id="g"><xbrli:entity><xbrli:segment><xbrldi:explicitMember dimension="srt:ProductOrServiceAxis">nvda:GamingMember</xbrldi:explicitMember></xbrli:segment></xbrli:entity><xbrli:period><xbrli:startDate>2025-01-27</xbrli:startDate><xbrli:endDate>2026-01-25</xbrli:endDate></xbrli:period></xbrli:context>
<xbrli:context id="k1"><xbrli:entity><xbrli:segment><xbrldi:explicitMember dimension="srt:MajorCustomersAxis">nvda:CustomerOneMember</xbrldi:explicitMember><xbrldi:explicitMember dimension="us-gaap:ConcentrationRiskByBenchmarkAxis">us-gaap:SalesRevenueNetMember</xbrldi:explicitMember></xbrli:segment></xbrli:entity><xbrli:period><xbrli:startDate>2025-01-27</xbrli:startDate><xbrli:endDate>2026-01-25</xbrli:endDate></xbrli:period></xbrli:context>
<ix:nonFraction name="us-gaap:Revenues" contextRef="t" scale="6">216</ix:nonFraction>
<ix:nonFraction name="us-gaap:Revenues" contextRef="dc" scale="6">200</ix:nonFraction>
<ix:nonFraction name="us-gaap:Revenues" contextRef="c" scale="6">160</ix:nonFraction>
<ix:nonFraction name="us-gaap:Revenues" contextRef="n" scale="6">40</ix:nonFraction>
<ix:nonFraction name="us-gaap:Revenues" contextRef="g" scale="6">16</ix:nonFraction>
<ix:nonFraction name="us-gaap:ConcentrationRiskPercentage1" contextRef="k1" scale="0">0.22</ix:nonFraction>`;
const parsed = parseFilingConcentration(html, "10-K", "2026-02-25");
check("Data Center als Summe fällt weg", parsed.product?.lines.length === 3, parsed.product?.lines.map((line) => line.name).join(","));
check("Kunde 22 %", parsed.customers.length === 1 && parsed.customers[0].pct === 22);

console.log("\n=== Kein LLM ===");
{
  const src = readFileSync("server/fragility-filing.ts", "utf8");
  check("Parser importiert kein LLM", !/callLLM|llm-openrouter|OPENROUTER/.test(src));
  check("Kunden nur aus XBRL", !src.includes("customersFromText"));
  check("sec-llm-Flag ist false", FRAGILITY_SEC_LLM_APPROVED === false);
}

console.log("\n=== Ohne Set bleibt der Soll-Satz ===");
const missing = buildFragilityShell({
  revenueSegments: [{ name: "Compute", revenue: 75, percentage: 75, source: "fmp" }, { name: "Graphics", revenue: 25, percentage: 25, source: "fmp" }],
  revenueSegmentsSource: "fmp",
  reference: null,
});
check("Index n/a", missing.value === null && missing.naReason === FRAGILITY_REFERENCE_MISSING);

if (failed > 0) {
  console.error(`\n${failed} Checks fehlgeschlagen`);
  process.exit(1);
}
console.log("\nMaß-Checks grün");
