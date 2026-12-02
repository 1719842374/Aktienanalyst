/**
 * Lädt Peer-Umsätze in USD über die bestehende Statement-Umrechnung
 * und hängt die FMP-Formel an, wenn die Katalog-CAGR fehlt.
 * tamCAGR, quality und der DCF-Aufruf davor bleiben unverändert.
 */
import { convertFmpRowsToUsd, fmpIncomeStatement, readFxMissing } from "./fmp";
import {
  estimateIndustryFromFmp,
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

function revenueUsd(row: Record<string, unknown> | undefined): number | null {
  if (!row || readFxMissing(row)) return null;
  const revenue = row.revenue;
  return typeof revenue === "number" && Number.isFinite(revenue) && revenue > 0 ? revenue : null;
}

/** Ein Peer ohne Kurs oder ohne Umsatz fällt aus der Summe. Er wird nicht als 1 umgerechnet. */
export async function loadPeerRevenueUsd(tickers: string[], deps: PeerRevenueDeps = defaultDeps): Promise<Array<number | null>> {
  return Promise.all(tickers.map(async (ticker) => {
    const symbol = ticker.trim();
    if (!symbol) return null;
    try {
      const raw = await deps.income(symbol, 1);
      const rows = Array.isArray(raw) ? raw as Array<Record<string, unknown>> : [];
      const converted = rows.length > 0 ? await deps.convert(rows) : [];
      return revenueUsd(converted[0]);
    } catch {
      return null;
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
  peers: Array<{ revenueYoyPct: number | null; ticker?: string | null }>;
}

/** Belegte CAGR bleibt das Objekt. Ohne Zahl kommt die Formel dazu, die Fact-Felder bleiben null. */
export async function withIndustryKiEstimate<T extends IndustryKiTam>(
  tam: T,
  args: IndustryKiArgs,
  deps?: PeerRevenueDeps,
): Promise<T> {
  if (typeof tam.tamCAGR === "number" && Number.isFinite(tam.tamCAGR)) return tam;
  const tickers = args.peers.map((p) => (typeof p.ticker === "string" ? p.ticker : ""));
  const revenues = await loadPeerRevenueUsd(tickers, deps);
  const peers: TamFmpPeerInput[] = args.peers.map((p, i) => ({
    revenueYoyPct: p.revenueYoyPct,
    revenueUsd: revenues[i] ?? null,
  }));
  return {
    ...tam,
    kiEstimate: estimateIndustryFromFmp({
      companyRevenueUsd: args.companyRevenueUsd,
      segmentRevenueUsd: args.segmentRevenueUsd,
      peers,
    }),
  };
}
