/**
 * Kalibrierung auf demselben TAM-Pfad wie Sektion 9.
 * FMP_API_KEY kommt aus der Umgebung und wird nicht ausgegeben.
 * Ohne Key bricht das Script ab und druckt keine Fixture-Zahlen.
 *
 * Ausführen: npx tsx script/calibrate-tam-fmp-estimate.ts
 */
import { getFmpFallbackData } from "../server/analyze-helpers";
import { curatedRevenueSegments } from "../server/curated-product-segments";
import { dedupeSegmentsByName, fmpPeers, promoteNonGeoRowsToBusiness, statementFxMissingMark } from "../server/fmp";
import { fetchPeerComparisonFromTickers } from "../server/news-peers";
import { loadFmpPeerProfile, resolveAdaptivePeerTickers } from "../server/peer-adaptive";
import { fetchSecBusinessSegments } from "../server/sec-segments";
import { section9TamAnalysis } from "../server/sector-data";
import { withIndustryKiEstimate } from "../server/tam-fmp-estimate";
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

function prettifyProduct(raw: string): string {
  return raw
    .replace(/^Microsoft Three Six Five/, "Microsoft 365")
    .replace(/\s+And\s+/g, " & ")
    .replace(/\s+Products?\s+&\s+Cloud\s+Services$/i, "")
    .replace(/\s+Products?\s+And\s+Cloud\s+Services$/i, "")
    .replace(/\s+Products?\s+&\s+Services$/i, "")
    .replace(/\s+Products?\s+And\s+Services$/i, "")
    .replace(/\s+Corporation$/, "")
    .replace(/\s+Inc\.?$/, "")
    .trim();
}

interface RevenueRow {
  name: string;
  revenue: number;
  percentage?: number;
  growth?: number | null;
}

async function segmentsFromBundle(
  ticker: string,
  companyName: string,
  revenue: number,
  rawSegments: unknown[],
  geoSegments: unknown[],
): Promise<RevenueRow[]> {
  let rows: RevenueRow[] = Array.isArray(rawSegments)
    ? rawSegments
      .filter((row): row is { name: string; revenue: number; percentage?: number; growth?: number } => {
        return !!row && typeof row === "object" && typeof (row as { name?: unknown }).name === "string" && Number((row as { revenue?: unknown }).revenue) > 0;
      })
      .map((row) => ({
        name: prettifyProduct(String(row.name)),
        revenue: Number(row.revenue),
        percentage: typeof row.percentage === "number" ? row.percentage : 0,
        growth: typeof row.growth === "number" && Number.isFinite(row.growth) ? row.growth : null,
      }))
      .slice(0, 8)
    : [];
  if (rows.length === 0 && revenue > 0) {
    const curated = curatedRevenueSegments(ticker, revenue);
    if (curated) rows = curated;
  }
  if (rows.length === 0) {
    const sec = await fetchSecBusinessSegments(ticker, companyName);
    if (sec && sec.segments.length > 0) {
      const total = sec.segments.reduce((sum, segment) => sum + segment.revenue, 0);
      rows = sec.segments.map((segment) => ({
        name: segment.name,
        revenue: segment.revenue,
        percentage: total > 0 ? Math.round((segment.revenue / total) * 1000) / 10 : segment.percentage,
        growth: typeof segment.prevRevenue === "number" && segment.prevRevenue > 0 && !segment.noPriorYearMatch
          ? ((segment.revenue / segment.prevRevenue) - 1) * 100
          : null,
      }));
    }
  }
  const geo = Array.isArray(geoSegments) ? geoSegments as RevenueRow[] : [];
  const promoted = promoteNonGeoRowsToBusiness(rows, geo);
  const merged = promoted.length > rows.length ? promoted : rows;
  return dedupeSegmentsByName(merged);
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
  const sector = String(bundle.profile?.sector ?? "");
  const industry = String(bundle.profile?.industry ?? "");
  const description = String(bundle.profile?.description ?? "");
  const companyName = String(bundle.profile?.companyName ?? bundle.profile?.name ?? ticker);
  const latest = bundle.financials.income?.[0];
  const prior = bundle.financials.income?.[1];
  const statementFxMissing = statementFxMissingMark(bundle.financials, bundle.analyst?.estimates) != null;
  const revenue = !statementFxMissing && typeof latest?.revenue === "number" && Number.isFinite(latest.revenue) ? latest.revenue : 0;
  const priorRevenue = !statementFxMissing && typeof prior?.revenue === "number" && Number.isFinite(prior.revenue) ? prior.revenue : 0;
  const revenueGrowth = revenue > 0 && priorRevenue > 0 ? ((revenue - priorRevenue) / priorRevenue) * 100 : 0;
  const revenueSegments = await segmentsFromBundle(ticker, companyName, revenue, bundle.segments, bundle.geoSegments);
  const tam = section9TamAnalysis(sector, industry, description, revenue, revenueGrowth, revenueSegments);
  const seeds = Array.isArray(bundle.peers) ? bundle.peers.map((peer) => String((peer as { symbol?: string })?.symbol ?? peer ?? "")).filter(Boolean) : [];
  const marketCap = Number(bundle.quote?.marketCap ?? bundle.quote?.[0]?.marketCap ?? 0);
  const subjectMarketCap = Number.isFinite(marketCap) ? marketCap : 0;
  let peerTickers: string[] = [];
  try {
    const resolved = await resolveAdaptivePeerTickers({
      subject: ticker,
      subjectSector: sector,
      subjectIndustry: industry,
      subjectMarketCap,
      subjectDescription: description,
      subjectSegmentNames: revenueSegments.map((segment) => segment.name).filter(Boolean),
      seeds,
      fmpPeers,
      loadProfile: loadFmpPeerProfile,
    });
    const comparison = resolved.tickers.length > 0
      ? await fetchPeerComparisonFromTickers(ticker, resolved.tickers, 0, 0, revenue, subjectMarketCap, revenueGrowth, 0, undefined, resolved.profiles)
      : null;
    peerTickers = Array.isArray(comparison?.peers)
      ? comparison.peers.map((peer: { ticker?: string }) => peer?.ticker).filter((symbol: unknown): symbol is string => typeof symbol === "string" && symbol.length > 0)
      : [];
  } catch (err) {
    const message = err instanceof Error ? err.message : "Peer-Set fehlgeschlagen";
    return { ticker, catalog: typeof tam.tamCAGR === "number" ? tam.tamCAGR : null, estimate: null, peersWithCagr: 0, pp: null, note: redact(message) };
  }
  const estimated = await withIndustryKiEstimate(tam, {
    companyRevenueUsd: statementFxMissing || !(revenue > 0) ? null : revenue,
    segmentRevenueUsd: revenueSegments.map((segment) => segment.revenue).filter((value) => value > 0),
    peers: peerTickers.map((symbol) => ({ ticker: symbol })),
  });
  const catalog = typeof tam.tamCAGR === "number" && Number.isFinite(tam.tamCAGR) ? tam.tamCAGR : null;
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
  console.log(`Fenster TAM_ESTIMATE_CAGR_YEARS=${TAM_ESTIMATE_CAGR_YEARS}. Pfad section9TamAnalysis, Peer-Set der Analyse. Key wird nicht ausgegeben.`);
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
