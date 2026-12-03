/**
 * Fragilitäts-Ampel Release 1. Nur Anzeige.
 * F = 100 · Σ s_i² ist das rohe HHI der gewerteten Segmente, nicht der normierte Index.
 * Score, Rating und DCF lesen dieses Modul nicht.
 */
import referenceSet from "./fragility-reference-set.json";

/** Gelb ab diesem Perzentil des eingefrorenen Referenzsets. */
export const FRAGILITY_YELLOW_PCTL = 50;
/** Rot ab diesem Perzentil des eingefrorenen Referenzsets. */
export const FRAGILITY_RED_PCTL = 75;
/** Mindestzahl Aktien mit gemessenem F, bevor Grenzen aus dem Set gelten. */
export const FRAGILITY_REFERENCE_MIN = 20;

/**
 * Startwerte, solange kein eingefrorenes Set im Repo liegt.
 * Philip, 03.12.2026: gelb ab P50 und rot ab P75 dieses Sets.
 * Das Script script/build-fragility-reference-set.ts schreibt das Set.
 * Ohne die Datei werden die Startwerte nicht durch erfundene F-Werte ersetzt.
 */
export const FRAGILITY_THRESHOLDS_V1 = {
  yellow: 25,
  red: 50,
} as const;

export const FRAGILITY_SINGLE_SEGMENT_RED_PCT_V1 = 50;

export const FRAGILITY_MIN_COVERAGE_V1 = 0.7;

/** Steht im Tooltip. F und die 50-%-Regel haben verschiedene Nenner. */
export const FRAGILITY_BASIS_NOTE =
  "F/HHI auf Basis der gewerteten Segmente (Abdeckung ≥70 %, sonst grau), 50-%-Regel auf Konzernumsatz.";

const RESIDUAL_SEGMENT_NAME_PATTERNS: readonly RegExp[] = [
  /^others?$/i,
  /^all others?$/i,
  /^other activities\b/i,
  /^other\s*\/\s*eliminations?$/i,
  /^others?\s+(and|&)\s+eliminations?$/i,
  /\beliminations?\b/i,
  /\breconcili/i,
  /^corporate$/i,
  /^corporate\s+(and|&)\b/i,
  /\bunallocated\b/i,
  /\binter-?segment\b/i,
  /^head office$/i,
  /\bnon-?operating\b/i,
  /nicht segmentiert/i,
];

export type FragilityColor = "green" | "yellow" | "red" | "na";
export type FragilityDimensionId = "product" | "region";

export interface FragilitySegmentInput {
  name: string;
  revenue?: number | null;
  percentage?: number | null;
  source?: "fmp" | "sec" | "curated" | string;
  residual?: boolean;
}

export interface FragilityDimensionInput {
  segments: readonly FragilitySegmentInput[];
  companyRevenue?: number | null;
  source?: "fmp" | "sec" | "curated" | "none" | null;
  emptyReason?: string;
}

export interface RevenueFragilityDimension {
  status: "ok" | "na";
  reason?: string;
  f?: number;
  nEff?: number;
  segmentCount?: number;
  largestName?: string;
  largestSharePct?: number;
  coverage?: number;
}

export interface FragilitySingleSegmentTrigger {
  dimension: FragilityDimensionId;
  dimensionLabel: "Produkt" | "Region";
  segmentName: string;
  sharePct: number;
}

export interface RevenueFragility {
  version: "v1";
  scoreImpact: "none";
  status: "ok" | "na";
  color: FragilityColor;
  reason?: string;
  dimension?: FragilityDimensionId;
  dimensionLabel?: "Produkt" | "Region";
  f?: number;
  nEff?: number;
  segmentCount?: number;
  largestName?: string;
  largestSharePct?: number;
  coarseReporting?: boolean;
  singleSegmentRed?: boolean;
  /** Jede Dimension mit Konzernanteil über 50 %. Unabhängig vom angezeigten F. */
  singleSegmentTriggers?: FragilitySingleSegmentTrigger[];
  product: RevenueFragilityDimension;
  region: RevenueFragilityDimension;
}

interface MeasuredDimension extends RevenueFragilityDimension {
  id: FragilityDimensionId;
  label: "Produkt" | "Region";
}

export function isResidualSegmentName(name: string): boolean {
  const trimmed = name.trim();
  if (!trimmed) return true;
  return RESIDUAL_SEGMENT_NAME_PATTERNS.some((pattern) => pattern.test(trimmed));
}

/** Vergleichsgröße F*. Nicht Bestandteil der Ampel und nicht der Analyse-Antwort. */
export function fragilityFStar(f: number, segmentCount: number): number | null {
  if (!Number.isFinite(f) || segmentCount <= 1) return null;
  const hhi = f / 100;
  const inverseN = 1 / segmentCount;
  const span = 1 - inverseN;
  if (span === 0) return null;
  return (hhi - inverseN) / span;
}

export function formatFragilityShare(pct: number): string {
  const rounded = Math.round(pct * 10) / 10;
  const text = Number.isInteger(rounded) ? String(Math.trunc(rounded)) : rounded.toFixed(1).replace(".", ",");
  return `${text} %`;
}

export function formatFragilityNumber(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  if (Number.isInteger(rounded)) return String(Math.trunc(rounded));
  const text = rounded.toFixed(2).replace(/0+$/, "").replace(".", ",");
  return text.endsWith(",") ? text.slice(0, -1) : text;
}

type ReferenceRow = { status?: string; f?: number | null };

function measuredReferenceF(rows: readonly ReferenceRow[] | undefined): number[] {
  if (!rows) return [];
  const out: number[] = [];
  for (const row of rows) {
    if (row.status === "ok" && typeof row.f === "number" && Number.isFinite(row.f)) out.push(row.f);
  }
  return out;
}

export function resolveFragilityThresholds(values: readonly number[] | null): {
  yellow: number;
  red: number;
  fromSet: boolean;
} {
  if (values == null || values.length < FRAGILITY_REFERENCE_MIN) {
    return { yellow: FRAGILITY_THRESHOLDS_V1.yellow, red: FRAGILITY_THRESHOLDS_V1.red, fromSet: false };
  }
  return { ...thresholdsFromReferenceF(values), fromSet: true };
}

const REFERENCE_F = measuredReferenceF(referenceSet.rows);
const REFERENCE_CREATED_AT = typeof referenceSet.createdAt === "string" ? referenceSet.createdAt : null;

/** Grenzen der Ampel: aus dem Set, sonst die Startwerte 25/50. */
export const ACTIVE_FRAGILITY_THRESHOLDS = resolveFragilityThresholds(REFERENCE_F);

export function fragilityReferenceBasis(): {
  n: number;
  createdAt: string | null;
  fromSet: boolean;
  yellow: number;
  red: number;
} {
  return {
    n: REFERENCE_F.length,
    createdAt: REFERENCE_CREATED_AT,
    fromSet: ACTIVE_FRAGILITY_THRESHOLDS.fromSet,
    yellow: ACTIVE_FRAGILITY_THRESHOLDS.yellow,
    red: ACTIVE_FRAGILITY_THRESHOLDS.red,
  };
}

export function fragilityTooltip(view: RevenueFragility | null | undefined): string {
  const basis = fragilityReferenceBasis();
  const referenceLine = basis.fromSet && basis.createdAt
    ? `Referenz: ${basis.n} Aktien, ${basis.createdAt}, gelb ab P${FRAGILITY_YELLOW_PCTL}, rot ab P${FRAGILITY_RED_PCTL}`
    : `Referenz: Startwerte gelb ${FRAGILITY_THRESHOLDS_V1.yellow}, rot ${FRAGILITY_THRESHOLDS_V1.red}`;
  const lines = ["hohe Abhängigkeit, kein Verkaufssignal", FRAGILITY_BASIS_NOTE, referenceLine];
  if (!view || view.status !== "ok" || view.largestName == null || view.largestSharePct == null || view.segmentCount == null || view.nEff == null) {
    lines.push(view?.reason ?? "nicht im Analyseergebnis");
    return lines.join("\n");
  }
  if (view.dimensionLabel) lines.push(`Dimension: ${view.dimensionLabel}`);
  lines.push(`${view.largestName} ${formatFragilityShare(view.largestSharePct)}`);
  lines.push(`Segmentzahl ${view.segmentCount}`);
  lines.push(`N_eff ${formatFragilityNumber(view.nEff)}`);
  if (view.coarseReporting) lines.push("grobe Berichtsstruktur");
  for (const trigger of view.singleSegmentTriggers ?? []) {
    lines.push(`Treiber: ${trigger.dimensionLabel} · ${trigger.segmentName} ${formatFragilityShare(trigger.sharePct)}`);
  }
  return lines.join("\n");
}

function finitePositive(value: number | null | undefined): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return null;
  return value;
}

/** Nach dem Null-Check eine echte number[]. Kein Element bleibt number | null. */
function finiteList(values: readonly (number | null)[]): number[] | null {
  const out: number[] = [];
  for (const value of values) {
    if (value == null) return null;
    out.push(value);
  }
  return out;
}

function isResidualRow(segment: FragilitySegmentInput): boolean {
  if (segment.residual) return true;
  if (segment.source === "curated") return false;
  if (typeof segment.revenue === "number" && Number.isFinite(segment.revenue) && segment.revenue < 0) return true;
  if (typeof segment.percentage === "number" && Number.isFinite(segment.percentage) && segment.percentage < 0) return true;
  return isResidualSegmentName(segment.name);
}

function percentageScale(segments: readonly FragilitySegmentInput[]): "points" | "fraction" | "unknown" {
  let sum = 0;
  let count = 0;
  for (const segment of segments) {
    const value = finitePositive(segment.percentage);
    if (value == null) continue;
    sum += value;
    count += 1;
  }
  if (count === 0) return "unknown";
  return sum > 1.5 ? "points" : "fraction";
}

function companySharePct(segment: FragilitySegmentInput, scale: "points" | "fraction" | "unknown"): number | null {
  const value = finitePositive(segment.percentage);
  if (value == null || scale === "unknown") return null;
  return scale === "points" ? value : value * 100;
}

function naDimension(id: FragilityDimensionId, label: "Produkt" | "Region", reason: string): MeasuredDimension {
  return { id, label, status: "na", reason };
}

function measureDimension(
  id: FragilityDimensionId,
  label: "Produkt" | "Region",
  input: FragilityDimensionInput,
): MeasuredDimension {
  const rows = Array.isArray(input.segments) ? input.segments : [];
  if (input.source === "curated" || rows.some((segment) => segment.source === "curated")) {
    return naDimension(id, label, "Werte aus kuratierter Liste");
  }
  if (input.source !== "fmp" && input.source !== "sec") {
    return naDimension(id, label, input.emptyReason ?? "Keine Filing-Segmente");
  }
  const kept = rows.filter((segment) => !isResidualRow(segment));
  if (kept.length === 0) return naDimension(id, label, "Keine Filing-Segmente nach Abzug der Restzeilen");
  if (kept.length === 1) return naDimension(id, label, "Nur ein Segment gemeldet");

  const scale = percentageScale(kept);
  const companyRevenue = finitePositive(input.companyRevenue);
  const revenueNumbers = finiteList(kept.map((segment) => finitePositive(segment.revenue)));
  const revenueSum = revenueNumbers == null ? 0 : revenueNumbers.reduce((sum, revenue) => sum + revenue, 0);
  const revenueCoverage = revenueNumbers != null && companyRevenue != null ? revenueSum / companyRevenue : null;
  const useRevenue = revenueCoverage != null && revenueCoverage <= 1.05;

  const shareNumbers = finiteList(kept.map((segment, index) => {
    if (useRevenue && revenueNumbers != null) return revenueNumbers[index] ?? null;
    return companySharePct(segment, scale);
  }));
  if (shareNumbers == null) {
    return naDimension(id, label, "Abdeckung nicht belegbar");
  }
  const weightSum = shareNumbers.reduce((sum, share) => sum + share, 0);
  if (weightSum <= 0) return naDimension(id, label, "Abdeckung nicht belegbar");

  let coverage: number | null = useRevenue ? revenueCoverage : null;
  if (!useRevenue) {
    const pointSum = kept.reduce((sum, segment) => sum + (companySharePct(segment, scale) ?? 0), 0);
    coverage = pointSum / 100;
  }
  if (coverage == null || !Number.isFinite(coverage)) {
    return naDimension(id, label, "Abdeckung nicht belegbar");
  }
  if (coverage < FRAGILITY_MIN_COVERAGE_V1 - 1e-9) {
    return naDimension(id, label, `Abdeckung ${formatFragilityShare(coverage * 100)} unter 70 %`);
  }

  let squareSum = 0;
  let largestWeight = -1;
  let largestName = kept[0]?.name ?? "";
  let largestSharePct = 0;
  kept.forEach((segment, index) => {
    const weight = shareNumbers[index] ?? 0;
    const mixShare = weight / weightSum;
    squareSum += mixShare * mixShare;
    const rawShare = useRevenue && companyRevenue != null ? (weight / companyRevenue) * 100 : weight;
    const displayShare = Math.round(rawShare * 10000) / 10000;
    if (displayShare > largestWeight) {
      largestWeight = displayShare;
      largestName = segment.name.trim();
      largestSharePct = displayShare;
    }
  });

  const f = 100 * squareSum;
  return {
    id,
    label,
    status: "ok",
    f,
    nEff: f > 0 ? 100 / f : undefined,
    segmentCount: kept.length,
    largestName,
    largestSharePct,
    coverage,
  };
}

/** PERCENTILE.INC: Index (p/100)·(n−1) auf der aufsteigend sortierten Reihe. */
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

/** Grenzen nur aus einem Set mit mindestens FRAGILITY_REFERENCE_MIN gemessenen F-Werten. */
export function thresholdsFromReferenceF(values: readonly number[]): { yellow: number; red: number } {
  const sorted = values.filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
  if (sorted.length < FRAGILITY_REFERENCE_MIN) {
    throw new Error(`Referenzset hat ${sorted.length} F-Werte, mindestens ${FRAGILITY_REFERENCE_MIN} sind nötig`);
  }
  return {
    yellow: percentileInclusive(sorted, FRAGILITY_YELLOW_PCTL),
    red: percentileInclusive(sorted, FRAGILITY_RED_PCTL),
  };
}

function singleSegmentRed(sharePct: number): boolean {
  return sharePct > FRAGILITY_SINGLE_SEGMENT_RED_PCT_V1;
}

export function fragilityColorForF(f: number): Exclude<FragilityColor, "na"> {
  if (f >= ACTIVE_FRAGILITY_THRESHOLDS.red) return "red";
  if (f >= ACTIVE_FRAGILITY_THRESHOLDS.yellow) return "yellow";
  return "green";
}

function publish(dimension: MeasuredDimension): RevenueFragilityDimension {
  return {
    status: dimension.status,
    ...(dimension.reason ? { reason: dimension.reason } : {}),
    ...(dimension.f != null ? { f: dimension.f } : {}),
    ...(dimension.nEff != null ? { nEff: dimension.nEff } : {}),
    ...(dimension.segmentCount != null ? { segmentCount: dimension.segmentCount } : {}),
    ...(dimension.largestName ? { largestName: dimension.largestName } : {}),
    ...(dimension.largestSharePct != null ? { largestSharePct: dimension.largestSharePct } : {}),
    ...(dimension.coverage != null ? { coverage: dimension.coverage } : {}),
  };
}

export function computeRevenueFragility(input: {
  product: FragilityDimensionInput;
  region: FragilityDimensionInput;
}): RevenueFragility {
  const product = measureDimension("product", "Produkt", input.product);
  const region = measureDimension("region", "Region", input.region);
  const base = {
    version: "v1" as const,
    scoreImpact: "none" as const,
    product: publish(product),
    region: publish(region),
  };
  const available = [product, region].filter((dimension) => dimension.status === "ok" && dimension.f != null);
  if (available.length === 0) {
    const reason = [product.reason, region.reason].filter((entry): entry is string => Boolean(entry)).join(" · ");
    return { ...base, status: "na", color: "na", ...(reason ? { reason } : {}) };
  }
  const chosen = available.reduce((best, next) => {
    if ((next.f ?? 0) > (best.f ?? 0)) return next;
    if ((next.f ?? 0) < (best.f ?? 0)) return best;
    if ((next.largestSharePct ?? 0) > (best.largestSharePct ?? 0)) return next;
    return best;
  });
  const triggers = available
    .filter((dimension) => singleSegmentRed(dimension.largestSharePct ?? 0))
    .map((dimension) => ({
      dimension: dimension.id,
      dimensionLabel: dimension.label,
      segmentName: dimension.largestName ?? "",
      sharePct: dimension.largestSharePct ?? 0,
    }));
  const f = chosen.f ?? 0;
  return {
    ...base,
    status: "ok",
    color: triggers.length > 0 ? "red" : fragilityColorForF(f),
    dimension: chosen.id,
    dimensionLabel: chosen.label,
    f,
    nEff: f > 0 ? 100 / f : undefined,
    segmentCount: chosen.segmentCount,
    largestName: chosen.largestName,
    largestSharePct: chosen.largestSharePct ?? 0,
    coarseReporting: (chosen.segmentCount ?? 0) <= 3,
    singleSegmentRed: triggers.length > 0,
    ...(triggers.length > 0 ? { singleSegmentTriggers: triggers } : {}),
  };
}
