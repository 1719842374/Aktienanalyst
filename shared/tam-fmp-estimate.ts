/**
 * Branchenwerte ohne Katalogquelle.
 * Median und Summe kommen aus den übergebenen FMP-Feldern. Keine Ticker-Liste,
 * kein fester CAGR. Fehlende Eingaben bleiben null.
 */
import { peerGrowthAnchorFromYoys } from "./peer-growth-anchor";

export const TAM_UNSOURCED_REASON = "keine belegte Branchenquelle";
export const TAM_KI_LABEL = "KI-Schätzung";

export const TAM_FMP_CAGR_FORMULA = "medianPeerRevenueYoy";
export const TAM_FMP_POOL_FORMULA = "sumFmpRevenueUsd";
export const TAM_FMP_SHARE_FORMULA = "companyRevenueUsd / sumFmpRevenueUsd";

export const TAM_FMP_SOURCE = "FMP income-statement revenue nach convertFmpRowsToUsd; FMP ratios revenuePerShare YoY der Peers";

export interface TamFmpPeerInput {
  /** FMP ratios: revenuePerShare_t / revenuePerShare_t-1 − 1, in Prozent. Währungskurs kürzt sich. */
  revenueYoyPct: number | null;
  /** FMP income-statement revenue in USD. null, wenn der Kurs fehlt. */
  revenueUsd: number | null;
}

export interface TamFmpEstimateInput {
  /** Konzernumsatz in USD. null, wenn der Abschluss nicht umgerechnet ist. */
  companyRevenueUsd: number | null;
  /**
   * Segmentumsätze in USD. Sie ersetzen den Konzernumsatz nur, wenn der fehlt.
   * Sie werden nicht obendrauf addiert.
   */
  segmentRevenueUsd?: number[] | null;
  peers: TamFmpPeerInput[];
}

export interface TamFmpEstimate {
  label: typeof TAM_KI_LABEL;
  tamCagrPct: number | null;
  tamTotalBn: number | null;
  marketSharePct: number | null;
  source: string;
  formula: string;
  naReason: string | null;
  peerCount: number;
}

function finite(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function positive(v: unknown): number | null {
  const n = finite(v);
  return n != null && n > 0 ? n : null;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

/** (Schätzung − Realwert) / Realwert, in Prozent. null, wenn der Realwert fehlt oder 0 ist. */
export function relativeDeviationPct(estimate: number | null, real: number | null): number | null {
  if (estimate == null || real == null || !Number.isFinite(estimate) || !Number.isFinite(real) || real === 0) return null;
  return round1(((estimate - real) / real) * 100);
}

function companyUsd(input: TamFmpEstimateInput): { usd: number | null; fromSegments: boolean } {
  const direct = positive(input.companyRevenueUsd);
  if (direct != null) return { usd: direct, fromSegments: false };
  const parts = (input.segmentRevenueUsd ?? []).map(positive).filter((n): n is number => n != null);
  if (parts.length === 0) return { usd: null, fromSegments: false };
  return { usd: parts.reduce((sum, n) => sum + n, 0), fromSegments: true };
}

/**
 * Schätzung nur aus FMP-Eingaben.
 * CAGR = Perzentil 50 der Peer-Umsatz-YoY.
 * Pool = (Konzernumsatz_USD + Summe Peer-Umsatz_USD) / 1e9, nur wenn mindestens ein Peer-Umsatz in USD da ist.
 */
export function estimateIndustryFromFmp(input: TamFmpEstimateInput): TamFmpEstimate {
  const yoys = input.peers.map((p) => finite(p.revenueYoyPct)).filter((n): n is number => n != null);
  const peerUsd = input.peers.map((p) => positive(p.revenueUsd)).filter((n): n is number => n != null);
  const company = companyUsd(input);
  const anchor = peerGrowthAnchorFromYoys(yoys);
  const reasons: string[] = [];

  let tamCagrPct: number | null = null;
  let cagrFormula = `${TAM_FMP_CAGR_FORMULA}: keine FMP-Peer-Wachstumsraten`;
  if (anchor && anchor.medianRevenueYoyPct != null) {
    tamCagrPct = anchor.medianRevenueYoyPct;
    cagrFormula = `${TAM_FMP_CAGR_FORMULA} = Perzentil(50) der Peer-Umsatz-YoY = ${tamCagrPct} (n=${anchor.peerCount}, P25=${anchor.p25RevenueYoyPct}, P75=${anchor.p75RevenueYoyPct})`;
  } else {
    reasons.push("keine FMP-Peer-Wachstumsraten");
  }

  let tamTotalBn: number | null = null;
  let marketSharePct: number | null = null;
  let poolFormula = `${TAM_FMP_POOL_FORMULA}: kein Peer-Umsatz in USD`;
  if (peerUsd.length === 0) {
    reasons.push("keine FMP-Peer-Umsätze in USD");
  } else if (company.usd == null) {
    reasons.push("kein Konzernumsatz in USD");
    poolFormula = `${TAM_FMP_POOL_FORMULA}: Konzernumsatz in USD fehlt, Peer-Umsätze werden nicht als Markt ausgegeben`;
  } else {
    const sum = company.usd + peerUsd.reduce((acc, n) => acc + n, 0);
    tamTotalBn = Math.round((sum / 1e9) * 10) / 10;
    marketSharePct = round1((company.usd / sum) * 100);
    const companyTerm = company.fromSegments ? "Summe Segmentumsatz_USD" : "Konzernumsatz_USD";
    poolFormula = `${TAM_FMP_POOL_FORMULA} = (${companyTerm} + Summe Peer-Umsatz_USD) / 1e9 = ${tamTotalBn}; ${TAM_FMP_SHARE_FORMULA} = ${marketSharePct}`;
  }

  return {
    label: TAM_KI_LABEL,
    tamCagrPct,
    tamTotalBn,
    marketSharePct,
    source: TAM_FMP_SOURCE,
    formula: `${cagrFormula}. ${poolFormula}.`,
    naReason: reasons.length > 0 ? reasons.join("; ") : null,
    peerCount: input.peers.length,
  };
}
