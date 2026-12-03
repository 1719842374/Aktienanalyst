/**
 * FMP-Formel für die Branchenkachel ohne Katalogquelle.
 * Kein Netz, kein POST /api/analyze. Die Live-Abweichung steht nur in
 * script/calibrate-tam-fmp-estimate.ts und nur mit FMP_API_KEY.
 *
 * Ausführen: npx tsx script/test-tam-fmp-estimate.ts
 */
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { generateTAMAnalysis, section9TamAnalysis } from "../server/sector-data";
import { loadPeerAnnualRevenueUsd, withIndustryKiEstimate } from "../server/tam-fmp-estimate";
import {
  estimateIndustryFromFmp,
  revenueCagrPct,
  TAM_ESTIMATE_CAGR_YEARS,
  TAM_ESTIMATE_MIN_PEERS,
  TAM_FMP_CAGR_FORMULA,
  TAM_FMP_POOL_FORMULA,
  TAM_KI_LABEL,
  TAM_UNSOURCED_REASON,
  type AnnualRevenueUsd,
} from "../shared/tam-fmp-estimate";

let failed = 0;
function check(name: string, cond: boolean, detail?: string) {
  if (cond) console.log(`  ✅ ${name}`);
  else {
    failed += 1;
    console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

function series(endUsd: number, cagrPct: number, endYear = 2024): AnnualRevenueUsd[] {
  const growth = 1 + cagrPct / 100;
  const out: AnnualRevenueUsd[] = [];
  for (let age = 0; age <= TAM_ESTIMATE_CAGR_YEARS; age += 1) {
    out.push({ year: endYear - age, revenueUsd: endUsd / Math.pow(growth, age) });
  }
  return out;
}

function statementRows(endUsd: number, cagrPct: number): Array<Record<string, unknown>> {
  return series(endUsd, cagrPct).map((row) => ({
    date: `${row.year}-12-31`,
    fiscalYear: row.year,
    revenue: row.revenueUsd,
    reportedCurrency: "USD",
  }));
}

console.log("\nFenster");
{
  const three = revenueCagrPct(series(133.1e9, 10));
  check("10 % über 3 Jahre aus absolutem Umsatz", three === 10, String(three));
  const yoyOnly = revenueCagrPct([
    { year: 2024, revenueUsd: 110 },
    { year: 2023, revenueUsd: 100 },
  ]);
  check("eine YoY ist keine 3-Jahres-CAGR", yoyOnly == null, String(yoyOnly));
  const gapped = revenueCagrPct([
    { year: 2024, revenueUsd: 130 },
    { year: 2022, revenueUsd: 110 },
    { year: 2020, revenueUsd: 100 },
  ]);
  check("ohne das Jahr Endjahr minus 3 bleibt die CAGR null", gapped == null, String(gapped));
}

console.log("\nFormel");
{
  const est = estimateIndustryFromFmp({
    companyRevenueUsd: 100e9,
    segmentRevenueUsd: [60e9, 40e9],
    peers: [
      { annualRevenueUsd: series(80e9, 4) },
      { annualRevenueUsd: series(120e9, 10) },
      { annualRevenueUsd: series(50e9, 16) },
    ],
  });
  check("Label Schätzung (Peer-Formel)", est.label === TAM_KI_LABEL && est.label === "Schätzung (Peer-Formel)");
  check("CAGR ist der Median 10", est.tamCagrPct === 10, String(est.tamCagrPct));
  check("Formel nennt das 3-Jahres-Fenster", est.formula.includes(TAM_FMP_CAGR_FORMULA) && est.formula.includes(`${TAM_ESTIMATE_CAGR_YEARS} Jahre`) && est.formula.includes(TAM_FMP_POOL_FORMULA));
  check("Quelle ist der absolute Umsatz, nicht revenuePerShare", est.source.includes("income-statement revenue") && est.source.includes("convertFmpRowsToUsd") && !est.source.includes("revenuePerShare") && !est.formula.includes("revenuePerShare"));
  check("Pool ist Summe der jüngsten Umsätze in Mrd.", est.tamTotalBn === 350, String(est.tamTotalBn));
  check("Anteil aus der Summe", est.marketSharePct === 28.6, String(est.marketSharePct));
  check("Segmentumsatz wird nicht zum Konzernumsatz addiert", est.tamTotalBn === 350);
  check("kein naReason", est.naReason == null, String(est.naReason));
}

console.log("\nFehlende Eingaben");
{
  const empty = estimateIndustryFromFmp({ companyRevenueUsd: null, peers: [] });
  check("ohne Peers keine Zahl", empty.tamCagrPct == null && empty.tamTotalBn == null && empty.marketSharePct == null);
  check("Grund nennt das Fenster", (empty.naReason ?? "").includes(`${TAM_ESTIMATE_CAGR_YEARS} Jahre`), String(empty.naReason));
  check("Label bleibt", empty.label === TAM_KI_LABEL);

  const shortWindow = estimateIndustryFromFmp({
    companyRevenueUsd: 10e9,
    peers: [{ annualRevenueUsd: [{ year: 2024, revenueUsd: 5e9 }, { year: 2023, revenueUsd: 4e9 }] }],
  });
  check("zwei Jahre sind keine 3-Jahres-CAGR", shortWindow.tamCagrPct == null && shortWindow.tamTotalBn === 15, JSON.stringify(shortWindow));
  check("kurzes Fenster nennt den Grund", (shortWindow.naReason ?? "").includes(`${TAM_ESTIMATE_CAGR_YEARS} Jahre`));

  const belowMin = estimateIndustryFromFmp({
    companyRevenueUsd: 10e9,
    peers: [{ annualRevenueUsd: series(10e9, 7) }],
  });
  check("unter dem Mindest-n bleibt die Zahl", belowMin.tamCagrPct === 7 && belowMin.cagrCount === 1, String(belowMin.tamCagrPct));
  check("Hinweis Basis: 1 Peer statt n/a", belowMin.sampleNote === "Basis: 1 Peer" && belowMin.naReason == null, String(belowMin.sampleNote));
  const enough = [4, 6, 8, 10, 12].map((cagr) => ({ annualRevenueUsd: series(10e9, cagr) }));
  const atMin = estimateIndustryFromFmp({ companyRevenueUsd: 10e9, peers: enough });
  check(`ab ${TAM_ESTIMATE_MIN_PEERS} Peers kein n-Hinweis`, atMin.tamCagrPct === 8 && atMin.sampleNote == null && atMin.cagrCount === 5, `${atMin.tamCagrPct} ${atMin.sampleNote}`);
}

console.log("\nAAPL-Fixture mit iCloud, Katalog unverändert");
{
  const description = "Apple designs consumer electronics and services, including iCloud.";
  const tam = section9TamAnalysis("Technology", "Consumer Electronics", description, 400e9, 6, undefined);
  check("iCloud trifft weiter den Cloud-Zweig", tam.tamCAGR === 16 && String(tam.tamLabel).includes("Cloud"), `${tam.tamCAGR} ${tam.tamLabel}`);
}

console.log("\nBelegte Katalogzahl bleibt");
{
  const sourced = generateTAMAnalysis("Technology", "Semiconductors", "semiconductor", 30e9, 15, undefined) as { tamCAGR: number | null; tamSource: string };
  check("ASML-Profil bleibt 12", sourced.tamCAGR === 12 && sourced.tamSource.includes("WSTS"));
  const kept = await withIndustryKiEstimate(sourced, {
    companyRevenueUsd: 30e9,
    peers: [{ ticker: "PEER" }],
  }, {
    income: async () => statementRows(10e9, 9),
    convert: async (rows) => rows,
  });
  check("Fact-CAGR bleibt 12", kept.tamCAGR === 12);
  check("Schätzung hängt auch bei Katalog an", kept.kiEstimate?.tamCagrPct === 9, String(kept.kiEstimate?.tamCagrPct));
  check("deviationPp ist Schätzung minus Katalog", kept.kiEstimate?.deviationPp === -3, String(kept.kiEstimate?.deviationPp));
  check("ein Peer bleibt eine Zahl mit Basis: 1 Peer", kept.kiEstimate?.sampleNote === "Basis: 1 Peer" && kept.kiEstimate?.naReason == null);

  const open = generateTAMAnalysis("Consumer Goods", "Packaged", "household", 40e9, 9, undefined) as { tamCAGR: number | null; tamSource: string };
  check("Platzhalter bleibt null", open.tamCAGR == null && open.tamSource === TAM_UNSOURCED_REASON);
  const filled = await withIndustryKiEstimate(open, {
    companyRevenueUsd: 40e9,
    peers: [{ ticker: "AAA" }, { ticker: "BBB" }],
  }, {
    income: async (symbol) => statementRows(symbol === "AAA" ? 10e9 : 20e9, symbol === "AAA" ? 6 : 12),
    convert: async (rows) => rows,
  });
  check("Fact-CAGR bleibt null", filled.tamCAGR == null);
  check("Schätzung ist der Median 9", filled.kiEstimate?.tamCagrPct === 9, String(filled.kiEstimate?.tamCagrPct));
  check("USD-Pool aus den jüngsten Jahren", filled.kiEstimate?.tamTotalBn === 70, String(filled.kiEstimate?.tamTotalBn));
}

console.log("\nFX-Lücke wird nicht zu 1");
{
  const missing = await loadPeerAnnualRevenueUsd(["DKK"], {
    income: async () => [{ date: "2024-12-31", fiscalYear: 2024, revenue: 80, reportedCurrency: "DKK" }],
    convert: async (rows) => rows.map((row) => ({ ...row, revenue: null, _fxMissing: { from: "DKK", reason: "FX-Kurs nicht verfügbar" } })),
  });
  check("fehlender Kurs ist null", missing[0]?.[0]?.revenueUsd == null, JSON.stringify(missing));
  const usd = await loadPeerAnnualRevenueUsd(["USD"], {
    income: async () => statementRows(25e9, 5),
    convert: async (rows) => rows,
  });
  check("USD-Umsatz des jüngsten Jahres bleibt", usd[0]?.some((row) => row.year === 2024 && row.revenueUsd === 25e9), JSON.stringify(usd[0]));
  check("daraus wird eine 3-Jahres-CAGR", revenueCagrPct(usd[0] ?? []) === 5, String(revenueCagrPct(usd[0] ?? [])));
}

console.log("\nKalibrier-Script ohne Key");
{
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const env = { ...process.env, FMP_API_KEY: "", FMP_API_key: "" };
  const run = spawnSync(process.execPath, ["--import", "tsx", "script/calibrate-tam-fmp-estimate.ts"], {
    cwd: root,
    env,
    encoding: "utf8",
  });
  const text = `${run.stdout ?? ""}\n${run.stderr ?? ""}`;
  check("Exit 1 ohne Key", run.status === 1, `status ${run.status} ${text.slice(0, 240)}`);
  check("klare Meldung", text.includes("FMP_API_KEY fehlt"));
  check("keine Fixture-Abweichung", !text.includes("Katalog") && !/\bAAPL\b/.test(text), text.slice(0, 240));
}

console.log(`\n${failed === 0 ? "PASS" : "FAIL"} (${failed} fehlgeschlagen)`);
process.exit(failed === 0 ? 0 : 1);
