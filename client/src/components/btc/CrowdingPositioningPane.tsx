import { useState } from "react";
import {
  Area,
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip as ChartTooltip,
  XAxis,
  YAxis,
} from "recharts";
import { ChevronRight } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useTheme } from "@/components/ThemeProvider";
import {
  BTC_POSITIONING_BACKFILL_REASON,
  BTC_POSITIONING_PARAMS,
  formatDe,
  type BtcPositioningResponse,
  type CotField,
} from "@shared/btc-positioning";
import {
  CROWD_FOOTER,
  CROWD_Y_TICKS,
  GAP_RATIO_TOOLTIP,
  QUANTILE_TOOLTIP,
  alignCrowding,
  archiveStand,
  bandHint,
  componentCards,
  cotView,
  crowdErrorReason,
  crowdYDomain,
  gapRatioText,
  gapSummary,
  lastPlotted,
  methodLine,
  panePhase,
  readoutLine,
  standLine,
  type CotView,
  type CrowdCardModel,
  type CrowdPlotPoint,
  type PanePhase,
} from "@/lib/btc/crowdingPane";

const CHART_HEIGHT = 150;

export interface PositioningQuerySlice {
  data: BtcPositioningResponse | undefined;
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  isFetching: boolean;
  refetch: () => void;
}

interface AxisTick {
  fontSize: number;
  fill: string;
}

interface AxisInterval {
  interval: number | "preserveStartEnd";
  minTickGap?: number;
}

interface ChartProps {
  dates: readonly string[];
  narrow: boolean;
  margin: { top: number; right: number; left: number; bottom: number };
  yAxisWidth: number;
  rightAxisWidth: number;
  formatDate: (date: string) => string;
  xTick: AxisTick;
  xInterval: AxisInterval;
  query: PositioningQuerySlice;
}

export function CrowdingChart(props: ChartProps) {
  const phase = panePhase(props.query);
  const colors = useCrowdColors();
  return (
    <div
      className="mt-3 min-w-0 shrink-0"
      data-testid="crowd-pane"
      data-phase={phase}
      data-narrow={props.narrow ? "1" : "0"}
      data-contour="ext"
      style={{ ["--ext" as string]: colors.amber, ["--crowd" as string]: colors.teal }}
    >
      <PaneBody {...props} phase={phase} colors={colors} />
    </div>
  );
}

export function CrowdingDetail({ query }: { query: PositioningQuerySlice }) {
  const [open, setOpen] = useState(false);
  const phase = panePhase(query);
  const body = query.data;
  return (
    <div className="mt-3 min-w-0 max-w-full space-y-3" data-testid="crowd-detail">
      {phase === "ready" && body && <MethodAndFoot body={body} />}
      {phase === "ready" && query.isError && (
        <p className="text-[11px] text-amber-800 dark:text-amber-400" role="alert" data-testid="crowd-refresh-error">
          Erneuter Abruf fehlgeschlagen. Die letzte Antwort bleibt sichtbar.
        </p>
      )}
      <div className="rounded-md border border-border">
        <button
          type="button"
          className="flex min-h-11 w-full items-center gap-2 px-3 text-left text-[12px] font-medium"
          aria-expanded={open}
          data-testid="crowd-components-toggle"
          onClick={() => setOpen(value => !value)}
        >
          <ChevronRight className={`h-3.5 w-3.5 shrink-0 transition-transform ${open ? "rotate-90" : ""}`} />
          Komponenten und CME-COT
        </button>
        {open && (
          <div className="space-y-3 px-3 pb-3">
            {phase === "ready" && body ? (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                {componentCards(body).map(card => <ComponentCard key={card.key} card={card} />)}
              </div>
            ) : (
              <p className="text-[11px] text-muted-foreground">Komponenten folgen, sobald die Route antwortet.</p>
            )}
            <CotBlock
              cot={body?.cot}
              phase={phase}
              fetching={query.isFetching}
              onRetry={() => { void query.refetch(); }}
            />
          </div>
        )}
      </div>
    </div>
  );
}

function PaneBody({ phase, colors, ...props }: ChartProps & { phase: PanePhase; colors: CrowdColors }) {
  switch (phase) {
    case "loading":
      return <CrowdSkeleton subtitle="Lädt Binance, CFTC …" />;
    case "backfilling":
      return (
        <div data-testid="crowd-backfilling" role="status">
          <CrowdSkeleton subtitle={`backfilling. ${BTC_POSITIONING_BACKFILL_REASON}`} />
        </div>
      );
    case "error":
      return (
        <RouteError
          reason={crowdErrorReason(props.query.error, props.query.data)}
          onRetry={() => { void props.query.refetch(); }}
          fetching={props.query.isFetching}
        />
      );
    case "ready":
      return <ReadyChart {...props} colors={colors} />;
    default:
      return assertNever(phase);
  }
}

function CrowdSkeleton({ subtitle }: { subtitle: string }) {
  return (
    <div data-testid="crowd-skeleton" aria-busy="true">
      <div className="mb-1 h-3 w-40 rounded bg-muted" />
      <div className="h-[150px] rounded bg-muted/70" />
      <p className="mt-1 text-[10px] text-muted-foreground">{subtitle}</p>
    </div>
  );
}

function RouteError({ reason, onRetry, fetching }: { reason: string; onRetry: () => void; fetching: boolean }) {
  return (
    <div role="alert" data-testid="crowd-error" className="rounded-md border border-red-800/40 bg-red-800/10 p-3 text-red-800 dark:text-red-300">
      <p className="text-xs font-semibold">Positionsdaten nicht geladen</p>
      <p className="mt-1 text-[11px]">{reason}</p>
      <p className="mt-1 text-[11px]">Route GET /api/analyze-btc/positioning. Andere Sektionen sind nicht betroffen. Kurs, MACD, RSI, Signale und GIS laufen weiter.</p>
      <RetryButton onRetry={onRetry} fetching={fetching} />
    </div>
  );
}

function RetryButton({ onRetry, fetching }: { onRetry: () => void; fetching: boolean }) {
  return (
    <button
      type="button"
      className="mt-2 inline-flex min-h-11 items-center rounded-md border border-current px-3 text-[12px] font-medium disabled:opacity-60"
      onClick={onRetry}
      disabled={fetching}
    >
      Erneut laden
    </button>
  );
}

function ReadyChart({ dates, margin, yAxisWidth, rightAxisWidth, formatDate, xTick, xInterval, query, colors }: ChartProps & { colors: CrowdColors }) {
  const body = query.data;
  if (!body) return null;
  const points = alignCrowding(dates, body.index);
  const last = lastPlotted(points);
  const readout = readoutLine(body.index);
  const hint = bandHint(body.index);
  const domain = crowdYDomain(points);
  return (
    <div>
      <div className="mb-1 flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5 text-[10px] text-muted-foreground">
        <span className="font-medium text-foreground">Crowding / Positionierung</span>
        <span>Index = Mittel aus ≥ 2 robusten z-Werten · nur Vorwerte</span>
        {readout && (
          <span className="w-full font-mono text-[12px] font-semibold text-foreground sm:ml-auto sm:w-auto" data-testid="crowd-readout">
            {readout.split("▲ über Q90")[0]}
            {body.index.bands && lastIndexExtreme(body.index) && (
              <span className="text-amber-800 dark:text-amber-400">▲ über Q90</span>
            )}
          </span>
        )}
      </div>
      {hint && <p className="mb-1 text-[10px] text-amber-800 dark:text-amber-400" data-testid="crowd-band-hint">{hint}</p>}
      {!readout && (
        <p className="mb-1 text-[11px] text-muted-foreground" data-testid="crowd-index-na">
          n/a{body.index.naReason ? ` · ${body.index.naReason}` : ""}. Kein Ersatzwert.
        </p>
      )}
      <div className="w-full shrink-0" style={{ height: CHART_HEIGHT, minHeight: CHART_HEIGHT }}>
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={points} margin={margin}>
            <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" opacity={0.3} />
            <XAxis dataKey="date" tickFormatter={formatDate} tick={xTick} {...xInterval} axisLine={{ stroke: "var(--border)" }} />
            <YAxis
              domain={domain}
              ticks={[...CROWD_Y_TICKS]}
              tick={xTick}
              width={yAxisWidth}
              axisLine={{ stroke: "var(--border)" }}
              tickFormatter={(value: number) => formatSignedTick(value)}
            />
            {rightAxisWidth > 0 && (
              <YAxis yAxisId="align" orientation="right" width={rightAxisWidth} tick={false} axisLine={false} tickLine={false} />
            )}
            <ChartTooltip
              content={({ active, payload, label }) => (
                <CrowdTooltip active={!!active} payload={payload} label={label} gapRatio={body.index.gapRatio} />
              )}
            />
            <Area type="monotone" dataKey="bandBase" stackId="band" stroke="none" fill="transparent" connectNulls={false} isAnimationActive={false} />
            <Area type="monotone" dataKey="bandSpan" name="Q10–Q90" stackId="band" stroke="none" fill={colors.band} connectNulls={false} isAnimationActive={false} />
            <Area type="monotone" dataKey="extBase" stackId="ext" stroke="none" fill="transparent" connectNulls={false} isAnimationActive={false} />
            <Area type="monotone" dataKey="extSpan" name="über Q90" stackId="ext" stroke={colors.amber} strokeWidth={1} fill={colors.extreme} connectNulls={false} isAnimationActive={false} />
            <Line type="monotone" dataKey="q90" name="Q90" stroke={colors.teal} strokeDasharray="4 3" strokeWidth={1} dot={false} connectNulls={false} isAnimationActive={false} />
            <Line type="monotone" dataKey="q10" name="Q10" stroke={colors.teal} strokeDasharray="4 3" strokeWidth={1} dot={false} connectNulls={false} isAnimationActive={false} />
            <Line
              type="monotone"
              dataKey="value"
              name="Crowding-Index"
              stroke={colors.teal}
              strokeWidth={1.75}
              connectNulls={false}
              isAnimationActive={false}
              dot={last ? (dotProps: DotProps) => <LastDot {...dotProps} lastDate={last.date} color={colors.teal} /> : false}
            />
            <Line type="monotone" dataKey="gapMark" name="Lücke" stroke="none" connectNulls={false} isAnimationActive={false} dot={(dotProps: DotProps) => <GapDot {...dotProps} color={colors.muted} />} legendType="none" />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

interface DotProps {
  cx?: number;
  cy?: number;
  payload?: CrowdPlotPoint;
}

function LastDot({ cx, cy, payload, lastDate, color }: DotProps & { lastDate: string; color: string }) {
  if (!payload || payload.date !== lastDate || payload.value == null || cx == null || cy == null) return <g />;
  return (
    <g>
      <circle cx={cx} cy={cy} r={3.5} fill={color} />
      <text x={cx - 4} y={cy - 6} textAnchor="end" fontSize={9} fill="hsl(var(--foreground))">{formatDe(payload.date)}</text>
    </g>
  );
}

function GapDot({ cx, cy, payload, color }: { cx?: number; cy?: number; payload?: { gap?: boolean }; color: string }) {
  if (!payload?.gap || cx == null || cy == null) return <g />;
  return <circle cx={cx} cy={cy} r={3} fill="none" stroke={color} strokeDasharray="1 1" />;
}

function CrowdTooltip({
  active,
  payload,
  label,
  gapRatio,
}: {
  active: boolean;
  payload?: ReadonlyArray<{ payload?: CrowdPlotPoint }>;
  label?: string | number;
  gapRatio: number | null;
}) {
  if (!active || !payload?.length) return null;
  const point = payload[0]?.payload;
  if (!point || label == null) return null;
  return (
    <div className="rounded-lg border border-border bg-card p-2 text-[10px] shadow-lg">
      <div className="mb-1 font-semibold">{formatDe(String(label))}</div>
      <div>Index {point.value == null ? "n/a" : point.value.toLocaleString("de-DE", { maximumFractionDigits: 3 })}</div>
      {point.gap && <div>Lücke, Linie unterbrochen</div>}
      {point.extreme && <div>▲ über Q90</div>}
      <div className="mt-1 text-muted-foreground">{QUANTILE_TOOLTIP}</div>
      <div className="text-muted-foreground">{gapRatioText(gapRatio)}. {GAP_RATIO_TOOLTIP}</div>
    </div>
  );
}

function MethodAndFoot({ body }: { body: BtcPositioningResponse }) {
  const archived = archiveStand(body);
  return (
    <div className="space-y-1 text-[10px] leading-relaxed text-muted-foreground">
      <p data-testid="crowd-method">{methodLine()}</p>
      <p>
        <Tooltip>
          <TooltipTrigger asChild>
            <button type="button" className="inline-flex min-h-11 items-center text-left underline decoration-dotted underline-offset-2 sm:min-h-8" data-testid="crowd-gap-tip">
              {gapRatioText(body.index.gapRatio)} · {gapSummary(body.index.gaps)}
            </button>
          </TooltipTrigger>
          <TooltipContent className="max-w-xs text-xs">
            <p>{QUANTILE_TOOLTIP}</p>
            <p className="mt-1">{GAP_RATIO_TOOLTIP}</p>
          </TooltipContent>
        </Tooltip>
      </p>
      <p>{standLine(body.asOf) ?? "Stand n/a"} · Schwelle {BTC_POSITIONING_PARAMS.maxGapRatio * 100} % im Indexfenster</p>
      {archived && <p data-testid="crowd-archive-stand">{archived}</p>}
      <p className="break-words">Quellen: {body.index.source}</p>
      <p className="text-foreground/80">{CROWD_FOOTER}</p>
    </div>
  );
}

function ComponentCard({ card }: { card: CrowdCardModel }) {
  const colors = useCrowdColors();
  return (
    <div className="min-w-0 rounded-md border bg-card p-2.5" data-testid={`crowd-card-${card.key}`}>
      <div className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">{card.title}</div>
      <div className="mt-0.5 text-[10px] text-muted-foreground">{card.formula}</div>
      {card.naReason || card.valueText == null ? (
        <p className="mt-1 text-[12px]" data-testid={`crowd-card-na-${card.key}`}>
          <span className="font-bold text-muted-foreground">n/a</span>
          <span className="mt-0.5 block text-[10px] text-muted-foreground">{card.naReason}</span>
        </p>
      ) : (
        <p className="mt-1 font-mono text-[14px] font-bold tabular-nums text-foreground">
          {card.valueText}
          {card.dateText && <span className="ml-2 text-[10px] font-medium text-muted-foreground">{card.dateText}</span>}
        </p>
      )}
      {card.spark.some(point => point.value != null) && <Sparkline points={card.spark} color={colors.teal} />}
      <p className="mt-1 break-words text-[10px] text-muted-foreground">{card.source}</p>
    </div>
  );
}

function Sparkline({ points, color }: { points: { date: string; value: number | null }[]; color: string }) {
  return (
    <div className="mt-1 h-10 w-full min-w-0">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={points} margin={{ top: 4, right: 0, left: 0, bottom: 0 }}>
          <Line type="monotone" dataKey="value" stroke={color} strokeWidth={1.25} dot={false} connectNulls={false} isAnimationActive={false} />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

function CotBlock({
  cot,
  phase,
  fetching,
  onRetry,
}: {
  cot: CotField | undefined;
  phase: PanePhase;
  fetching: boolean;
  onRetry: () => void;
}) {
  if (phase === "loading" || phase === "backfilling" || !cot) {
    return (
      <div className="rounded-md border border-dashed border-violet-500/55 bg-violet-500/[0.07] p-3" data-testid="crowd-cot-skeleton" aria-busy="true">
        <div className="h-3 w-32 rounded bg-violet-500/20" />
        <div className="mt-2 h-16 rounded bg-violet-500/10" />
        <p className="mt-1 text-[10px] text-muted-foreground">CME-COT wird geladen.</p>
      </div>
    );
  }
  if (phase === "error") {
    return <p className="text-[11px] text-muted-foreground">CME-COT kommt mit derselben Route. Kurs, MACD, RSI, Signale und GIS laufen weiter.</p>;
  }
  const view = cotView(cot, false);
  return <CotReady view={view} fetching={fetching} onRetry={onRetry} />;
}

function CotReady({ view, fetching, onRetry }: { view: CotView; fetching: boolean; onRetry: () => void }) {
  const testId = cotTestId(view.status);
  return (
    <div
      className="rounded-md border border-dashed border-violet-500/55 border-l-4 border-l-violet-600 bg-violet-500/[0.07] p-2.5"
      data-testid={testId}
      title={view.tooltip ?? undefined}
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-[10px] font-medium uppercase tracking-wide text-violet-800 dark:text-violet-300">CME-COT · CFTC CME-BTC · Code {BTC_POSITIONING_PARAMS.cftcMarketCode}</span>
        <span className="rounded border border-violet-600/40 px-1.5 py-0.5 text-[10px] font-semibold text-violet-800 dark:text-violet-300">unbereinigt</span>
        <span className="rounded border border-violet-600/30 px-1.5 py-0.5 text-[10px] text-violet-800 dark:text-violet-300">getrennt · nie mit Perps addiert</span>
      </div>
      <p className="mt-1 text-[10px] text-violet-800 dark:text-violet-300">Δ Netto-Short Leveraged Funds, unbereinigt. Nicht mit der CME-Basis verrechnet.</p>
      {view.status === "error" ? (
        <div role="alert" className="mt-2 text-[12px] text-violet-950 dark:text-violet-100">
          <p>n/a · {view.reason}</p>
          <RetryButton onRetry={onRetry} fetching={fetching} />
        </div>
      ) : view.valueText == null && view.status !== "pending" ? (
        <p className="mt-2 text-[12px] font-bold text-muted-foreground" data-testid="crowd-cot-value">n/a{view.reason ? ` · ${view.reason}` : ""}</p>
      ) : (
        <div className="mt-1">
          {view.valueText && (
            <p className="font-mono text-[14px] font-bold tabular-nums text-violet-800 dark:text-violet-200" data-testid="crowd-cot-value">{view.valueText}</p>
          )}
          <p className="text-[11px] text-foreground">{view.asOfText}</p>
          {view.publishedText && <p className="text-[11px] text-foreground">{view.publishedText}</p>}
          {view.reason && <p className="mt-1 text-[10px] text-violet-800 dark:text-violet-300">{view.reason}</p>}
        </div>
      )}
      {view.weeks.length > 0 && <CotChart weeks={view.weeks} />}
      <p className="mt-1 break-words text-[10px] text-muted-foreground">{view.source}</p>
    </div>
  );
}

function cotTestId(status: CotView["status"]): string {
  switch (status) {
    case "loading":
      return "crowd-cot-skeleton";
    case "ready":
      return "crowd-cot";
    case "pending":
      return "crowd-cot-pending";
    case "na":
      return "crowd-cot-na";
    case "error":
      return "crowd-cot-error";
    default:
      return assertNever(status);
  }
}

function CotChart({ weeks }: { weeks: CotView["weeks"] }) {
  const colors = useCrowdColors();
  const data = weeks.map(week => ({ ...week, plot: week.pending || week.gap ? 0 : week.value }));
  return (
    <div className="mt-2 h-28 w-full min-w-0" data-testid="crowd-cot-chart">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={data} margin={{ top: 8, right: 4, left: 0, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" opacity={0.3} />
          <XAxis dataKey="date" tickFormatter={tick => formatDe(String(tick)).slice(0, 6)} tick={{ fontSize: 9, fill: "hsl(var(--muted-foreground))" }} interval="preserveStartEnd" minTickGap={28} />
          <YAxis width={36} tick={{ fontSize: 9, fill: "hsl(var(--muted-foreground))" }} axisLine={false} tickLine={false} />
          <ChartTooltip
            content={({ active, payload }) => {
              if (!active || !payload?.length) return null;
              const week = payload[0]?.payload as CotView["weeks"][number] | undefined;
              if (!week) return null;
              return (
                <div className="max-w-[220px] rounded-md border border-border bg-card p-2 text-[10px]">
                  <div>{week.gap ? "Lücke" : week.pending ? "noch nicht veröffentlicht" : "Δ Netto-Short, unbereinigt"}</div>
                  <div className="font-mono">{week.value == null ? "n/a" : week.value.toLocaleString("de-DE")}</div>
                  <div>Positionsstand {week.label}</div>
                </div>
              );
            }}
          />
          <Bar
            dataKey="plot"
            isAnimationActive={false}
            fill={colors.violet}
            shape={(props: BarShape) => <CotBarShape {...props} color={colors.violet} gapColor={colors.muted} />}
          />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

interface BarShape {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  payload?: { pending?: boolean; gap?: boolean; value?: number | null };
}

function CotBarShape({ x = 0, y = 0, width = 0, height = 0, payload, color, gapColor }: BarShape & { color: string; gapColor: string }) {
  if (payload?.gap) {
    return <GapDot cx={x + Math.max(width, 1) / 2} cy={y} payload={{ gap: true }} color={gapColor} />;
  }
  if (payload?.pending) {
    return <rect x={x} y={y - 14} width={Math.max(width, 2)} height={14} fill="none" stroke={color} strokeDasharray="2 2" />;
  }
  if (payload?.value == null) return <g />;
  const h = Math.abs(height);
  const top = height < 0 ? y + height : y;
  return <rect x={x} y={top} width={Math.max(width, 1)} height={h} fill={color} />;
}

interface CrowdColors {
  teal: string;
  amber: string;
  band: string;
  extreme: string;
  violet: string;
  muted: string;
}

function useCrowdColors(): CrowdColors {
  const { theme } = useTheme();
  if (theme === "dark") {
    return {
      teal: "#2dd4bf",
      amber: "#fbbf24",
      band: "rgba(45,212,191,0.16)",
      extreme: "rgba(251,191,36,0.28)",
      violet: "#c4b5fd",
      muted: "#cbd5e1",
    };
  }
  return {
    teal: "#0f766e",
    amber: "#92400e",
    band: "rgba(15,118,110,0.14)",
    extreme: "rgba(146,64,14,0.22)",
    violet: "#6d28d9",
    muted: "#475569",
  };
}

function lastIndexExtreme(index: BtcPositioningResponse["index"]): boolean {
  if (!index.bands || !index.values) return false;
  for (let i = index.values.length - 1; i >= 0; i--) {
    const point = index.values[i];
    if (point?.value != null) return point.extreme === true;
  }
  return false;
}

function formatSignedTick(value: number): string {
  if (value > 0) return `+${value}`;
  if (value < 0) return `−${Math.abs(value)}`;
  return "0";
}

function assertNever(value: never): never {
  throw new Error(`unbehandelt: ${String(value)}`);
}
