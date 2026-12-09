/**
 * K1–K3: Konzentration aus bereits vorliegenden Umsatzanteilen.
 * Kein Score. Die Ampelgrenzen stehen nicht hier, sondern im eingefrorenen
 * Referenzset (Perzentile des Index).
 *
 * K1 und K2: normiertes HHI der gemeldeten Zeilen.
 *   HHI = Σ s_i², s_i = Anteil an der Summe der gewerteten Zeilen.
 *   F* = (HHI − 1/N) / (1 − 1/N) für N ≥ 2. Eine einzelne Zeile, die den
 *   Konzernumsatz deckt, ist F* = 1.
 * K3: HHI-Untergrenze der belegten Großkunden, Σ s_i² auf den Konzernumsatz.
 *   Die Kundenzahl steht im Filing nicht. Der Rest wird nicht zu einem
 *   erfundenen Kunden zusammengezogen und die Anteile werden nicht
 *   auf 100 % hochgerechnet.
 */

export interface MeasureRow {
  name: string;
  revenue?: number | null;
  percentage?: number | null;
}

export interface MeasuredMix {
  status: "ok" | "na";
  reason?: string;
  /** 0–1. K1/K2: F*. K3: HHI-Untergrenze. */
  measure?: number;
  n?: number;
  /** Anteile in Prozentpunkten, absteigend. */
  shares?: Array<{ name: string; pct: number }>;
  coverage?: number;
}

/** Untergrenze, ab der eine Zeilengruppe als Konzernaufteilung gilt. Dieselbe Zahl wie die Index-Mindestabdeckung, eigener Name. */
export const FRAGILITY_REVENUE_COVER_MIN = 0.75;
/** Obergrenze gegen doppelte Zählung. Darüber ist die Aufteilung nicht die Konzernsumme. */
export const FRAGILITY_REVENUE_COVER_MAX = 1.05;
/** Mindestens so viele Vergleichswerte, sonst kein Perzentil. */
export const FRAGILITY_PERCENTILE_MIN = 6;
/** Relative Toleranz, ab der eine Zeile als Summe anderer Zeilen gilt. */
export const FRAGILITY_ROLLUP_TOLERANCE = 0.005;

export interface FilingSlice {
  lines: Array<{ name: string; revenue: number }>;
}

export function normalizedHhi(weights: readonly number[]): number | null {
  const positive = weights.filter((weight) => typeof weight === "number" && Number.isFinite(weight) && weight > 0);
  const sum = positive.reduce((total, weight) => total + weight, 0);
  if (!(sum > 0)) return null;
  const shares = positive.map((weight) => weight / sum);
  const n = shares.length;
  const hhi = shares.reduce((total, share) => total + share * share, 0);
  if (n === 1) return 1;
  const span = 1 - 1 / n;
  if (!(span > 0)) return null;
  const star = (hhi - 1 / n) / span;
  if (!Number.isFinite(star)) return null;
  if (star < 0) return 0;
  if (star > 1) return 1;
  return star;
}

/** Σ s_i² der belegten Kundenanteile. Anteile sind Bruchteile des Konzernumsatzes, Summe höchstens 1. */
export function customerHhiFloor(shareFractions: readonly number[]): number | null {
  const shares = shareFractions.filter((share) => typeof share === "number" && Number.isFinite(share) && share > 0);
  if (shares.length === 0) return null;
  const sum = shares.reduce((total, share) => total + share, 0);
  if (sum > 1 + 1e-6) return null;
  const floor = shares.reduce((total, share) => total + share * share, 0);
  return Number.isFinite(floor) ? floor : null;
}

/**
 * Empirische Verteilungsfunktion, 0–100.
 * Anteil der Vergleichswerte, die kleiner oder gleich dem Wert sind.
 * Der eigene eingefrorene Wert des Tickers ist vorher zu entfernen.
 */
export function empiricalCdfPercent(value: number, sample: readonly number[]): number | null {
  if (!Number.isFinite(value)) return null;
  const values = sample.filter((entry) => typeof entry === "number" && Number.isFinite(entry));
  if (values.length < FRAGILITY_PERCENTILE_MIN) return null;
  const atMost = values.filter((entry) => entry <= value).length;
  return (100 * atMost) / values.length;
}

/** PERCENTILE.INC auf einer aufsteigend sortierten Reihe. */
export function percentileInclusive(sortedAscending: readonly number[], pctl: number): number {
  if (sortedAscending.length === 0) {
    throw new Error("Perzentil braucht mindestens einen Wert");
  }
  if (sortedAscending.length === 1) return sortedAscending[0];
  const index = (pctl / 100) * (sortedAscending.length - 1);
  const lo = Math.floor(index);
  const hi = Math.ceil(index);
  if (lo === hi) return sortedAscending[lo];
  const weight = index - lo;
  return sortedAscending[lo] + (sortedAscending[hi] - sortedAscending[lo]) * weight;
}

function finitePositive(value: number | null | undefined): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || !(value > 0)) return null;
  return value;
}

function percentageScale(rows: readonly MeasureRow[]): "points" | "fraction" | "unknown" {
  let sum = 0;
  let count = 0;
  for (const row of rows) {
    const value = finitePositive(row.percentage);
    if (value == null) continue;
    sum += value;
    count += 1;
  }
  if (count === 0) return "unknown";
  return sum > 1.5 ? "points" : "fraction";
}

function sharePoints(row: MeasureRow, scale: "points" | "fraction" | "unknown"): number | null {
  const value = finitePositive(row.percentage);
  if (value == null || scale === "unknown") return null;
  return scale === "points" ? value : value * 100;
}

export function measureMix(
  rows: readonly MeasureRow[] | null | undefined,
  companyRevenue?: number | null,
): MeasuredMix {
  const kept = (rows ?? []).filter((row) => row && typeof row.name === "string" && row.name.trim().length > 0);
  if (kept.length === 0) return { status: "na", reason: "Keine Umsatzzeilen in der Analyse" };

  const revenueNumbers = kept.map((row) => finitePositive(row.revenue));
  const allRevenue = revenueNumbers.every((value) => value != null);
  const scale = percentageScale(kept);
  const weights: number[] = [];
  const names: string[] = [];
  for (let i = 0; i < kept.length; i++) {
    const revenue = revenueNumbers[i];
    const points = sharePoints(kept[i], scale);
    const weight = allRevenue && revenue != null ? revenue : points;
    if (weight == null) {
      return { status: "na", reason: "Umsatzanteil einer Zeile fehlt" };
    }
    weights.push(weight);
    names.push(kept[i].name.trim());
  }
  const weightSum = weights.reduce((total, weight) => total + weight, 0);
  if (!(weightSum > 0)) return { status: "na", reason: "Umsatzanteil einer Zeile fehlt" };

  const company = finitePositive(companyRevenue);
  let coverage: number | null = null;
  if (allRevenue && company != null) {
    coverage = weightSum / company;
    if (coverage < FRAGILITY_REVENUE_COVER_MIN) {
      return {
        status: "na",
        reason: `Segmentumsätze decken ${formatPct(coverage * 100)} des Konzernumsatzes, unter ${formatPct(FRAGILITY_REVENUE_COVER_MIN * 100)}`,
        coverage,
      };
    }
    if (coverage > FRAGILITY_REVENUE_COVER_MAX) {
      return {
        status: "na",
        reason: `Segmentumsätze liegen bei ${formatPct(coverage * 100)} des Konzernumsatzes, Aufteilung nicht eindeutig`,
        coverage,
      };
    }
  } else if (!allRevenue) {
    const pointSum = weights.reduce((total, weight) => total + weight, 0);
    coverage = pointSum / 100;
    if (coverage < FRAGILITY_REVENUE_COVER_MIN) {
      return {
        status: "na",
        reason: `Ausgewiesene Anteile summieren sich auf ${formatPct(pointSum)}, unter ${formatPct(FRAGILITY_REVENUE_COVER_MIN * 100)}`,
        coverage,
      };
    }
  } else if (kept.length === 1) {
    const points = sharePoints(kept[0], scale);
    if (points == null || points < FRAGILITY_REVENUE_COVER_MIN * 100) {
      return { status: "na", reason: "Nur eine Zeile und die Deckung des Konzernumsatzes ist nicht belegt" };
    }
  }

  const measure = normalizedHhi(weights);
  if (measure == null) return { status: "na", reason: "Normiertes HHI nicht berechenbar" };
  const shares = names.map((name, index) => ({
    name,
    pct: (weights[index] / weightSum) * 100,
  })).sort((a, b) => b.pct - a.pct);
  return {
    status: "ok",
    measure,
    n: shares.length,
    shares,
    ...(coverage != null ? { coverage } : {}),
  };
}

export function formatPct(value: number): string {
  const rounded = Math.round(value * 10) / 10;
  const text = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1).replace(".", ",");
  return `${text} %`;
}

export function shareSummary(shares: readonly { name: string; pct: number }[], limit = 6): string {
  return shares.slice(0, limit).map((share) => `${share.name} ${formatPct(share.pct)}`).join(" · ");
}

export function measureCustomers(sharePercents: readonly number[]): MeasuredMix {
  const fractions = sharePercents.filter((pct) => typeof pct === "number" && Number.isFinite(pct) && pct > 0).map((pct) => pct / 100);
  const sum = fractions.reduce((total, share) => total + share, 0);
  if (fractions.length === 0) return { status: "na", reason: "Keine belegten Kundenanteile" };
  if (sum > 1 + 1e-6) return { status: "na", reason: "Kundenanteile summieren sich über 100 %, nicht verwendet" };
  const measure = customerHhiFloor(fractions);
  if (measure == null) return { status: "na", reason: "Kundenkonzentration nicht berechenbar" };
  const shares = sharePercents
    .filter((pct) => pct > 0)
    .map((pct, index) => ({ name: `Kunde ${index + 1}`, pct }))
    .sort((a, b) => b.pct - a.pct);
  return { status: "ok", measure, n: shares.length, shares };
}
