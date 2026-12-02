/**
 * FMP-Formel für die Branchenkachel ohne Katalogquelle.
 * Kein Netz, kein POST /api/analyze.
 *
 * Ausführen: npx tsx script/test-tam-fmp-estimate.ts
 */
import { generateTAMAnalysis } from "../server/sector-data";
import { loadPeerRevenueUsd, withIndustryKiEstimate } from "../server/tam-fmp-estimate";
import {
  estimateIndustryFromFmp,
  relativeDeviationPct,
  TAM_FMP_CAGR_FORMULA,
  TAM_FMP_POOL_FORMULA,
  TAM_KI_LABEL,
  TAM_UNSOURCED_REASON,
} from "../shared/tam-fmp-estimate";

let failed = 0;
function check(name: string, cond: boolean, detail?: string) {
  if (cond) console.log(`  ✅ ${name}`);
  else {
    failed += 1;
    console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

console.log("\nFormel");
{
  const est = estimateIndustryFromFmp({
    companyRevenueUsd: 100e9,
    segmentRevenueUsd: [60e9, 40e9],
    peers: [
      { revenueYoyPct: 4, revenueUsd: 80e9 },
      { revenueYoyPct: 10, revenueUsd: 120e9 },
      { revenueYoyPct: 16, revenueUsd: 50e9 },
    ],
  });
  check("Label KI-Schätzung", est.label === TAM_KI_LABEL);
  check("CAGR ist der Median 10", est.tamCagrPct === 10, String(est.tamCagrPct));
  check("Formel nennt medianPeerRevenueYoy", est.formula.includes(TAM_FMP_CAGR_FORMULA) && est.formula.includes(TAM_FMP_POOL_FORMULA));
  check("Quelle nennt FMP-Felder", est.source.includes("convertFmpRowsToUsd") && est.source.includes("revenuePerShare"));
  check("Pool ist Summe in Mrd.", est.tamTotalBn === 350, String(est.tamTotalBn));
  check("Anteil aus der Summe", est.marketSharePct === 28.6, String(est.marketSharePct));
  check("Segmentumsatz wird nicht zum Konzernumsatz addiert", est.tamTotalBn === 350);
  check("kein naReason", est.naReason == null, String(est.naReason));
}

console.log("\nFehlende Eingaben");
{
  const empty = estimateIndustryFromFmp({ companyRevenueUsd: null, peers: [] });
  check("ohne Peers keine Zahl", empty.tamCagrPct == null && empty.tamTotalBn == null && empty.marketSharePct == null);
  check("Grund nennt die fehlenden FMP-Felder", empty.naReason === "keine FMP-Peer-Wachstumsraten; keine FMP-Peer-Umsätze in USD", String(empty.naReason));
  check("Label bleibt", empty.label === TAM_KI_LABEL);

  const yoyOnly = estimateIndustryFromFmp({
    companyRevenueUsd: 10e9,
    peers: [{ revenueYoyPct: 7, revenueUsd: null }],
  });
  check("YoY ohne USD-Umsatz: CAGR da, Pool n/a", yoyOnly.tamCagrPct === 7 && yoyOnly.tamTotalBn == null, JSON.stringify(yoyOnly));
  check("Pool-Grund", (yoyOnly.naReason ?? "").includes("keine FMP-Peer-Umsätze in USD"));

  const fromSegments = estimateIndustryFromFmp({
    companyRevenueUsd: null,
    segmentRevenueUsd: [20e9, 30e9],
    peers: [{ revenueYoyPct: 3, revenueUsd: 50e9 }],
  });
  check("Segmentumsatz füllt nur die Konzernlücke", fromSegments.tamTotalBn === 100, String(fromSegments.tamTotalBn));
  check("Formel nennt Segmentumsatz", fromSegments.formula.includes("Segmentumsatz_USD"));
}

console.log("\nBelegte Katalogzahl bleibt");
{
  const sourced = generateTAMAnalysis("Technology", "Semiconductors", "semiconductor", 30e9, 15, undefined) as { tamCAGR: number | null; tamSource: string };
  check("ASML-Profil bleibt 12", sourced.tamCAGR === 12 && sourced.tamSource.includes("WSTS"));
  const kept = await withIndustryKiEstimate(sourced, {
    companyRevenueUsd: 30e9,
    peers: [{ ticker: "PEER", revenueYoyPct: 99 }],
  }, {
    income: async () => { throw new Error("darf nicht laden"); },
    convert: async (rows) => rows,
  });
  check("belegte CAGR hängt keine Schätzung an", kept.tamCAGR === 12 && kept.kiEstimate == null);

  const open = generateTAMAnalysis("Consumer Goods", "Packaged", "household", 40e9, 9, undefined) as { tamCAGR: number | null; tamSource: string };
  check("Platzhalter bleibt null", open.tamCAGR == null && open.tamSource === TAM_UNSOURCED_REASON);
  const filled = await withIndustryKiEstimate(open, {
    companyRevenueUsd: 40e9,
    peers: [{ ticker: "AAA", revenueYoyPct: 6 }, { ticker: "BBB", revenueYoyPct: 12 }],
  }, {
    income: async (symbol) => [{ revenue: symbol === "AAA" ? 10e9 : 20e9, reportedCurrency: "USD" }],
    convert: async (rows) => rows,
  });
  check("Fact-CAGR bleibt null", filled.tamCAGR == null);
  check("Schätzung ist der Median 9", filled.kiEstimate?.tamCagrPct === 9, String(filled.kiEstimate?.tamCagrPct));
  check("USD-Pool aus den Fixtures", filled.kiEstimate?.tamTotalBn === 70, String(filled.kiEstimate?.tamTotalBn));
}

console.log("\nFX-Lücke wird nicht zu 1");
{
  const revenues = await loadPeerRevenueUsd(["DKK"], {
    income: async () => [{ revenue: 80, reportedCurrency: "DKK" }],
    convert: async (rows) => rows.map((row) => ({ ...row, revenue: null, _fxMissing: { from: "DKK", reason: "FX-Kurs nicht verfügbar" } })),
  });
  check("fehlender Kurs ist null", revenues[0] == null, JSON.stringify(revenues));
  const usd = await loadPeerRevenueUsd(["USD"], {
    income: async () => [{ revenue: 25e9, reportedCurrency: "USD" }],
    convert: async (rows) => rows,
  });
  check("USD-Umsatz bleibt", usd[0] === 25e9);
}

console.log("\nAbweichung gegen Katalog, Fixture-Peers, kein Live-FMP");
{
  const peers = [
    { revenueYoyPct: 6, revenueUsd: 40e9 },
    { revenueYoyPct: 8, revenueUsd: 40e9 },
    { revenueYoyPct: 10, revenueUsd: 40e9 },
  ];
  const est = estimateIndustryFromFmp({ companyRevenueUsd: 40e9, peers });
  const catalog: Record<string, number> = { AAPL: 8, NVO: 6, ASML: 12, TM: 4 };
  for (const [ticker, real] of Object.entries(catalog)) {
    const delta = relativeDeviationPct(est.tamCagrPct, real);
    console.log(`  ${ticker}: Schätzung ${est.tamCagrPct} gegen Katalog ${real} → ${delta}%`);
    check(`${ticker} Abweichung gerechnet`, delta != null);
  }
  check("AAPL 8 gegen Median 8 ist 0", relativeDeviationPct(est.tamCagrPct, 8) === 0);
  check("ASML 12 gegen Median 8 ist -33.3", relativeDeviationPct(est.tamCagrPct, 12) === -33.3, String(relativeDeviationPct(est.tamCagrPct, 12)));
  check("Platzhalter ohne Peers hat keinen Realwert", relativeDeviationPct(null, null) == null);
}

console.log(`\n${failed === 0 ? "PASS" : "FAIL"} (${failed} fehlgeschlagen)`);
process.exit(failed === 0 ? 0 : 1);
