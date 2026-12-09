import type { FragilityComponent, FragilityIndex, FragilitySource, PorterForce, RevenueSegment, StockAnalysis } from "../shared/schema";
import { porterFragilityFromForces } from "../shared/fragility-k4";
import {
  FRAGILITY_PERCENTILE_MIN,
  customerHhiFloor,
  measureMix,
  shareSummary,
  type MeasureRow,
} from "../shared/fragility-measure";
import {
  referenceFileIsUsable,
  referenceMeta,
  referencePercentile,
  referenceSample,
  type FragilityReferenceFile,
} from "../shared/fragility-reference";
import {
  FRAGILITY_K3_DEFERRED,
  FRAGILITY_PORTER_MISSING,
  FRAGILITY_REFERENCE_MISSING,
  FRAGILITY_SEC_LLM_APPROVED,
  FRAGILITY_SEC_LLM_REASON,
  FRAGILITY_WEIGHTS,
  fragilityCoverage,
  fragilityIndexValue,
  levelFromThresholds,
  mapRevenueSegmentSource,
  missingReference,
  naComponent,
  publishFragilityValue,
  segmentRowsAreSecLlmOnly,
  type SegmentSourceInput,
} from "../shared/fragility-contract";
import frozenReference from "../shared/fragility-reference-set.json";
import { loadFilingConcentration, type FilingCustomer } from "./fragility-filing";

const frozen = frozenReference as FragilityReferenceFile;

export interface CustomerShareInput {
  name: string;
  pct: number;
  distributor?: boolean;
}

/**
 * K1 und K2 lesen die Zeilen, die die Analyse schon hat.
 * K3 liest Großkunden aus dem 10-K/20-F, das der SEC-Pfad schon kennt.
 * Ohne Referenzset bleibt der Index bei „n/a – Referenzset v1 fehlt“.
 */
export interface FragilityAttachInput {
  revenueSegments?: readonly RevenueSegment[] | null;
  geoSegments?: readonly RevenueSegment[] | null;
  revenueSegmentsSource?: SegmentSourceInput;
  porterForces?: readonly PorterForce[] | null;
  ticker?: string;
  sector?: string;
  companyRevenue?: number | null;
  customers?: readonly CustomerShareInput[] | null;
  customerSourceLabel?: string | null;
  customerReason?: string | null;
  customerVia?: "xbrl" | "text" | null;
  /** undefined = eingefrorene Datei. null = Set fehlt. */
  reference?: FragilityReferenceFile | null;
}

export interface FragilityAttachDeps {
  build?: (input: FragilityAttachInput) => FragilityIndex;
  loadCustomers?: (ticker: string) => Promise<{
    customers: CustomerShareInput[];
    sourceLabel: string | null;
    reason: string | null;
    via?: "xbrl" | "text" | null;
  }>;
}

function activeReference(input: FragilityAttachInput): FragilityReferenceFile | null {
  if (input.reference === null) return null;
  if (input.reference) return referenceFileIsUsable(input.reference) ? input.reference : null;
  return referenceFileIsUsable(frozen) ? frozen : null;
}

function k4Component(forces: readonly PorterForce[] | null | undefined): FragilityComponent {
  const mapped = porterFragilityFromForces(forces);
  if (!mapped) return naComponent(FRAGILITY_PORTER_MISSING, null);
  return {
    status: "ok",
    source: null,
    sourceLabel: "S13 Porter",
    percentile: mapped.fragility,
  };
}

function sourceOfRows(rows: readonly RevenueSegment[] | null | undefined, fallback: SegmentSourceInput): FragilitySource | null {
  const tagged = rows?.find((row) => row?.source)?.source;
  return mapRevenueSegmentSource(tagged ?? fallback ?? null);
}

function fiscalLabel(rows: readonly RevenueSegment[] | null | undefined): string | undefined {
  const year = rows?.find((row) => row?.fiscalYear)?.fiscalYear;
  return year ? String(year) : undefined;
}

function concentrationComponent(
  key: "k1" | "k2" | "k3",
  measure: number | null,
  mixReason: string | undefined,
  file: FragilityReferenceFile | null,
  ticker: string | undefined,
  source: FragilitySource | null,
  sourceLabel: string | undefined,
  basis: FragilityComponent["basis"],
  summary: string | undefined,
  flags: string[] | undefined,
): FragilityComponent {
  if (measure == null) return naComponent(mixReason ?? "Keine belegten Anteile", source);
  if (!file) return naComponent(FRAGILITY_REFERENCE_MISSING, source);
  const percentile = referencePercentile(file, key, measure, ticker);
  if (percentile == null) {
    const n = referenceSample(file, key, ticker).length;
    return naComponent(`Referenzset v1 hat für ${key.toUpperCase()} ${n} Vergleichswerte, mindestens ${FRAGILITY_PERCENTILE_MIN} sind nötig`, source);
  }
  return {
    status: "ok",
    source,
    ...(sourceLabel ? { sourceLabel } : {}),
    ...(basis ? { basis } : {}),
    ...(summary ? { summary } : {}),
    ...(flags && flags.length > 0 ? { flags } : {}),
    percentile,
  };
}

function rowsOf(rows: readonly RevenueSegment[] | null | undefined): MeasureRow[] {
  return (rows ?? []).map((row) => ({
    name: row.name,
    revenue: row.revenue,
    percentage: row.percentage,
  }));
}

export function buildFragilityShell(input: FragilityAttachInput): FragilityIndex {
  const file = activeReference(input);
  const product = measureMix(rowsOf(input.revenueSegments), input.companyRevenue);
  const region = measureMix(rowsOf(input.geoSegments), input.companyRevenue);
  const customerPcts = (input.customers ?? []).map((customer) => customer.pct);
  const customerMeasure = customerPcts.length > 0 ? customerHhiFloor(customerPcts.map((pct) => pct / 100)) : null;
  const customerSummary = (input.customers ?? [])
    .slice()
    .sort((a, b) => b.pct - a.pct)
    .map((customer) => `${customer.name} ${customer.pct.toLocaleString("de-DE", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} %`)
    .join(" · ");
  const distributor = (input.customers ?? []).some((customer) => customer.distributor);
  const k1Source = sourceOfRows(input.revenueSegments, input.revenueSegmentsSource);
  const k2Source = sourceOfRows(input.geoSegments, null);
  const k1LlmBlocked = !FRAGILITY_SEC_LLM_APPROVED && (k1Source === "sec-llm" || segmentRowsAreSecLlmOnly(input.revenueSegments));
  const k2LlmBlocked = !FRAGILITY_SEC_LLM_APPROVED && (k2Source === "sec-llm" || segmentRowsAreSecLlmOnly(input.geoSegments));
  const components: FragilityIndex["components"] = {
    k1: k1LlmBlocked ? naComponent(FRAGILITY_SEC_LLM_REASON, "sec-llm") : concentrationComponent(
      "k1",
      product.status === "ok" ? product.measure ?? null : null,
      product.reason,
      file,
      input.ticker,
      k1Source,
      fiscalLabel(input.revenueSegments),
      k1Source === "fmp" ? "Produktaufschlüsselung" : k1Source ? "Segmente" : undefined,
      product.shares ? shareSummary(product.shares) : undefined,
      undefined,
    ),
    k2: k2LlmBlocked ? naComponent(FRAGILITY_SEC_LLM_REASON, "sec-llm") : concentrationComponent(
      "k2",
      region.status === "ok" ? region.measure ?? null : null,
      region.reason,
      file,
      input.ticker,
      k2Source,
      fiscalLabel(input.geoSegments),
      undefined,
      region.shares ? shareSummary(region.shares) : undefined,
      undefined,
    ),
    k3: concentrationComponent(
      "k3",
      customerMeasure,
      input.customerReason ?? (customerPcts.length === 0 ? "Keine belegten Kundenanteile" : "Kundenanteile summieren sich über 100 %, nicht verwendet"),
      file,
      input.ticker,
      customerMeasure == null ? null : input.customerVia === "text" ? null : "sec-xbrl",
      input.customerSourceLabel ?? undefined,
      undefined,
      customerSummary || undefined,
      distributor ? ["Distributor"] : undefined,
    ),
    k4: k4Component(input.porterForces),
  };
  const reference = file ? referenceMeta(file) : missingReference();
  const coverage = fragilityCoverage(components);
  const combined = fragilityIndexValue(components);
  const value = publishFragilityValue(combined, reference.thresholds);
  const level = value == null || reference.thresholds == null ? null : levelFromThresholds(value, reference.thresholds);
  const naReason = value != null
    ? undefined
    : reference.thresholds == null
      ? FRAGILITY_REFERENCE_MISSING
      : `Abdeckung ${Math.round(coverage * 100)} % liegt unter 75 %`;
  return {
    status: value == null ? "na" : "ok",
    value,
    level,
    naReason,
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

async function customersFor(ticker: string | undefined, deps?: FragilityAttachDeps): Promise<{
  customers: CustomerShareInput[];
  sourceLabel: string | null;
  reason: string | null;
  via: "xbrl" | "text" | null;
}> {
  if (!ticker) return { customers: [], sourceLabel: null, reason: "Ticker fehlt", via: null };
  if (deps?.loadCustomers) {
    const loaded = await deps.loadCustomers(ticker);
    return { customers: loaded.customers, sourceLabel: loaded.sourceLabel, reason: loaded.reason, via: loaded.via ?? null };
  }
  const filing = await loadFilingConcentration(ticker);
  if (!filing) return { customers: [], sourceLabel: null, reason: "Kein 10-K/20-F gelesen", via: null };
  if (filing.customers.length === 0) {
    return { customers: [], sourceLabel: filing.sourceLabel, reason: filing.customerReason, via: null };
  }
  return {
    customers: filing.customers.map((customer: FilingCustomer) => ({
      name: customer.name,
      pct: customer.pct,
      distributor: customer.distributor,
    })),
    sourceLabel: filing.sourceLabel,
    reason: null,
    via: filing.customerVia,
  };
}

export async function buildFragilityForAnalysis(
  input: FragilityAttachInput,
  deps?: FragilityAttachDeps,
): Promise<FragilityIndex> {
  try {
    const loaded = input.customers != null
      ? { customers: [...input.customers], sourceLabel: input.customerSourceLabel ?? null, reason: input.customerReason ?? null, via: input.customerVia ?? "xbrl" }
      : await customersFor(input.ticker, deps);
    return buildFragilityShell({
      ...input,
      customers: loaded.customers,
      customerSourceLabel: loaded.sourceLabel,
      customerReason: loaded.reason,
      customerVia: loaded.via,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "unbekannt";
    console.warn(`[fragility] Anhängen fehlgeschlagen: ${message.replace(/\s+/g, " ").slice(0, 180)}`);
    return errorIndex(message);
  }
}

function shellIsCurrent(fragility: FragilityIndex | undefined): boolean {
  return !!fragility && fragility.reference.thresholds != null && fragility.reference.n > 0;
}

/**
 * Cache-Antwort. Rechnet nur mit den Feldern, die schon auf der Analyse liegen.
 * Kein SEC-Abruf und kein LLM. K3 bleibt n/a, bis der nächste Analyse-Lauf
 * das 10-K/20-F (XBRL) gelesen hat. Der gespeicherte Cache wird nicht zurückgeschrieben.
 */
export function responseWithFragility<T extends Pick<StockAnalysis, "fragility" | "revenueSegments" | "geoSegments" | "revenueSegmentsSource" | "moatAssessment" | "ticker" | "sector">>(
  analysis: T,
  _deps?: FragilityAttachDeps,
): T {
  if (shellIsCurrent(analysis.fragility)) return analysis;
  const fragility = buildFragilityShell({
    revenueSegments: analysis.revenueSegments,
    geoSegments: analysis.geoSegments,
    revenueSegmentsSource: analysis.revenueSegmentsSource,
    porterForces: analysis.moatAssessment?.porterForces,
    ticker: analysis.ticker,
    sector: analysis.sector,
    customers: null,
    customerReason: FRAGILITY_K3_DEFERRED,
  });
  return { ...analysis, fragility };
}
