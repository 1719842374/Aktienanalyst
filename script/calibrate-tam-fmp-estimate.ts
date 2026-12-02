/**
 * Kalibrierung über section9LivePath, dieselbe Funktion wie /api/analyze.
 * FMP_API_KEY kommt aus der Umgebung und wird nicht ausgegeben.
 * Ohne Key bricht das Script ab und druckt keine Fixture-Zahlen.
 *
 * Ausführen: npx tsx script/calibrate-tam-fmp-estimate.ts
 */
import { getFmpFallbackData, parseNumber } from "../server/analyze-helpers";
import { statementFxMissingMark } from "../server/fmp";
import { section9LivePath, statementRevenue, subjectMarketCapFromQuote } from "../server/section9-live-path";
import { TAM_ESTIMATE_CAGR_YEARS } from "../shared/tam-fmp-estimate";
import { percentile } from "../shared/segment-growth-calc";

const TICKERS = ["AAPL", "NVO", "ASML", "TM", "MSFT", "JPM", "XOM", "JNJ"];

function keyPresent(): boolean {
  const value = process.env.FMP_API_KEY || process.env.FMP_API_key || "";
  return value.trim().length > 0;
}

function redact(text: string): string {
  return text.replace(/apikey=[^&\s]+/gi, "apikey=").replace(/\s+/g, " ").trim().slice(0, 240);
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

interface Row {
  ticker: string;
  catalog: number | null;
  estimate: number | null;
  peersWithCagr: number;
  pp: number | null;
  note: string;
}

async function oneTicker(ticker: string): Promise<Row> {
  const bundle = await getFmpFallbackData(ticker);
  if ("failure" in bundle) {
    return { ticker, catalog: null, estimate: null, peersWithCagr: 0, pp: null, note: redact(bundle.failure.message) };
  }
  const statementFxMissing = statementFxMissingMark(bundle.financials, bundle.analyst?.estimates) != null;
  const incomeLatest = bundle.financials.income?.[0] ?? {};
  const incomeY1 = bundle.financials.income?.[1] ?? {};
  const { revenue, revenueGrowth } = statementRevenue(incomeLatest, incomeY1, statementFxMissing);
  const price = parseNumber(String(bundle.quote?.price ?? 0));
  const cap = subjectMarketCapFromQuote(price, bundle.profile, bundle.quote);
  const adrInfo = (bundle as { adr?: unknown }).adr ?? null;
  const fmpSymbol = (bundle as { fmpSymbol?: string }).fmpSymbol ?? ticker;
  const live = await section9LivePath({
    upperTicker: ticker,
    fmpSymbol,
    companyName: String(bundle.profile?.companyName ?? bundle.profile?.name ?? ticker),
    adrInfo,
    sector: String(bundle.profile?.sector ?? ""),
    industry: String(bundle.profile?.industry ?? ""),
    description: String(bundle.profile?.description ?? ""),
    revenue,
    revenueGrowth,
    segments: bundle.segments,
    geoSegments: bundle.geoSegments,
    rawPeers: bundle.peers,
    marketCap: cap.marketCap,
    peerAddList: [],
    peerRemoveList: [],
    hasPeerOverrides: false,
    cacheKey: `calibrate:${ticker}`,
    statementFxMissing,
    pe: 0,
    peg: null,
    epsGrowth5Y: 0,
    pbRatio: 0,
    incomeLatest,
    financialsIncome: bundle.financials.income ?? [],
  });
  const peerComparison = await live.loadPeerComparison();
  const estimated = await live.attachKiEstimate(peerComparison);
  const catalog = typeof live.tamAnalysis.tamCAGR === "number" && Number.isFinite(live.tamAnalysis.tamCAGR) ? live.tamAnalysis.tamCAGR : null;
  const estimate = estimated.kiEstimate?.tamCagrPct ?? null;
  return {
    ticker,
    catalog,
    estimate,
    peersWithCagr: estimated.kiEstimate?.cagrCount ?? 0,
    pp: estimated.kiEstimate?.deviationPp ?? null,
    note: estimated.kiEstimate?.sampleNote ?? estimated.kiEstimate?.naReason ?? "",
  };
}

async function main(): Promise<void> {
  if (!keyPresent()) {
    console.error("FMP_API_KEY fehlt. Kalibrierung abgebrochen. Keine Fixture-Zahlen.");
    process.exit(1);
  }
  console.log(`Fenster TAM_ESTIMATE_CAGR_YEARS=${TAM_ESTIMATE_CAGR_YEARS}. Pfad section9LivePath. Key wird nicht ausgegeben.`);
  const rows: Row[] = [];
  for (const ticker of TICKERS) {
    try {
      rows.push(await oneTicker(ticker));
    } catch (err) {
      const message = err instanceof Error ? err.message : "FMP-Abruf fehlgeschlagen";
      rows.push({ ticker, catalog: null, estimate: null, peersWithCagr: 0, pp: null, note: redact(message) });
    }
  }
  console.log("Ticker\tKatalog\tSchätzung\tn_Peers\tAbweichung_Pp\tHinweis");
  for (const row of rows) {
    console.log([
      row.ticker,
      row.catalog ?? "null",
      row.estimate ?? "null",
      row.peersWithCagr,
      row.pp ?? "null",
      row.note,
    ].join("\t"));
  }
  const pp = rows.map((row) => row.pp).filter((n): n is number => n != null);
  if (pp.length === 0) {
    console.error("Keine Zeile mit Katalog und Schätzung. Median und MAE nicht berechnet.");
    process.exit(1);
  }
  const sorted = [...pp].sort((a, b) => a - b);
  const median = round1(percentile(sorted, 50));
  const mae = round1(pp.reduce((sum, n) => sum + Math.abs(n), 0) / pp.length);
  console.log(`n=${pp.length} Median der Abweichung in Prozentpunkten=${median} MAE der Abweichung in Prozentpunkten=${mae}`);
}

main().catch((err) => {
  const message = err instanceof Error ? err.message : "Kalibrierung fehlgeschlagen";
  console.error(redact(message));
  process.exit(1);
});
