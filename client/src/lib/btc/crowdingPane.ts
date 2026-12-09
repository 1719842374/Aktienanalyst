/**
 * Anzeige-Helfer für das Crowding-Pane. Rechnet keinen Index.
 * z, Quantile und gapRatio kommen aus shared/btc-positioning.ts.
 */
import {
  BTC_POSITIONING_PARAMS,
  formatDe,
  fundingAnnualFactor,
  weekdayDe,
  type BtcPositioningResponse,
  type CotField,
  type CotStatus,
  type CotWeek,
  type CrowdingIndexPoint,
  type CrowdingIndexSeries,
  type PositioningLoadStatus,
  type PositioningSeries,
} from "@shared/btc-positioning";
import { isBtcPositioningPollCap } from "./positioningPoll";

export const CROWD_FOOTER = "Nur Anzeige. Kein Einfluss auf GIS, GWS und die 4/4-Ampel.";

export const GAP_RATIO_TOOLTIP =
  `Die Lückenquote ist die Zahl der Lücken geteilt durch die Punkte im Indexfenster. Ab ${BTC_POSITIONING_PARAMS.maxGapRatio * 100} % bleiben Q10, Q90 und die Extrem-Färbung leer. Sie misst dieses Indexfenster, nicht die einzelnen Komponenten.`;

export const QUANTILE_TOOLTIP =
  `Quantil Hyndman-Fan Typ ${BTC_POSITIONING_PARAMS.quantileType}. Q10 und Q90 sehen nur strikt frühere Indexwerte.`;

export const CROWD_Y_TICKS = [-2, 0, 2] as const;

export type PanePhase = "loading" | "backfilling" | "error" | "ready";

export interface PositioningQueryView {
  data?: BtcPositioningResponse;
  isLoading: boolean;
  isError: boolean;
  error?: unknown;
}

export function panePhase(input: PositioningQueryView): PanePhase {
  if (input.data?.status === "ready") return "ready";
  if (isBtcPositioningPollCap(input.error)) return "error";
  if (input.data) return phaseOf(input.data.status);
  if (input.isError) return "error";
  return "loading";
}

function phaseOf(status: PositioningLoadStatus): PanePhase {
  switch (status) {
    case "backfilling":
      return "backfilling";
    case "error":
      return "error";
    case "ready":
      return "ready";
    default:
      return assertNever(status);
  }
}

export function crowdErrorReason(error: unknown, body: BtcPositioningResponse | undefined): string {
  if (isBtcPositioningPollCap(error) && error instanceof Error) return error.message;
  if (body?.status === "error") return body.index.naReason ?? "Positionsdaten nicht geladen";
  if (error instanceof Error && /Timeout/i.test(error.message)) return "Zeitüberschreitung nach 20 s";
  if (error instanceof Error && error.message.trim().length > 0) return error.message;
  return "Positionsdaten nicht geladen";
}

export function methodLine(): string {
  return `Methode: Index = Mittel aus ≥ ${BTC_POSITIONING_PARAMS.minZForIndex} robusten z-Werten · nur Vorwerte. Quantil Hyndman-Fan Typ ${BTC_POSITIONING_PARAMS.quantileType}. Funding im Index: Tagesmittel ×${fundingAnnualFactor()}.`;
}

export function formatSigned(value: number, digits: number): string {
  const text = value.toLocaleString("de-DE", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return value > 0 ? `+${text}` : text;
}

export function formatSignedPercent(fraction: number): string {
  return `${formatSigned(fraction * 100, 2)} %`;
}

export function formatRatio(value: number): string {
  return value.toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function formatSignedInt(value: number): string {
  const text = Math.round(value).toLocaleString("de-DE");
  return value > 0 ? `+${text}` : text;
}

export function formatPercentile(value: number): string {
  return `${value.toLocaleString("de-DE", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} %`;
}

export interface CrowdPlotPoint {
  date: string;
  value: number | null;
  q10: number | null;
  q90: number | null;
  bandBase: number | null;
  bandSpan: number | null;
  extBase: number | null;
  extSpan: number | null;
  gap: boolean;
  gapMark: number | null;
  percentilePct: number | null;
  extreme: boolean;
  zCount: number;
}

export function alignCrowding(dates: readonly string[], index: CrowdingIndexSeries | null | undefined): CrowdPlotPoint[] {
  const byDate = new Map((index?.values ?? []).map(point => [point.date, point]));
  const gaps = new Set(index?.gaps ?? []);
  return dates.map(date => plotPoint(date, byDate.get(date) ?? null, gaps.has(date)));
}

function plotPoint(date: string, point: CrowdingIndexPoint | null, listedGap: boolean): CrowdPlotPoint {
  const raw = point?.value ?? null;
  const isGap = listedGap || (point != null && raw == null);
  const q10 = !isGap && point?.q10 != null ? point.q10 : null;
  const q90 = !isGap && point?.q90 != null ? point.q90 : null;
  const bands = q10 != null && q90 != null;
  const value = isGap ? null : raw;
  const extreme = !isGap && point?.extreme === true && value != null && q90 != null && value > q90;
  return {
    date,
    value,
    q10: bands ? q10 : null,
    q90: bands ? q90 : null,
    bandBase: bands ? q10 : null,
    bandSpan: bands ? q90 - q10 : null,
    extBase: extreme ? q90 : null,
    extSpan: extreme && value != null && q90 != null ? value - q90 : null,
    gap: isGap,
    gapMark: isGap ? 0 : null,
    percentilePct: point?.percentilePct ?? null,
    extreme,
    zCount: point?.zCount ?? 0,
  };
}

export function lastPlotted(points: readonly CrowdPlotPoint[]): CrowdPlotPoint | null {
  for (let i = points.length - 1; i >= 0; i--) {
    const point = points[i];
    if (point && point.value != null) return point;
  }
  return null;
}

export function crowdYDomain(points: readonly CrowdPlotPoint[]): [number, number] {
  let min = -2;
  let max = 2;
  for (const point of points) {
    for (const value of [point.value, point.q10, point.q90]) {
      if (value == null || !Number.isFinite(value)) continue;
      if (value < min) min = value;
      if (value > max) max = value;
    }
  }
  const pad = Math.max((max - min) * 0.08, 0.2);
  return [min - pad, max + pad];
}

export function lastIndexPoint(index: CrowdingIndexSeries): CrowdingIndexPoint | null {
  for (let i = (index.values?.length ?? 0) - 1; i >= 0; i--) {
    const point = index.values?.[i];
    if (point?.value != null) return point;
  }
  return null;
}

export function readoutLine(index: CrowdingIndexSeries): string | null {
  const last = lastIndexPoint(index);
  if (last?.value == null) return null;
  const parts = [`Index ${formatSigned(last.value, 3)}`];
  if (index.bands && last.percentilePct != null) parts.push(`P ${formatPercentile(last.percentilePct)}`);
  if (index.bands && last.extreme) parts.push("▲ über Q90");
  return parts.join(" · ");
}

export function bandHint(index: CrowdingIndexSeries): string | null {
  if (index.values == null || lastIndexPoint(index) == null) return index.naReason ?? index.bandsReason;
  if (index.bands) return null;
  if (index.priorCount < BTC_POSITIONING_PARAMS.minPriorForBands) {
    return `erst ab ${BTC_POSITIONING_PARAMS.minPriorForBands} Vorwerten`;
  }
  return index.bandsReason;
}

export function standLine(asOf: string | null | undefined): string | null {
  if (!asOf) return null;
  return `Stand ${formatDe(asOf)} (T−1)`;
}

export function gapSummary(gaps: readonly string[]): string {
  if (gaps.length === 0) return "Lücken 0";
  if (gaps.length === 1) return `Lücken 1 (${formatDe(gaps[0]!)})`;
  if (gaps.length <= 3) return `Lücken ${gaps.length} (${gaps.map(date => formatDe(date)).join(", ")})`;
  return `Lücken ${gaps.length}`;
}

export function gapRatioText(gapRatio: number | null | undefined): string {
  if (gapRatio == null || !Number.isFinite(gapRatio)) return "Lückenquote n/a";
  const pct = (gapRatio * 100).toLocaleString("de-DE", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  return `Lückenquote ${pct} %`;
}

export function archiveStand(body: BtcPositioningResponse): string | null {
  if (body.status !== "ready" || !body.asOf) return null;
  if (body.meta.fapiHttp !== 451 && body.meta.fetchErrorCount <= 0) return null;
  const http = body.meta.fapiHttp != null ? `, HTTP ${body.meta.fapiHttp}` : "";
  return `Stand ${formatDe(body.asOf)} des letzten Archivpunkts${http}.`;
}

export interface CrowdCardModel {
  key: "oiImpulse" | "fundingAnn" | "lsAccounts";
  title: string;
  formula: string;
  valueText: string | null;
  dateText: string | null;
  source: string;
  naReason: string | null;
  spark: { date: string; value: number | null }[];
}

export function componentCards(body: BtcPositioningResponse): CrowdCardModel[] {
  return [
    card("oiImpulse", "OI-Impuls (Coin)", "OIₜ / Median(30 T) − 1", body.series.oiImpulse, formatSignedPercent),
    card("fundingAnn", "Funding annualisiert", `Tagesmittel ×${fundingAnnualFactor()}`, body.series.fundingAnn, formatSignedPercent),
    card("lsAccounts", "L/S Binance-Konten", "Tagesmittel count_long_short_ratio", body.series.lsAccounts, formatRatio),
  ];
}

function card(
  key: CrowdCardModel["key"],
  title: string,
  formula: string,
  series: PositioningSeries,
  format: (value: number) => string,
): CrowdCardModel {
  const points = series.values ?? [];
  const last = [...points].reverse().find(point => point.value != null) ?? null;
  const missing = series.values == null || last == null;
  return {
    key,
    title,
    formula,
    valueText: last?.value != null ? format(last.value) : null,
    dateText: last ? formatDe(last.date) : null,
    source: series.source,
    naReason: missing ? (series.naReason ?? series.percentileReason ?? "keine Daten") : null,
    spark: points.slice(-120).map(point => ({ date: point.date, value: point.value })),
  };
}

export interface CotBar {
  date: string;
  value: number | null;
  pending: boolean;
  /** Fehlende Berichtswoche. Die Fläche zeichnet dafür denselben GapDot wie die Indexreihe. */
  gap: boolean;
  label: string;
}

export interface CotView {
  status: CotStatus | "loading";
  valueText: string | null;
  asOfText: string | null;
  publishedText: string | null;
  reason: string | null;
  adjustment: "unbereinigt";
  source: string;
  weeks: CotBar[];
  tooltip: string | null;
}

export function cotView(cot: CotField, loading: boolean): CotView {
  if (loading) {
    return {
      status: "loading",
      valueText: null,
      asOfText: null,
      publishedText: null,
      reason: null,
      adjustment: "unbereinigt",
      source: cot.source,
      weeks: [],
      tooltip: null,
    };
  }
  const gapDates = new Set(cot.gaps);
  const weeks: CotBar[] = (cot.values ?? []).map(week => ({
    date: week.date,
    value: week.value,
    pending: false,
    gap: gapDates.has(week.date),
    label: `${weekdayDe(week.date)} ${formatDe(week.date)}`,
  }));
  for (const date of cot.gaps) {
    if (weeks.some(week => week.date === date)) continue;
    weeks.push({
      date,
      value: null,
      pending: false,
      gap: true,
      label: `${weekdayDe(date)} ${formatDe(date)}`,
    });
  }
  weeks.sort((a, b) => a.date.localeCompare(b.date));
  if (cot.status === "pending" && cot.expectedReportDate && !weeks.some(week => week.date === cot.expectedReportDate)) {
    weeks.push({
      date: cot.expectedReportDate,
      value: null,
      pending: true,
      gap: false,
      label: `${weekdayDe(cot.expectedReportDate)} ${formatDe(cot.expectedReportDate)}`,
    });
  }
  const shown = [...(cot.values ?? [])].reverse().find(week => week.value != null) ?? cot.values?.at(-1) ?? null;
  return {
    status: cot.status,
    valueText: shown?.value != null ? formatSignedInt(shown.value) : null,
    asOfText: positionText(shown, cot.asOf),
    publishedText: shown ? `veröffentlicht ${weekdayDe(shown.publishedDate)} ${formatDe(shown.publishedDate)}, ${shown.publishedAtEt}` : null,
    reason: cotReason(cot),
    adjustment: "unbereinigt",
    source: cot.source,
    weeks,
    tooltip: shown ? cotTooltip(shown, cot.status === "pending" ? cot.pendingReason : null) : cot.pendingReason,
  };
}

function positionText(week: CotWeek | null, asOf: string | null): string | null {
  const date = week?.date ?? asOf;
  if (!date) return null;
  return `Positionsstand ${weekdayDe(date)} ${formatDe(date)}`;
}

function cotReason(cot: CotField): string | null {
  switch (cot.status) {
    case "ready":
      return cot.naReason ?? null;
    case "pending":
      return cot.pendingReason;
    case "na":
    case "error":
      return cot.naReason ?? "Quelle nicht erreichbar";
    default:
      return assertNever(cot.status);
  }
}

function cotTooltip(week: CotWeek, pending: string | null): string {
  const value = week.value == null ? "n/a" : formatSignedInt(week.value);
  const parts = [
    `Δ Netto-Short Leveraged Funds ${value}, unbereinigt`,
    `Positionsstand ${weekdayDe(week.date)} ${formatDe(week.date)}`,
    `Veröffentlicht ${weekdayDe(week.publishedDate)} ${formatDe(week.publishedDate)}, ${week.publishedAtEt}`,
    "Getrennt, nie mit Perps addiert.",
  ];
  if (pending) parts.push(pending);
  return parts.join(" · ");
}

function assertNever(value: never): never {
  throw new Error(`unbehandelt: ${String(value)}`);
}
