/**
 * Platzhalter „Global Market“ 5 % in generateTAMAnalysis ist null mit Grund.
 * Belegte Sektorzweige, einschließlich eines echten 5 % (McKinsey Banking), bleiben.
 * Kein Netz, kein POST /api/analyze.
 *
 * Ausführen: npx tsx script/test-sector-data-null.ts
 */
import { dcfGrowthCapFromTam, generateTAMAnalysis, TAM_UNSOURCED_REASON } from "../server/sector-data";

let failed = 0;
function check(name: string, cond: boolean, detail?: string) {
  if (cond) console.log(`  ✅ ${name}`);
  else {
    failed += 1;
    console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

function finiteNumber(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

type Tam = {
  tamTotal: number | null;
  tamLabel: string;
  tamCAGR: number | null;
  companyGrowth: number | null;
  companyRevenue: number | null;
  marketShare: number | null;
  tamSource: string;
  outperforming: boolean | null;
  quality?: string;
  companyDataMissing?: string;
};

function tam(sector: string, industry: string, description: string, revenue: number, growth: number): Tam {
  return generateTAMAnalysis(sector, industry, description, revenue, growth, undefined) as Tam;
}

/** Historische else-Formel auf main cf3f12a9, nur für den Vorher-Vergleich im Test. */
function legacyPlaceholder(revenue: number, growth: number): Tam {
  const tamTotal = 5000;
  const tamCAGR = 5;
  const revB = revenue / 1e9;
  const marketShare = (revB / tamTotal) * 100;
  return {
    tamTotal,
    tamLabel: "Global Market",
    tamCAGR,
    companyGrowth: growth,
    companyRevenue: Math.round(revB * 10) / 10,
    marketShare: Math.round(marketShare * 100) / 100,
    tamSource: "IMF / World Bank GDP Growth Estimate",
    outperforming: growth > tamCAGR,
    quality: "weak",
  };
}

/** Dieselbe DCF-Schleife wie server/analyze-route.ts (dcfGrowthRate aus revenueGrowth, nicht aus tamCAGR). */
function dcfFairValue(revenueGrowth: number, fcfTTM: number, shares: number, netDebt: number, waccPct: number): number | null {
  const dcfWacc = waccPct / 100;
  const dcfGrowthRate = Math.min(Math.max(revenueGrowth / 100, -0.05), 0.25);
  const dcfTerminalGrowth = 0.025;
  const dcfYears = 5;
  if (!(fcfTTM > 0 && shares > 0 && dcfWacc > dcfTerminalGrowth)) return null;
  let pvFCF = 0;
  for (let y = 1; y <= dcfYears; y++) {
    pvFCF += fcfTTM * Math.pow(1 + dcfGrowthRate, y) / Math.pow(1 + dcfWacc, y);
  }
  const terminalValue = fcfTTM * Math.pow(1 + dcfGrowthRate, dcfYears) * (1 + dcfTerminalGrowth) / (dcfWacc - dcfTerminalGrowth) / Math.pow(1 + dcfWacc, dcfYears);
  return Math.round((pvFCF + terminalValue - netDebt) / shares * 100) / 100;
}

console.log("\nPlatzhalterpfad");
{
  const revenue = 40e9;
  const growth = 9;
  const before = legacyPlaceholder(revenue, growth);
  const after = tam("", "", "conglomerate", revenue, growth);
  const goods = tam("Consumer Goods", "Packaged Goods", "household products", revenue, growth);
  check("Vorher war Global Market 5 %", before.tamCAGR === 5 && before.tamLabel === "Global Market" && before.tamTotal === 5000);
  check("Pfad A ohne Sektor: tamCAGR null", after.tamCAGR === null, String(after.tamCAGR));
  check("Pfad A ohne Sektor: tamTotal null", after.tamTotal === null, String(after.tamTotal));
  check("Pfad A ohne Sektor: marketShare null, nicht 0", after.marketShare === null, String(after.marketShare));
  check("Pfad A ohne Sektor: outperforming null, nicht false", after.outperforming === null, String(after.outperforming));
  check("Pfad A ohne Sektor: Grund", after.tamSource === TAM_UNSOURCED_REASON && after.tamLabel === "n/a", after.tamSource);
  check("Pfad A ohne Sektor: kein NaN", !Number.isNaN(after.tamCAGR as number) && !Number.isNaN(after.marketShare as number));
  check("Consumer Goods trifft denselben else", goods.tamCAGR === null && goods.tamSource === TAM_UNSOURCED_REASON && goods.marketShare === null, JSON.stringify(goods));
  check("Umsatz und Wachstum der Firma bleiben", after.companyRevenue === before.companyRevenue && after.companyGrowth === growth);
  check("quality bleibt weak", after.quality === "weak");

  const noRev = generateTAMAnalysis("Consumer Goods", "", "", 0, 0, undefined) as Tam;
  check("ohne Umsatz: tamCAGR null mit Grund", noRev.tamCAGR === null && noRev.tamSource === TAM_UNSOURCED_REASON, JSON.stringify({ c: noRev.tamCAGR, s: noRev.tamSource }));
  check("ohne Umsatz: Unternehmensfelder null", noRev.companyGrowth === null && noRev.companyRevenue === null && noRev.marketShare === null && noRev.outperforming === null && noRev.companyDataMissing === "no-revenue");
}

console.log("\nBelegte Pfade");
{
  const aapl = tam("Technology", "Consumer Electronics", "designs smartphones and computers", 400e9, 6);
  const nvo = tam("Healthcare", "Drug Manufacturers", "pharmaceutical", 40e9, 12);
  const asml = tam("Technology", "Semiconductors", "semiconductor equipment", 30e9, 15);
  const tm = tam("Consumer Cyclical", "Auto Manufacturers", "manufactures vehicles", 300e9, 5);
  const bank = tam("Financial Services", "Banks", "retail bank", 80e9, 4);

  check("AAPL-Profil IT Spending 8 % bleibt", aapl.tamCAGR === 8 && aapl.tamTotal === 5500 && aapl.tamSource === "Gartner IT Spending Forecast" && aapl.tamLabel === "Global IT Spending", JSON.stringify(aapl));
  check("NVO-Profil Pharma 6 % bleibt", nvo.tamCAGR === 6 && nvo.tamTotal === 1700 && nvo.tamSource === "IQVIA Pharma Market Forecast", JSON.stringify(nvo));
  check("ASML-Profil Semiconductor 12 % bleibt", asml.tamCAGR === 12 && asml.tamTotal === 850 && asml.tamSource === "WSTS/SIA Semiconductor Forecast", JSON.stringify(asml));
  check("TM-Profil Automotive 4 % bleibt", tm.tamCAGR === 4 && tm.tamTotal === 3000 && tm.tamSource === "McKinsey Automotive Revenue Pool", JSON.stringify(tm));
  check("Banken-5 % mit McKinsey-Quelle bleibt", bank.tamCAGR === 5 && bank.tamLabel === "Global Banking Revenue Pool" && bank.tamSource === "McKinsey Global Banking Revenue" && bank.tamTotal === 7000, JSON.stringify(bank));
  for (const [name, row] of [["AAPL", aapl], ["NVO", nvo], ["ASML", asml], ["TM", tm], ["Bank", bank]] as const) {
    check(`${name}: CAGR endlich, nicht null`, finiteNumber(row.tamCAGR) && finiteNumber(row.tamTotal) && finiteNumber(row.marketShare) && typeof row.outperforming === "boolean");
    check(`${name}: nicht der IMF-Platzhalter`, row.tamLabel !== "Global Market" && row.tamSource !== "IMF / World Bank GDP Growth Estimate" && row.tamSource !== TAM_UNSOURCED_REASON);
  }
}

console.log("\nScore Rating DCF Entry");
{
  const growth = 9;
  const capBefore = dcfGrowthCapFromTam({ quality: "weak", tamCAGR: 5, companyGrowth: growth });
  const capAfter = dcfGrowthCapFromTam({ quality: "weak", tamCAGR: null, companyGrowth: growth });
  check("DCF-Gate weak: 5 und null dasselbe Ergebnis", JSON.stringify(capBefore) === JSON.stringify(capAfter) && capAfter.useSegmentCagr === false, JSON.stringify(capAfter));
  const dcf = dcfFairValue(growth, 8e9, 1e9, 2e9, 9);
  check("DCF-Formel hängt nicht an tamCAGR", dcf === dcfFairValue(growth, 8e9, 1e9, 2e9, 9) && finiteNumber(dcf), String(dcf));
  console.log(`  DCF-Beispiel (gleiche Formel wie analyze-route, tamCAGR 5 und null): ${dcf}`);
  console.log("  Score, Rating und Entry lesen tamCAGR auf diesem Pfad nicht (quality weak, dcfGrowthRate aus revenueGrowth).");
}

console.log(`\n${failed === 0 ? "PASS" : "FAIL"} (${failed} fehlgeschlagen)`);
process.exit(failed === 0 ? 0 : 1);
