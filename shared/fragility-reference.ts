/**
 * Eingefrorenes Referenzset v1. Die Datei erzeugt script/build-fragility-reference-set.ts.
 * Schwellen sind P50 und P75 des Index aus K1–K3 dieser Firmen.
 * K4 (Porter) ist live und steht nicht in der Datei.
 */
import type { FragilityReference } from "./schema";
import { empiricalCdfPercent, percentileInclusive } from "./fragility-measure";

export interface FragilityReferenceRow {
  ticker: string;
  k1: number | null;
  k2: number | null;
  k3: number | null;
}

export interface FragilityReferenceFile {
  version: "v1";
  createdAt: string;
  mainSha: string;
  origin: string;
  percentile: "empiricalCdf";
  measures: { k1: "normalizedHhi"; k2: "normalizedHhi"; k3: "hhiFloor" };
  yellowPctl: 50;
  redPctl: 75;
  thresholds: { yellow: number; red: number } | null;
  /** Firmen, deren K1–K3 einen Index ergeben haben. */
  nIndex: number;
  rows: FragilityReferenceRow[];
}

export type ReferenceMeasureKey = "k1" | "k2" | "k3";

export function referenceFileIsUsable(file: FragilityReferenceFile | null | undefined): file is FragilityReferenceFile {
  return !!file
    && file.version === "v1"
    && file.percentile === "empiricalCdf"
    && file.thresholds != null
    && Number.isFinite(file.thresholds.yellow)
    && Number.isFinite(file.thresholds.red)
    && Array.isArray(file.rows)
    && file.rows.length > 0;
}

export function referenceSample(
  file: FragilityReferenceFile,
  key: ReferenceMeasureKey,
  excludeTicker?: string | null,
): number[] {
  const exclude = excludeTicker?.trim().toUpperCase() || null;
  const values: number[] = [];
  for (const row of file.rows) {
    if (exclude && row.ticker.toUpperCase() === exclude) continue;
    const value = row[key];
    if (typeof value === "number" && Number.isFinite(value)) values.push(value);
  }
  return values;
}

export function referencePercentile(
  file: FragilityReferenceFile,
  key: ReferenceMeasureKey,
  measure: number,
  excludeTicker?: string | null,
): number | null {
  return empiricalCdfPercent(measure, referenceSample(file, key, excludeTicker));
}

export function referenceMeta(file: FragilityReferenceFile): FragilityReference {
  return {
    version: file.version,
    asOf: file.createdAt,
    n: file.nIndex,
    thresholds: file.thresholds,
  };
}

/** P50/P75 der Indexwerte. Wirft, wenn weniger als die Mindestzahl vorliegt. */
export function indexThresholds(values: readonly number[], minCount: number): { yellow: number; red: number } {
  const sorted = values.filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
  if (sorted.length < minCount) {
    throw new Error(`Referenzset hat ${sorted.length} Indexwerte, mindestens ${minCount} sind nötig`);
  }
  return {
    yellow: percentileInclusive(sorted, 50),
    red: percentileInclusive(sorted, 75),
  };
}
