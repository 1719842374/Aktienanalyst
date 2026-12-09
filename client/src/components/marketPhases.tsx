/**
 * Marktphasen-Ebene: Chip, preisgebundene Boxen, Pillen, Legende, Tooltip.
 * Dieselbe Mechanik wie qeQtBands: ReferenceArea nur als Array, weil Recharts
 * eigene Komponenten nicht als Chart-Kinder erkennt. Keine festen Preise.
 */
import { useMemo, useState, type ReactElement } from "react";
import { Eye, EyeOff } from "lucide-react";
import { ReferenceArea } from "recharts";
import {
  MARKET_PHASE_PARAMS,
  daysBetween,
  marketPhaseView,
  type MarketAssetClass,
  type MarketPhase,
  type MarketPhaseParams,
  type MarketPhaseView,
  type PricePoint,
} from "@shared/market-phases";

export const PHASE_COLORS = {
  bull: "#22c55e",
  bear: "#ef4444",
} as const;

export const PHASE_FILL_OPACITY = 0.1;
export const PHASE_STROKE_OPACITY = 0.55;
export const PHASE_STROKE_WIDTH = 1;
export const PHASE_OPEN_DASH = "5 4";
export const PHASE_PILL_BG = "#475569";
export const PHASE_PILL_BG_OPACITY = 0.94;
export const PHASE_PILL_TEXT = "#f1f5f9";
export const PHASE_PILL_FONT_PX = 11;
export const PHASE_PILL_FONT_PX_NARROW = 10;
/** Desktop: keine Pille unter dieser Boxbreite. */
export const PHASE_LABEL_MIN_PX = 62;
/** Mobil: keine Pille unter dieser Boxbreite. */
export const PHASE_LABEL_MIN_PX_NARROW = 34;
/** Desktop: Pillen brauchen diesen Abstand, sonst entfällt die schmalere. */
export const PHASE_LABEL_GAP_PX = 8;
const PHASE_LIST_LIMIT = 8;
const LOG_MANTISSAS = [1, 2, 5] as const;
const LOG_TICKS_DESKTOP = 8;
const LOG_TICKS_NARROW = 5;

const CHIP =
  "inline-flex min-h-9 shrink-0 items-center gap-1 whitespace-nowrap rounded border px-2 text-[11px] font-mono transition-colors sm:min-h-0 sm:py-0.5 sm:text-[10px]";

const LOADING_TITLE = "Marktphasen werden berechnet …";
const ERROR_TEXT = "Marktphasen konnten nicht berechnet werden.";

export type MarketPhaseStatus = "loading" | "ready" | "na" | "error";

export interface MarketPhaseBox {
  key: string;
  kind: MarketPhase["kind"];
  x1: string;
  x2: string;
  y1: number;
  y2: number;
  open: boolean;
  clippedLeft: boolean;
  clippedRight: boolean;
  phase: MarketPhase;
}

export interface PhaseLabelOptions {
  narrow: boolean;
  /** Innenbreite des Plots in px. Ohne Messung entfällt nur die Breiten-Schwelle im Label. */
  plotWidthPx?: number;
  domainStart?: string;
  domainEnd?: string;
}

function groupDe(intPart: string): string {
  return intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

/** +1.234 % / −62,5 %. Unter 10 % immer eine Nachkommastelle, sonst nur wenn keine ganze Zahl. */
export function formatPhasePct(change: number): string {
  if (!Number.isFinite(change)) return "n/a";
  const abs = Math.abs(change * 100);
  const rounded1 = Math.round(abs * 10) / 10;
  if (rounded1 === 0) return "0\u00A0%";
  const sign = change > 0 ? "+" : "\u2212";
  const whole = Math.abs(rounded1 - Math.round(rounded1)) < 1e-9;
  if (abs < 10 || !whole) {
    const [intPart, frac] = rounded1.toFixed(1).split(".");
    return `${sign}${groupDe(intPart)},${frac}\u00A0%`;
  }
  return `${sign}${groupDe(String(Math.round(abs)))}\u00A0%`;
}

export function formatPhaseDays(days: number): string {
  const n = Math.max(0, Math.round(days));
  return `${groupDe(String(n))} d`;
}

export function formatPhaseDate(iso: string): string {
  const [year, month, day] = iso.split("-");
  if (!year || !month || !day) return iso;
  return `${day}.${month}.${year}`;
}

function formatPhasePrice(price: number): string {
  const abs = Math.abs(price);
  const digits = abs >= 100 ? 0 : abs >= 1 ? 2 : 4;
  const fixed = abs.toFixed(digits);
  const trimmed = digits === 4 ? fixed.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "") : fixed;
  const [intPart, frac] = trimmed.split(".");
  const body = frac ? `${groupDe(intPart)},${frac}` : groupDe(intPart);
  return `${body} $`;
}

function formatDaysLong(days: number): string {
  return `${groupDe(String(Math.max(0, Math.round(days))))} Tage`;
}

export function thresholdPhrase(params: MarketPhaseParams): string {
  const bear = Math.round(params.bearDrawdown * 100);
  const bull = Math.round(params.bullRally * 100);
  return `Bär ab \u2212${bear} % / Bulle ab +${bull} %`;
}

export function marketPhaseLegendTitle(params: MarketPhaseParams): string {
  const title = `Marktphasen (Schlusskurs, ${thresholdPhrase(params)})`;
  if (params.minBearDays > 0) return `${title} · Bär mind. ${params.minBearDays} Tage`;
  return title;
}

function chipTitle(params: MarketPhaseParams): string {
  const bear = Math.round(params.bearDrawdown * 100);
  const bull = Math.round(params.bullRally * 100);
  return `Bullen- und Bärenmarkt-Phasen aus den Schlusskursen. Bär ab \u2212${bear} % vom Hoch, Bulle ab +${bull} % vom Tief.`;
}

export function phaseLabelVisible(boxWidthPx: number, narrow: boolean): boolean {
  const min = narrow ? PHASE_LABEL_MIN_PX_NARROW : PHASE_LABEL_MIN_PX;
  return boxWidthPx >= min;
}

function snapDate(target: string, dates: readonly string[]): string | null {
  if (dates.length === 0) return null;
  let best = dates[0];
  let bestDiff = Infinity;
  const targetMs = Date.parse(`${target}T00:00:00Z`);
  for (const date of dates) {
    const diff = Math.abs(Date.parse(`${date}T00:00:00Z`) - targetMs);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = date;
    }
  }
  return best;
}

export function buildMarketPhaseBoxes(
  view: MarketPhaseView,
  visibleDates: readonly string[],
  priceByDate: ReadonlyMap<string, number>,
): MarketPhaseBox[] {
  if (visibleDates.length === 0 || view.phases.length === 0) return [];
  const first = visibleDates[0];
  const last = visibleDates[visibleDates.length - 1];
  const boxes: MarketPhaseBox[] = [];
  for (const phase of view.phases) {
    if (phase.end < first || phase.start > last) continue;
    const clippedLeft = phase.start < first;
    const clippedRight = phase.end > last;
    const x1 = snapDate(clippedLeft ? first : phase.start, visibleDates);
    const x2 = snapDate(clippedRight ? last : phase.end, visibleDates);
    if (!x1 || !x2) continue;
    const startPrice = priceByDate.get(x1);
    const endPrice = priceByDate.get(x2);
    if (startPrice === undefined || endPrice === undefined) continue;
    if (!(startPrice > 0) || !(endPrice > 0)) continue;
    const y1 = Math.min(startPrice, endPrice);
    const y2 = Math.max(startPrice, endPrice);
    if (!(y2 > y1)) continue;
    boxes.push({
      key: `${phase.kind}-${phase.start}-${phase.end}`,
      kind: phase.kind,
      x1,
      x2,
      y1,
      y2,
      open: phase.open,
      clippedLeft,
      clippedRight,
      phase,
    });
  }
  return boxes;
}

export function marketPhaseBoxNodes(
  boxes: readonly MarketPhaseBox[],
  show: boolean,
  yAxisId?: string | number,
): ReactElement[] {
  if (!show || boxes.length === 0) return [];
  return boxes.map(box => (
    <ReferenceArea
      key={box.key}
      className={`market-phase-box market-phase-${box.kind}${box.open ? " market-phase-open" : ""}`}
      x1={box.x1}
      x2={box.x2}
      y1={box.y1}
      y2={box.y2}
      fill={PHASE_COLORS[box.kind]}
      fillOpacity={PHASE_FILL_OPACITY}
      stroke={PHASE_COLORS[box.kind]}
      strokeOpacity={PHASE_STROKE_OPACITY}
      strokeWidth={PHASE_STROKE_WIDTH}
      strokeDasharray={box.open ? PHASE_OPEN_DASH : undefined}
      ifOverflow="hidden"
      {...(yAxisId !== undefined ? { yAxisId } : {})}
    />
  ));
}

function boxWidthPx(box: MarketPhaseBox, domainStart: string, domainEnd: string, plotWidthPx: number): number {
  const span = Math.max(1, daysBetween(domainStart, domainEnd));
  const width = Math.max(0, daysBetween(box.x1, box.x2));
  return (width / span) * plotWidthPx;
}

function estimatePillWidth(box: MarketPhaseBox, narrow: boolean): number {
  const pct = formatPhasePct(box.phase.change);
  const days = box.open ? `${formatPhaseDays(box.phase.days)} · laufend` : formatPhaseDays(box.phase.days);
  const text = narrow ? pct : (pct.length > days.length ? pct : days);
  const font = narrow ? PHASE_PILL_FONT_PX_NARROW : PHASE_PILL_FONT_PX;
  return text.length * font * 0.62 + 12;
}

/** Breitere Boxen behalten die Pille, wenn zwei sich näher als der Abstand kämen. */
export function choosePhaseLabels(boxes: readonly MarketPhaseBox[], options: PhaseLabelOptions): MarketPhaseBox[] {
  const plot = options.plotWidthPx ?? 0;
  const start = options.domainStart;
  const end = options.domainEnd;
  if (!(plot > 0) || !start || !end) return [...boxes];
  const ranked = boxes
    .map(box => {
      const width = boxWidthPx(box, start, end, plot);
      const midDays = daysBetween(start, box.x1) + daysBetween(box.x1, box.x2) / 2;
      const span = Math.max(1, daysBetween(start, end));
      const mid = (midDays / span) * plot;
      const pill = estimatePillWidth(box, options.narrow);
      return { box, width, left: mid - pill / 2, right: mid + pill / 2 };
    })
    .filter(item => phaseLabelVisible(item.width, options.narrow))
    .sort((a, b) => b.width - a.width);
  const gap = options.narrow ? 0 : PHASE_LABEL_GAP_PX;
  const kept: typeof ranked = [];
  for (const item of ranked) {
    const overlaps = kept.some(other => item.left < other.right + gap && item.right > other.left - gap);
    if (!overlaps) kept.push(item);
  }
  const keys = new Set(kept.map(item => item.box.key));
  return boxes.filter(box => keys.has(box.key));
}

function PhasePill({
  viewBox,
  box,
  narrow,
}: {
  viewBox?: { x?: number; y?: number; width?: number; height?: number };
  box: MarketPhaseBox;
  narrow: boolean;
}) {
  if (!viewBox || typeof viewBox.x !== "number" || typeof viewBox.y !== "number" || !phaseLabelVisible(viewBox.width ?? 0, narrow)) {
    return <g />;
  }
  const width = viewBox.width ?? 0;
  const height = viewBox.height ?? 0;
  const fontSize = narrow ? PHASE_PILL_FONT_PX_NARROW : PHASE_PILL_FONT_PX;
  const pct = formatPhasePct(box.phase.change);
  const duration = box.open ? `${formatPhaseDays(box.phase.days)} · laufend` : formatPhaseDays(box.phase.days);
  const longest = narrow ? pct : (pct.length > duration.length ? pct : duration);
  const pillWidth = longest.length * fontSize * 0.62 + 12;
  const lineHeight = fontSize + 2;
  const pillHeight = (narrow ? lineHeight : lineHeight * 2) + 6;
  const center = viewBox.x + width / 2;
  const inset = 4;
  const top = box.kind === "bull"
    ? viewBox.y + inset
    : viewBox.y + Math.max(inset, height - pillHeight - inset);
  return (
    <g className="market-phase-label" style={{ pointerEvents: "none" }}>
      <rect
        x={center - pillWidth / 2}
        y={top}
        width={pillWidth}
        height={pillHeight}
        rx={3}
        fill={PHASE_PILL_BG}
        fillOpacity={PHASE_PILL_BG_OPACITY}
      />
      <text
        x={center}
        y={top + 3 + fontSize}
        textAnchor="middle"
        fill={PHASE_PILL_TEXT}
        fontSize={fontSize}
        fontWeight={700}
        style={{ fontVariantNumeric: "tabular-nums" }}
      >
        {pct}
      </text>
      {!narrow && (
        <text
          x={center}
          y={top + 3 + fontSize + lineHeight}
          textAnchor="middle"
          fill={PHASE_PILL_TEXT}
          fontSize={fontSize}
          fontWeight={500}
          style={{ fontVariantNumeric: "tabular-nums" }}
        >
          {duration}
        </text>
      )}
    </g>
  );
}

export function marketPhaseLabelNodes(
  boxes: readonly MarketPhaseBox[],
  show: boolean,
  options: PhaseLabelOptions,
): ReactElement[] {
  if (!show || boxes.length === 0) return [];
  const labeled = new Set(choosePhaseLabels(boxes, options).map(box => box.key));
  return boxes.map(box => (
    <ReferenceArea
      key={`label-${box.key}`}
      x1={box.x1}
      x2={box.x2}
      y1={box.y1}
      y2={box.y2}
      fill="none"
      stroke="none"
      ifOverflow="visible"
      label={(props: { viewBox?: { x?: number; y?: number; width?: number; height?: number } }) => (
        labeled.has(box.key)
          ? <PhasePill viewBox={props.viewBox} box={box} narrow={options.narrow} />
          : <g />
      )}
    />
  ));
}

export function MarketPhasesToggle({
  view,
  show,
  onToggle,
  testId = "chip-market-phases",
  status = "ready",
}: {
  view: MarketPhaseView;
  show: boolean;
  onToggle: () => void;
  testId?: string;
  status?: MarketPhaseStatus;
}) {
  const reason = view.unavailableReason;
  if (status === "loading") {
    return (
      <button
        type="button"
        disabled
        aria-disabled="true"
        aria-pressed={false}
        className={`${CHIP} cursor-not-allowed border-dashed border-border text-muted-foreground opacity-50`}
        title={LOADING_TITLE}
        data-testid={testId}
      >
        <EyeOff className="w-2.5 h-2.5" />
        Marktphasen
      </button>
    );
  }
  if (status === "error") {
    return (
      <button
        type="button"
        disabled
        aria-disabled="true"
        aria-pressed={false}
        className={`${CHIP} cursor-not-allowed border-dashed border-border text-muted-foreground opacity-50`}
        title={ERROR_TEXT}
        data-testid={testId}
      >
        <EyeOff className="w-2.5 h-2.5" />
        Marktphasen
      </button>
    );
  }
  if (status === "na" || reason) {
    return (
      <button
        type="button"
        disabled
        aria-disabled="true"
        aria-pressed={false}
        className={`${CHIP} cursor-not-allowed border-dashed border-border text-muted-foreground opacity-50`}
        title={reason ?? "n/a"}
        data-testid={testId}
      >
        <EyeOff className="w-2.5 h-2.5" />
        Marktphasen n/a
      </button>
    );
  }
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={show}
      className={`${CHIP} ${show ? "border-sky-500/60 bg-sky-500/10 text-sky-300" : "border-border text-muted-foreground opacity-50"}`}
      title={chipTitle(view.params)}
      data-testid={testId}
    >
      {show ? <Eye className="w-2.5 h-2.5" /> : <EyeOff className="w-2.5 h-2.5" />}
      Marktphasen
    </button>
  );
}

export function MarketPhaseList({
  view,
  show,
  testId = "market-phase-list",
  status = "ready",
}: {
  view: MarketPhaseView;
  show: boolean;
  testId?: string;
  status?: MarketPhaseStatus;
}) {
  const [expanded, setExpanded] = useState(false);
  if (status === "loading") {
    return <div className="mt-1 h-4 animate-pulse rounded bg-muted/50" data-testid={testId} />;
  }
  if (status === "error") {
    return (
      <div className="mt-1 text-[10px] text-muted-foreground break-words" data-testid={testId}>
        {ERROR_TEXT}
      </div>
    );
  }
  if (status === "na" || view.unavailableReason) {
    return (
      <div className="mt-1 text-[10px] text-muted-foreground break-words" data-testid={testId}>
        {view.unavailableReason}
      </div>
    );
  }
  if (!show || view.phases.length === 0) return null;
  const newest = [...view.phases].reverse();
  const visible = expanded ? newest : newest.slice(0, PHASE_LIST_LIMIT);
  return (
    <div className="mt-1 text-[10px] text-muted-foreground break-words" data-testid={testId}>
      <div className="mb-0.5 font-medium text-foreground/80">{marketPhaseLegendTitle(view.params)}</div>
      {visible.map(phase => (
        <div
          key={`${phase.kind}-${phase.start}-${phase.end}`}
          className="flex flex-wrap items-baseline gap-x-2 py-0.5"
          data-testid="market-phase-row"
        >
          <span className="inline-flex items-center gap-1">
            <span
              className="inline-block h-2 w-2 rounded-full"
              style={{ background: PHASE_COLORS[phase.kind] }}
            />
            {phase.kind === "bull" ? "Bulle" : "Bär"}
          </span>
          <span className="basis-full sm:basis-auto">
            {formatPhaseDate(phase.start)} → {formatPhaseDate(phase.end)}
          </span>
          <span className="font-mono tabular-nums">{formatPhasePct(phase.change)}</span>
          <span className="font-mono tabular-nums">{formatPhaseDays(phase.days)}</span>
          {phase.open && (
            <span className="rounded bg-slate-500/30 px-1 text-slate-200" data-testid="market-phase-open-badge">
              laufend
            </span>
          )}
        </div>
      ))}
      {newest.length > PHASE_LIST_LIMIT && (
        <button
          type="button"
          className="mt-0.5 text-[10px] text-sky-300 underline"
          onClick={() => setExpanded(value => !value)}
          data-testid="market-phase-show-all"
        >
          {expanded ? "Weniger anzeigen" : "Alle anzeigen"}
        </button>
      )}
    </div>
  );
}

export function marketPhaseAt(phases: readonly MarketPhase[], date: string): MarketPhase | null {
  let hit: MarketPhase | null = null;
  for (const phase of phases) {
    if (date >= phase.start && date <= phase.end) hit = phase;
  }
  return hit;
}

export function marketPhaseTooltipLines(
  phase: MarketPhase,
  params: MarketPhaseParams,
  hoverDate: string,
): { title: string; tone: MarketPhase["kind"]; lines: string[] } | null {
  if (hoverDate < phase.start || hoverDate > phase.end) return null;
  const bear = Math.round(params.bearDrawdown * 100);
  const bull = Math.round(params.bullRally * 100);
  const title = phase.kind === "bear" ? "Bärenmarkt" : "Bullenmarkt";
  const endLine = phase.open
    ? `Ende: bis heute (${formatPhaseDate(phase.end)})`
    : `Ende: ${formatPhaseDate(phase.end)} · ${formatPhasePrice(phase.endPrice)}`;
  const threshold = phase.kind === "bear"
    ? `Schwelle: Bär ab \u2212${bear} % vom Hoch (aus Schlusskursen)`
    : `Schwelle: Bulle ab +${bull} % vom Tief (aus Schlusskursen)`;
  return {
    title: phase.open ? `${title} · laufend` : title,
    tone: phase.kind,
    lines: [
      `Start: ${formatPhaseDate(phase.start)} · ${formatPhasePrice(phase.startPrice)}`,
      endLine,
      `Veränderung: ${formatPhasePct(phase.change)}`,
      `Dauer: ${formatDaysLong(phase.days)}`,
      threshold,
    ],
  };
}

function emptyPhaseView(assetClass: MarketAssetClass): MarketPhaseView {
  return {
    phases: [],
    params: MARKET_PHASE_PARAMS[assetClass],
    assetClass,
    unavailableReason: null,
    asOf: null,
    sinceExtreme: null,
  };
}

let loggedMarketPhaseError = false;

export function useMarketPhases(
  points: readonly PricePoint[] | undefined,
  assetClass: MarketAssetClass,
  visibleDates: readonly string[],
): { view: MarketPhaseView; status: MarketPhaseStatus } {
  // Die sichtbaren Tage begrenzen die Boxen, nicht die Phasenrechnung.
  void visibleDates;
  return useMemo(() => {
    if (!points || points.length === 0) {
      return { view: emptyPhaseView(assetClass), status: "loading" as const };
    }
    try {
      const view = marketPhaseView(points, assetClass);
      if (view.unavailableReason) return { view, status: "na" as const };
      return { view, status: "ready" as const };
    } catch (error) {
      if (!loggedMarketPhaseError) {
        loggedMarketPhaseError = true;
        console.error(ERROR_TEXT, error);
      }
      return { view: emptyPhaseView(assetClass), status: "error" as const };
    }
  }, [points, assetClass]);
}

function logStepFloor(value: number): number {
  const exp = Math.floor(Math.log10(value));
  const base = 10 ** exp;
  const mantissa = value / base;
  let chosen: number = LOG_MANTISSAS[0];
  for (const step of LOG_MANTISSAS) {
    if (step <= mantissa + 1e-9) chosen = step;
  }
  return chosen * base;
}

function logStepCeil(value: number): number {
  const exp = Math.floor(Math.log10(value) + 1e-12);
  const base = 10 ** exp;
  const mantissa = value / base;
  for (const step of LOG_MANTISSAS) {
    if (step + 1e-9 >= mantissa) return step * base;
  }
  return 10 * base;
}

function neighborStep(value: number, direction: -1 | 1): number {
  const exp = Math.floor(Math.log10(value) + 1e-12);
  const base = 10 ** exp;
  const mantissa = Math.round((value / base) * 1000) / 1000;
  const index = LOG_MANTISSAS.findIndex(step => Math.abs(step - mantissa) < 1e-6);
  if (index === -1) return direction < 0 ? value / 2 : value * 2;
  const next = index + direction;
  if (next >= 0 && next < LOG_MANTISSAS.length) return LOG_MANTISSAS[next] * base;
  if (direction < 0) return LOG_MANTISSAS[LOG_MANTISSAS.length - 1] * base / 10;
  return LOG_MANTISSAS[0] * base * 10;
}

function thinTicks(values: number[], limit: number): number[] {
  if (values.length <= limit) return values;
  const out: number[] = [];
  const last = values.length - 1;
  for (let i = 0; i < limit; i++) {
    const value = values[Math.round((i * last) / (limit - 1))];
    if (out[out.length - 1] !== value) out.push(value);
  }
  return out;
}

export function logAxis(
  prices: readonly number[],
  options?: { narrow?: boolean },
): { domain: [number, number]; ticks: number[] } {
  const positive = prices.filter(price => Number.isFinite(price) && price > 0);
  if (positive.length === 0) return { domain: [1, 10], ticks: [1, 10] };
  const min = Math.min(...positive);
  const max = Math.max(...positive);
  let lo = logStepFloor(min);
  let hi = logStepCeil(max);
  if (!(hi > lo)) {
    lo = neighborStep(lo, -1);
    hi = neighborStep(Math.max(hi, lo), 1);
  }
  const ticksAll: number[] = [];
  const startExp = Math.floor(Math.log10(lo) + 1e-12);
  const endExp = Math.ceil(Math.log10(hi) - 1e-12);
  for (let exp = startExp; exp <= endExp; exp++) {
    const base = 10 ** exp;
    for (const step of LOG_MANTISSAS) {
      const tick = step * base;
      if (tick >= lo * (1 - 1e-9) && tick <= hi * (1 + 1e-9)) ticksAll.push(tick);
    }
  }
  const unique = Array.from(new Set(ticksAll.map(tick => Number(tick.toPrecision(12))))).sort((a, b) => a - b);
  const limit = options?.narrow ? LOG_TICKS_NARROW : LOG_TICKS_DESKTOP;
  const powers = unique.filter(tick => {
    const log = Math.log10(tick);
    return Math.abs(log - Math.round(log)) < 1e-6;
  });
  const ticks = powers.length >= 2 && powers.length <= limit ? powers : thinTicks(unique, limit);
  return { domain: [lo, hi], ticks };
}

export function formatLogPriceTick(value: number): string {
  if (!Number.isFinite(value) || !(value > 0)) return "";
  if (value >= 1_000_000) {
    const millions = value / 1_000_000;
    return `$${millions.toFixed(millions >= 10 ? 0 : 1)}M`;
  }
  if (value >= 1000) return `$${Math.round(value / 1000)}k`;
  if (value >= 1) return `$${Math.round(value)}`;
  const digits = value >= 0.1 ? 1 : value >= 0.01 ? 2 : 3;
  return `$${value.toFixed(digits)}`;
}
