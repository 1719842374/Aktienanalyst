/**
 * Lädt Peer-Jahresumsätze in USD über die bestehende Statement-Umrechnung
 * und hängt die FMP-Formel an, wenn die Katalog-CAGR fehlt.
 * tamCAGR, quality und der DCF-Aufruf davor bleiben unverändert.
 * revenuePerShare-YoY wird nicht gelesen.
 */
import { convertFmpRowsToUsd, fmpIncomeStatement, readFxMissing } from "./fmp";
import {
  estimateIndustryFromFmp,
  TAM_ESTIMATE_CAGR_YEARS,
  type AnnualRevenueUsd,
  type TamFmpEstimate,
  type TamFmpPeerInput,
} from "../shared/tam-fmp-estimate";

type IncomeLoader = (symbol: string, limit?: number) => Promise<unknown>;
type RowConverter = (rows: Array<Record<string, unknown>>) => Promise<Array<Record<string, unknown>>>;

export interface PeerRevenueDeps {
  income: IncomeLoader;
  convert: RowConverter;
}

const defaultDeps: PeerRevenueDeps = {
  income: (symbol, limit) => fmpIncomeStatement(symbol, limit),
  convert: (rows) => convertFmpRowsToUsd(rows),
};

function rowYear(row: Record<string, unknown>): number | null {
  const fiscal = Number(row.fiscalYear ?? row.calendarYear);
  if (Number.isInteger(fiscal) && fiscal > 1900 && fiscal < 3000) return fiscal;
  const date = typeof row.date === "string" ? row.date : "";
  const year = Number(date.slice(0, 4));
  return Number.isInteger(year) && year > 1900 && year < 3000 ? year : null;
}

/** Eine Zeile ohne Kurs trägt revenueUsd null. Der gemeldete Betrag wird nicht als USD benutzt. */
export function annualRevenueFromConverted(rows: Array<Record<string, unknown>>): AnnualRevenueUsd[] {
  const out: AnnualRevenueUsd[] = [];
  for (const row of rows) {
    const year = rowYear(row);
    if (year == null) continue;
    if (readFxMissing(row)) {
      out.push({ year, revenueUsd: null });
      continue;
    }
    const revenue = row.revenue;
    out.push({
      year,
      revenueUsd: typeof revenue === "number" && Number.isFinite(revenue) && revenue > 0 ? revenue : null,
    });
  }
  return out;
}

/** Statements für das CAGR-Fenster. Ein Peer ohne Kurs fällt aus der Summe und aus der CAGR. */
export async function loadPeerAnnualRevenueUsd(tickers: string[], deps: PeerRevenueDeps = defaultDeps): Promise<AnnualRevenueUsd[][]> {
  const limit = TAM_ESTIMATE_CAGR_YEARS + 1;
  return Promise.all(tickers.map(async (ticker) => {
    const symbol = ticker.trim();
    if (!symbol) return [];
    try {
      const raw = await deps.income(symbol, limit);
      const rows = Array.isArray(raw) ? raw as Array<Record<string, unknown>> : [];
      const converted = rows.length > 0 ? await deps.convert(rows) : [];
      return annualRevenueFromConverted(converted);
    } catch {
      return [];
    }
  }));
}

export interface IndustryKiTam {
  tamCAGR: number | null;
  kiEstimate?: TamFmpEstimate;
}

export interface IndustryKiArgs {
  companyRevenueUsd: number | null;
  segmentRevenueUsd?: number[] | null;
  peers: Array<{ ticker?: string | null }>;
}

/** Fact-Felder bleiben. Die Formel hängt immer an, auch wenn der Katalog eine Zahl hat. */
export async function withIndustryKiEstimate<T extends IndustryKiTam>(
  tam: T,
  args: IndustryKiArgs,
  deps?: PeerRevenueDeps,
): Promise<T> {
  const tickers = args.peers.map((peer) => (typeof peer.ticker === "string" ? peer.ticker : ""));
  const series = await loadPeerAnnualRevenueUsd(tickers, deps);
  const peers: TamFmpPeerInput[] = series.map((annualRevenueUsd) => ({ annualRevenueUsd }));
  const kiEstimate = estimateIndustryFromFmp({
    companyRevenueUsd: args.companyRevenueUsd,
    segmentRevenueUsd: args.segmentRevenueUsd,
    peers,
  });
  const catalog = typeof tam.tamCAGR === "number" && Number.isFinite(tam.tamCAGR) ? tam.tamCAGR : null;
  const deviationPp = catalog != null && kiEstimate.tamCagrPct != null
    ? Math.round((kiEstimate.tamCagrPct - catalog) * 10) / 10
    : null;
  return {
    ...tam,
    kiEstimate: { ...kiEstimate, deviationPp },
  };
}
