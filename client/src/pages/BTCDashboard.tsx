import { Fragment, cloneElement, useState, useRef, useCallback, useMemo, useEffect } from "react";
import { ChatWidget } from "@/components/chat/ChatWidget";
import { visibleTopOf } from "@/lib/activeSection";
import { buildBtcChatContext, enrichChatContext } from "@shared/chat-context";
import { useChatSectionData, usePublishChatSection } from "@/lib/chatSectionData";
import { useMutation } from "@tanstack/react-query";
import { analyzeBTC } from "@/lib/btcAnalysis";
import { BTC_FALLBACK_DATA } from "@/lib/btcFallbackData";
import { useTheme } from "@/components/ThemeProvider";
import { SectionCard } from "@/components/SectionCard";
import { Section13Miner, useMinerData } from "@/components/sections/Section13Miner";
import { MinerMapPanel } from "@/components/researcher/MinerMapPanel";
import { StablecoinLiquidityPanel } from "@/components/btc/StablecoinLiquidityPanel";
import { CrowdingChart, CrowdingDetail } from "@/components/btc/CrowdingPositioningPane";
import { useBtcPositioning } from "@/hooks/useBtcPositioning";
import { AssetConflictSummary } from "@/components/sections/AssetConflictSummary";
import { btcConflictMatrix } from "@shared/asset-conflict-matrix";
import {
  calcCapitulationZones, buildCapitulationSegments, isCapitulationResolved,
  calcBreakevenPrice, DEFAULT_FLEET, blockRewardForDate,
  type CapitulationInput,
} from "@/lib/btc/minerMetrics";
import { RechenWeg } from "@/components/RechenWeg";
import { formatCurrency, formatLargeNumber, formatPercent, getChangeColor } from "@/lib/formatters";
import { gbmMonteCarlo, type GBMMonteCarloResult } from "@/lib/calculations";
import { useLocation } from "wouter";
import { useIsNarrow } from "@/hooks/use-mobile";
import { TA_OSC_MIN_PX, axisTick, narrowPriceTicks, taChartMinWidth, xAxisIntervalProps } from "@/lib/taChartScale";
import { TaPlotScroll, TaVolumeBand } from "@/components/sections/TaPlotFrame";
import { TaStatusPill } from "@/components/sections/TaStatusPill";
import { REAL10Y_OVERLAY, formatReal10yTick, real10yDomain as real10yDomainOf } from "@/lib/real10yOverlay";
import { BTC_TA_RANGES, sliceBtcTaWindow, type BtcTaRange } from "@/lib/btcTaWindow";
import {
  M2_IMPLIED_COLOR,
  M2_IMPLIED_DISCLAIMER,
  M2_IMPLIED_LINE_NAME,
  fitM2ImpliedBtc,
  m2ImpliedAxisHint,
  m2ImpliedAxisPlacement,
  m2ImpliedPointOutside,
  m2ImpliedPrice,
  m2ImpliedTooltipLines,
} from "@/lib/m2ImpliedBtc";
import { BTC_SPOT_SOURCE_LABEL, BTC_VOLUME_SOURCE_LABEL, formatBtcVolumeUsd, normalizeBtcVolumeBars } from "@shared/btc-spot";
import { snapBtcSignalsToChart } from "@shared/btc-signals";
import { BtcDividendNa, QeQtBandsToggle, QeQtPhaseList, qeQtBandNodes, qeQtUnavailableText, useQeQtOverlay } from "@/components/qeQtBands";
import {
  MarketPhaseList,
  MarketPhasesToggle,
  buildMarketPhaseBoxes,
  formatLogPriceTick,
  logAxis,
  marketPhaseAt,
  marketPhaseBoxNodes,
  marketPhaseLabelNodes,
  marketPhaseTooltipLines,
  useMarketPhases,
} from "@/components/marketPhases";
import type { BtcLiquidityBlock } from "@shared/btc-liquidity";
import {
  Sun, Moon, Bitcoin, TrendingUp, TrendingDown, Activity, Calculator,
  LineChart as LineChartIcon, Target, Scale, BarChart3, Dice6,
  Menu, X, ChevronRight, Gauge, Layers, ArrowLeft,
  CheckCircle2, XCircle, AlertTriangle, Eye, EyeOff,
  RefreshCw,
} from "lucide-react";
import {
  LineChart as ReLineChart, Line, XAxis, YAxis, CartesianGrid,
  Tooltip, ResponsiveContainer, Area, AreaChart, BarChart, Bar,
  Cell, ReferenceLine, ReferenceArea, PieChart, Pie, ComposedChart, Legend,
} from "recharts";

// === RSI(14) Wilder Smoothing (analog TechnicalChart.tsx) ===
function calcRSI(prices: number[], period = 14): (number | null)[] {
  const rsi: (number | null)[] = [];
  if (prices.length < period + 1) return prices.map(() => null);
  let avgGain = 0, avgLoss = 0;
  for (let i = 1; i <= period; i++) {
    const diff = prices[i] - prices[i - 1];
    diff > 0 ? (avgGain += diff / period) : (avgLoss += Math.abs(diff) / period);
  }
  for (let i = 0; i < period; i++) rsi.push(null);
  const rs0 = avgGain / (avgLoss || 1e-10);
  rsi.push(avgLoss === 0 ? 100 : 100 - 100 / (1 + rs0));
  for (let i = period + 1; i < prices.length; i++) {
    const diff = prices[i] - prices[i - 1];
    avgGain = (avgGain * (period - 1) + Math.max(diff, 0)) / period;
    avgLoss = (avgLoss * (period - 1) + Math.max(-diff, 0)) / period;
    const rs = avgGain / (avgLoss || 1e-10);
    rsi.push(avgLoss === 0 ? 100 : 100 - 100 / (1 + rs));
  }
  return rsi;
}

// === Types ===
interface TechChartPoint {
  date: string; price: number;
  volume?: number; _volNorm?: number; _volUp?: boolean;
  ma20: number | null; ma50: number | null; ma100: number | null; ma200: number | null;
  ema9: number | null; ema12: number | null; ema26: number | null;
  macd: number | null; signal: number | null; histogram: number | null;
  ma730: number | null; ma730x5: number | null;
  ma111: number | null; ma350x2: number | null; ma350: number | null;
  ma1400: number | null;
  real10y?: number | null; m2Yoy?: number | null;
  m2Absolute?: number | null; m2AbsoluteLagged?: number | null;
  /** exp(a + b·ln(M2-Lag)) auf der Preisachse. OLS über die Historie bis zum Fensterende. */
  m2ImpliedBtc?: number | null;
  /** Fed-Bilanz WALCL in Bio. USD (Liquiditäts-Endpoint) */
  walcl?: number | null;
  rsi14?: number | null;
}

interface BTCAnalysis {
  timestamp: string;
  btcPrice: number;
  btcChange24h: number;
  btcMarketCap: number;
  lastHalvingDate: string;
  monthsSinceHalving: number;
  nextHalvingEstimate: string;
  cyclePhase: string;
  indicators: { name: string; value: string; score: number; weight: number; weighted: number; source: string; available?: boolean; }[];
  gis: number;
  gisCalculation: string;
  /** Liquiditätsblock (WALCL/Bills/DGS10); fehlt bei Fallback-Daten. */
  liquidity?: BtcLiquidityBlock | null;
  /** Wochen-WALCL für die QE/QT-Bänder. Fehlt bei Fallback-Daten. */
  walclOverlay?: { source: string; sourceUrl: string | null; points: { date: string; valueTn: number }[] } | null;
  powerLaw: {
    daysSinceGenesis: number; fairValue: number; support: number; resistance: number;
    deviationPercent: number; fairValue6M: number; powerSignal: number;
  };
  gws: { gis: number; powerSignal: number; cycleSignal: number; value: number; mu: number; interpretation: string; };
  monteCarlo: {
    sigma: number; sigmaAdj: number; mu: number;
    threeMonth: { p5: number; p10: number; p25: number; p50: number; p75: number; p90: number; p95: number; mean: number; probBelow: number; probAbove120: number; downsideProb10: number; downsideProb20: number; histogram: { bin: string; count: number; midPrice: number; }[]; };
    sixMonth: { p5: number; p10: number; p25: number; p50: number; p75: number; p90: number; p95: number; mean: number; probBelow: number; probAbove120: number; downsideProb10: number; downsideProb20: number; histogram: { bin: string; count: number; midPrice: number; }[]; };
  };
  categories: { label: string; range: string; probability: number; }[];
  cycleAssessment: { position: string; entryPoint: string; halvingCatalyst: string; };
  finalEstimate: { threeMonthRange: string; sixMonthRange: string; outlook: string; summary: string; };
  fearGreedIndex: number;
  fearGreedLabel: string;
  dxy: number;
  fedFundsRate: number;
  chartData: {
    prices1Y: { date: string; price: number; }[];
    prices3Y: { date: string; price: number; }[];
    prices5Y: { date: string; price: number; }[];
    prices10Y: { date: string; price: number; }[];
    allPrices: { date: string; price: number; }[];
  };
  technicalChart: TechChartPoint[];
  technicalChartFull: TechChartPoint[];
  spotSource?: string | null;
  spotSourceUrl?: string | null;
  spotHistoryError?: string | null;
  technicalSignals: { date: string; type: "BUY" | "SELL"; reason: string; price: number; }[];
  bullConditions: { priceAboveMA200: boolean; ma50AboveMA200: boolean; macdAboveZero: boolean; macdAboveSignal: boolean; macdRising: boolean; };
  isBull: boolean;
  currentMA20: number | null;
  currentMA50: number | null;
  currentMA100: number | null;
  currentMA200: number | null;
  currentEMA9: number | null;
  currentMACD: number | null;
  currentSignal: number | null;
  fearGreedHistory: { date: string; value: number; classification: string; }[];
  fearGreedStats: { avg30: number | null; avg90: number | null; avg365: number | null; yearHigh: number | null; yearLow: number | null; };
  historicalVol: {
    vol30d: number; vol90d: number; vol365d: number;
    volAnn30d: number; volAnn90d: number; volAnn365d: number;
  };
}

// === Sidebar Sections ===
const SECTIONS = [
  { id: 1, label: "Status & Preis", icon: Bitcoin },
  { id: 2, label: "Halving-Zyklus", icon: Activity },
  { id: 3, label: "Krypto-Liquidität", icon: Layers },
  { id: 4, label: "Indikatoren", icon: BarChart3 },
  { id: 5, label: "Power-Law", icon: Calculator },
  { id: 6, label: "GWS", icon: Target },
  { id: 7, label: "Monte Carlo", icon: Dice6 },
  { id: 8, label: "Kategorien A-E", icon: Layers },
  { id: 9, label: "Zyklus-Einsch.", icon: TrendingUp },
  { id: 10, label: "Finale Schätzung", icon: Scale },
  { id: 11, label: "Technische Analyse", icon: LineChartIcon },
  { id: 12, label: "Fear & Greed", icon: Gauge },
  { id: 13, label: "Miner-Zone", icon: Activity },
  { id: 14, label: "Gesamt-Fazit", icon: Scale },
];

// === Helper Components ===
function MetricCard({ label, value, subValue, color }: {
  label: string; value: string; subValue?: string; color?: string;
}) {
  return (
    <div className="bg-muted/30 border border-border rounded-lg p-3">
      <div className="text-[10px] uppercase tracking-wider text-muted-foreground font-medium">{label}</div>
      <div className={`text-lg font-bold font-mono tabular-nums mt-1 ${color || "text-foreground"}`}>{value}</div>
      {subValue && <div className="text-xs text-muted-foreground mt-0.5">{subValue}</div>}
    </div>
  );
}

function ScoreBadge({ score }: { score: number }) {
  const color = score > 0 ? "bg-emerald-500/15 text-emerald-500 border-emerald-500/30"
    : score < 0 ? "bg-red-500/15 text-red-500 border-red-500/30"
    : "bg-amber-500/15 text-amber-500 border-amber-500/30";
  const label = score > 0 ? `+${score}` : `${score}`;
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-bold font-mono border ${color}`}>
      {label}
    </span>
  );
}

function ProgressBar({ value, max, color }: { value: number; max: number; color: string }) {
  const pct = Math.min(100, Math.max(0, (value / max) * 100));
  return (
    <div className="w-full h-2 bg-muted/50 rounded-full overflow-hidden">
      <div className={`h-full rounded-full ${color}`} style={{ width: `${pct}%` }} />
    </div>
  );
}

// === Shared tooltip style ===
const tooltipStyle = { fontSize: 11, background: "hsl(var(--card))", border: "1px solid hsl(var(--border))", borderRadius: 8 };

// === Section Components ===

function Section1Status({ data }: { data: BTCAnalysis }) {
  const ts = new Date(data.timestamp);
  return (
    <SectionCard number={1} title="Analysezeitpunkt & Status">
      <div className="text-xs text-muted-foreground mb-3">
        {ts.toLocaleDateString("de-DE", { weekday: "long", year: "numeric", month: "long", day: "numeric" })},{" "}
        {ts.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" })} Uhr
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <MetricCard
          label="BTC Preis"
          value={`$${data.btcPrice.toLocaleString("en-US", { maximumFractionDigits: 0 })}`}
          subValue={`${data.btcChange24h >= 0 ? "+" : ""}${data.btcChange24h.toFixed(2)}% (24h)`}
          color={data.btcChange24h >= 0 ? "text-emerald-500" : "text-red-500"}
        />
        <MetricCard
          label="Marktkapitalisierung"
          value={formatLargeNumber(data.btcMarketCap)}
        />
        <MetricCard
          label="Fear & Greed"
          value={`${data.fearGreedIndex}`}
          subValue={data.fearGreedLabel}
          color={data.fearGreedIndex < 30 ? "text-red-500" : data.fearGreedIndex > 70 ? "text-emerald-500" : "text-amber-500"}
        />
        <MetricCard
          label="DXY Index"
          value={data.dxy.toFixed(2)}
          subValue={data.dxy < 100 ? "Schwach (bullish BTC)" : data.dxy > 105 ? "Stark (bearish BTC)" : "Neutral"}
          color={data.dxy < 100 ? "text-emerald-500" : data.dxy > 105 ? "text-red-500" : "text-amber-500"}
        />
      </div>
    </SectionCard>
  );
}

function Section2Halving({ data }: { data: BTCAnalysis }) {
  const cycleLength = 48;
  const progress = Math.min(data.monthsSinceHalving / cycleLength * 100, 100);

  return (
    <SectionCard number={2} title="Halving-Zyklus">
      <div className="space-y-4">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <MetricCard label="Letztes Halving" value="20.04.2024" subValue="Block 840,000" />
          <MetricCard label="Monate seit Halving" value={`${data.monthsSinceHalving}M`} />
          <MetricCard label="Nächstes Halving" value={data.nextHalvingEstimate} subValue="Block 1,050,000" />
          <MetricCard label="Zyklusphase" value={data.cyclePhase} />
        </div>

        <div className="bg-muted/20 rounded-lg p-3 border border-border">
          <div className="text-xs font-medium text-muted-foreground mb-2">Zyklus-Fortschritt</div>
          <div className="relative w-full h-4 bg-muted/50 rounded-full overflow-hidden">
            <div
              className="h-full rounded-full bg-gradient-to-r from-emerald-500 via-amber-500 to-red-500"
              style={{ width: `${progress}%` }}
            />
          </div>
          <div className="flex justify-between text-[10px] text-muted-foreground mt-1">
            <span>Halving</span>
            <span>12M</span>
            <span>24M</span>
            <span>36M</span>
            <span>48M</span>
          </div>
        </div>
      </div>
    </SectionCard>
  );
}

function Section3Indicators({ data }: { data: BTCAnalysis }) {
  return (
    <SectionCard number={4} title="Indikatoren-Scoring">
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead>
            <tr className="border-b border-border">
              <th className="text-left py-2 px-2 font-medium text-muted-foreground">Indikator</th>
              <th className="text-left py-2 px-2 font-medium text-muted-foreground">Wert</th>
              <th className="text-center py-2 px-2 font-medium text-muted-foreground">Score</th>
              <th className="text-center py-2 px-2 font-medium text-muted-foreground">Gewicht</th>
              <th className="text-center py-2 px-2 font-medium text-muted-foreground">Gewichtet</th>
              <th className="text-left py-2 px-2 font-medium text-muted-foreground">Quelle</th>
            </tr>
          </thead>
          <tbody>
            {data.indicators.map((ind, i) => (
              <tr key={i} className="border-b border-border/50">
                <td className="py-2 px-2 font-medium">{ind.name}</td>
                <td className="py-2 px-2 font-mono tabular-nums text-muted-foreground">{ind.value}</td>
                <td className="py-2 px-2 text-center">
                  {ind.available === false
                    ? <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-bold font-mono border border-border text-muted-foreground">n/a</span>
                    : <ScoreBadge score={ind.score} />}
                </td>
                <td className="py-2 px-2 text-center font-mono tabular-nums">{+(ind.weight * 100).toFixed(2)}%</td>
                <td className="py-2 px-2 text-center font-mono tabular-nums font-bold">{ind.weighted.toFixed(3)}</td>
                <td className="py-2 px-2 text-muted-foreground">{ind.source}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-border">
              <td className="py-2 px-2 font-bold" colSpan={4}>GIS (Gesamt-Indikator-Score)</td>
              <td className="py-2 px-2 text-center font-mono tabular-nums font-bold text-primary text-sm">
                {data.gis.toFixed(4)}
              </td>
              <td></td>
            </tr>
          </tfoot>
        </table>
      </div>
      <RechenWeg
        title="GIS Rechenweg"
        steps={data.gisCalculation.split(" + ").map(s => s.trim())}
      />
      {data.liquidity && <LiquidityBlockTable block={data.liquidity} />}
    </SectionCard>
  );
}

/** Einzelwerte des Liquiditätsblocks: Wert, Score, Anteil, Stand je Komponente; n/a sichtbar statt 0. */
function LiquidityBlockTable({ block }: { block: BtcLiquidityBlock }) {
  return (
    <div className="mt-4 overflow-x-auto" data-testid="btc-liquidity-block">
      <div className="text-[10px] uppercase tracking-wider font-semibold text-muted-foreground mb-1.5">
        Liquiditätsblock{" "}
        {block.available && block.score != null
          ? `– Score ${block.score >= 0 ? "+" : ""}${block.score.toFixed(2)} × ${(block.weight * 100).toFixed(0)}% im GIS`
          : "– n/a, nicht im GIS"}
      </div>
      <table className="w-full text-xs">
        <thead>
          <tr className="border-b border-border">
            <th className="text-left py-1.5 px-2 font-medium text-muted-foreground">Komponente</th>
            <th className="text-left py-1.5 px-2 font-medium text-muted-foreground">Wert</th>
            <th className="text-center py-1.5 px-2 font-medium text-muted-foreground">Score</th>
            <th className="text-center py-1.5 px-2 font-medium text-muted-foreground">Anteil im Block</th>
            <th className="text-left py-1.5 px-2 font-medium text-muted-foreground">Stand</th>
          </tr>
        </thead>
        <tbody>
          {block.components.map(c => (
            <tr key={c.key} className="border-b border-border/50" title={c.note}>
              <td className="py-1.5 px-2 font-medium">{c.label}</td>
              <td className="py-1.5 px-2 font-mono tabular-nums text-muted-foreground">{c.available ? c.value : `n/a – ${c.note}`}</td>
              <td className="py-1.5 px-2 text-center">
                {c.available && c.score != null
                  ? <ScoreBadge score={c.score} />
                  : <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-bold font-mono border border-border text-muted-foreground">n/a</span>}
              </td>
              <td className="py-1.5 px-2 text-center font-mono tabular-nums">
                {c.available ? `${+(c.effectiveSubWeight * 100).toFixed(1)}%` : "–"}
                <span className="text-muted-foreground"> ({(c.subWeight * 100).toFixed(0)}%)</span>
              </td>
              <td className="py-1.5 px-2 font-mono tabular-nums text-muted-foreground">{c.asOf ?? "–"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {block.note && <div className="mt-1 text-[10px] text-amber-500">{block.note}</div>}
      <div className="mt-1 text-[10px] text-muted-foreground">
        Quelle FRED (frei): WALCL, BOGZ1FL313161110Q/BOGZ1FL313161275Q (Z.1, quartalsweise, ~5 Monate Verzug), DGS10. Fehlende Komponenten werden nicht als 0 gezählt, sondern ausgeblendet; die Anteile im Block werden auf die verfügbaren umgelegt.
      </div>
    </div>
  );
}

function Section4PowerLaw({ data }: { data: BTCAnalysis }) {
  const pl = data.powerLaw;
  const signalColor = pl.powerSignal > 0 ? "text-emerald-500" : pl.powerSignal < 0 ? "text-red-500" : "text-amber-500";

  const zones = [
    { name: "Support", value: pl.support, color: "#22c55e" },
    { name: "Fair Value", value: pl.fairValue, color: "#3b82f6" },
    { name: "BTC Preis", value: data.btcPrice, color: "#f59e0b" },
    { name: "Resistance", value: pl.resistance, color: "#ef4444" },
  ].sort((a, b) => a.value - b.value);

  return (
    <SectionCard number={5} title="Power-Law Bewertung">
      <div className="space-y-4">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <MetricCard label="Tage seit Genesis" value={pl.daysSinceGenesis.toLocaleString()} subValue="03.01.2009" />
          <MetricCard
            label="Fair Value"
            value={`$${pl.fairValue.toLocaleString("en-US", { maximumFractionDigits: 0 })}`}
          />
          <MetricCard
            label="Abweichung"
            value={`${pl.deviationPercent >= 0 ? "+" : ""}${pl.deviationPercent.toFixed(1)}%`}
            color={Math.abs(pl.deviationPercent) < 20 ? "text-amber-500" : pl.deviationPercent < 0 ? "text-emerald-500" : "text-red-500"}
          />
          <MetricCard label="Power Signal" value={pl.powerSignal.toFixed(1)} color={signalColor} />
        </div>

        <div className="bg-muted/20 rounded-lg p-4 border border-border space-y-3">
          <div className="text-xs font-medium text-muted-foreground">Power-Law Korridor</div>
          <div className="space-y-2">
            {zones.map((z) => {
              const maxVal = pl.resistance * 1.2;
              const pct = (z.value / maxVal) * 100;
              return (
                <div key={z.name} className="flex items-center gap-2">
                  <div className="w-24 text-[10px] font-medium text-right text-muted-foreground">{z.name}</div>
                  <div className="flex-1 relative h-5 bg-muted/30 rounded">
                    <div
                      className="absolute top-0 left-0 h-full rounded flex items-center justify-end pr-1"
                      style={{ width: `${Math.min(pct, 100)}%`, backgroundColor: z.color + "30" }}
                    >
                      <span className="text-[9px] font-mono font-bold" style={{ color: z.color }}>
                        ${z.value.toLocaleString("en-US", { maximumFractionDigits: 0 })}
                      </span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <MetricCard label="Support (0.4×FV)" value={`$${pl.support.toLocaleString("en-US", { maximumFractionDigits: 0 })}`} />
          <MetricCard label="Resistance (2.5×FV)" value={`$${pl.resistance.toLocaleString("en-US", { maximumFractionDigits: 0 })}`} />
        </div>
        <MetricCard
          label="Fair Value in 6 Monaten"
          value={`$${pl.fairValue6M.toLocaleString("en-US", { maximumFractionDigits: 0 })}`}
          subValue={`${(((pl.fairValue6M - data.btcPrice) / data.btcPrice) * 100) >= 0 ? "+" : ""}${(((pl.fairValue6M - data.btcPrice) / data.btcPrice) * 100).toFixed(1)}% vs. BTC-Kurs`}
        />

        <RechenWeg
          title="Power-Law Formel"
          steps={[
            `Tage = ${pl.daysSinceGenesis} (seit 03.01.2009)`,
            `FV = 1.0117e-17 × ${pl.daysSinceGenesis}^5.82 = $${pl.fairValue.toFixed(0)}`,
            `Support = FV × 0.4 = $${pl.support.toFixed(0)}`,
            `Resistance = FV × 2.5 = $${pl.resistance.toFixed(0)}`,
            `Abweichung = ($${data.btcPrice.toFixed(0)} - $${pl.fairValue.toFixed(0)}) / $${pl.fairValue.toFixed(0)} × 100 = ${pl.deviationPercent.toFixed(1)}%`,
          ]}
        />
      </div>
    </SectionCard>
  );
}

function Section5GWS({ data }: { data: BTCAnalysis }) {
  const g = data.gws;
  const gwsColor = g.value > 0.2 ? "text-emerald-500" : g.value < -0.2 ? "text-red-500" : "text-amber-500";

  const gwsComponents = [
    { name: "GIS×0.30", value: g.gis * 0.30, fill: "#3b82f6" },
    { name: "Power×0.50", value: g.powerSignal * 0.50, fill: "#8b5cf6" },
    { name: "Zyklus×0.20", value: g.cycleSignal * 0.20, fill: "#f59e0b" },
  ];

  return (
    <SectionCard number={6} title="GWS (Gesamt-Weighted-Score)">
      <div className="space-y-4">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <MetricCard label="GIS" value={g.gis.toFixed(4)} />
          <MetricCard label="Power Signal" value={g.powerSignal.toFixed(1)} />
          <MetricCard label="Zyklus Signal" value={g.cycleSignal.toFixed(1)} />
          <MetricCard label="GWS" value={g.value.toFixed(4)} color={gwsColor} />
        </div>

        <div className="bg-muted/20 rounded-lg p-3 border border-border">
          <div className="text-xs font-medium text-muted-foreground mb-2">GWS Komponenten</div>
          <ResponsiveContainer width="100%" height={120}>
            <BarChart data={gwsComponents} layout="vertical">
              <XAxis type="number" domain={[-0.6, 0.6]} tick={{ fontSize: 10 }} />
              <YAxis type="category" dataKey="name" tick={{ fontSize: 10 }} width={90} />
              <Tooltip contentStyle={tooltipStyle} formatter={(v: number) => v.toFixed(4)} />
              <ReferenceLine x={0} stroke="hsl(var(--border))" />
              <Bar dataKey="value" radius={[0, 4, 4, 0]}>
                {gwsComponents.map((c, i) => (
                  <Cell key={i} fill={c.fill} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <MetricCard label="Drift (μ)" value={g.mu.toFixed(4)} subValue="Tägliche Drift für Monte Carlo" />
          <div className="bg-muted/30 border border-border rounded-lg p-3">
            <div className="text-[10px] uppercase tracking-wider text-muted-foreground font-medium">Interpretation</div>
            <div className={`text-sm font-medium mt-1 ${gwsColor}`}>{g.interpretation}</div>
          </div>
        </div>

        <RechenWeg
          title="GWS Rechenweg"
          steps={[
            `GWS = GIS×0.30 + Power×0.50 + Zyklus×0.20`,
            `GWS = ${g.gis.toFixed(4)}×0.30 + ${g.powerSignal.toFixed(1)}×0.50 + ${g.cycleSignal.toFixed(1)}×0.20`,
            `GWS = ${(g.gis * 0.30).toFixed(4)} + ${(g.powerSignal * 0.50).toFixed(4)} + ${(g.cycleSignal * 0.20).toFixed(4)}`,
            `GWS = ${g.value.toFixed(4)}`,
            `μ-Mapping: GWS=${g.value.toFixed(4)} → μ=${g.mu.toFixed(4)}`,
          ]}
        />
      </div>
    </SectionCard>
  );
}

function Section6MonteCarlo({ data }: { data: BTCAnalysis }) {
  const mc = data.monteCarlo;
  const fmt = (n: number) => `$${n.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
  const pct = (val: number) => {
    const p = ((val - data.btcPrice) / data.btcPrice) * 100;
    return p >= 0 ? `+${p.toFixed(1)}%` : `${p.toFixed(1)}%`;
  };

  // === Editable params — ANNUALIZED (gbmMonteCarlo expects annual mu/sigma) ===
  // Convert daily -> annual: muAnn = muDaily * 252, sigmaAnn = sigmaDaily * sqrt(252)
  const TRADING_DAYS = 252;
  const muAnnDefault    = Math.round(mc.mu * TRADING_DAYS * 10000) / 10000;
  const sigmaAnnDefault = Math.round(mc.sigmaAdj * Math.sqrt(TRADING_DAYS) * 10000) / 10000;
  const hv = data.historicalVol;
  const [mu, setMu] = useState(muAnnDefault);
  const [sigma, setSigma] = useState(sigmaAnnDefault);
  const [horizonDays, setHorizonDays] = useState(90);
  const [horizonInput, setHorizonInput] = useState('90'); // string for free text editing
  const [iterations, setIterations] = useState(50000);
  const [iterationsInput, setIterationsInput] = useState('50000'); // string for free text editing
  const [showParams, setShowParams] = useState(false);
  const [result, setResult] = useState<GBMMonteCarloResult | null>(null);
  const [isRunning, setIsRunning] = useState(false);

  // Run simulation with current params
  const runSim = () => {
    setIsRunning(true);
    setTimeout(() => {
      const r = gbmMonteCarlo(
        { currentPrice: data.btcPrice, mu, sigma, iterations, tradingDays: horizonDays },
        0
      );
      setResult(r);
      setIsRunning(false);
    }, 20);
  };

  // Active result: custom simulation or server-precomputed
  const active = result ?? (horizonDays <= 95 ? mc.threeMonth : mc.sixMonth);
  const serverActive = horizonDays <= 95 ? mc.threeMonth : mc.sixMonth;
  const isCustom = result !== null;

  // Map GBMMonteCarloResult fields to BTCMonteCarloHorizon-compatible display
  const mean    = isCustom ? (result!.mean)  : (serverActive as any).mean ?? data.btcPrice * 1.05;
  const p10val  = isCustom ? result!.p10     : (serverActive as any).p10 ?? (serverActive as any).p10BearishTarget;
  const p50val  = isCustom ? result!.p50     : (serverActive as any).p50 ?? (serverActive as any).p50MedianTarget;
  const p90val  = isCustom ? result!.p90     : (serverActive as any).p90 ?? (serverActive as any).p90BullishTarget;
  const p5val   = isCustom ? result!.p5      : (serverActive as any).p5  ?? p10val * 0.9;
  const p25val  = isCustom ? result!.p25     : (serverActive as any).p25 ?? p50val * 0.85;
  const p75val  = isCustom ? result!.p75     : (serverActive as any).p75 ?? p90val * 0.85;
  const p95val  = isCustom ? result!.p95     : (serverActive as any).p95 ?? p90val * 1.15;
  const probBelow   = isCustom ? result!.downsideProb * 100   : (serverActive as any).probBelow ?? 50;
  const probBelow10 = isCustom ? result!.downsideProb10 * 100 : (serverActive as any).probBelow10 ?? 35;
  const probBelow20 = isCustom ? result!.downsideProb20 * 100 : (serverActive as any).probBelow20 ?? 20;

  const horizonLabel = horizonDays <= 30 ? `1 Monat (T=${horizonDays})`
    : horizonDays <= 95 ? `3 Monate (T=${horizonDays})`
    : horizonDays <= 185 ? `6 Monate (T=${horizonDays})`
    : horizonDays <= 370 ? `1 Jahr (T=${horizonDays})`
    : `${Math.round(horizonDays / 365 * 10) / 10} Jahre (T=${horizonDays})`;

  return (
    <SectionCard number={7} title="Monte Carlo Simulation">
      <div className="space-y-4">
        {/* Historical Volatility Panel */}
        {hv && (hv.vol30d > 0 || hv.vol90d > 0) && (
          <div className="bg-muted/20 rounded-lg p-3 border border-border">
            <div className="text-[10px] uppercase tracking-wider font-semibold text-muted-foreground mb-2">
              Historische Volatilität (aus echten Preisrenditen)
            </div>
            <div className="grid grid-cols-3 gap-2">
              {[
                { label: "30d σ tägl.", daily: hv.vol30d, ann: hv.volAnn30d },
                { label: "90d σ tägl.", daily: hv.vol90d, ann: hv.volAnn90d },
                { label: "365d σ tägl.", daily: hv.vol365d, ann: hv.volAnn365d },
              ].map(({ label, daily, ann }) => (
                <div key={label} className="bg-muted/30 rounded p-2 text-center">
                  <div className="text-[9px] text-muted-foreground">{label}</div>
                  <div className="text-sm font-bold font-mono tabular-nums mt-0.5 text-amber-400">
                    {daily > 0 ? `${(daily * 100).toFixed(2)}%` : "–"}
                  </div>
                  <div className="text-[9px] text-muted-foreground">
                    {ann > 0 ? `ann. ${(ann * 100).toFixed(1)}%` : ""}
                  </div>
                </div>
              ))}
            </div>
            <div className="text-[9px] text-muted-foreground mt-1.5">
              Monte Carlo σ = {(mc.sigma * 100).toFixed(2)}% tägl. (90d Hist.Vol) — annualisiert: {sigmaAnnDefault.toFixed(4)}
            </div>
          </div>
        )}

        {/* Formula */}
        <div className="bg-muted/20 rounded-lg p-2 border border-border text-center">
          <span className="text-[10px] font-mono text-muted-foreground">
            S(T) = S₀ × exp((μ − σ²/2) × T + σ × √T × Z) &nbsp;|&nbsp; Z ~ N(0,1) &nbsp;|&nbsp; {iterations.toLocaleString()} Iter. &nbsp;|&nbsp; T={horizonDays}d ({horizonLabel})
          </span>
        </div>

        {/* Parameter toggle */}
        <div className="flex justify-end">
          <button
            onClick={() => setShowParams(!showParams)}
            className={`text-[10px] px-3 py-1.5 rounded border transition-colors flex items-center gap-1.5 ${
              showParams ? "border-primary/50 text-primary bg-primary/10" : "border-border text-muted-foreground hover:bg-muted/50"
            }`}
          >
            ⚙ Parameter {showParams ? "ausblenden" : "anpassen"}
          </button>
        </div>

        {/* Editable param panel */}
        {showParams && (
          <div className="bg-muted/20 rounded-lg border border-primary/20 p-4 space-y-4">
            <div className="text-[10px] uppercase tracking-wider font-semibold text-primary mb-2">Drift & Volatilität</div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="text-[10px] text-muted-foreground uppercase tracking-wide block mb-1">μ (Drift p.a.)</label>
                <input
                  type="number" step="0.001" min="-0.5" max="2.0"
                  value={mu}
                  onChange={e => setMu(parseFloat(e.target.value) || 0)}
                  className="w-full bg-muted border border-border rounded px-2 py-1.5 text-sm font-mono focus:outline-none focus:ring-1 focus:ring-primary/50"
                />
                <div className="text-[9px] text-muted-foreground mt-0.5">Server: {muAnnDefault.toFixed(4)} p.a. (tgl. {mc.mu.toFixed(4)} × 252)</div>
              </div>
              <div>
                <label className="text-[10px] text-muted-foreground uppercase tracking-wide block mb-1">σ (Volatilität p.a.)</label>
                <input
                  type="number" step="0.005" min="0.01" max="2.0"
                  value={sigma}
                  onChange={e => setSigma(Math.max(0.001, parseFloat(e.target.value) || mc.sigmaAdj))}
                  className="w-full bg-muted border border-border rounded px-2 py-1.5 text-sm font-mono focus:outline-none focus:ring-1 focus:ring-primary/50"
                />
                <div className="text-[9px] text-muted-foreground mt-0.5">Server: {sigmaAnnDefault.toFixed(4)} p.a. (tgl. {mc.sigmaAdj.toFixed(4)} × √252)</div>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="text-[10px] text-muted-foreground uppercase tracking-wide block mb-1">Horizont (Tage)</label>
                <input
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  value={horizonInput}
                  onChange={e => {
                    // Only allow digits — update display string immediately
                    const raw = e.target.value.replace(/[^0-9]/g, '');
                    setHorizonInput(raw);
                  }}
                  onBlur={() => {
                    // Commit to actual value only when leaving field
                    const v = parseInt(horizonInput, 10);
                    const valid = !isNaN(v) && v >= 1 && v <= 3650 ? v : horizonDays;
                    setHorizonDays(valid);
                    setHorizonInput(String(valid));
                  }}
                  onKeyDown={e => {
                    if (e.key === 'Enter') {
                      const v = parseInt(horizonInput, 10);
                      const valid = !isNaN(v) && v >= 1 && v <= 3650 ? v : horizonDays;
                      setHorizonDays(valid);
                      setHorizonInput(String(valid));
                      (e.target as HTMLInputElement).blur();
                    }
                  }}
                  className="w-full bg-muted border border-border rounded px-2 py-1.5 text-sm font-mono focus:outline-none focus:ring-1 focus:ring-primary/50"
                  placeholder="z.B. 252"
                />
                <div className="text-[9px] text-muted-foreground mt-0.5">Tage eingeben (1–3650): 90=3M · 180=6M · 252=1J · 504=2J · 1260=5J</div>
              </div>
              <div>
                <label className="text-[10px] text-muted-foreground uppercase tracking-wide block mb-1">Iterationen</label>
                <input
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  value={iterationsInput}
                  onChange={e => {
                    const raw = e.target.value.replace(/[^0-9]/g, '');
                    setIterationsInput(raw);
                  }}
                  onBlur={() => {
                    const v = parseInt(iterationsInput, 10);
                    const valid = !isNaN(v) && v >= 100 && v <= 200000 ? v : iterations;
                    setIterations(valid);
                    setIterationsInput(String(valid));
                  }}
                  onKeyDown={e => {
                    if (e.key === 'Enter') {
                      const v = parseInt(iterationsInput, 10);
                      const valid = !isNaN(v) && v >= 100 && v <= 200000 ? v : iterations;
                      setIterations(valid);
                      setIterationsInput(String(valid));
                      (e.target as HTMLInputElement).blur();
                    }
                  }}
                  className="w-full bg-muted border border-border rounded px-2 py-1.5 text-sm font-mono focus:outline-none focus:ring-1 focus:ring-primary/50"
                  placeholder="z.B. 50000"
                />
              </div>
            </div>
            <div className="flex items-center gap-3">
              <button
                onClick={runSim}
                disabled={isRunning}
                className="flex-1 bg-primary text-primary-foreground rounded px-4 py-2 text-sm font-medium hover:bg-primary/90 disabled:opacity-50 flex items-center justify-center gap-2"
              >
                {isRunning ? "⏳ Simuliert..." : "▶ Simulation starten"}
              </button>
              <button
                onClick={() => { setMu(muAnnDefault); setSigma(sigmaAnnDefault); setHorizonDays(90); setHorizonInput('90'); setIterations(50000); setIterationsInput('50000'); setResult(null); }}
                className="text-[10px] text-muted-foreground hover:text-foreground border border-border rounded px-3 py-2"
              >
                ↺ Reset
              </button>
            </div>
            {isCustom && (
              <div className="text-[10px] text-amber-400 bg-amber-500/10 border border-amber-500/20 rounded px-2.5 py-1.5">
                ⚠ Benutzerdefinierte Simulation aktiv — μ={mu.toFixed(4)}, σ={sigma.toFixed(4)}, T={horizonDays}d, N={iterations.toLocaleString()}
              </div>
            )}
          </div>
        )}

        {/* Summary metrics */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
          <MetricCard label="Startkurs (S₀)" value={fmt(data.btcPrice)} />
          <MetricCard label="μ (p.a.)" value={mu.toFixed(4)} />
          <MetricCard label="σ (p.a.)" value={sigma.toFixed(4)} subValue={isCustom ? "Benutzerdefiniert" : "annualisiert"} />
          <MetricCard label="Iterationen" value={iterations.toLocaleString()} />
          <MetricCard label="Horizont" value={`${horizonDays}d`} subValue={horizonLabel} />
        </div>

        {/* Downside probabilities */}
        <div className="bg-muted/20 rounded-lg p-3 border border-border space-y-2.5">
          <div className="text-[10px] uppercase tracking-wider font-semibold text-muted-foreground">
            Downside-Wahrscheinlichkeit ({horizonLabel})
          </div>
          <div className="grid grid-cols-3 gap-2">
            {[
              { label: "P(Verlust) S(T) < S(0)", val: probBelow },
              { label: "P(≥10% Verlust)", val: probBelow10 },
              { label: "P(≥20% Verlust)", val: probBelow20 },
            ].map(({ label, val }) => (
              <div key={label} className="bg-muted/30 border border-border rounded-lg p-2.5 text-center">
                <div className="text-[9px] text-muted-foreground">{label}</div>
                <div className="text-lg font-bold font-mono tabular-nums mt-0.5 text-red-500">{val.toFixed(1)}%</div>
              </div>
            ))}
          </div>
          <div className="flex items-center gap-2 mt-2">
            <span className="text-[10px] text-red-400">Downside</span>
            <div className="flex-1 h-2.5 rounded-full overflow-hidden flex bg-muted/30">
              <div className="h-full bg-red-500/70 rounded-l-full transition-all" style={{ width: `${Math.min(probBelow, 100)}%` }} />
              <div className="h-full bg-emerald-500/70 rounded-r-full flex-1" />
            </div>
            <span className="text-[10px] text-emerald-400">Upside</span>
          </div>
          <div className="flex justify-between text-[9px] text-muted-foreground">
            <span>{probBelow.toFixed(1)}% Verlust</span>
            <span>{(100 - probBelow).toFixed(1)}% Gewinn</span>
          </div>
        </div>

        {/* Percentile results */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {[
            { label: "MEAN (Erwartungswert)", val: mean, color: "text-purple-400" },
            { label: "P10 (Bearish)",         val: p10val, color: "text-red-400" },
            { label: "P50 (Median)",          val: p50val, color: "text-blue-400" },
            { label: "P90 (Bullish)",         val: p90val, color: "text-emerald-400" },
          ].map(({ label, val, color }) => val != null ? (
            <div key={label} className="bg-muted/20 border border-border rounded-lg p-3 text-center">
              <div className="text-[9px] uppercase tracking-wide text-muted-foreground">{label}</div>
              <div className={`text-xl font-bold font-mono tabular-nums mt-1 ${color}`}>{fmt(val)}</div>
              <div className="text-[10px] text-muted-foreground mt-0.5">{pct(val)}</div>
            </div>
          ) : null)}
        </div>

        {/* Extended percentiles */}
        <div className="bg-muted/20 rounded-lg p-3 border border-border">
          <div className="text-[10px] uppercase tracking-wider font-semibold text-muted-foreground mb-2">
            Erweiterte Perzentile ({horizonLabel})
          </div>
          <div className="grid grid-cols-4 sm:grid-cols-7 gap-1.5">
            {[
              { label: "P5",  val: p5val,  color: "text-red-500" },
              { label: "P10", val: p10val, color: "text-red-400" },
              { label: "P25", val: p25val, color: "text-orange-400" },
              { label: "P50", val: p50val, color: "text-blue-400" },
              { label: "P75", val: p75val, color: "text-teal-400" },
              { label: "P90", val: p90val, color: "text-emerald-400" },
              { label: "P95", val: p95val, color: "text-emerald-300" },
            ].map(({ label, val, color }) => val != null ? (
              <div key={label} className="bg-muted/30 rounded p-2 text-center">
                <div className="text-[9px] text-muted-foreground">{label}</div>
                <div className={`text-sm font-bold font-mono tabular-nums mt-0.5 ${color}`}>{fmt(val)}</div>
                <div className="text-[9px] text-muted-foreground">{pct(val)}</div>
              </div>
            ) : null)}
          </div>
        </div>
      </div>
    </SectionCard>
  );
}

function Section7Categories({ data }: { data: BTCAnalysis }) {
  const catColors: Record<string, string> = {
    A: "#22c55e", B: "#84cc16", C: "#f59e0b", D: "#f97316", E: "#ef4444",
  };

  return (
    <SectionCard number={8} title="Wahrscheinlichkeits-Kategorien (3M)">
      <div className="space-y-4">
        <div className="space-y-2">
          {data.categories.map((cat) => (
            <div key={cat.label} className="flex items-center gap-3">
              <div
                className="w-8 h-8 rounded-md flex items-center justify-center text-sm font-bold text-white flex-shrink-0"
                style={{ backgroundColor: catColors[cat.label] }}
              >
                {cat.label}
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between mb-1">
                  <span className="text-xs text-muted-foreground truncate pr-2">{cat.range}</span>
                  <span className="text-xs font-bold font-mono tabular-nums">{cat.probability.toFixed(1)}%</span>
                </div>
                <div className="w-full h-2 bg-muted/50 rounded-full overflow-hidden">
                  <div
                    className="h-full rounded-full"
                    style={{ width: `${Math.min(cat.probability / 50 * 100, 100)}%`, backgroundColor: catColors[cat.label] }}
                  />
                </div>
              </div>
            </div>
          ))}
        </div>

        <div className="bg-muted/20 rounded-lg p-3 border border-border">
          <ResponsiveContainer width="100%" height={260}>
            <PieChart margin={{ top: 20, right: 20, bottom: 20, left: 20 }}>
              <Pie
                data={data.categories.map(c => ({ name: c.label, value: c.probability }))}
                cx="50%"
                cy="50%"
                innerRadius={50}
                outerRadius={80}
                paddingAngle={2}
                dataKey="value"
                label={({ name, value, cx: cxPx, cy: cyPx, midAngle, outerRadius: or }) => {
                  const RADIAN = Math.PI / 180;
                  const radius = (or as number) + 22;
                  const x = (cxPx as number) + radius * Math.cos(-midAngle * RADIAN);
                  const y = (cyPx as number) + radius * Math.sin(-midAngle * RADIAN);
                  return (
                    <text x={x} y={y} fill={catColors[name] || "#999"} textAnchor={x > (cxPx as number) ? "start" : "end"} dominantBaseline="central" fontSize={12} fontWeight={600}>
                      {name}: {value.toFixed(1)}%
                    </text>
                  );
                }}
                labelLine={false}
              >
                {data.categories.map((c, i) => (
                  <Cell key={i} fill={catColors[c.label]} />
                ))}
              </Pie>
              <Tooltip contentStyle={tooltipStyle} formatter={(v: number) => `${v.toFixed(1)}%`} />
            </PieChart>
          </ResponsiveContainer>
        </div>

        <div className="text-xs text-muted-foreground">
          Summe: {data.categories.reduce((s, c) => s + c.probability, 0).toFixed(1)}%
          {data.monthsSinceHalving > 18 && (
            <span className="ml-2 text-amber-500">(Late-Cycle-Adjustment angewendet: E×0.78)</span>
          )}
        </div>
      </div>
    </SectionCard>
  );
}

function Section8CycleAssessment({ data }: { data: BTCAnalysis }) {
  return (
    <SectionCard number={9} title="Zyklus-Einschätzung">
      <div className="space-y-3">
        <div className="bg-muted/20 rounded-lg p-3 border border-border">
          <div className="flex items-center gap-2 mb-2">
            <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-blue-500/15 text-blue-500 border border-blue-500/30">Block A</span>
            <span className="text-xs font-medium text-foreground">Zyklus-Position</span>
          </div>
          <p className="text-xs text-muted-foreground leading-relaxed">{data.cycleAssessment.position}</p>
        </div>

        <div className="bg-muted/20 rounded-lg p-3 border border-border">
          <div className="flex items-center gap-2 mb-2">
            <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-purple-500/15 text-purple-500 border border-purple-500/30">Block B</span>
            <span className="text-xs font-medium text-foreground">Einstiegspunkt-Bewertung</span>
          </div>
          <p className="text-xs text-muted-foreground leading-relaxed">{data.cycleAssessment.entryPoint}</p>
        </div>

        <div className="bg-muted/20 rounded-lg p-3 border border-border">
          <div className="flex items-center gap-2 mb-2">
            <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-500/15 text-amber-500 border border-amber-500/30">Block C</span>
            <span className="text-xs font-medium text-foreground">Nächstes Halving als Katalysator</span>
          </div>
          <p className="text-xs text-muted-foreground leading-relaxed">{data.cycleAssessment.halvingCatalyst}</p>
        </div>
      </div>
    </SectionCard>
  );
}

function Section9FinalEstimate({ data }: { data: BTCAnalysis }) {
  const outlookColor = data.finalEstimate.outlook === "Bullish" ? "text-emerald-500 bg-emerald-500/10 border-emerald-500/30"
    : data.finalEstimate.outlook === "Bearish" ? "text-red-500 bg-red-500/10 border-red-500/30"
    : "text-amber-500 bg-amber-500/10 border-amber-500/30";

  return (
    <SectionCard number={10} title="Finale Preis-Schätzung">
      <div className="space-y-4">
        <div className={`inline-flex items-center px-3 py-1.5 rounded-lg border text-sm font-bold ${outlookColor}`}>
          {data.finalEstimate.outlook}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="bg-muted/30 border border-border rounded-lg p-4">
            <div className="text-[10px] uppercase tracking-wider text-muted-foreground font-medium">3-Monats-Range</div>
            <div className="text-xl font-bold font-mono tabular-nums mt-1 text-primary">
              {data.finalEstimate.threeMonthRange}
            </div>
            <div className="text-xs text-muted-foreground mt-1">P10 – P90 (80% Konfidenz)</div>
          </div>
          <div className="bg-muted/30 border border-border rounded-lg p-4">
            <div className="text-[10px] uppercase tracking-wider text-muted-foreground font-medium">6-Monats-Range</div>
            <div className="text-xl font-bold font-mono tabular-nums mt-1 text-primary">
              {data.finalEstimate.sixMonthRange}
            </div>
            <div className="text-xs text-muted-foreground mt-1">P10 – P90 (80% Konfidenz)</div>
          </div>
        </div>

        <div className="bg-muted/20 rounded-lg p-3 border border-border">
          <div className="text-xs font-medium text-muted-foreground mb-1">Zusammenfassung</div>
          <p className="text-sm leading-relaxed text-foreground">{data.finalEstimate.summary}</p>
        </div>
      </div>
    </SectionCard>
  );
}

// === NEW Section 10: Technical Analysis Chart ===

// MA line configs — standard MAs
const MA_LINES = [
  { key: "ma200", label: "MA200 (SMA)", color: "#ef4444", defaultOn: true },
  { key: "ma100", label: "MA100 (SMA)", color: "#f97316", defaultOn: false },
  { key: "ma50", label: "MA50 (SMA)", color: "#eab308", defaultOn: true },
  { key: "ma20", label: "MA20 (SMA)", color: "#84cc16", defaultOn: false },
  { key: "ema26", label: "EMA26", color: "#06b6d4", defaultOn: false },
  { key: "ema12", label: "EMA12", color: "#8b5cf6", defaultOn: false },
  { key: "ema9", label: "EMA9", color: "#ec4899", defaultOn: false },
] as const;

// BTC-specific overlay configs
const BTC_OVERLAYS = [
  { key: "ma730", label: "2Y MA", color: "#10b981", defaultOn: false },
  { key: "ma730x5", label: "2Y MA ×5", color: "#10b981", defaultOn: false, dashed: true },
  { key: "ma111", label: "Pi 111d", color: "#f43f5e", defaultOn: false },
  { key: "ma350x2", label: "Pi 350d×2", color: "#f43f5e", defaultOn: false, dashed: true },
  { key: "ma350", label: "350d MA", color: "#fb923c", defaultOn: false },
  { key: "ma1400", label: "200W MA", color: "#a855f7", defaultOn: false },
] as const;

type MAKey = typeof MA_LINES[number]["key"];
type BTCOverlayKey = typeof BTC_OVERLAYS[number]["key"];
type TimeRange = BtcTaRange;

// StatusPill: ausgelagert nach TaStatusPill (Markup unveraendert), Gold nutzt dieselbe Karte.
const StatusPill = TaStatusPill;

/** QE/QT bleibt in qeQtBands.tsx. Wenn die Phasen dazu kommen, nur hier auf die Hälfte dimmen. */
function dimQeBands(nodes: ReturnType<typeof qeQtBandNodes>, dim: boolean) {
  if (!dim || !nodes) return nodes;
  return nodes.map(node => {
    const opacity = (node.props as { fillOpacity?: unknown }).fillOpacity;
    if (typeof opacity !== "number") return node;
    return cloneElement(node, { fillOpacity: opacity * 0.5 });
  });
}

/**
 * timeRange/onTimeRangeChange sind OPTIONAL (additiv): werden sie vom Parent
 * (BTCDashboard) übergeben, teilt sich Section 10 den Timeframe-State mit
 * Section 13 (Miner-Zone) — andernfalls fällt die Komponente auf ihren
 * bisherigen internen State zurück (kein Breaking Change).
 */
function Section10TechnicalChart({ data, timeRange: timeRangeProp, onTimeRangeChange }: {
  data: BTCAnalysis; timeRange?: TimeRange; onTimeRangeChange?: (r: TimeRange) => void;
}) {
  const narrow = useIsNarrow();
  const [visibleMAs, setVisibleMAs] = useState<Set<MAKey>>(() => {
    const initial = new Set<MAKey>();
    MA_LINES.forEach(ma => { if (ma.defaultOn) initial.add(ma.key); });
    return initial;
  });
  const [visibleOverlays, setVisibleOverlays] = useState<Set<BTCOverlayKey>>(() => {
    const initial = new Set<BTCOverlayKey>();
    BTC_OVERLAYS.forEach(o => { if (o.defaultOn) initial.add(o.key); });
    return initial;
  });
  const [showSignals, setShowSignals] = useState(true);
  const [showVolume, setShowVolume] = useState(true);
  const [showCrowding, setShowCrowding] = useState(false);
  const positioningQuery = useBtcPositioning(showCrowding);
  // Analog zum Gold-Chart standardmaessig sichtbar, aber separat abschaltbar.
  const [showReal10y, setShowReal10y] = useState(true);
  const [showM2Yoy, setShowM2Yoy] = useState(true);
  // Absolute M2-Linien werden wegen der bereits aktiven Makro-Overlays nur
  // manuell aktiviert; beide Toggles bleiben bewusst voneinander unabhaengig.
  const [showM2Absolute, setShowM2Absolute] = useState(false);
  const [showM2AbsoluteLagged, setShowM2AbsoluteLagged] = useState(false);
  // Fed-Bilanz (WALCL) aus dem Liquiditätsblock — wie die absoluten M2-Linien nur manuell an.
  const [showWalcl, setShowWalcl] = useState(false);
  const [showQeQt, setShowQeQt] = useState(false);
  // Philip 09.12.2026: Log-Skala hängt am Chip. An = logarithmisch und Boxen, aus = linear wie bisher.
  // Kein eigener Log-Chip, keine Persistenz.
  const [showMarketPhases, setShowMarketPhases] = useState(false);
  const plotRef = useRef<HTMLDivElement>(null);
  const [plotWidthPx, setPlotWidthPx] = useState(0);
  const [internalTimeRange, setInternalTimeRange] = useState<TimeRange>("1Y");
  const timeRange = timeRangeProp ?? internalTimeRange;
  const setTimeRange = onTimeRangeChange ?? setInternalTimeRange;

  // Measurement tool state
  const [isMeasuring, setIsMeasuring] = useState(false);
  const [measureStart, setMeasureStart] = useState<{ date: string; price: number } | null>(null);
  const [measureEnd, setMeasureEnd] = useState<{ date: string; price: number } | null>(null);

  const fullChart = data.technicalChartFull || data.technicalChart || [];

  // ── Kapitulationszonen-Overlay (additiv): teilt sich den Miner-Daten-Fetch
  // mit Section 13 ueber useMinerData (server/btc-miner.ts, mempool.space).
  const { minerData: capMinerData } = useMinerData(data);
  const breakevenNowForChart = capMinerData
    ? calcBreakevenPrice({ hashrateEHs: capMinerData.currentHashrateEH, assumptions: DEFAULT_FLEET })
    : null;
  const capitulationInputsFull: CapitulationInput[] = useMemo(() => {
    if (!capMinerData || fullChart.length === 0) return [];
    const puellByDate = new Map<string, number>();
    for (const p of capMinerData.puellHistory ?? []) puellByDate.set(p.date, p.value);
    // Pro-Tag-Breakeven auf MA30-Hashrate-Basis — identische Formel wie
    // buildMinerZoneSeries in minerMetrics.ts, damit Section 10 und Section 13
    // dieselbe Breakeven-Linie zeigen (keine zweite, abweichende Herleitung).
    const breakevenByDate = new Map<string, number>();
    const ma30ByDate = new Map<string, number | null>();
    const ma60ByDate = new Map<string, number | null>();
    capMinerData.dates.forEach((d, i) => {
      const ma30v = capMinerData.ma30[i] ?? null;
      const ma60v = capMinerData.ma60[i] ?? null;
      ma30ByDate.set(d, ma30v);
      ma60ByDate.set(d, ma60v);
      const hashrateForBreakeven = ma30v ?? capMinerData.hashrateHistory[i]?.hashrateEH ?? 0;
      // blockRewardBtc MUSS pro Datum historisch korrekt sein (siehe
      // minerMetrics.ts blockRewardForDate-Kommentar) — sonst wird der
      // historische Breakeven vor jedem Halving systematisch halbiert,
      // wodurch "Spot < Breakeven" fuer echte Kapitulationsphasen (z.B.
      // Jun/Jul 2022) nie zutrifft.
      breakevenByDate.set(d, calcBreakevenPrice({
        hashrateEHs: hashrateForBreakeven,
        assumptions: DEFAULT_FLEET,
        blockRewardBtc: blockRewardForDate(d),
      }));
    });
    return fullChart.map(pt => ({
      date: pt.date,
      spot: pt.price ?? null,
      breakeven: breakevenByDate.has(pt.date) ? breakevenByDate.get(pt.date)! : (breakevenNowForChart ?? 0),
      puell: puellByDate.has(pt.date) ? puellByDate.get(pt.date)! : null,
      ma30: ma30ByDate.has(pt.date) ? ma30ByDate.get(pt.date)! : null,
      ma60: ma60ByDate.has(pt.date) ? ma60ByDate.get(pt.date)! : null,
    }));
  }, [capMinerData, fullChart, breakevenNowForChart]);
  const capitulationSegmentsFull = useMemo(
    () => buildCapitulationSegments(calcCapitulationZones(capitulationInputsFull)),
    [capitulationInputsFull]
  );
  const capitulationResolvedFull = useMemo(
    () => isCapitulationResolved(capitulationInputsFull),
    [capitulationInputsFull]
  );

  // Kalenderfenster ab heute. Die SMA ist vorher auf der ganzen Historie gerechnet, der Vorlauf bleibt draußen.
  const taWindow = useMemo(() => sliceBtcTaWindow(fullChart, timeRange), [fullChart, timeRange]);
  const filteredData = taWindow.visible;

  // Anzeige verdichtet auf ~500 Punkte. Die Reihe darunter bleibt täglich;
  // das Fenster (10Y/Max) bestimmt den ersten und den letzten Punkt.
  const chartData = useMemo(() => {
    if (filteredData.length <= 500) return filteredData;
    const step = Math.ceil(filteredData.length / 500);
    const result = filteredData.filter((_, i) => i % step === 0);
    if (result[result.length - 1] !== filteredData[filteredData.length - 1]) {
      result.push(filteredData[filteredData.length - 1]);
    }
    return result;
  }, [filteredData]);

  // Koeffizienten aus den echten Monatswerten der Historie bis zum Fensterende,
  // nicht aus dem sichtbaren Fenster und nicht aus der auf 500 Punkte gedownsampleten Zeichenreihe.
  const m2Implied = useMemo(
    () => fitM2ImpliedBtc(fullChart, filteredData.length > 0 ? filteredData[filteredData.length - 1].date : null),
    [fullChart, filteredData],
  );

  const qePoints = useMemo(
    () => fullChart.map(p => ({ date: p.date, price: p.price, walcl: p.walcl ?? null })),
    [fullChart],
  );
  const qeDates = useMemo(() => chartData.map(d => d.date), [chartData]);
  const { view: qeQt, phases: qePhases } = useQeQtOverlay(qePoints, qeDates, data.walclOverlay?.points);
  const qeUnavailable = qeQtUnavailableText(qeQt.unavailableReason, "btc");
  const phasePoints = useMemo(
    () => fullChart.map(point => ({ date: point.date, price: point.price })),
    [fullChart],
  );
  const marketPhases = useMarketPhases(phasePoints, "crypto", qeDates);
  const phasesOn = showMarketPhases && marketPhases.status === "ready";
  const logScale = phasesOn;
  const phasePriceByDate = useMemo(() => {
    const prices = new Map<string, number>();
    for (const point of chartData) {
      if (point.price > 0) prices.set(point.date, point.price);
    }
    return prices;
  }, [chartData]);
  const phaseBoxes = useMemo(
    () => (phasesOn ? buildMarketPhaseBoxes(marketPhases.view, qeDates, phasePriceByDate) : []),
    [phasesOn, marketPhases.view, qeDates, phasePriceByDate],
  );

  const hasReal10y = useMemo(() => chartData.some(d => d.real10y != null), [chartData]);
  const hasM2Yoy = useMemo(() => chartData.some(d => d.m2Yoy != null), [chartData]);
  const hasM2Absolute = useMemo(() => chartData.some(d => d.m2Absolute != null), [chartData]);
  const hasM2AbsoluteLagged = useMemo(() => chartData.some(d => d.m2AbsoluteLagged != null), [chartData]);
  const hasWalcl = useMemo(() => chartData.some(d => d.walcl != null), [chartData]);

  // Exakt analog zur Gold-Domain: eigene Skala verhindert, dass die kleine
  // Prozentreihe die unveraenderte BTC-Preisachse oder MAs verzieht.
  const real10yDomain = useMemo(() => real10yDomainOf(chartData.map(d => d.real10y)), [chartData]);

  const m2YoyDomain = useMemo(() => {
    const vals = chartData.map(d => d.m2Yoy).filter((v): v is number => v != null);
    if (vals.length === 0) return [0, 10] as [number, number];
    const min = Math.min(...vals);
    const max = Math.max(...vals);
    const padding = Math.max((max - min) * 0.15, 0.2);
    return [+(min - padding).toFixed(1), +(max + padding).toFixed(1)] as [number, number];
  }, [chartData]);

  const m2AbsoluteDomain = useMemo(() => {
    const vals = chartData.map(d => d.m2Absolute).filter((v): v is number => v != null);
    if (vals.length === 0) return [15, 30] as [number, number];
    const min = Math.min(...vals);
    const max = Math.max(...vals);
    const padding = Math.max((max - min) * 0.15, 0.2);
    return [+(min - padding).toFixed(1), +(max + padding).toFixed(1)] as [number, number];
  }, [chartData]);

  const walclDomain = useMemo(() => {
    const vals = chartData.map(d => d.walcl).filter((v): v is number => v != null);
    if (vals.length === 0) return [0, 10] as [number, number];
    const min = Math.min(...vals);
    const max = Math.max(...vals);
    const padding = Math.max((max - min) * 0.15, 0.1);
    return [+(min - padding).toFixed(1), +(max + padding).toFixed(1)] as [number, number];
  }, [chartData]);

  // Kapitulationssegmente auf tatsaechlich im Chart gerenderte Datums-
  // Kategorien snappen. Recharts' <XAxis dataKey="date"> ist eine
  // category-Achse -- ReferenceArea x1/x2 muss exakt einem Wert aus
  // chartData[].date entsprechen, sonst wird die Flaeche gar nicht
  // gezeichnet (kein Fehler, einfach stiller No-Render). capitulation-
  // SegmentsFull wurde bisher aus fullChart (volle, ungefilterte Reihe)
  // berechnet, aber gegen chartData (auf max. 500 Punkte verdichtet)
  // gerendert -- die exakten Segment-Datumswerte existierten dort meist
  // nicht. Fix: jede Segmentgrenze auf den naechstgelegenen Datumswert
  // in chartData snappen, der tatsaechlich existiert.
  const capitulationSegmentsSnapped = useMemo(() => {
    if (chartData.length === 0 || capitulationSegmentsFull.length === 0) return [];
    const chartDates = chartData.map(d => d.date);
    const snapToChartDate = (target: string): string | null => {
      if (chartDates.includes(target)) return target;
      // Naechstgelegenes Datum finden (kleinste absolute Differenz in Tagen)
      let best: string | null = null;
      let bestDiff = Infinity;
      const targetMs = new Date(target).getTime();
      for (const d of chartDates) {
        const diff = Math.abs(new Date(d).getTime() - targetMs);
        if (diff < bestDiff) { bestDiff = diff; best = d; }
      }
      return best;
    };
    return capitulationSegmentsFull
      .map(seg => {
        const x1 = snapToChartDate(seg.x1);
        const x2 = snapToChartDate(seg.x2);
        if (!x1 || !x2) return null;
        return { ...seg, x1, x2 };
      })
      .filter((seg): seg is NonNullable<typeof seg> => seg !== null);
  }, [chartData, capitulationSegmentsFull]);

  // Merge RSI(14) + Volume into chartData
  const chartDataWithRSI = useMemo(() => {
    if (chartData.length === 0) return chartData;
    const prices = chartData.map(d => d.price);

    // Use server-computed RSI(14) if available; otherwise compute client-side
    const hasServerRSI = chartData.some(d => d.rsi14 != null);
    const clientRsiArr = hasServerRSI ? [] : calcRSI(prices);

    // Balkenhöhe aus dem USD-Betrag, logarithmisch. Die lineare Norm am
    // Maximum lässt die Jahre vor 2017 auf der Max-Skala verschwinden.
    const volNorms = normalizeBtcVolumeBars(chartData.map(d => d.volume ?? 0));

    return chartData.map((d, i) => ({
      ...d,
      rsi14: hasServerRSI ? (d.rsi14 ?? null) : (clientRsiArr[i] ?? null),
      _volNorm: volNorms[i] ?? 0,
      _volUp: i === 0 ? true : prices[i] >= prices[i - 1],
      m2ImpliedBtc: m2ImpliedPrice(m2Implied, d.m2AbsoluteLagged),
    }));
  }, [chartData, m2Implied]);

  const priceChartData = useMemo(() => {
    if (!logScale) return chartDataWithRSI;
    return chartDataWithRSI.map(row => {
      const next: typeof row = { ...row };
      if (!(next.price > 0)) return next;
      for (const ma of MA_LINES) {
        const value = next[ma.key];
        if (typeof value === "number" && !(value > 0)) next[ma.key] = null;
      }
      for (const overlay of BTC_OVERLAYS) {
        const value = next[overlay.key];
        if (typeof value === "number" && !(value > 0)) next[overlay.key] = null;
      }
      if (typeof next.m2ImpliedBtc === "number" && !(next.m2ImpliedBtc > 0)) next.m2ImpliedBtc = null;
      return next;
    });
  }, [logScale, chartDataWithRSI]);

  const logSpec = useMemo(() => {
    if (!logScale) return null;
    const values: number[] = [];
    for (const point of chartDataWithRSI) {
      if (point.price > 0) values.push(point.price);
      for (const ma of MA_LINES) {
        if (!visibleMAs.has(ma.key)) continue;
        const value = point[ma.key];
        if (typeof value === "number" && value > 0) values.push(value);
      }
      for (const overlay of BTC_OVERLAYS) {
        if (!visibleOverlays.has(overlay.key)) continue;
        const value = point[overlay.key];
        if (typeof value === "number" && value > 0) values.push(value);
      }
      if (showM2AbsoluteLagged && typeof point.m2ImpliedBtc === "number" && point.m2ImpliedBtc > 0) {
        values.push(point.m2ImpliedBtc);
      }
    }
    for (const box of phaseBoxes) {
      if (box.y1 > 0) values.push(box.y1);
      if (box.y2 > 0) values.push(box.y2);
    }
    if (capitulationResolvedFull && breakevenNowForChart != null && breakevenNowForChart > 0) {
      values.push(breakevenNowForChart, breakevenNowForChart * 1.2);
    }
    return logAxis(values, { narrow });
  }, [
    logScale,
    chartDataWithRSI,
    visibleMAs,
    visibleOverlays,
    showM2AbsoluteLagged,
    phaseBoxes,
    capitulationResolvedFull,
    breakevenNowForChart,
    narrow,
  ]);

  useEffect(() => {
    if (!phasesOn) return;
    const node = plotRef.current;
    if (!node) return;
    const measure = () => {
      const axis = 55 + (narrow ? 8 : 106);
      setPlotWidthPx(Math.max(0, node.clientWidth - axis));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [phasesOn, narrow]);

  // Filter signals within the displayed time range. Gezeichnet wird auf dem
  // nächsten Punkt der verdichteten Reihe, sonst fehlt die Linie, sobald der
  // genaue Tag ausgedünnt wurde.
  const visibleSignals = useMemo(() => {
    if (!showSignals || chartData.length === 0 || !data.technicalSignals) return [];
    const startDate = chartData[0].date;
    return data.technicalSignals.filter(s => s.date >= startDate);
  }, [data.technicalSignals, chartData, showSignals]);
  const plottedSignals = useMemo(
    () => snapBtcSignalsToChart(visibleSignals, chartData.map(point => point.date)),
    [visibleSignals, chartData],
  );

  const toggleMA = (key: MAKey) => {
    setVisibleMAs(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  };

  const toggleOverlay = (key: BTCOverlayKey) => {
    setVisibleOverlays(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  };

  const bc = data.bullConditions;
  const isBuySignal = bc.priceAboveMA200 && bc.ma50AboveMA200 && bc.macdAboveZero && bc.macdRising;

  // Y-axis domain — only consider visible/toggled lines with valid positive values
  const yDomain = useMemo(() => {
    let minVal = Infinity;
    let maxVal = -Infinity;
    for (const d of chartDataWithRSI) {
      if (d.price > 0) {
        if (d.price < minVal) minVal = d.price;
        if (d.price > maxVal) maxVal = d.price;
      }
      for (const ma of MA_LINES) {
        if (!visibleMAs.has(ma.key)) continue;
        const v = d[ma.key as keyof TechChartPoint] as number | null;
        if (v && v > 0) {
          if (v < minVal) minVal = v;
          if (v > maxVal) maxVal = v;
        }
      }
      for (const o of BTC_OVERLAYS) {
        if (!visibleOverlays.has(o.key)) continue;
        const v = d[o.key as keyof TechChartPoint] as number | null;
        if (v && v > 0) {
          if (v < minVal) minVal = v;
          if (v > maxVal) maxVal = v;
        }
      }
    }
    // Safeguard: never go below 0, ensure valid range.
    // Der implizite M2-Preis zieht die Achse nicht auf: er liegt auf derselben
    // Skala und wird am Rand abgeschnitten, wenn er außerhalb des Kurses liegt.
    if (!isFinite(minVal) || !isFinite(maxVal) || maxVal <= 0) {
      return [0, 100000] as [number, number];
    }
    const padding = (maxVal - minVal) * 0.05;
    return [Math.max(0, minVal - padding), maxVal + padding] as [number, number];
  }, [chartDataWithRSI, visibleMAs, visibleOverlays]);

  const m2ImpliedPlacement = useMemo(
    () => m2ImpliedAxisPlacement(chartDataWithRSI.map(d => d.m2ImpliedBtc), yDomain),
    [chartDataWithRSI, yDomain],
  );
  const m2ImpliedOffAxis = m2ImpliedAxisHint(m2ImpliedPlacement);

  // Format helpers
  const formatDate = (date: string) => {
    const parts = date.split("-");
    if (timeRange === "2Y" || timeRange === "3Y" || timeRange === "5Y" || timeRange === "10Y" || timeRange === "Max") {
      return `${parts[1]}/${parts[0].slice(2)}`;
    }
    return `${parts[1]}/${parts[2]}`;
  };

  const formatDateFull = (date: string) => {
    const d = new Date(date + "T00:00:00");
    return d.toLocaleDateString("de-DE", { day: "2-digit", month: "short", year: "numeric" });
  };

  const formatYAxis = (v: number) => {
    if (v >= 1000000) return `$${(v / 1000000).toFixed(1)}M`;
    if (v >= 1000) return `$${(v / 1000).toFixed(0)}k`;
    return `$${v.toFixed(0)}`;
  };

  // Golden Cross / Death Cross — scan last 2 years of full data
  // Also detect IMMINENT Death Cross (MA50 converging toward MA200 from above)
  const crossInfo = useMemo(() => {
    if (fullChart.length < 2) return null;

    // 1. Find most recent actual cross
    let lastCross: { type: "golden" | "death"; date: string } | null = null;
    const lookback = Math.min(730, fullChart.length - 1);
    for (let i = fullChart.length - 1; i >= fullChart.length - lookback; i--) {
      const cur = fullChart[i];
      const prev = fullChart[i - 1];
      if (cur.ma50 && cur.ma200 && prev.ma50 && prev.ma200) {
        if (cur.ma50 > cur.ma200 && prev.ma50 <= prev.ma200) {
          lastCross = { type: "golden", date: cur.date };
          break;
        }
        if (cur.ma50 < cur.ma200 && prev.ma50 >= prev.ma200) {
          lastCross = { type: "death", date: cur.date };
          break;
        }
      }
    }

    // 2. Detect imminent Death Cross: MA50 still above MA200 but converging + price below both
    const latest = fullChart[fullChart.length - 1];
    const prev30 = fullChart.length > 30 ? fullChart[fullChart.length - 31] : null;
    if (latest?.ma50 && latest?.ma200 && prev30?.ma50 && prev30?.ma200) {
      const gap = latest.ma50 - latest.ma200;
      const gapPrev = prev30.ma50 - prev30.ma200;
      const gapPct = (gap / latest.ma200) * 100;
      const isConverging = gap > 0 && gap < gapPrev; // MA50 still above but gap shrinking
      const priceBelowBoth = latest.price < latest.ma50 && latest.price < latest.ma200;

      if (isConverging && gapPct < 15 && priceBelowBoth) {
        return {
          type: "imminent_death" as const,
          date: lastCross?.date || "",
          lastCross,
          gapPct,
        };
      }
      // If price below MA200 and MA50 falling toward MA200 (even if gap still moderate)
      if (priceBelowBoth && isConverging && gapPct < 25) {
        return {
          type: "imminent_death" as const,
          date: lastCross?.date || "",
          lastCross,
          gapPct,
        };
      }
    }

    return lastCross ? { ...lastCross, lastCross, gapPct: undefined } : null;
  }, [fullChart]);

  // Mobile: höchstens eine volle rechte Achse. Weitere Makro-Serien behalten
  // ihre Skala (Achse versteckt) und sind über Farbe + Tooltip lesbar.
  type MacroAxisId = "real10y" | "m2yoy" | "m2absolute" | "walcl";
  const primaryMacroAxis: MacroAxisId | null = !narrow ? null
    : showReal10y && hasReal10y ? "real10y"
    : showM2Yoy && hasM2Yoy ? "m2yoy"
    : ((showM2Absolute && hasM2Absolute) || (showM2AbsoluteLagged && hasM2AbsoluteLagged)) ? "m2absolute"
    : showWalcl && hasWalcl ? "walcl"
    : null;
  const macroAxisFullWidth = (id: MacroAxisId) => (id === "m2absolute" || id === "walcl" ? 54 : 44);
  const macroAxisHidden = (id: MacroAxisId) => narrow && primaryMacroAxis !== id;
  const visibleRightWidth = primaryMacroAxis ? macroAxisFullWidth(primaryMacroAxis) : 0;
  const desktopRightAxes =
    (!narrow && showReal10y && hasReal10y ? 44 : 0) +
    (!narrow && showM2Yoy && hasM2Yoy ? 44 : 0) +
    (!narrow && ((showM2Absolute && hasM2Absolute) || (showM2AbsoluteLagged && hasM2AbsoluteLagged)) ? 54 : 0) +
    (!narrow && showWalcl && hasWalcl ? 54 : 0);
  const plotMinWidth = narrow
    ? taChartMinWidth(55, visibleRightWidth, 8)
    : taChartMinWidth(55, desktopRightAxes, 106);
  const hiddenMacroSeries: { key: string; label: string; color: string }[] = [];
  if (narrow) {
    if (showReal10y && hasReal10y && primaryMacroAxis !== "real10y") hiddenMacroSeries.push({ key: "real10y", label: REAL10Y_OVERLAY.label, color: REAL10Y_OVERLAY.color });
    if (showM2Yoy && hasM2Yoy && primaryMacroAxis !== "m2yoy") hiddenMacroSeries.push({ key: "m2yoy", label: "M2 YoY", color: "#a78bfa" });
    if (showM2Absolute && hasM2Absolute && primaryMacroAxis !== "m2absolute") hiddenMacroSeries.push({ key: "m2abs", label: "M2 Absolut", color: "#e2e8f0" });
    if (showM2AbsoluteLagged && hasM2AbsoluteLagged && primaryMacroAxis !== "m2absolute") hiddenMacroSeries.push({ key: "m2lag", label: "M2 Lag (10W)", color: "#fbbf24" });
    if (showWalcl && hasWalcl && primaryMacroAxis !== "walcl") hiddenMacroSeries.push({ key: "walcl", label: "Fed-Bilanz", color: "#34d399" });
  }
  const priceMargin = narrow
    ? { top: 5, right: 8, left: 0, bottom: 5 }
    : { top: 5, right: 106, left: 0, bottom: 5 };
  const xTick = axisTick(narrow, 9, "var(--muted-foreground)");
  const xInterval = xAxisIntervalProps(narrow, Math.floor(chartData.length / 8));

  if (fullChart.length === 0) {
    return (
      <SectionCard number={11} title="Technische Analyse">
        <div className="text-xs text-muted-foreground text-center py-8">Keine Chart-Daten verfügbar</div>
      </SectionCard>
    );
  }

  return (
    <SectionCard number={11} title="Technische Analyse">
      {/* Status bar — 4 pills */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-4">
        <StatusPill
          label="Kurs > MA200"
          value={bc.priceAboveMA200}
          detail={data.currentMA200 ? `MA200: $${data.currentMA200.toLocaleString("en-US", { maximumFractionDigits: 0 })}` : ""}
        />
        <StatusPill
          label="MA50 > MA200"
          value={bc.ma50AboveMA200}
          detail={data.currentMA50 ? `MA50: $${data.currentMA50.toLocaleString("en-US", { maximumFractionDigits: 0 })}` : ""}
        />
        <StatusPill
          label="MACD > 0"
          value={bc.macdAboveZero}
          detail={data.currentMACD !== null ? `MACD: ${data.currentMACD.toFixed(2)}` : ""}
        />
        <StatusPill
          label="MACD steigend"
          value={bc.macdRising}
          detail={data.currentSignal !== null ? `Signal: ${data.currentSignal.toFixed(2)}` : ""}
        />
      </div>

      {/* Buy/Sell verdict */}
      <div className={`rounded-lg p-3 mb-4 border ${isBuySignal
        ? "bg-green-500/10 border-green-500/30"
        : "bg-amber-500/10 border-amber-500/30"
      }`}>
        <div className="flex items-center gap-2">
          {isBuySignal ? (
            <CheckCircle2 className="w-4 h-4 text-green-500" />
          ) : (
            <AlertTriangle className="w-4 h-4 text-amber-500" />
          )}
          <span className="text-xs font-semibold">
            {isBuySignal
              ? "BUY-Bedingungen erfüllt: Kurs > MA200 AND MA50 > MA200 AND MACD > 0 + steigend"
              : "KEIN Kaufsignal – nicht alle Bedingungen erfüllt"}
          </span>
        </div>
        {!isBuySignal && (
          <div className="mt-1 text-[10px] text-muted-foreground">
            Fehlend: {[
              !bc.priceAboveMA200 && "Kurs < MA200",
              !bc.ma50AboveMA200 && "MA50 < MA200",
              !bc.macdAboveZero && "MACD < 0",
              !bc.macdRising && "MACD fallend",
            ].filter(Boolean).join(" | ")}
          </div>
        )}
        {!bc.priceAboveMA200 && (
          <div className="mt-1 text-[10px] text-red-400 font-medium">
            ⚠ MA200-Break-Warnung: Historischer Max-Drawdown zzgl. 15-20% (defensiv) bzw. 35-50% (Beta &gt;1.5) einkalkulieren
          </div>
        )}
      </div>

      {/* Golden Cross / Death Cross / Imminent Death Cross banner */}
      {crossInfo && (() => {
        if (crossInfo.type === "imminent_death") {
          const gapStr = crossInfo.gapPct !== undefined ? crossInfo.gapPct.toFixed(1) : "?";
          const lastCrossDate = crossInfo.lastCross?.date
            ? new Date(crossInfo.lastCross.date + "T00:00:00").toLocaleDateString("de-DE", { day: "2-digit", month: "short", year: "numeric" })
            : null;
          return (
            <div className="rounded-lg p-3 mb-3 border flex items-center gap-3 bg-red-500/10 border-red-500/30">
              <div className="text-2xl font-bold text-red-500 animate-pulse">⚠</div>
              <div>
                <div className="text-sm font-bold text-red-500">
                  DROHENDES DEATH CROSS
                  <span className="text-xs font-normal text-muted-foreground ml-1.5">
                    (MA50/MA200-Abstand: {gapStr}% — konvergierend)
                  </span>
                </div>
                <div className="text-[10px] text-muted-foreground">
                  MA50 fällt Richtung MA200 — Kurs unter beiden MAs. Bei Kreuzung = Death Cross (bärisches Struktursignal).
                  {lastCrossDate && crossInfo.lastCross?.type === "golden"
                    ? ` Letztes Golden Cross am ${lastCrossDate} wird zunehmend neutralisiert.`
                    : ""}
                </div>
                <div className="text-[10px] text-amber-400 font-medium mt-0.5">
                  Post-Halving-Phase: Erhöhte Korrekturwahrscheinlichkeit — Risikomanagement beachten.
                </div>
              </div>
            </div>
          );
        }

        const isGolden = crossInfo.type === "golden";
        const crossDateObj = new Date(crossInfo.date + "T00:00:00");
        const dateStr = crossDateObj.toLocaleDateString("de-DE", { day: "2-digit", month: "short", year: "numeric" });
        const daysAgo = Math.round((Date.now() - crossDateObj.getTime()) / (1000 * 60 * 60 * 24));
        const isRecent = daysAgo <= 60;
        return (
          <div className={`rounded-lg p-3 mb-3 border flex items-center gap-3 ${isGolden
            ? "bg-emerald-500/10 border-emerald-500/30"
            : "bg-red-500/10 border-red-500/30"
          }`}>
            <div className={`text-2xl font-bold ${isGolden ? "text-emerald-500" : "text-red-500"}`}>
              {isGolden ? "\u2726" : "\u2715"}
            </div>
            <div>
              <div className={`text-sm font-bold ${isGolden ? "text-emerald-500" : "text-red-500"}`}>
                {isGolden ? "GOLDEN CROSS" : "DEATH CROSS"}
                <span className="text-xs font-normal text-muted-foreground ml-1.5">
                  ({dateStr}{isRecent ? " — kürzlich" : ` — vor ${daysAgo} Tagen`})
                </span>
              </div>
              <div className="text-[10px] text-muted-foreground">
                {isGolden
                  ? `MA50 kreuzte MA200 von unten nach oben am ${dateStr} — bullisches Trendsignal.${!isRecent ? ` Strukturelles Signal aktiv seit ${daysAgo} Tagen.` : ""}`
                  : `MA50 kreuzte MA200 von oben nach unten am ${dateStr} — bärisches Trendsignal.${!isRecent ? ` Struktureller Abwärtstrend seit ${daysAgo} Tagen.` : ""}`
                }
              </div>
            </div>
          </div>
        );
      })()}

      {/* Controls — Mobile: Preset → MAs → Signale/Volumen, Chips umbrechen.
          Tap-Höhe unter 768px über .btc-s11-chip-row, Desktop-Klassen unverändert. */}
      <div className="btc-s11-chip-row mb-3 flex max-w-full flex-col gap-1.5 sm:flex-row sm:flex-wrap sm:items-center sm:gap-2">
        {/* Time range buttons */}
        <div className="flex max-w-full flex-wrap gap-1.5 sm:flex-nowrap sm:gap-0 sm:overflow-hidden sm:rounded-md sm:border sm:border-border" data-testid="btc-presets">
          {BTC_TA_RANGES.map(r => (
            <button
              key={r}
              onClick={() => setTimeRange(r)}
              className={`min-h-9 shrink-0 rounded-md border border-border px-2.5 text-[11px] font-medium transition-colors sm:min-h-0 sm:rounded-none sm:border-0 sm:py-1 sm:text-[10px] ${
                timeRange === r ? "bg-primary text-primary-foreground" : "hover:bg-muted/50"
              }`}
            >
              {r}
            </button>
          ))}
        </div>
        {taWindow.historyNote && (
          <div className="w-full basis-full text-[10px] text-amber-300" data-testid="btc-history-since">
            {taWindow.historyNote}
          </div>
        )}
        {showM2AbsoluteLagged && (
          <div className="w-full basis-full text-[10px] text-cyan-300" data-testid="btc-m2-implied-note">
            {m2Implied.ok
              ? `${M2_IMPLIED_LINE_NAME} auf der Preisachse · OLS über die Historie bis zum Fensterende, nur Monatswerte (n=${m2Implied.n}) · ${M2_IMPLIED_DISCLAIMER}`
              : m2Implied.reason}
          </div>
        )}
        {showM2AbsoluteLagged && m2Implied.ok && m2ImpliedOffAxis && (
          <div className="w-full basis-full text-[10px] text-cyan-300" data-testid="btc-m2-implied-offaxis">
            {m2ImpliedOffAxis}
          </div>
        )}
        <div
          className="w-full basis-full text-[10px] text-muted-foreground"
          data-testid="btc-spot-source"
          title={data.spotSourceUrl || undefined}
        >
          Spot-Quelle: {data.spotSource || BTC_SPOT_SOURCE_LABEL}
          {` · Volumen: ${BTC_VOLUME_SOURCE_LABEL}`}
          {(data.chartData?.allPrices?.length ?? 0) > 0
            ? ` · ${data.chartData.allPrices[0].date} – ${data.chartData.allPrices[data.chartData.allPrices.length - 1].date} · ${data.chartData.allPrices.length} Tage`
            : ""}
        </div>
        {data.spotHistoryError && (
          <div className="w-full basis-full text-[10px] text-red-400" data-testid="btc-spot-error" role="alert">
            BTC-Spot-Historie abgebrochen: {data.spotHistoryError}
          </div>
        )}
        {capitulationSegmentsSnapped.length > 0 && (
          <div className="w-full basis-full text-[10px] text-orange-300" data-testid="btc-miner-zone-legend">
            Miner-Kapitulation: orange Schraffur mit gestricheltem Rand
          </div>
        )}

        {/* MA toggles */}
        <div className="flex max-w-full flex-wrap gap-1.5 sm:gap-1">
          {MA_LINES.map(ma => (
            <button
              key={ma.key}
              onClick={() => toggleMA(ma.key)}
              className={`inline-flex min-h-9 shrink-0 items-center gap-1 whitespace-nowrap rounded border px-2 text-[11px] font-mono transition-colors sm:min-h-0 sm:py-0.5 sm:text-[10px] ${
                visibleMAs.has(ma.key)
                  ? "border-current opacity-100"
                  : "border-border opacity-40 hover:opacity-60"
              }`}
              style={{ color: ma.color }}
            >
              {visibleMAs.has(ma.key) ? <Eye className="w-2.5 h-2.5" /> : <EyeOff className="w-2.5 h-2.5" />}
              {ma.label}
            </button>
          ))}
        </div>

        <div className="flex max-w-full flex-wrap gap-1.5 sm:contents">
        {/* Signal toggle */}
        <button
          onClick={() => setShowSignals(!showSignals)}
          className={`inline-flex min-h-9 shrink-0 items-center gap-1 whitespace-nowrap rounded border px-2 text-[11px] transition-colors sm:min-h-0 sm:py-0.5 sm:text-[10px] ${
            showSignals ? "border-primary text-primary" : "border-border text-muted-foreground opacity-50"
          }`}
        >
          {showSignals ? <Eye className="w-2.5 h-2.5" /> : <EyeOff className="w-2.5 h-2.5" />}
          Signale
        </button>

        {/* Volume toggle */}
        <button
          onClick={() => setShowVolume(!showVolume)}
          className={`inline-flex min-h-9 shrink-0 items-center gap-1 whitespace-nowrap rounded border px-2 text-[11px] transition-colors sm:min-h-0 sm:py-0.5 sm:text-[10px] ${
            showVolume ? "border-sky-500 text-sky-400" : "border-border text-muted-foreground opacity-50"
          }`}
        >
          {showVolume ? <Eye className="w-2.5 h-2.5" /> : <EyeOff className="w-2.5 h-2.5" />}
          Volumen
        </button>
        <button
          type="button"
          onClick={() => setShowCrowding(value => !value)}
          aria-pressed={showCrowding}
          data-testid="toggle-btc-crowding"
          className={`inline-flex min-h-11 shrink-0 items-center gap-1 whitespace-nowrap rounded border px-2 text-[11px] transition-colors sm:min-h-8 sm:py-0.5 sm:text-[10px] ${
            showCrowding
              ? "border-[#0f766e] text-[#0f766e] dark:border-[#2dd4bf] dark:text-[#2dd4bf]"
              : "border-border text-muted-foreground opacity-50"
          }`}
        >
          {showCrowding ? <Eye className="w-2.5 h-2.5" /> : <EyeOff className="w-2.5 h-2.5" />}
          Crowding
        </button>
        </div>
      </div>

      {/* BTC-specific overlay toggles. Gleicher Tap-Scope wie die Preset-/MA-Reihe. */}
      <div className="btc-s11-chip-row mb-3 flex max-w-full flex-col gap-1.5 sm:flex-row sm:flex-wrap sm:items-center sm:gap-1">
        <div className="flex max-w-full flex-wrap items-center gap-1.5 sm:contents">
        <span className="self-center text-[11px] text-muted-foreground sm:mr-1 sm:text-[9px]">BTC-Overlays:</span>
        {BTC_OVERLAYS.map(o => (
          <button
            key={o.key}
            onClick={() => toggleOverlay(o.key)}
            className={`inline-flex min-h-9 shrink-0 items-center gap-1 whitespace-nowrap rounded border px-2 text-[11px] font-mono transition-colors sm:min-h-0 sm:py-0.5 sm:text-[10px] ${
              visibleOverlays.has(o.key)
                ? "border-current opacity-100"
                : "border-border opacity-40 hover:opacity-60"
            }`}
            style={{ color: o.color }}
          >
            {visibleOverlays.has(o.key) ? <Eye className="w-2.5 h-2.5" /> : <EyeOff className="w-2.5 h-2.5" />}
            {o.label}
          </button>
        ))}
        </div>

        {(hasReal10y || hasM2Yoy || hasM2Absolute || hasM2AbsoluteLagged || hasWalcl) && (
          <div className="flex max-w-full flex-wrap items-center gap-1.5 sm:contents">
            <span className="mx-1 hidden self-center text-muted-foreground/30 sm:inline">|</span>
            <span className="self-center text-[11px] text-muted-foreground sm:mr-1 sm:text-[9px]">Makro:</span>
            {hasReal10y && (
              <button
                onClick={() => setShowReal10y(v => !v)}
                className={`inline-flex min-h-9 shrink-0 items-center gap-1 whitespace-nowrap rounded border px-2 text-[11px] font-mono transition-colors sm:min-h-0 sm:py-0.5 sm:text-[10px] ${
                  showReal10y ? REAL10Y_OVERLAY.chipOnClass : "border-border opacity-40 hover:opacity-60 text-muted-foreground"
                }`}
                title={REAL10Y_OVERLAY.chipTitle}
                data-testid="toggle-btc-real10y"
              >
                {showReal10y ? <Eye className="w-2.5 h-2.5" /> : <EyeOff className="w-2.5 h-2.5" />}
                {REAL10Y_OVERLAY.label}
              </button>
            )}
            {hasM2Yoy && (
              <button
                onClick={() => setShowM2Yoy(v => !v)}
                className={`inline-flex min-h-9 shrink-0 items-center gap-1 whitespace-nowrap rounded border px-2 text-[11px] font-mono transition-colors sm:min-h-0 sm:py-0.5 sm:text-[10px] ${
                  showM2Yoy ? "border-violet-400 text-violet-400" : "border-border opacity-40 hover:opacity-60 text-muted-foreground"
                }`}
                title="US-M2-Geldmengenwachstum (YoY) ein-/ausblenden"
                data-testid="toggle-btc-m2yoy"
              >
                {showM2Yoy ? <Eye className="w-2.5 h-2.5" /> : <EyeOff className="w-2.5 h-2.5" />}
                M2 YoY
              </button>
            )}
            {hasM2Absolute && (
              <button
                onClick={() => setShowM2Absolute(v => !v)}
                className={`inline-flex min-h-9 shrink-0 items-center gap-1 whitespace-nowrap rounded border px-2 text-[11px] font-mono transition-colors sm:min-h-0 sm:py-0.5 sm:text-[10px] ${
                  showM2Absolute ? "border-slate-200 text-slate-200" : "border-border opacity-40 hover:opacity-60 text-muted-foreground"
                }`}
                title="Absolute US-M2-Geldmenge in Billionen USD ein-/ausblenden"
                data-testid="toggle-btc-m2absolute"
              >
                {showM2Absolute ? <Eye className="w-2.5 h-2.5" /> : <EyeOff className="w-2.5 h-2.5" />}
                M2 Absolut
              </button>
            )}
            {hasM2AbsoluteLagged && (
              <button
                onClick={() => setShowM2AbsoluteLagged(v => !v)}
                className={`inline-flex min-h-9 shrink-0 items-center gap-1 whitespace-nowrap rounded border px-2 text-[11px] font-mono transition-colors sm:min-h-0 sm:py-0.5 sm:text-[10px] ${
                  showM2AbsoluteLagged ? "border-amber-300 text-amber-300" : "border-border opacity-40 hover:opacity-60 text-muted-foreground"
                }`}
                title="Absolute US-M2-Geldmenge, um 10 Wochen nach vorne verschoben, plus M2-impliziter BTC-Preis in USD auf der Preisachse"
                data-testid="toggle-btc-m2absolute-lagged"
              >
                {showM2AbsoluteLagged ? <Eye className="w-2.5 h-2.5" /> : <EyeOff className="w-2.5 h-2.5" />}
                M2 Lag (10W)
              </button>
            )}
            {hasWalcl && (
              <button
                onClick={() => setShowWalcl(v => !v)}
                className={`inline-flex min-h-9 shrink-0 items-center gap-1 whitespace-nowrap rounded border px-2 text-[11px] font-mono transition-colors sm:min-h-0 sm:py-0.5 sm:text-[10px] ${
                  showWalcl ? "border-emerald-400 text-emerald-400" : "border-border opacity-40 hover:opacity-60 text-muted-foreground"
                }`}
                title="Fed-Bilanzsumme (FRED WALCL, Bio. USD, wöchentlich) ein-/ausblenden"
                data-testid="toggle-btc-walcl"
              >
                {showWalcl ? <Eye className="w-2.5 h-2.5" /> : <EyeOff className="w-2.5 h-2.5" />}
                Fed-Bilanz (WALCL)
              </button>
            )}
          </div>
        )}

        <div className="flex max-w-full flex-wrap items-center gap-1.5 sm:contents">
        <span className="mx-1 hidden self-center text-muted-foreground/30 sm:inline">|</span>
        <span className="self-center text-[11px] text-muted-foreground sm:mr-1 sm:text-[9px]">Bilanz:</span>
        <QeQtBandsToggle view={qeQt} show={showQeQt} onToggle={() => setShowQeQt(v => !v)} asset="btc" testId="toggle-btc-qe-qt" />
        <BtcDividendNa />
        </div>

        <div className="flex max-w-full flex-wrap items-center gap-1.5 sm:contents">
        <span className="mx-1 hidden self-center text-muted-foreground/30 sm:inline">|</span>
        <span className="self-center text-[11px] text-muted-foreground sm:mr-1 sm:text-[9px]">Zyklus:</span>
        <MarketPhasesToggle
          view={marketPhases.view}
          show={phasesOn}
          onToggle={() => setShowMarketPhases(value => !value)}
          status={marketPhases.status}
          testId="chip-market-phases"
        />
        </div>

        <div className="flex max-w-full flex-wrap items-center gap-1.5 sm:contents">
        {/* Measurement tool toggle */}
        <span className="mx-1 hidden self-center text-muted-foreground/30 sm:inline">|</span>
        <button
          onClick={() => {
            if (isMeasuring) { setIsMeasuring(false); setMeasureStart(null); setMeasureEnd(null); }
            else { setIsMeasuring(true); setMeasureStart(null); setMeasureEnd(null); }
          }}
          className={`inline-flex min-h-9 shrink-0 items-center gap-1 whitespace-nowrap rounded border px-2 text-[11px] transition-colors sm:min-h-0 sm:py-0.5 sm:text-[10px] ${
            isMeasuring
              ? "border-amber-500 text-amber-500 bg-amber-500/10"
              : "border-border text-muted-foreground opacity-60 hover:opacity-80"
          }`}
        >
          📐 Messen
        </button>
        {measureStart && measureEnd && (
          <button
            onClick={() => { setMeasureStart(null); setMeasureEnd(null); }}
            className="inline-flex min-h-9 shrink-0 items-center gap-1 whitespace-nowrap rounded border border-border px-2 text-[11px] text-muted-foreground opacity-60 transition-colors hover:opacity-80 sm:min-h-0 sm:py-0.5 sm:text-[10px]"
          >
            ✕ Zurücksetzen
          </button>
        )}
        </div>
      </div>

      {/* Measurement result overlay */}
      {measureStart && measureEnd && (() => {
        const priceDiff = measureEnd.price - measureStart.price;
        const pctChange = ((priceDiff / measureStart.price) * 100);
        const isGain = priceDiff >= 0;
        const startDateFmt = new Date(measureStart.date + "T00:00:00").toLocaleDateString("de-DE", { day: "2-digit", month: "short", year: "numeric" });
        const endDateFmt = new Date(measureEnd.date + "T00:00:00").toLocaleDateString("de-DE", { day: "2-digit", month: "short", year: "numeric" });
        return (
          <div className={`rounded-lg px-3 py-2 mb-2 border flex items-center gap-3 text-xs ${
            isGain ? "bg-emerald-500/10 border-emerald-500/30" : "bg-red-500/10 border-red-500/30"
          }`}>
            <div className="text-[10px] text-muted-foreground">{startDateFmt} → {endDateFmt}</div>
            <div className={`font-bold font-mono tabular-nums ${isGain ? "text-emerald-500" : "text-red-500"}`}>
              {isGain ? "+" : ""}{pctChange.toFixed(2)}% {isGain ? "↑" : "↓"}
            </div>
            <div className={`font-mono tabular-nums text-[10px] ${isGain ? "text-emerald-400" : "text-red-400"}`}>
              ({isGain ? "+" : ""}${Math.abs(priceDiff).toLocaleString("en-US", { maximumFractionDigits: 0 })})
            </div>
            <div className="text-[9px] text-muted-foreground ml-auto">
              A: ${measureStart.price.toLocaleString("en-US", { maximumFractionDigits: 0 })} → B: ${measureEnd.price.toLocaleString("en-US", { maximumFractionDigits: 0 })}
            </div>
          </div>
        );
      })()}

      {/* Price Chart with MAs + BTC overlays */}
      <TaPlotScroll minWidth={plotMinWidth} testId="btc-ta-plot-scroll">
      <div ref={plotRef} className={`h-[380px] sm:h-[420px] md:h-[460px] w-full shrink-0 ${isMeasuring ? "cursor-crosshair" : ""}`}>
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart
            data={priceChartData}
            margin={priceMargin}
            onClick={(e: any) => {
              if (!isMeasuring || !e?.activePayload?.[0]?.payload) return;
              const point = e.activePayload[0].payload;
              const clicked = { date: point.date, price: point.price };
              if (!measureStart || (measureStart && measureEnd)) {
                setMeasureStart(clicked);
                setMeasureEnd(null);
              } else {
                setMeasureEnd(clicked);
              }
            }}
          >
            <defs>
              <pattern id="btc-miner-zone" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                <rect width="7" height="7" fill="#fb923c" fillOpacity="0.07" />
                <line x1="0" y1="0" x2="0" y2="7" stroke="#fb923c" strokeWidth="1.5" strokeOpacity="0.75" />
              </pattern>
            </defs>
            <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" opacity={0.3} />
            <XAxis
              dataKey="date"
              tickFormatter={formatDate}
              tick={xTick}
              {...xInterval}
              axisLine={{ stroke: "var(--border)" }}
            />
            <YAxis
              domain={logScale && logSpec ? logSpec.domain : yDomain}
              allowDataOverflow
              tick={xTick}
              tickFormatter={logScale && logSpec ? formatLogPriceTick : formatYAxis}
              width={55}
              axisLine={{ stroke: "var(--border)" }}
              {...(logScale && logSpec
                ? { scale: "log" as const, ticks: logSpec.ticks }
                : narrow
                  ? { ticks: narrowPriceTicks(yDomain[0], yDomain[1], 5) }
                  : {})}
            />
            {/* Hidden right axis for volume normalisation */}
            <YAxis yAxisId="vol" hide domain={[0, 1]} orientation="right" />
            {showReal10y && hasReal10y && (
              <YAxis
                yAxisId="real10y"
                orientation="right"
                domain={real10yDomain}
                hide={macroAxisHidden("real10y")}
                tickFormatter={formatReal10yTick}
                tick={macroAxisHidden("real10y") ? false : { fontSize: narrow ? 10 : 9, fill: REAL10Y_OVERLAY.color }}
                width={macroAxisHidden("real10y") ? 0 : macroAxisFullWidth("real10y")}
                axisLine={macroAxisHidden("real10y") ? false : { stroke: REAL10Y_OVERLAY.color }}
                {...(narrow ? { tickCount: 4 } : {})}
              />
            )}
            {showM2Yoy && hasM2Yoy && (
              <YAxis
                yAxisId="m2yoy"
                orientation="right"
                domain={m2YoyDomain}
                hide={macroAxisHidden("m2yoy")}
                tickFormatter={(v: number) => `${v.toFixed(1)}%`}
                tick={macroAxisHidden("m2yoy") ? false : { fontSize: narrow ? 10 : 9, fill: "#a78bfa" }}
                width={macroAxisHidden("m2yoy") ? 0 : macroAxisFullWidth("m2yoy")}
                axisLine={false}
                tickLine={false}
                {...(narrow ? { tickCount: 4 } : {})}
              />
            )}
            {(showM2Absolute && hasM2Absolute || showM2AbsoluteLagged && hasM2AbsoluteLagged) && (
              <YAxis
                yAxisId="m2absolute"
                orientation="right"
                domain={m2AbsoluteDomain}
                hide={macroAxisHidden("m2absolute")}
                tickFormatter={(v: number) => `$${v.toFixed(1)}T`}
                tick={macroAxisHidden("m2absolute") ? false : { fontSize: narrow ? 10 : 9, fill: "#e2e8f0" }}
                width={macroAxisHidden("m2absolute") ? 0 : macroAxisFullWidth("m2absolute")}
                axisLine={false}
                tickLine={false}
                {...(narrow ? { tickCount: 4 } : {})}
              />
            )}
            {showWalcl && hasWalcl && (
              <YAxis
                yAxisId="walcl"
                orientation="right"
                domain={walclDomain}
                hide={macroAxisHidden("walcl")}
                tickFormatter={(v: number) => `$${v.toFixed(1)}T`}
                tick={macroAxisHidden("walcl") ? false : { fontSize: narrow ? 10 : 9, fill: "#34d399" }}
                width={macroAxisHidden("walcl") ? 0 : macroAxisFullWidth("walcl")}
                axisLine={false}
                tickLine={false}
                {...(narrow ? { tickCount: 4 } : {})}
              />
            )}
            <Tooltip
              content={({ active, payload, label }) => {
                if (!active || !payload?.length) return null;
                const volPoint = chartDataWithRSI.find(d => d.date === label);
                const hoverPhase = phasesOn ? marketPhaseAt(marketPhases.view.phases, String(label)) : null;
                const phaseTip = hoverPhase
                  ? marketPhaseTooltipLines(hoverPhase, marketPhases.view.params, String(label))
                  : null;
                return (
                  <div className="bg-card border border-border rounded-lg p-2 shadow-lg text-[10px]">
                    {phaseTip && (
                      <div className="mb-1 border-b border-border pb-1" data-testid="market-phase-tooltip">
                        <div className={`font-semibold ${phaseTip.tone === "bear" ? "text-red-400" : "text-emerald-400"}`}>{phaseTip.title}</div>
                        {phaseTip.lines.map(line => <div key={line}>{line}</div>)}
                      </div>
                    )}
                    <div className="font-semibold mb-1">{formatDateFull(label)}</div>
                    {payload.filter((p: any) => p.dataKey !== "_volNorm" && p.dataKey !== "m2ImpliedBtc").map((p: any) => (
                      <div key={p.dataKey} className="flex justify-between gap-3">
                        <span style={{ color: p.color }}>{p.name}</span>
                        <span className="font-mono tabular-nums">
                          {p.dataKey === "real10y" || p.dataKey === "m2Yoy"
                            ? `${Number(p.value).toFixed(2)}%`
                            : p.dataKey === "m2Absolute" || p.dataKey === "m2AbsoluteLagged"
                              ? `$${Number(p.value).toFixed(1)} T`
                              : p.dataKey === "walcl"
                              ? `$${Number(p.value).toFixed(2)} T`
                              : `$${Number(p.value).toLocaleString("en-US", { maximumFractionDigits: 0 })}`}
                        </span>
                      </div>
                    ))}
                    {(volPoint?.volume ?? 0) > 0 && (
                      <div className="flex justify-between gap-3"><span className="text-sky-400">Volumen</span><span className="font-mono">{formatBtcVolumeUsd(volPoint!.volume ?? 0)}</span></div>
                    )}
                    {showM2AbsoluteLagged && (
                      <div className="mt-1 space-y-0.5 border-t border-border pt-1" data-testid="btc-m2-implied-tooltip">
                        {m2ImpliedTooltipLines(
                          m2Implied,
                          volPoint?.m2ImpliedBtc ?? null,
                          m2ImpliedPointOutside(volPoint?.m2ImpliedBtc, yDomain) ? "outside" : "inside",
                        ).map(line => (
                          <div key={line} className="text-cyan-300">{line}</div>
                        ))}
                      </div>
                    )}
                    {plottedSignals.filter(s => s.date === label).map((s, i) => (
                      <div key={i} className={`mt-1 pt-1 border-t border-border ${s.type === "BUY" ? "text-green-400" : "text-red-400"}`}>
                        {s.type === "BUY" ? "▲ BUY" : "▼ SELL"}: {s.reason}
                      </div>
                    ))}
                  </div>
                );
              }}
            />

            {capitulationResolvedFull && breakevenNowForChart != null && (
              <>
                <ReferenceLine
                  y={breakevenNowForChart}
                  stroke="#F97316"
                  strokeDasharray="5 5"
                  strokeWidth={1.3}
                  ifOverflow="hidden"
                  label={{ value: "Erwarteter Break-Even nach Konsolidierung", fontSize: 9, fill: "#F97316", position: "insideTopRight" }}
                />
                <ReferenceLine y={breakevenNowForChart * 1.2} stroke="#F97316" strokeDasharray="2 4" strokeWidth={0.8} strokeOpacity={0.5} ifOverflow="hidden" />
              </>
            )}

            {/* Volume overlay bars — Desktop im Kurs-Plot. Mobile: eigenes Band unter dem Chart. */}
            {showVolume && !narrow && (
              <Bar yAxisId="vol" dataKey="_volNorm" name="Volumen" isAnimationActive={false} maxBarSize={6}
                shape={(props: any) => {
                  const { x, y, width, height, payload } = props;
                  const fillColor = payload._volUp ? "rgba(34,197,94,0.30)" : "rgba(239,68,68,0.30)";
                  return <rect x={x} y={y} width={Math.max(width, 1)} height={Math.abs(height)} fill={fillColor} />;
                }}
              />
            )}

            {dimQeBands(qeQtBandNodes(qeQt.bands, showQeQt), phasesOn && showQeQt)}

            {/* Miner-Kapitulation über den QE/QT-Flächen: orange Schraffur und
                gestrichelter Rand. Die Bänder selbst bleiben Grün/Rot/Grau.
                Bedingung: Spot < Breakeven und Puell < 0.5 und MA30 < MA60. */}
            {capitulationSegmentsSnapped.map((seg, idx) => (
              <ReferenceArea
                key={`cap-zone-${idx}`}
                x1={seg.x1}
                x2={seg.x2}
                fill="url(#btc-miner-zone)"
                stroke="#fb923c"
                strokeWidth={1.25}
                strokeDasharray="4 3"
                strokeOpacity={0.9}
                ifOverflow="hidden"
              />
            ))}

            {marketPhaseBoxNodes(phaseBoxes, phasesOn)}

            {/* Price line */}
            <Line
              type="monotone"
              dataKey="price"
              name="BTC Kurs"
              stroke="#f59e0b"
              strokeWidth={1.5}
              dot={false}
              isAnimationActive={false}
            />

            {/* Standard MA lines */}
            {MA_LINES.map(ma => {
              const sma = ma.key === "ma50" || ma.key === "ma200";
              const hasValue = !sma || chartData.some(d => {
                const v = d[ma.key];
                return typeof v === "number" && Number.isFinite(v);
              });
              return visibleMAs.has(ma.key) && hasValue && (
                <Line
                  key={ma.key}
                  type="monotone"
                  dataKey={ma.key}
                  name={ma.label}
                  stroke={ma.color}
                  strokeWidth={1.5}
                  dot={false}
                  strokeDasharray={ma.key.startsWith("ema") ? "4 2" : undefined}
                  connectNulls={!sma}
                  isAnimationActive={false}
                />
              );
            })}

            {/* BTC-specific overlay lines */}
            {BTC_OVERLAYS.map(o => visibleOverlays.has(o.key) && (
              <Line
                key={o.key}
                type="monotone"
                dataKey={o.key}
                name={o.label}
                stroke={o.color}
                strokeWidth={1.5}
                dot={false}
                strokeDasharray={"dashed" in o && o.dashed ? "6 3" : undefined}
                connectNulls={true}
                isAnimationActive={false}
              />
            ))}
            {showReal10y && hasReal10y && (
              <Line
                yAxisId="real10y"
                type="monotone"
                dataKey="real10y"
                name={REAL10Y_OVERLAY.lineName}
                stroke={REAL10Y_OVERLAY.color}
                strokeWidth={REAL10Y_OVERLAY.strokeWidth}
                dot={false}
                connectNulls
                isAnimationActive={false}
              />
            )}
            {showM2Yoy && hasM2Yoy && (
              <Line
                yAxisId="m2yoy"
                type="stepAfter"
                dataKey="m2Yoy"
                name="M2 YoY"
                stroke="#a78bfa"
                strokeWidth={1.25}
                dot={false}
                connectNulls
                isAnimationActive={false}
              />
            )}
            {showM2Absolute && hasM2Absolute && (
              <Line
                yAxisId="m2absolute"
                type="monotone"
                dataKey="m2Absolute"
                name="M2 Absolut"
                stroke="#e2e8f0"
                strokeWidth={1.25}
                dot={false}
                connectNulls
                isAnimationActive={false}
              />
            )}
            {showM2AbsoluteLagged && hasM2AbsoluteLagged && (
              <Line
                yAxisId="m2absolute"
                type="monotone"
                dataKey="m2AbsoluteLagged"
                name="M2 Lag (10W)"
                stroke="#fbbf24"
                strokeWidth={1.25}
                strokeDasharray="6 3"
                dot={false}
                connectNulls
                isAnimationActive={false}
              />
            )}
            {showM2AbsoluteLagged && hasM2AbsoluteLagged && m2Implied.ok && (
              <Line
                type="monotone"
                dataKey="m2ImpliedBtc"
                name={M2_IMPLIED_LINE_NAME}
                stroke={M2_IMPLIED_COLOR}
                strokeWidth={1.5}
                strokeDasharray="5 3"
                dot={false}
                connectNulls
                isAnimationActive={false}
              />
            )}

            {showWalcl && hasWalcl && (
              <Line
                yAxisId="walcl"
                type="stepAfter"
                dataKey="walcl"
                name="Fed-Bilanz (WALCL)"
                stroke="#34d399"
                strokeWidth={1.25}
                dot={false}
                connectNulls
                isAnimationActive={false}
              />
            )}

            {marketPhaseLabelNodes(phaseBoxes, phasesOn, {
              narrow,
              plotWidthPx,
              domainStart: chartData[0]?.date,
              domainEnd: chartData[chartData.length - 1]?.date,
            })}

            {/* Buy/Sell signal markers — senkrechte Linien, keine Kreise auf dem Kurs. */}
            {showSignals && plottedSignals.map((s, i) => (
              <Fragment key={`sig-${i}`}>
                <ReferenceLine
                  x={s.date}
                  stroke={s.type === "BUY" ? "#22c55e" : "#ef4444"}
                  strokeDasharray="2 2"
                  strokeWidth={narrow ? 1 : 0.8}
                  opacity={0.5}
                />
              </Fragment>
            ))}

            {/* Measurement markers */}
            {measureStart && (
              <ReferenceLine x={measureStart.date} stroke="#f59e0b" strokeWidth={1.5} strokeDasharray="4 2" />
            )}
            {measureEnd && (
              <ReferenceLine x={measureEnd.date} stroke="#f59e0b" strokeWidth={1.5} strokeDasharray="4 2" />
            )}
            {measureStart && measureEnd && (
              <ReferenceArea
                x1={measureStart.date < measureEnd.date ? measureStart.date : measureEnd.date}
                x2={measureStart.date < measureEnd.date ? measureEnd.date : measureStart.date}
                fill="#f59e0b"
                fillOpacity={0.08}
                stroke="#f59e0b"
                strokeOpacity={0.3}
                strokeDasharray="3 3"
              />
            )}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      {narrow && showVolume && (
        <TaVolumeBand data={chartDataWithRSI} leftAxisWidth={55} rightAxisWidth={visibleRightWidth} marginRight={8} />
      )}
      {showQeQt && (
        <QeQtPhaseList phases={qePhases} unavailable={qeUnavailable} testId="btc-qe-qt-phases" />
      )}
      {!showQeQt && qeUnavailable && (
        <QeQtPhaseList phases={[]} unavailable={qeUnavailable} testId="btc-qe-qt-phases" />
      )}
      <MarketPhaseList
        view={marketPhases.view}
        show={phasesOn}
        status={marketPhases.status}
        testId="btc-market-phases"
      />

      {hiddenMacroSeries.length > 0 && (
        <div className="sticky left-0 mt-1 flex max-w-full flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground" data-testid="macro-axis-note">
          <span>Ohne eigene Achse — Wert im Tooltip:</span>
          {hiddenMacroSeries.map(series => (
            <span key={series.key} className="inline-flex items-center gap-1 font-medium" style={{ color: series.color }}>
              <span className="inline-block h-0.5 w-3 rounded-full" style={{ backgroundColor: series.color }} />
              {series.label}
            </span>
          ))}
        </div>
      )}

      {/* MACD Chart */}
      <div className="mb-1 mt-2 flex min-w-0 flex-wrap items-center gap-1.5 text-[10px] font-medium text-muted-foreground sm:flex-nowrap">
        MACD(12,26,9)
        <span className="text-[9px] opacity-60">= EMA₁₂ - EMA₂₆ | Signal = EMA₉(MACD) | Histogram = MACD - Signal</span>
      </div>
      <div className="h-[160px] min-h-10 w-full shrink-0 sm:h-[180px]" style={{ minHeight: TA_OSC_MIN_PX }}>
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={chartDataWithRSI} margin={narrow ? { top: 5, right: 8, left: 0, bottom: 5 } : { top: 5, right: 10, left: 0, bottom: 5 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" opacity={0.3} />
            <XAxis
              dataKey="date"
              tickFormatter={formatDate}
              tick={xTick}
              {...xInterval}
              axisLine={{ stroke: "var(--border)" }}
            />
            <YAxis
              tick={xTick}
              width={55}
              axisLine={{ stroke: "var(--border)" }}
              tickFormatter={(v: number) => v >= 1000 || v <= -1000 ? `${(v / 1000).toFixed(1)}k` : v.toFixed(0)}
              {...(narrow ? { tickCount: 5 } : {})}
            />
            {narrow && visibleRightWidth > 0 && (
              <YAxis yAxisId="align" orientation="right" width={visibleRightWidth} tick={false} axisLine={false} tickLine={false} />
            )}
            <Tooltip
              content={({ active, payload, label }) => {
                if (!active || !payload?.length) return null;
                return (
                  <div className="bg-card border border-border rounded-lg p-2 shadow-lg text-[10px]">
                    <div className="font-semibold mb-1">{formatDateFull(label)}</div>
                    {payload.map((p: any) => (
                      <div key={p.dataKey} className="flex justify-between gap-3">
                        <span style={{ color: p.color }}>{p.name}</span>
                        <span className="font-mono tabular-nums">{Number(p.value).toFixed(2)}</span>
                      </div>
                    ))}
                  </div>
                );
              }}
            />
            <ReferenceLine y={0} stroke="var(--muted-foreground)" strokeWidth={0.5} />

            {/* Histogram with colored bars */}
            <Bar
              dataKey="histogram"
              name="Histogram"
              isAnimationActive={false}
              shape={(props: any) => {
                const { x, y, width, height, payload } = props;
                const isPositive = (payload?.histogram ?? 0) >= 0;
                return (
                  <rect
                    x={x}
                    y={isPositive ? y : y}
                    width={Math.max(width, 1)}
                    height={Math.abs(height)}
                    fill={isPositive ? "rgba(34, 197, 94, 0.5)" : "rgba(239, 68, 68, 0.5)"}
                  />
                );
              }}
            />

            {/* MACD line */}
            <Line
              type="monotone"
              dataKey="macd"
              name="MACD"
              stroke="#3b82f6"
              strokeWidth={1.5}
              dot={false}
              connectNulls={true}
              isAnimationActive={false}
            />

            {/* Signal line */}
            <Line
              type="monotone"
              dataKey="signal"
              name="Signal"
              stroke="#f97316"
              strokeWidth={1}
              strokeDasharray="3 2"
              dot={false}
              connectNulls={true}
              isAnimationActive={false}
            />
          </ComposedChart>
        </ResponsiveContainer>
      </div>

      {/* RSI(14) Chart */}
      <div className="mt-3 min-h-10 shrink-0" style={{ minHeight: TA_OSC_MIN_PX }}>
        <div className="mb-1 flex min-w-0 flex-wrap items-center gap-2 text-[10px] text-muted-foreground sm:flex-nowrap">
          <span className="font-medium">RSI(14)</span>
          <span className="opacity-60">= Relative Strength Index | Überkauft &gt; 70 | Überverkauft &lt; 30 | Wilder Smoothing</span>
          {(() => {
            const lastRSI = chartDataWithRSI.length > 0 ? chartDataWithRSI[chartDataWithRSI.length - 1]?.rsi14 : null;
            if (lastRSI === null || lastRSI === undefined) return null;
            const color = lastRSI > 70 ? "text-red-400" : lastRSI < 30 ? "text-emerald-400" : "text-blue-400";
            const label = lastRSI > 70 ? "Überkauft" : lastRSI < 30 ? "Überverkauft" : "Neutral";
            return <span className={`ml-auto font-mono font-semibold ${color}`}>{lastRSI.toFixed(1)} — {label}</span>;
          })()}
        </div>
        <ResponsiveContainer width="100%" height={130}>
          <ComposedChart data={chartDataWithRSI} margin={narrow ? { top: 2, right: 8, left: 0, bottom: 2 } : { top: 2, right: 10, left: 0, bottom: 2 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" />
            <XAxis dataKey="date" tick={false} axisLine={false} tickLine={false} />
            <YAxis
              domain={[0, 100]}
              ticks={[0, 30, 50, 70, 100]}
              tick={{ fontSize: narrow ? 10 : 9, fill: "rgba(255,255,255,0.4)" }}
              tickLine={false}
              axisLine={false}
              width={narrow ? 55 : 28}
            />
            {narrow && visibleRightWidth > 0 && (
              <YAxis yAxisId="align" orientation="right" width={visibleRightWidth} tick={false} axisLine={false} tickLine={false} />
            )}
            <Tooltip
              contentStyle={{ backgroundColor: "hsl(var(--card))", border: "1px solid hsl(var(--border))", borderRadius: "6px", fontSize: "11px" }}
              formatter={(value: number) => [value?.toFixed(1), "RSI(14)"]}
              labelFormatter={(label) => label}
            />
            {/* Overbought / Oversold zones */}
            <ReferenceArea y1={70} y2={100} fill="rgba(239,68,68,0.08)" />
            <ReferenceArea y1={0} y2={30} fill="rgba(34,197,94,0.08)" />
            <ReferenceLine y={70} stroke="rgba(239,68,68,0.5)" strokeDasharray="3 2" strokeWidth={1} />
            <ReferenceLine y={50} stroke="rgba(255,255,255,0.15)" strokeDasharray="2 3" strokeWidth={1} />
            <ReferenceLine y={30} stroke="rgba(34,197,94,0.5)" strokeDasharray="3 2" strokeWidth={1} />
            <Line
              type="monotone"
              dataKey="rsi14"
              stroke="#818cf8"
              strokeWidth={1.5}
              dot={false}
              connectNulls={true}
              isAnimationActive={false}
            />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      {showCrowding && (
        <CrowdingChart
          dates={chartDataWithRSI.map(point => point.date)}
          narrow={narrow}
          margin={priceMargin}
          yAxisWidth={55}
          rightAxisWidth={narrow ? visibleRightWidth : desktopRightAxes}
          formatDate={formatDate}
          xTick={xTick}
          xInterval={xInterval}
          query={positioningQuery}
        />
      )}
      </TaPlotScroll>
      {showCrowding && <CrowdingDetail query={positioningQuery} />}

      {/* Recent Signals Table */}
      {visibleSignals.length > 0 && (
        <div className="mt-4">
          <div className="text-[10px] font-medium text-muted-foreground mb-2">
            Letzte Signale ({visibleSignals.length} im Zeitraum)
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-[10px]">
              <thead>
                <tr className="border-b border-border">
                  <th className="text-left py-1 pr-2 font-medium text-muted-foreground">Datum</th>
                  <th className="text-left py-1 pr-2 font-medium text-muted-foreground">Signal</th>
                  <th className="text-left py-1 pr-2 font-medium text-muted-foreground">Grund</th>
                  <th className="text-right py-1 font-medium text-muted-foreground">Kurs</th>
                </tr>
              </thead>
              <tbody>
                {visibleSignals.slice(-10).reverse().map((s, i) => (
                  <tr key={i} className="border-b border-border/50">
                    <td className="py-1 pr-2 font-mono tabular-nums">{s.date}</td>
                    <td className="py-1 pr-2">
                      <span className={`inline-flex items-center gap-0.5 font-semibold ${
                        s.type === "BUY" ? "text-green-500" : "text-red-500"
                      }`}>
                        {s.type === "BUY" ? <TrendingUp className="w-3 h-3" /> : <TrendingDown className="w-3 h-3" />}
                        {s.type}
                      </span>
                    </td>
                    <td className={`py-1 pr-2 ${s.reason.includes("Death") ? "font-bold text-red-500" : s.reason.includes("Golden Cross") ? "font-bold text-emerald-500" : s.reason.includes("Bearish") ? "text-red-500" : s.reason.includes("Bullish") ? "text-emerald-500" : ""}`}>
                      {s.reason}
                    </td>
                    <td className="py-1 text-right font-mono tabular-nums">${s.price.toLocaleString("en-US", { maximumFractionDigits: 0 })}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Anti-bias disclaimer */}
      <div className="mt-3 p-2 rounded bg-muted/30 text-[9px] text-muted-foreground leading-relaxed">
        <span className="font-semibold">Anti-Bias Protokoll:</span> Kauf nur wenn: Kurs &gt; MA200 AND MA50 &gt; MA200 AND MACD &gt; 0 + steigend.
        Bei MA200-Break: historischen Max-Drawdown +15-20% (defensiv) bzw. +35-50% (Beta &gt;1.5) als Downside einplanen.
        MACD = EMA₁₂ − EMA₂₆, Signal = EMA₉(MACD), Histogram = MACD − Signal; α = 2/(Period+1).
        BTC-Overlays: 2Y MA (730d), Pi Cycle (111d vs 350d×2), 200W MA (1400d).
      </div>
    </SectionCard>
  );
}

// === NEW Section 11: Fear & Greed Professional ===
function FearGreedGauge({ value, label }: { value: number; label: string }) {
  // SVG semicircle gauge like CNN's Fear & Greed
  const cx = 150, cy = 130, r = 100;
  const startAngle = Math.PI; // 180 deg (left)
  const endAngle = 0; // 0 deg (right)

  // Colored arc segments: 0-25 (extreme fear), 25-45 (fear), 45-55 (neutral), 55-75 (greed), 75-100 (extreme greed)
  const segments = [
    { start: 0, end: 25, color: "#ef4444" },
    { start: 25, end: 45, color: "#f97316" },
    { start: 45, end: 55, color: "#eab308" },
    { start: 55, end: 75, color: "#84cc16" },
    { start: 75, end: 100, color: "#22c55e" },
  ];

  function polarToCartesian(angle: number) {
    return {
      x: cx + r * Math.cos(angle),
      y: cy - r * Math.sin(angle),
    };
  }

  function arcPath(startPct: number, endPct: number) {
    const a1 = startAngle - (startPct / 100) * Math.PI;
    const a2 = startAngle - (endPct / 100) * Math.PI;
    const p1 = polarToCartesian(a1);
    const p2 = polarToCartesian(a2);
    const largeArc = (endPct - startPct) > 50 ? 1 : 0;
    return `M ${p1.x} ${p1.y} A ${r} ${r} 0 ${largeArc} 1 ${p2.x} ${p2.y}`;
  }

  // Needle angle
  const needleAngle = startAngle - (value / 100) * Math.PI;
  const needleLen = r - 15;
  const needleTip = {
    x: cx + needleLen * Math.cos(needleAngle),
    y: cy - needleLen * Math.sin(needleAngle),
  };

  const needleColor = value < 25 ? "#ef4444" : value < 45 ? "#f97316" : value < 55 ? "#eab308" : value < 75 ? "#84cc16" : "#22c55e";

  return (
    <div className="flex flex-col items-center">
      <svg viewBox="0 0 300 185" className="w-full max-w-xs h-auto">
        {/* Colored arc segments */}
        {segments.map((seg, i) => (
          <path
            key={i}
            d={arcPath(seg.start, seg.end)}
            fill="none"
            stroke={seg.color}
            strokeWidth={18}
            strokeLinecap="butt"
          />
        ))}
        {/* Tick marks at segment boundaries */}
        {[0, 25, 45, 55, 75, 100].map((pct, i) => {
          const a = startAngle - (pct / 100) * Math.PI;
          const inner = { x: cx + (r - 12) * Math.cos(a), y: cy - (r - 12) * Math.sin(a) };
          const outer = { x: cx + (r + 12) * Math.cos(a), y: cy - (r + 12) * Math.sin(a) };
          return (
            <line key={i} x1={inner.x} y1={inner.y} x2={outer.x} y2={outer.y}
              stroke="hsl(var(--background))" strokeWidth={2}
            />
          );
        })}
        {/* Needle */}
        <line x1={cx} y1={cy} x2={needleTip.x} y2={needleTip.y}
          stroke={needleColor} strokeWidth={3} strokeLinecap="round"
        />
        <circle cx={cx} cy={cy} r={6} fill={needleColor} />
        <circle cx={cx} cy={cy} r={3} fill="hsl(var(--background))" />
        {/* Value text */}
        <text x={cx} y={cy + 32} textAnchor="middle" className="text-3xl font-bold font-mono" fill={needleColor} fontSize={36}>
          {value}
        </text>
        <text x={cx} y={cy + 50} textAnchor="middle" fill="hsl(var(--muted-foreground))" fontSize={12}>
          {label}
        </text>
        {/* Labels */}
        <text x={40} y={cy + 18} textAnchor="middle" fill="hsl(var(--muted-foreground))" fontSize={8}>Extreme Fear</text>
        <text x={260} y={cy + 18} textAnchor="middle" fill="hsl(var(--muted-foreground))" fontSize={8}>Extreme Greed</text>
      </svg>
    </div>
  );
}

function Section11FearGreed({ data }: { data: BTCAnalysis }) {
  const fgh = data.fearGreedHistory || [];
  const stats = data.fearGreedStats;

  // Historical comparison values
  const yesterday = fgh.length >= 2 ? fgh[fgh.length - 2] : null;
  const oneWeek = fgh.length >= 8 ? fgh[fgh.length - 8] : null;
  const oneMonth = fgh.length >= 31 ? fgh[fgh.length - 31] : null;
  const oneYear = fgh.length >= 366 ? fgh[fgh.length - 366] : (fgh.length > 0 ? fgh[0] : null);

  function fgBadgeColor(val: number) {
    if (val < 25) return "bg-red-500/15 text-red-500 border-red-500/30";
    if (val < 45) return "bg-orange-500/15 text-orange-500 border-orange-500/30";
    if (val < 55) return "bg-yellow-500/15 text-yellow-500 border-yellow-500/30";
    if (val < 75) return "bg-lime-500/15 text-lime-500 border-lime-500/30";
    return "bg-emerald-500/15 text-emerald-500 border-emerald-500/30";
  }

  function fgLabel(val: number) {
    if (val < 25) return "Extreme Fear";
    if (val < 45) return "Fear";
    if (val < 55) return "Neutral";
    if (val < 75) return "Greed";
    return "Extreme Greed";
  }

  // F&G chart timeframe state
  const [fgRange, setFgRange] = useState<"1J" | "3J" | "5J">("1J");
  const fgRangeDays = fgRange === "5J" ? 1825 : fgRange === "3J" ? 1095 : 365;

  // Filter + downsample history based on selected range
  const chartHistory = useMemo(() => {
    const sliced = fgh.length > fgRangeDays ? fgh.slice(-fgRangeDays) : fgh;
    // Downsample to max ~500 points for performance
    if (sliced.length <= 500) return sliced;
    const step = Math.ceil(sliced.length / 500);
    const sampled = sliced.filter((_, i) => i % step === 0);
    // Always include the last point
    if (sampled[sampled.length - 1] !== sliced[sliced.length - 1]) {
      sampled.push(sliced[sliced.length - 1]);
    }
    return sampled;
  }, [fgh, fgRangeDays]);

  return (
    <SectionCard number={12} title="Fear & Greed Index">
      <div className="space-y-4">
        {/* Gauge */}
        <FearGreedGauge value={data.fearGreedIndex} label={data.fearGreedLabel} />

        {/* Historical comparison cards */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {[
            { label: "Gestern", data: yesterday },
            { label: "1 Woche", data: oneWeek },
            { label: "1 Monat", data: oneMonth },
            { label: "1 Jahr", data: oneYear },
          ].map((item) => (
            <div key={item.label} className="bg-muted/30 border border-border rounded-lg p-2.5 text-center">
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground font-medium">{item.label}</div>
              {item.data ? (
                <>
                  <div className="text-lg font-bold font-mono tabular-nums mt-1">{item.data.value}</div>
                  <span className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium border mt-1 ${fgBadgeColor(item.data.value)}`}>
                    {fgLabel(item.data.value)}
                  </span>
                </>
              ) : (
                <div className="text-sm text-muted-foreground mt-1">–</div>
              )}
            </div>
          ))}
        </div>

        {/* Stats row */}
        <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
          <MetricCard label="30-Tage-Schnitt" value={stats.avg30 !== null ? stats.avg30.toFixed(0) : "–"} />
          <MetricCard label="90-Tage-Schnitt" value={stats.avg90 !== null ? stats.avg90.toFixed(0) : "–"} />
          <MetricCard label="Jahres-Schnitt" value={stats.avg365 !== null ? stats.avg365.toFixed(0) : "–"} />
          <MetricCard label="Jahreshoch" value={stats.yearHigh !== null ? `${stats.yearHigh}` : "–"} color="text-emerald-500" />
          <MetricCard label="Jahrestief" value={stats.yearLow !== null ? `${stats.yearLow}` : "–"} color="text-red-500" />
        </div>

        {/* Historical F&G chart with colored zones */}
        {chartHistory.length > 0 && (
          <div className="bg-muted/10 rounded-lg border border-border p-2">
            <div className="flex items-center justify-between px-2 mb-1">
              <div className="text-[10px] font-medium text-muted-foreground">Fear & Greed Verlauf ({fgRange === "5J" ? "5 Jahre" : fgRange === "3J" ? "3 Jahre" : "1 Jahr"})</div>
              <div className="flex gap-1">
                {(["1J", "3J", "5J"] as const).map((r) => (
                  <button
                    key={r}
                    onClick={() => setFgRange(r)}
                    className={`px-2 py-0.5 rounded text-[10px] font-medium transition-colors ${
                      fgRange === r
                        ? "bg-amber-500/20 text-amber-400 border border-amber-500/40"
                        : "bg-muted/30 text-muted-foreground border border-border hover:bg-muted/50"
                    }`}
                  >
                    {r}
                  </button>
                ))}
              </div>
            </div>
            <ResponsiveContainer width="100%" height={fgRange === "1J" ? 200 : 240}>
              <ComposedChart data={chartHistory} margin={{ top: 5, right: 10, left: 0, bottom: 0 }}>
                <defs>
                  {/* Vertical gradient for line color: maps Y 0-100 to color zones */}
                  <linearGradient id="fgLineGrad" x1="0" y1="0" x2="0" y2="1">
                    {/* Top = 100 (Extreme Greed) → green */}
                    <stop offset="0%" stopColor="#22c55e" />
                    <stop offset="25%" stopColor="#22c55e" />
                    {/* 75 boundary */}
                    <stop offset="25%" stopColor="#84cc16" />
                    <stop offset="45%" stopColor="#84cc16" />
                    {/* 55 boundary */}
                    <stop offset="45%" stopColor="#eab308" />
                    <stop offset="55%" stopColor="#eab308" />
                    {/* 45 boundary */}
                    <stop offset="55%" stopColor="#f97316" />
                    <stop offset="75%" stopColor="#f97316" />
                    {/* 25 boundary */}
                    <stop offset="75%" stopColor="#ef4444" />
                    <stop offset="100%" stopColor="#ef4444" />
                  </linearGradient>
                  {/* Area fill gradient matching line colors */}
                  <linearGradient id="fgAreaGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#22c55e" stopOpacity={0.15} />
                    <stop offset="25%" stopColor="#84cc16" stopOpacity={0.12} />
                    <stop offset="45%" stopColor="#eab308" stopOpacity={0.10} />
                    <stop offset="55%" stopColor="#f97316" stopOpacity={0.08} />
                    <stop offset="75%" stopColor="#ef4444" stopOpacity={0.10} />
                    <stop offset="100%" stopColor="#ef4444" stopOpacity={0.05} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" opacity={0.2} />
                <XAxis
                  dataKey="date"
                  tick={{ fontSize: 9 }}
                  tickFormatter={(d) => {
                    const dt = new Date(d);
                    if (fgRange === "1J") return dt.toLocaleDateString("de-DE", { month: "short" });
                    return dt.toLocaleDateString("de-DE", { month: "short", year: "2-digit" });
                  }}
                  interval="preserveStartEnd"
                  minTickGap={60}
                />
                <YAxis tick={{ fontSize: 9 }} domain={[0, 100]} width={30} />
                <Tooltip
                  contentStyle={tooltipStyle}
                  formatter={(v: number) => [v, "F&G"]}
                  labelFormatter={(l) => new Date(l).toLocaleDateString("de-DE")}
                />
                {/* Zone reference areas - use ReferenceLine since ReferenceArea may not be imported */}
                <ReferenceLine y={25} stroke="#ef4444" strokeDasharray="3 3" strokeOpacity={0.4} />
                <ReferenceLine y={45} stroke="#f97316" strokeDasharray="3 3" strokeOpacity={0.4} />
                <ReferenceLine y={55} stroke="#eab308" strokeDasharray="3 3" strokeOpacity={0.4} />
                <ReferenceLine y={75} stroke="#84cc16" strokeDasharray="3 3" strokeOpacity={0.4} />
                <Area
                  type="monotone"
                  dataKey="value"
                  stroke="url(#fgLineGrad)"
                  strokeWidth={2}
                  fill="url(#fgAreaGrad)"
                  dot={false}
                />
              </ComposedChart>
            </ResponsiveContainer>
            <div className="flex justify-between px-2 mt-1">
              <span className="text-[9px] text-red-500">Extreme Fear (&lt;25)</span>
              <span className="text-[9px] text-orange-500">Fear (25-45)</span>
              <span className="text-[9px] text-yellow-500">Neutral (45-55)</span>
              <span className="text-[9px] text-lime-500">Greed (55-75)</span>
              <span className="text-[9px] text-emerald-500">Extreme Greed (&gt;75)</span>
            </div>
          </div>
        )}
      </div>
    </SectionCard>
  );
}

// === Section 12: Umfassendes Gesamt-Fazit ===
export function Section12Fazit({ data }: { data: BTCAnalysis }) {
  const bc = data.bullConditions;
  const bullCount = [bc.priceAboveMA200, bc.ma50AboveMA200, bc.macdAboveZero, bc.macdRising].filter(Boolean).length;
  const msh = data.monthsSinceHalving;
  const plDev = data.powerLaw.deviationPercent;
  const gwsVal = data.gws.value;
  const fgi = data.fearGreedIndex;
  const ffr = data.fedFundsRate;

  // Determine overall verdict
  const isBearMarket = !bc.priceAboveMA200 && !bc.macdAboveZero && fgi < 30;
  const isCorrection = !bc.priceAboveMA200 && bc.ma50AboveMA200; // Below MA200 but MA50 still above
  const isStrongBull = bullCount === 4 && fgi > 60;

  // MA50/MA200 convergence
  const ma50 = data.currentMA50 ?? 0;
  const ma200 = data.currentMA200 ?? 0;
  const maGapPct = ma200 > 0 ? ((ma50 - ma200) / ma200) * 100 : 0;
  const deathCrossImminent = ma50 > ma200 && maGapPct < 15 && !bc.priceAboveMA200;

  // Cycle risk assessment
  const latePhase = msh >= 18;
  const peakRisk = msh >= 24;

  // Macro risk
  const highRateEnv = ffr >= 4.0;
  const rateRisk = ffr >= 5.0;

  // Build assessment blocks
  type FazitBlock = { title: string; icon: string; color: string; bgColor: string; borderColor: string; lines: string[] };
  const blocks: FazitBlock[] = [];

  // 1. Zyklus-Einordnung
  const cycleLines: string[] = [];
  if (msh < 12) {
    cycleLines.push(`Post-Halving Monat ${msh}: Fr\u00fche Akkumulationsphase. Historisch beginnen die st\u00e4rksten Rallys 12\u201318 Monate nach dem Halving.`);
  } else if (msh < 18) {
    cycleLines.push(`Post-Halving Monat ${msh}: Mittlere Zyklusphase. Historisch die Phase mit dem h\u00f6chsten Momentum.`);
  } else if (msh < 24) {
    cycleLines.push(`Post-Halving Monat ${msh}: Sp\u00e4te Expansionsphase. Historisch n\u00e4hert sich der Zyklus dem H\u00f6hepunkt.`);
    cycleLines.push(`Typische Zyklus-Tops: 18\u201330 Monate post-Halving. Erh\u00f6hte Volatilit\u00e4t und Korrekturrisiko.`);
  } else {
    cycleLines.push(`Post-Halving Monat ${msh}: \u00dcberreife Zyklusphase. Historische Zyklen erreichten ihren Peak typischerweise 24\u201330 Monate nach dem Halving.`);
    cycleLines.push(`Erh\u00f6htes Risiko einer zyklischen Korrektur. Miner-Profitabilit\u00e4t unter Druck \u2014 schwache Miner kapitulieren, Hash-Rate-Konsolidierung m\u00f6glich.`);
  }
  blocks.push({
    title: "Zyklus-Einordnung",
    icon: "\u23F3",
    color: latePhase ? "text-amber-500" : "text-emerald-500",
    bgColor: latePhase ? "bg-amber-500/5" : "bg-emerald-500/5",
    borderColor: latePhase ? "border-amber-500/20" : "border-emerald-500/20",
    lines: cycleLines,
  });

  // 2. Technische Analyse
  const techLines: string[] = [];
  techLines.push(`Technische Bedingungen: ${bullCount}/4 erf\u00fcllt. ${
    bc.priceAboveMA200 ? "Kurs \u00fcber MA200 \u2714" : "Kurs UNTER MA200 \u2718"
  }, ${
    bc.ma50AboveMA200 ? "MA50 > MA200 \u2714" : "MA50 < MA200 \u2718"
  }, MACD: ${(data.currentMACD ?? 0).toFixed(0)} (${bc.macdAboveZero ? "> 0 \u2714" : "< 0 \u2718"}).`);

  if (deathCrossImminent) {
    techLines.push(`\u26a0 DROHENDES DEATH CROSS: MA50 konvergiert auf MA200 (Abstand ${maGapPct.toFixed(1)}%). Bei Kreuzung = b\u00e4risches Struktursignal.`);
  }
  if (!bc.priceAboveMA200 && data.currentMA200) {
    const distToMA200 = ((data.btcPrice - data.currentMA200) / data.currentMA200 * 100).toFixed(1);
    techLines.push(`Kurs ${distToMA200}% unter MA200 ($${data.currentMA200.toLocaleString("en-US", {maximumFractionDigits: 0})}). R\u00fcckkehr \u00fcber MA200 w\u00e4re erstes Erholungssignal.`);
  }
  if (bc.macdRising && !bc.macdAboveZero) {
    techLines.push(`Silberstreif: MACD steigend (von -${Math.abs(data.currentMACD ?? 0).toFixed(0)} Richtung Nulllinie). Fr\u00fches Signal f\u00fcr nachlassenden Verk\u00e4uferdruck.`);
  }
  blocks.push({
    title: "Technische Analyse",
    icon: "\uD83D\uDCC9",
    color: bullCount >= 3 ? "text-emerald-500" : bullCount >= 2 ? "text-amber-500" : "text-red-500",
    bgColor: bullCount >= 3 ? "bg-emerald-500/5" : bullCount >= 2 ? "bg-amber-500/5" : "bg-red-500/5",
    borderColor: bullCount >= 3 ? "border-emerald-500/20" : bullCount >= 2 ? "border-amber-500/20" : "border-red-500/20",
    lines: techLines,
  });

  // 3. Makro-Umfeld & Geopolitik
  const macroLines: string[] = [];
  macroLines.push(`Fed Funds Rate: ${ffr.toFixed(2)}%. ${highRateEnv ? "Restriktives Zinsumfeld belastet Risk-Assets." : "Moderates Zinsumfeld \u2014 neutral f\u00fcr BTC."}`);
  macroLines.push(`BTC ist zinssensitiv: H\u00f6here Realzinsen \u2192 Opportunit\u00e4tskosten steigen \u2192 Kapitalabfluss aus spekulativen Assets. Fed-Pivot w\u00e4re Katalysator.`);

  macroLines.push(`Geopolitisches Risiko (Iran-Konflikt, Handels-Zoll-Eskalation): Kann Inflation befeuern \u2192 steigende Leitzins-Erwartungen \u2192 Kapitalmarktzinsen hoch \u2192 Downside f\u00fcr BTC.`);
  macroLines.push(`DXY ${data.dxy.toFixed(0)}: ${data.dxy < 100 ? "Schwacher Dollar \u2014 positiv f\u00fcr BTC." : data.dxy > 105 ? "Starker Dollar \u2014 Gegenwind f\u00fcr BTC." : "Neutraler Dollar-Bereich."}`);
  blocks.push({
    title: "Makro-Umfeld & Geopolitik",
    icon: "\uD83C\uDF0D",
    color: rateRisk ? "text-red-500" : highRateEnv ? "text-amber-500" : "text-emerald-500",
    bgColor: rateRisk ? "bg-red-500/5" : highRateEnv ? "bg-amber-500/5" : "bg-emerald-500/5",
    borderColor: rateRisk ? "border-red-500/20" : highRateEnv ? "border-amber-500/20" : "border-emerald-500/20",
    lines: macroLines,
  });

  // 4. Miner & Netzwerk
  const minerLines: string[] = [];
  if (latePhase) {
    minerLines.push(`${msh} Monate post-Halving: Block Reward halbiert seit April 2024 (3.125 BTC). Marginale Miner mit hohen Energiekosten stehen unter Druck.`);
    minerLines.push(`Miner-Kapitulation kann kurzfristig Verkaufsdruck erh\u00f6hen, mittelfristig aber zu Hash-Rate-Konsolidierung und stabileren Netzwerk-Grundlagen f\u00fchren.`);
  } else {
    minerLines.push(`Block Reward: 3.125 BTC seit Halving April 2024. Starke Miner akkumulieren, schwache kapitulieren \u2014 gesunde Marktbereinigung.`);
  }
  if (data.btcPrice < (data.currentMA200 ?? Infinity)) {
    minerLines.push(`Kurs unter MA200: F\u00fcr ineffiziente Miner (Break-Even ~$40\u201360k je nach Energiekosten) wird die Lage angespannt. Miner-Selling erh\u00f6ht tempor\u00e4ren Abgabedruck.`);
  }
  blocks.push({
    title: "Miner & Netzwerk-Gesundheit",
    icon: "\u26CF",
    color: latePhase ? "text-amber-500" : "text-emerald-500",
    bgColor: latePhase ? "bg-amber-500/5" : "bg-emerald-500/5",
    borderColor: latePhase ? "border-amber-500/20" : "border-emerald-500/20",
    lines: minerLines,
  });

  // 5. B\u00e4renmarkt-Bewertung
  const bearLines: string[] = [];
  if (isBearMarket) {
    bearLines.push(`\u26a0 B\u00e4renmarkt-Signale aktiv: Kurs unter MA200, MACD < 0, Fear & Greed im Extreme-Fear-Bereich (${fgi}).`);
    bearLines.push(`Historische B\u00e4renm\u00e4rkte dauerten 12\u201318 Monate mit Drawdowns von -50% bis -80% vom ATH. Defensives Risikomanagement empfohlen.`);
  } else if (isCorrection) {
    bearLines.push(`Korrekturphase: Kurs unter MA200, aber MA50 noch \u00fcber MA200 \u2014 struktureller Aufw\u00e4rtstrend technisch intakt, aber gef\u00e4hrdet.`);
    bearLines.push(`Schl\u00fcssel-Schwelle: R\u00fcckkehr \u00fcber MA200 ($${(data.currentMA200 ?? 0).toLocaleString("en-US", {maximumFractionDigits: 0})}) w\u00fcrde die Korrektur als "gesund" klassifizieren.`);
    if (deathCrossImminent) {
      bearLines.push(`Death Cross droht: Sollte MA50 unter MA200 fallen, verschlechtert sich das Bild strukturell. Dann B\u00e4renmarkt-Wahrscheinlichkeit deutlich erh\u00f6ht.`);
    }
  } else if (isStrongBull) {
    bearLines.push(`Kein B\u00e4renmarkt-Signal. Alle technischen Bedingungen bullisch, Sentiment positiv (F&G: ${fgi}).`);
  } else {
    bearLines.push(`Gemischte Signale: ${bullCount}/4 technische Bedingungen erf\u00fcllt. Weder klarer Bull- noch B\u00e4renmarkt \u2014 \u00dcbergangsphase.`);
    bearLines.push(`F&G Index bei ${fgi} (${data.fearGreedLabel}). Hohe Unsicherheit im Markt \u2014 Position-Sizing und Stop-Losses beachten.`);
  }
  blocks.push({
    title: isBearMarket ? "B\u00e4renmarkt-Einsch\u00e4tzung" : isCorrection ? "Korrektur-Einsch\u00e4tzung" : "Marktregime-Einsch\u00e4tzung",
    icon: isBearMarket ? "\uD83D\uDC3B" : isCorrection ? "\u26a0" : "\u2696",
    color: isBearMarket ? "text-red-500" : isCorrection ? "text-amber-500" : "text-emerald-500",
    bgColor: isBearMarket ? "bg-red-500/5" : isCorrection ? "bg-amber-500/5" : "bg-emerald-500/5",
    borderColor: isBearMarket ? "border-red-500/20" : isCorrection ? "border-amber-500/20" : "border-emerald-500/20",
    lines: bearLines,
  });

  // Overall score text
  const overallScore = bullCount <= 1 ? "Bearish" : bullCount === 2 ? "Neutral-Bearish" : bullCount === 3 ? "Neutral-Bullish" : "Bullish";
  const overallColor = bullCount <= 1 ? "text-red-500" : bullCount === 2 ? "text-amber-500" : bullCount === 3 ? "text-emerald-400" : "text-emerald-500";

  // Chat-Kontext: genau die angezeigten Fazit-Werte (keine neue Berechnung).
  usePublishChatSection("btc", "14", {
    gesamtbewertung: overallScore,
    technischeBedingungen: `${bullCount}/4`,
    kopfzeile: `${bullCount}/4 technische Bedingungen | F&G: ${fgi} (${data.fearGreedLabel}) | Zyklus: Monat ${msh} | Power-Law: ${plDev > 0 ? "+" : ""}${plDev.toFixed(0)}%`,
    ...Object.fromEntries(blocks.map(b => [b.title, b.lines.join(" ")])),
    regime: isBearMarket ? "Bärenmarkt" : isCorrection ? "Korrektur" : isStrongBull ? "starker Bullenmarkt" : "gemischte Signale",
    _auffaelligkeiten: deathCrossImminent ? `Drohendes Death Cross (MA50-MA200-Abstand ${maGapPct.toFixed(1)}%)` : null,
  });

  return (
    <SectionCard number={14} title="Umfassendes Gesamt-Fazit">
      <div className="space-y-4">
        {/* Konfliktmatrix (Future_Work §8) — Anzeige, ändert die Gesamtbewertung nicht */}
        <AssetConflictSummary matrix={btcConflictMatrix(data, { fallback: data.timestamp === BTC_FALLBACK_DATA.timestamp })} />

        {/* Overall verdict banner */}
        <div className={`rounded-lg p-4 border ${
          bullCount <= 1 ? "bg-red-500/10 border-red-500/30" :
          bullCount === 2 ? "bg-amber-500/10 border-amber-500/30" :
          "bg-emerald-500/10 border-emerald-500/30"
        }`}>
          <div className="flex items-center gap-3">
            <div className={`text-3xl font-bold ${overallColor}`}>
              {bullCount <= 1 ? "\uD83D\uDFE5" : bullCount === 2 ? "\uD83D\uDFE7" : bullCount === 3 ? "\uD83D\uDFE8" : "\uD83D\uDFE9"}
            </div>
            <div>
              <div className={`text-lg font-bold ${overallColor}`}>
                Gesamtbewertung: {overallScore}
              </div>
              <div className="text-xs text-muted-foreground">
                {bullCount}/4 technische Bedingungen | F&G: {fgi} ({data.fearGreedLabel}) | Zyklus: Monat {msh} | Power-Law: {plDev > 0 ? "+" : ""}{plDev.toFixed(0)}%
              </div>
            </div>
          </div>
        </div>

        {/* Detail blocks */}
        {blocks.map((block, idx) => (
          <div key={idx} className={`rounded-lg p-3 border ${block.bgColor} ${block.borderColor}`}>
            <div className={`text-sm font-bold mb-2 flex items-center gap-2 ${block.color}`}>
              <span className="text-base">{block.icon}</span>
              {block.title}
            </div>
            <div className="space-y-1.5">
              {block.lines.map((line, li) => (
                <div key={li} className="text-xs text-muted-foreground leading-relaxed">
                  {line}
                </div>
              ))}
            </div>
          </div>
        ))}

        {/* Bottom summary */}
        <div className="bg-muted/20 rounded-lg p-3 border border-border">
          <div className="text-xs font-medium mb-1.5">Zusammenfassung</div>
          <div className="text-xs text-muted-foreground leading-relaxed">
            {isCorrection || isBearMarket ? (
              <>
                Bitcoin bei <span className="text-foreground font-mono">${data.btcPrice.toLocaleString("en-US", {maximumFractionDigits: 0})}</span> befindet sich in einer
                {isBearMarket ? " bärischen Phase" : " Korrektur"} innerhalb des Post-Halving-Zyklus (Monat {msh}).
                {" "}Die Kombination aus {!bc.priceAboveMA200 ? "Kurs unter MA200, " : ""}
                {deathCrossImminent ? "drohendem Death Cross, " : ""}
                {highRateEnv ? `restriktivem Zinsumfeld (FFR ${ffr.toFixed(2)}%), ` : ""}
                {"geopolitischen Risiken (Iran-Eskalation \u2192 Inflationsdruck \u2192 steigende Kapitalmarktzinsen) und BTC-Zinssensitivität "}
                impliziert erhöhtes Downside-Risiko.
                {" "}Schlüssel-Level: Rückkehr über MA200 (${(data.currentMA200 ?? 0).toLocaleString("en-US", {maximumFractionDigits: 0})}) für Entwarnung,
                {" "}Verlust von ${((data.currentMA200 ?? data.btcPrice) * 0.75).toLocaleString("en-US", {maximumFractionDigits: 0})} als Eskalationsschwelle.
              </>
            ) : (
              <>
                Bitcoin bei <span className="text-foreground font-mono">${data.btcPrice.toLocaleString("en-US", {maximumFractionDigits: 0})}</span> zeigt
                {isStrongBull ? " starke bullische Signale" : " gemischte Signale"} in Monat {msh} des Post-Halving-Zyklus.
                {highRateEnv ? ` Das restriktive Zinsumfeld (FFR ${ffr.toFixed(2)}%) bleibt ein Gegenwind-Faktor.` : ""}
                {" "}Geopolitische Risiken (Iran-Eskalation, Inflation, steigende Kapitalmarktzinsen) erhöhen die Unsicherheit.
                {" "}BTC als zinssensitiver Asset-Klasse droht bei weiteren Zinsanstiegen Abgabedruck.
              </>
            )}
          </div>
        </div>
      </div>
    </SectionCard>
  );
}

// === Main Dashboard ===
export default function BTCDashboard() {
  const { theme, toggleTheme } = useTheme();
  const [data, setData] = useState<BTCAnalysis | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  // Geteilter Timeframe zwischen Section 10 (Technische Analyse) und Section 13
  // (Miner-Zone) — EIN Switcher statt zwei unabhängiger Zustände (additiv).
  const [sharedTimeRange, setSharedTimeRange] = useState<TimeRange>("1Y");
  const mainRef = useRef<HTMLDivElement>(null);
  const sectionRefs = useRef<Record<number, HTMLDivElement | null>>({});
  const [, setLocation] = useLocation();

  const analyzeMutation = useMutation({
    mutationFn: async (opts?: { force?: boolean }) => {
      try {
        return await analyzeBTC(opts?.force) as BTCAnalysis;
      } catch {
        return BTC_FALLBACK_DATA;
      }
    },
    onSuccess: (result) => {
      setData(result);
    },
  });

  const handleRefresh = () => {
    analyzeMutation.mutate({ force: true });
  };

  const scrollToSection = useCallback((id: number) => {
    const el = sectionRefs.current[id];
    if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
    setSidebarOpen(false);
  }, []);

  useEffect(() => {
    if (!data) return;
    const hash = window.location.hash;
    const q = hash.includes("?") ? hash.slice(hash.indexOf("?") + 1) : "";
    if (new URLSearchParams(q).get("section") === "13") scrollToSection(13);
  }, [data, scrollToSection]);

  const setSectionRef = useCallback((id: number) => (el: HTMLDivElement | null) => {
    sectionRefs.current[id] = el;
  }, []);

  // Chat-Widget (PR 2, additiv): Kontext nur aus den bereits geladenen BTC-Daten.
  // PR 3: Krypto-Liquidität (3) und Miner-Zone (13) aus der Anzeige + Auffälligkeiten je Sektion.
  const chatLive = useChatSectionData("btc");
  const chatContext = useMemo(() => (data ? enrichChatContext(buildBtcChatContext(data), chatLive) : null), [data, chatLive]);
  const chatSections = useMemo(() => SECTIONS.map(({ id, label }) => ({ id, label })), []);
  const getActiveSectionId = useCallback((): number | null => {
    const top = visibleTopOf(mainRef.current); // sichtbare Oberkante: Main- ODER Window-Scroll
    for (const { id } of chatSections) {
      const el = sectionRefs.current[id];
      if (!el) continue;
      if (el.getBoundingClientRect().bottom > top + 40) return id;
    }
    return null;
  }, [chatSections]);

  return (
    <div className="h-screen flex flex-col bg-background text-foreground overflow-hidden">
      {/* Header */}
      <header className="flex-shrink-0 h-12 border-b border-border bg-card flex items-center justify-between px-3 sm:px-4 z-20">
        <div className="flex items-center gap-3">
          <button
            className="lg:hidden p-1.5 rounded-md hover:bg-muted/50"
            onClick={() => setSidebarOpen(!sidebarOpen)}
          >
            {sidebarOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
          </button>
          <div className="flex items-center gap-2">
            <Bitcoin className="w-5 h-5 text-amber-500" />
            <span className="text-sm font-semibold tracking-tight hidden sm:block">BTC-Analyse</span>
          </div>
        </div>
        <div className="flex items-center gap-3">
          {data && (
            <div className="hidden sm:flex items-center gap-2 text-xs">
              <span className="font-mono tabular-nums font-bold text-amber-500">BTC</span>
              <span className="text-muted-foreground">Bitcoin</span>
              <span className="text-muted-foreground">&bull;</span>
              <span className="font-mono tabular-nums font-semibold">
                ${data.btcPrice.toLocaleString("en-US", { maximumFractionDigits: 0 })}
              </span>
              <button
                onClick={handleRefresh}
                disabled={analyzeMutation.isPending}
                title="Analyse neu laden (Cache leeren)"
                className="ml-1 p-1 rounded hover:bg-muted/50 text-muted-foreground hover:text-foreground disabled:opacity-50 transition-colors"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${analyzeMutation.isPending ? "animate-spin" : ""}`} />
              </button>
            </div>
          )}
          <button
            onClick={() => setLocation("/")}
            className="h-8 px-3 text-xs font-medium bg-muted/50 hover:bg-muted border border-border rounded-md transition-colors flex items-center gap-1.5"
          >
            <ArrowLeft className="w-3 h-3" />
            Aktien
          </button>
          <button
            onClick={toggleTheme}
            className="p-1.5 rounded-md hover:bg-muted/50 transition-colors"
          >
            {theme === "dark" ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>
      </header>

      <div className="flex flex-1 overflow-hidden">
        {/* Sidebar */}
        <aside className={`
          fixed lg:relative inset-y-0 left-0 top-12 lg:top-0 z-30 lg:z-0
          w-52 bg-card border-r border-border
          transition-transform duration-200 ease-in-out
          ${sidebarOpen ? "translate-x-0" : "-translate-x-full lg:translate-x-0"}
          overflow-y-auto overscroll-contain custom-scrollbar
        `}>
          <nav className="py-2 px-2 space-y-0.5">
            {SECTIONS.map((s) => (
              <button
                key={s.id}
                onClick={() => scrollToSection(s.id)}
                disabled={!data}
                className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-md text-xs hover:bg-muted/50 disabled:opacity-30 disabled:cursor-not-allowed transition-colors text-left group"
              >
                <s.icon className="w-3.5 h-3.5 text-muted-foreground flex-shrink-0 group-hover:text-amber-500 transition-colors" />
                <span className="flex-1 truncate">{s.label}</span>
                <span className="text-[10px] font-mono tabular-nums text-muted-foreground/50">{s.id}</span>
              </button>
            ))}
          </nav>
          <div className="px-3 py-3 border-t border-border mt-2">
          </div>
        </aside>

        {/* Sidebar overlay on mobile */}
        {sidebarOpen && (
          <div
            className="fixed inset-0 bg-black/40 z-20 lg:hidden top-12"
            onClick={() => setSidebarOpen(false)}
          />
        )}

        {/* Main content */}
        <main ref={mainRef} className="flex-1 min-w-0 overflow-y-auto overscroll-contain custom-scrollbar pb-16 sm:pb-0">
          {!data && !analyzeMutation.isPending ? (
            <div>
              <BTCWelcomeScreen onAnalyze={() => analyzeMutation.mutate(undefined)} />
              <div className="max-w-5xl mx-auto p-3 sm:p-4"><MinerMapPanel showBtcLink={false} /></div>
            </div>
          ) : analyzeMutation.isPending ? (
            <BTCLoadingScreen />
          ) : analyzeMutation.isError ? (
            <BTCErrorScreen error={analyzeMutation.error} />
          ) : data ? (
            <div className="max-w-5xl mx-auto p-3 sm:p-4 space-y-3">
              <div ref={setSectionRef(1)}><Section1Status data={data} /></div>
              <div ref={setSectionRef(2)}><Section2Halving data={data} /></div>
              <div ref={setSectionRef(3)}><StablecoinLiquidityPanel /></div>
              <div ref={setSectionRef(4)}><Section3Indicators data={data} /></div>
              <div ref={setSectionRef(5)}><Section4PowerLaw data={data} /></div>
              <div ref={setSectionRef(6)}><Section5GWS data={data} /></div>
              <div ref={setSectionRef(7)}><Section6MonteCarlo data={data} /></div>
              <div ref={setSectionRef(8)}><Section7Categories data={data} /></div>
              <div ref={setSectionRef(9)}><Section8CycleAssessment data={data} /></div>
              <div ref={setSectionRef(10)}><Section9FinalEstimate data={data} /></div>
              <div ref={setSectionRef(11)}><Section10TechnicalChart data={data} timeRange={sharedTimeRange} onTimeRangeChange={setSharedTimeRange} /></div>
              <div ref={setSectionRef(12)}><Section11FearGreed data={data} /></div>
              <div ref={setSectionRef(13)}>
                <Section13Miner data={data} timeRange={sharedTimeRange} onTimeRangeChange={setSharedTimeRange} />
                <div className="mt-3"><MinerMapPanel showBtcLink={false} /></div>
              </div>
              <div ref={setSectionRef(14)}><Section12Fazit data={data} /></div>
              <div className="pb-8" />
            </div>
          ) : null}
        </main>
      </div>
      <ChatWidget
        dashboard="btc"
        context={chatContext}
        sections={chatSections}
        getActiveSectionId={getActiveSectionId}
        onJumpToSection={scrollToSection}
        suggestions={["Fasse die BTC-Analyse in 5 Punkten zusammen", "Wie ist der Kurs zum Power-Law einzuordnen?", "Was sagt die Monte-Carlo-Spanne?"]}
      />
    </div>
  );
}

function BTCWelcomeScreen({ onAnalyze }: { onAnalyze: () => void }) {
  const [, setLocation] = useLocation();
  return (
    <div className="flex items-center justify-center min-h-full p-8">
      <div className="max-w-lg text-center space-y-6">
        <div className="flex justify-center">
          <Bitcoin className="w-12 h-12 text-amber-500 opacity-60" />
        </div>
        <div>
          <h1 className="text-xl font-semibold">BTC-Analyse</h1>
          <p className="text-sm text-muted-foreground mt-2 leading-relaxed">
            Umfassende Bitcoin-Bewertung mit Power-Law-Modell, Monte Carlo Simulation,
            Halving-Zyklus-Analyse und 7-Indikatoren-Scoring plus Liquiditätsblock.
          </p>
        </div>
        <div className="flex flex-col items-center gap-3">
          <button
            onClick={onAnalyze}
            className="px-6 py-3 rounded-lg bg-amber-500 text-white font-semibold hover:bg-amber-600 transition-colors flex items-center gap-2"
          >
            <Bitcoin className="w-4 h-4" />
            BTC-Analyse starten
          </button>
          <button
            onClick={() => setLocation("/")}
            className="text-xs text-muted-foreground hover:text-foreground transition-colors flex items-center gap-1"
          >
            <ArrowLeft className="w-3 h-3" />
            Zurück zur Aktien-Analyse
          </button>
        </div>
        <div className="flex items-center gap-2 justify-center text-[10px] text-muted-foreground/50">
          <ChevronRight className="w-3 h-3" />
          Daten von CoinGecko, FRED, Yahoo Finance
        </div>
      </div>
    </div>
  );
}

function BTCLoadingScreen() {
  return (
    <div className="flex items-center justify-center min-h-full p-8">
      <div className="text-center space-y-4">
        <div className="w-8 h-8 border-2 border-amber-500 border-t-transparent rounded-full animate-spin mx-auto" />
        <div>
          <div className="text-sm font-medium">Bitcoin wird analysiert...</div>
          <div className="text-xs text-muted-foreground mt-1">Power-Law, Monte Carlo, Indikatoren</div>
        </div>
      </div>
    </div>
  );
}

function BTCErrorScreen({ error }: { error: Error }) {
  return (
    <div className="flex items-center justify-center min-h-full p-8">
      <div className="text-center space-y-3 max-w-sm">
        <div className="text-red-500 text-xl">&#9888;</div>
        <div className="text-sm font-medium">BTC-Analyse fehlgeschlagen</div>
        <div className="text-xs text-muted-foreground">{error.message}</div>
      </div>
    </div>
  );
}
