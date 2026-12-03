/**
 * Branchenwerte ohne Katalogquelle.
 * Die CAGR kommt aus absoluten Jahresumsätzen in USD, nicht aus revenuePerShare.
 * Fenster und Perzentil sind benannt. Fehlende Eingaben bleiben null.
 */
import { percentile } from "./segment-growth-calc";

export const TAM_UNSOURCED_REASON = "keine belegte Branchenquelle";
export const TAM_KI_LABEL = "Schätzung (Peer-Formel)";

/** Abstand zwischen Endjahr und Startjahr der Peer-Umsatz-CAGR. */
export const TAM_ESTIMATE_CAGR_YEARS = 3;

/** Unter dieser Peer-Zahl bleibt der Wert stehen und trägt „Basis: k Peers“. Bei 0 bleibt n/a. */
export const TAM_ESTIMATE_MIN_PEERS = 5;

/** Kennzeichnung der dünnen Peer-Basis. null bei 0 und ab TAM_ESTIMATE_MIN_PEERS. */
export function peerBasisLabel(count: number): string | null {
  if (!Number.isInteger(count) || count <= 0 || count >= TAM_ESTIMATE_MIN_PEERS) return null;
  return count === 1 ? "Basis: 1 Peer" : `Basis: ${count} Peers`;
}

export const TAM_FMP_CAGR_FORMULA = "medianPeerRevenueCagr";
export const TAM_FMP_POOL_FORMULA = "sumFmpRevenueUsd";
export const TAM_FMP_SHARE_FORMULA = "companyRevenueUsd / sumFmpRevenueUsd";

export const TAM_FMP_SOURCE = "FMP income-statement revenue nach convertFmpRowsToUsd";

export interface AnnualRevenueUsd {
  year: number;
  /** null, wenn der Kurs fehlt oder der Umsatz nicht positiv ist. */
  revenueUsd: number | null;
}

export interface TamFmpPeerInput {
  /** Jahresumsätze in USD. Das Fenster sucht Endjahr und Endjahr minus TAM_ESTIMATE_CAGR_YEARS. */
  annualRevenueUsd: AnnualRevenueUsd[];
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
  /** Peers mit gültiger Umsatz-CAGR über TAM_ESTIMATE_CAGR_YEARS. */
  cagrCount: number;
  /** Schätzung minus Katalog-CAGR in Prozentpunkten. null, wenn eine der beiden Zahlen fehlt. */
  deviationPp: number | null;
  /** „Basis: k Peers“, wenn 0 < cagrCount < TAM_ESTIMATE_MIN_PEERS. Sonst null. */
  sampleNote: string | null;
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

/**
 * CAGR in Prozent aus absolutem Umsatz.
 * Endumsatz im jüngsten Jahr, Startumsatz genau TAM_ESTIMATE_CAGR_YEARS davor.
 * Eine einzelne YoY reicht nicht: fehlt das Startjahr, ist das Ergebnis null.
 */
export function revenueCagrPct(annual: AnnualRevenueUsd[], years: number = TAM_ESTIMATE_CAGR_YEARS): number | null {
  if (!Number.isInteger(years) || years < 1) return null;
  const byYear = new Map<number, number>();
  const ordered = [...annual].sort((a, b) => b.year - a.year);
  for (const row of ordered) {
    if (!Number.isInteger(row.year)) continue;
    const revenue = positive(row.revenueUsd);
    if (revenue == null || byYear.has(row.year)) continue;
    byYear.set(row.year, revenue);
  }
  const endYear = Array.from(byYear.keys()).sort((a, b) => b - a)[0];
  if (endYear == null) return null;
  const end = byYear.get(endYear);
  const start = byYear.get(endYear - years);
  if (end == null || start == null) return null;
  return round1((Math.pow(end / start, 1 / years) - 1) * 100);
}

/** Jüngstes positives Jahr. */
export function latestRevenueUsd(annual: AnnualRevenueUsd[]): number | null {
  const ordered = [...annual].sort((a, b) => b.year - a.year);
  for (const row of ordered) {
    const revenue = positive(row.revenueUsd);
    if (revenue != null) return revenue;
  }
  return null;
}

function companyUsd(input: TamFmpEstimateInput): { usd: number | null; fromSegments: boolean } {
  const direct = positive(input.companyRevenueUsd);
  if (direct != null) return { usd: direct, fromSegments: false };
  const parts = (input.segmentRevenueUsd ?? []).map(positive).filter((n): n is number => n != null);
  if (parts.length === 0) return { usd: null, fromSegments: false };
  return { usd: parts.reduce((sum, n) => sum + n, 0), fromSegments: true };
}

function percentileOf(values: number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return round1(percentile(sorted, p));
}

/**
 * Schätzung nur aus FMP-Umsätzen in USD.
 * CAGR = Perzentil 50 der Peer-CAGR über TAM_ESTIMATE_CAGR_YEARS.
 * Pool = (Konzernumsatz_USD + Summe der jüngsten Peer-Umsätze_USD) / 1e9.
 */
export function estimateIndustryFromFmp(input: TamFmpEstimateInput): TamFmpEstimate {
  const cagrs = input.peers
    .map((peer) => revenueCagrPct(peer.annualRevenueUsd))
    .filter((n): n is number => n != null);
  const peerUsd = input.peers
    .map((peer) => latestRevenueUsd(peer.annualRevenueUsd))
    .filter((n): n is number => n != null);
  const company = companyUsd(input);
  const reasons: string[] = [];

  let tamCagrPct: number | null = null;
  let sampleNote: string | null = null;
  let cagrFormula = `${TAM_FMP_CAGR_FORMULA}: keine Peer-Umsatz-CAGR über ${TAM_ESTIMATE_CAGR_YEARS} Jahre`;
  if (cagrs.length > 0) {
    tamCagrPct = percentileOf(cagrs, 50);
    const p25 = percentileOf(cagrs, 25);
    const p75 = percentileOf(cagrs, 75);
    if (cagrs.length < TAM_ESTIMATE_MIN_PEERS) sampleNote = peerBasisLabel(cagrs.length);
    cagrFormula = `${TAM_FMP_CAGR_FORMULA} = Perzentil(50) der Peer-CAGR aus income-statement revenue über ${TAM_ESTIMATE_CAGR_YEARS} Jahre = ${tamCagrPct} (n=${cagrs.length}, P25=${p25}, P75=${p75})`;
  } else {
    reasons.push(`keine FMP-Peer-Umsatz-CAGR über ${TAM_ESTIMATE_CAGR_YEARS} Jahre`);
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
    poolFormula = `${TAM_FMP_POOL_FORMULA} = (${companyTerm} + Summe jüngster Peer-Umsatz_USD) / 1e9 = ${tamTotalBn}; ${TAM_FMP_SHARE_FORMULA} = ${marketSharePct}`;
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
    cagrCount: cagrs.length,
    deviationPp: null,
    sampleNote,
  };
}
