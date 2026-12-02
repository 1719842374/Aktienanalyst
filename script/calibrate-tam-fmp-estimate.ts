/**
 * Kalibrierung: Peer-Umsatz-CAGR aus FMP gegen die Katalog-CAGR.
 * FMP_API_KEY kommt aus der Umgebung und wird nicht ausgegeben.
 * Ohne Key bricht das Script ab und druckt keine Fixture-Zahlen.
 *
 * Ausführen: npx tsx script/calibrate-tam-fmp-estimate.ts
 */
import { fmpPeers, fmpProfile } from "../server/fmp";
import { withIndustryKiEstimate } from "../server/tam-fmp-estimate";
import { generateTAMAnalysis } from "../server/sector-data";
import { relativeDeviationPct, TAM_ESTIMATE_CAGR_YEARS } from "../shared/tam-fmp-estimate";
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
  source: string;
  estimate: number | null;
  peersWithCagr: number;
  pp: number | null;
  relativePct: number | null;
  note: string;
}

async function oneTicker(ticker: string): Promise<Row> {
  const profile = await fmpProfile(ticker);
  const sector = String(profile?.sector ?? "");
  const industry = String(profile?.industry ?? "");
  const description = String(profile?.description ?? "");
  const catalog = generateTAMAnalysis(sector, industry, description, 1e9, 0, undefined);
  if (typeof catalog.tamCAGR !== "number" || !Number.isFinite(catalog.tamCAGR)) {
    return {
      ticker,
      catalog: null,
      source: catalog.tamSource,
      estimate: null,
      peersWithCagr: 0,
      pp: null,
      relativePct: null,
      note: "keine Katalog-CAGR",
    };
  }
  const symbols = (await fmpPeers(ticker))
    .map((symbol) => symbol.toUpperCase())
    .filter((symbol) => symbol && symbol !== ticker.toUpperCase());
  const estimated = await withIndustryKiEstimate(
    { tamCAGR: null },
    { companyRevenueUsd: null, peers: symbols.map((symbol) => ({ ticker: symbol })) },
  );
  const estimate = estimated.kiEstimate?.tamCagrPct ?? null;
  const peersWithCagr = estimated.kiEstimate?.cagrCount ?? 0;
  if (estimate == null) {
    return {
      ticker,
      catalog: catalog.tamCAGR,
      source: catalog.tamSource,
      estimate: null,
      peersWithCagr: 0,
      pp: null,
      relativePct: null,
      note: estimated.kiEstimate?.naReason ?? "keine Schätzung",
    };
  }
  return {
    ticker,
    catalog: catalog.tamCAGR,
    source: catalog.tamSource,
    estimate,
    peersWithCagr,
    pp: round1(estimate - catalog.tamCAGR),
    relativePct: relativeDeviationPct(estimate, catalog.tamCAGR),
    note: "",
  };
}

async function main(): Promise<void> {
  if (!keyPresent()) {
    console.error("FMP_API_KEY fehlt. Kalibrierung abgebrochen. Keine Fixture-Zahlen.");
    process.exit(1);
  }
  console.log(`Fenster TAM_ESTIMATE_CAGR_YEARS=${TAM_ESTIMATE_CAGR_YEARS}. CAGR aus income-statement revenue in USD. Key wird nicht ausgegeben.`);
  const rows: Row[] = [];
  for (const ticker of TICKERS) {
    try {
      rows.push(await oneTicker(ticker));
    } catch (err) {
      const message = err instanceof Error ? err.message : "FMP-Abruf fehlgeschlagen";
      rows.push({
        ticker,
        catalog: null,
        source: "",
        estimate: null,
        peersWithCagr: 0,
        pp: null,
        relativePct: null,
        note: redact(message),
      });
    }
  }
  console.log("Ticker\tKatalog\tSchätzung\tAbweichung_Pp\tAbweichung_%\tPeers_mit_CAGR\tQuelle\tHinweis");
  for (const row of rows) {
    console.log([
      row.ticker,
      row.catalog ?? "n/a",
      row.estimate ?? "n/a",
      row.pp ?? "n/a",
      row.relativePct ?? "n/a",
      row.peersWithCagr,
      row.source,
      row.note,
    ].join("\t"));
  }
  const pp = rows.map((row) => row.pp).filter((n): n is number => n != null);
  if (pp.length === 0) {
    console.error("Keine vergleichbare Zeile. Median und MAE nicht berechnet.");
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
