import type { FragilityComponent, FragilityIndex, FragilityLevel, FragilitySource, RevenueSegment } from "./schema";

/**
 * Benannte Parameter des Index. Keine stillen Schwellen.
 * Die Ampelgrenzen (P50/P75 als Indexwerte) kommen aus dem eingefrorenen
 * Referenzset und stehen in `reference.thresholds`. Solange das Set fehlt,
 * bleiben sie null. 0,25 und 0,75 sind die Gewichts- und Abdeckungsregel
 * aus dem Auftrag, nicht eine Lage aus dem Set.
 */
export const FRAGILITY_WEIGHT_EACH = 0.25;
export const FRAGILITY_WEIGHTS: FragilityIndex["weights"] = {
  k1: FRAGILITY_WEIGHT_EACH,
  k2: FRAGILITY_WEIGHT_EACH,
  k3: FRAGILITY_WEIGHT_EACH,
  k4: FRAGILITY_WEIGHT_EACH,
};
export const FRAGILITY_MIN_COVERAGE = 0.75;
export const FRAGILITY_REFERENCE_VERSION = "v1";
/** Sichtbarer Soll-Satz, solange kein eingefrorenes Set vorliegt. Nicht abkürzen. */
export const FRAGILITY_REFERENCE_MISSING = "n/a – Referenzset v1 fehlt";
export const FRAGILITY_PORTER_MISSING = "Porter-Score fehlt";
/** Der Fragilitäts-Parser ruft kein LLM. sec-llm bleibt aus, solange dieses Flag false ist. */
export const FRAGILITY_SEC_LLM_APPROVED = false;
export const FRAGILITY_SEC_LLM_REASON = "nur KI-extrahiert vorhanden, nicht freigegeben";
/** Cache-Treffer warten nicht auf das Filing. Der nächste Analyse-Lauf liest K3. */
export const FRAGILITY_K3_DEFERRED = "Kundenkonzentration wird beim nächsten Analyse-Lauf aus dem 10-K/20-F (XBRL) gelesen.";

export const FRAGILITY_COMPONENT_KEYS = ["k1", "k2", "k3", "k4"] as const;
export type FragilityKey = (typeof FRAGILITY_COMPONENT_KEYS)[number];

export type SegmentSourceInput = "fmp" | "sec" | "curated" | "none" | null | undefined;

/**
 * Auf main ist `RevenueSegment.source === "sec"` ausschließlich der LLM-Pfad
 * (server/sec-segments.ts, extractSegmentsWithLLM). XBRL hat noch keinen Pfad.
 */
export function mapRevenueSegmentSource(source: SegmentSourceInput): FragilitySource | null {
  switch (source) {
    case "fmp":
      return "fmp";
    case "curated":
      return "curated";
    case "sec":
      return "sec-llm";
    case "none":
    case null:
    case undefined:
      return null;
    default: {
      const unreachable: never = source;
      return unreachable;
    }
  }
}

export function segmentRowsAreSecLlmOnly(rows: readonly RevenueSegment[] | null | undefined): boolean {
  if (!rows || rows.length === 0) return false;
  return rows.every((row) => row?.source === "sec");
}

export function componentIsPresent(component: FragilityComponent | undefined): boolean {
  return !!component
    && component.status === "ok"
    && typeof component.percentile === "number"
    && Number.isFinite(component.percentile);
}

export function fragilityCoverage(
  components: FragilityIndex["components"],
  weights: FragilityIndex["weights"] = FRAGILITY_WEIGHTS,
): number {
  let sum = 0;
  for (const key of FRAGILITY_COMPONENT_KEYS) {
    if (componentIsPresent(components[key])) sum += weights[key];
  }
  return sum;
}

/**
 * Gewichtetes Mittel der belegten Komponenten. Fehlende Komponenten fallen
 * aus Zähler und Nenner (dieselbe Renormierung, ob K1 oder K4 fehlt).
 * null nur unter FRAGILITY_MIN_COVERAGE.
 * Eine Extra-Regel „ohne K1 kein Index“ steht in keiner Spec-Datei im Repo
 * (Offen_FRAGILITAETSINDEX_PROPOSAL.md fehlt). Review #560 streicht sie.
 * Der Server gibt die Zahl erst heraus, wenn zusätzlich die Schwellen
 * des Referenzsets vorliegen (`publishFragilityValue`).
 */
export function fragilityIndexValue(
  components: FragilityIndex["components"],
  weights: FragilityIndex["weights"] = FRAGILITY_WEIGHTS,
): number | null {
  const coverage = fragilityCoverage(components, weights);
  if (coverage < FRAGILITY_MIN_COVERAGE) return null;
  let weighted = 0;
  let weightSum = 0;
  for (const key of FRAGILITY_COMPONENT_KEYS) {
    const component = components[key];
    if (!componentIsPresent(component)) continue;
    weighted += weights[key] * component.percentile!;
    weightSum += weights[key];
  }
  if (weightSum <= 0) return null;
  return weighted / weightSum;
}

/** Ohne Schwellen aus dem Set keine Indexzahl, auch wenn Komponenten belegt sind. */
export function publishFragilityValue(
  combined: number | null,
  thresholds: { yellow: number; red: number } | null,
): number | null {
  if (thresholds == null) return null;
  if (combined == null || !Number.isFinite(combined)) return null;
  return combined;
}

/**
 * Grün unter P50, Gelb ab P50 und unter P75, Rot ab P75.
 * Die UI liest `level` vom Server und ruft das nicht auf.
 */
export function levelFromThresholds(
  value: number,
  thresholds: { yellow: number; red: number },
): FragilityLevel {
  if (!(value < thresholds.red)) return "high";
  if (!(value < thresholds.yellow)) return "mid";
  return "low";
}

export function fragilityLevelLabel(level: FragilityLevel | null): "Niedrig" | "Mittel" | "Hoch" | "n/a" {
  switch (level) {
    case "low":
      return "Niedrig";
    case "mid":
      return "Mittel";
    case "high":
      return "Hoch";
    case null:
      return "n/a";
    default: {
      const unreachable: never = level;
      return unreachable;
    }
  }
}

export function missingReference(): FragilityIndex["reference"] {
  return {
    version: FRAGILITY_REFERENCE_VERSION,
    asOf: null,
    n: 0,
    thresholds: null,
  };
}

export function naComponent(reason: string, source: FragilitySource | null = null): FragilityComponent {
  return { status: "na", reason, source, percentile: null };
}
