import type { FragilityIndex, PorterForce, RevenueSegment } from "../shared/schema";
import { porterFragilityFromForces } from "../shared/fragility-k4";
import {
  FRAGILITY_PORTER_MISSING,
  FRAGILITY_REFERENCE_MISSING,
  FRAGILITY_SEC_LLM_APPROVED,
  FRAGILITY_SEC_LLM_REASON,
  FRAGILITY_WEIGHTS,
  fragilityCoverage,
  fragilityIndexValue,
  mapRevenueSegmentSource,
  missingReference,
  naComponent,
  publishFragilityValue,
  segmentRowsAreSecLlmOnly,
  type SegmentSourceInput,
} from "../shared/fragility-contract";

/**
 * Hülle, bis der Rechenkern K1–K3 und das Referenzset v1 da sind.
 * K4 kommt aus dem schon berechneten Porter-Score. Kein FMP-Aufruf,
 * kein LLM, kein Batch. Die Analyse bricht nie wegen des Index.
 */
export interface FragilityAttachInput {
  revenueSegments?: readonly RevenueSegment[] | null;
  geoSegments?: readonly RevenueSegment[] | null;
  revenueSegmentsSource?: SegmentSourceInput;
  porterForces?: readonly PorterForce[] | null;
  ticker?: string;
  sector?: string;
}

export interface FragilityAttachDeps {
  build?: (input: FragilityAttachInput) => FragilityIndex;
}

function k4Component(forces: readonly PorterForce[] | null | undefined): FragilityIndex["components"]["k4"] {
  const mapped = porterFragilityFromForces(forces);
  if (!mapped) {
    return naComponent(FRAGILITY_PORTER_MISSING, null);
  }
  return {
    status: "ok",
    source: null,
    sourceLabel: "S13 Porter",
    percentile: mapped.fragility,
  };
}

function blockedReason(rows: readonly RevenueSegment[] | null | undefined, source: SegmentSourceInput): string {
  const mapped = mapRevenueSegmentSource(source);
  const onlyLlm = mapped === "sec-llm" || segmentRowsAreSecLlmOnly(rows);
  if (onlyLlm && !FRAGILITY_SEC_LLM_APPROVED) return FRAGILITY_SEC_LLM_REASON;
  return FRAGILITY_REFERENCE_MISSING;
}

function blockedSource(rows: readonly RevenueSegment[] | null | undefined, source: SegmentSourceInput) {
  if (segmentRowsAreSecLlmOnly(rows) || mapRevenueSegmentSource(source) === "sec-llm") {
    return mapRevenueSegmentSource("sec");
  }
  return mapRevenueSegmentSource(source);
}

/**
 * Ohne eingefrorenes Referenzset bleibt der Index n/a.
 * K4 steht trotzdem auf der Komponente, fließt aber erst in die Zahl,
 * wenn K1 belegt ist, die Abdeckung reicht und die Schwellen da sind.
 */
export function buildFragilityShell(input: FragilityAttachInput): FragilityIndex {
  const k1Reason = blockedReason(input.revenueSegments, input.revenueSegmentsSource);
  const k2Reason = blockedReason(input.geoSegments, null);
  const components: FragilityIndex["components"] = {
    k1: naComponent(k1Reason, blockedSource(input.revenueSegments, input.revenueSegmentsSource)),
    k2: naComponent(k2Reason, blockedSource(input.geoSegments, null)),
    k3: naComponent(FRAGILITY_REFERENCE_MISSING, null),
    k4: k4Component(input.porterForces),
  };
  const reference = missingReference();
  const coverage = fragilityCoverage(components);
  const combined = fragilityIndexValue(components);
  const value = publishFragilityValue(combined, reference.thresholds);
  return {
    status: value == null ? "na" : "ok",
    value,
    level: null,
    naReason: value == null ? FRAGILITY_REFERENCE_MISSING : undefined,
    coverage,
    weights: { ...FRAGILITY_WEIGHTS },
    reference,
    components,
  };
}

function errorIndex(message: string): FragilityIndex {
  const reason = message.replace(/\s+/g, " ").trim().slice(0, 180) || "Berechnung fehlgeschlagen";
  return {
    status: "error",
    value: null,
    level: null,
    naReason: undefined,
    coverage: 0,
    weights: { ...FRAGILITY_WEIGHTS },
    reference: missingReference(),
    components: {
      k1: naComponent(reason),
      k2: naComponent(reason),
      k3: naComponent(reason),
      k4: naComponent(reason),
    },
    error: reason,
  };
}

export function attachFragility(input: FragilityAttachInput, deps?: FragilityAttachDeps): FragilityIndex {
  try {
    return (deps?.build ?? buildFragilityShell)(input);
  } catch (err) {
    const message = err instanceof Error ? err.message : "unbekannt";
    console.warn(`[fragility] Anhängen fehlgeschlagen: ${message.replace(/\s+/g, " ").slice(0, 180)}`);
    return errorIndex(message);
  }
}
