import { useState } from "react";
import { AlertTriangle, ChevronDown, ChevronUp, Eye, FileSearch, Info, RotateCcw } from "lucide-react";
import type { FragilityIndex } from "@shared/schema";
import { FRAGILITY_COMPONENT_KEYS, type FragilityKey } from "@shared/fragility-contract";
import {
  FRAGILITY_ERROR,
  FRAGILITY_ERROR_REST,
  FRAGILITY_K_HELP,
  FRAGILITY_KI_TITLE,
  FRAGILITY_LEVEL_HELP,
  FRAGILITY_LOADING,
  FRAGILITY_ONLY_DISPLAY,
  FRAGILITY_UNCOMPUTED,
  FRAGILITY_UNCOMPUTED_DETAIL,
  K3_STUFE_LABELS,
  componentView,
  coverageBlocks,
  coveragePct,
  fragilityFooter,
  fragilityPhase,
  fragilitySectionDigits,
  levelStyle,
  markerPct,
  naBand,
  nearThreshold,
  scaleZones,
} from "@/lib/fragility/fragilityView";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

export interface FragilityIndexCardProps {
  fragility: FragilityIndex | undefined;
  refreshing?: boolean;
  onRefresh?: () => void;
  /** In der Sektion trägt die SectionCard den Titel. */
  showHeading?: boolean;
}

const HATCH = "bg-[repeating-linear-gradient(135deg,transparent,transparent_3px,hsl(var(--muted-foreground)/0.4)_3px,hsl(var(--muted-foreground)/0.4)_4px)]";

export function FragilityIndexCard({ fragility, refreshing = false, onRefresh, showHeading = true }: FragilityIndexCardProps) {
  const phase = fragilityPhase(fragility, refreshing);
  return (
    <TooltipProvider delayDuration={200}>
      <section
        data-testid="fragility-card"
        data-state={phase}
        className={cn(
          "rounded-lg border border-border/60 bg-muted/10 p-3 space-y-3",
          phase === "refreshing" && "opacity-60",
          phase === "error" && "border-red-500/35",
        )}
      >
        <Header showHeading={showHeading} phase={phase} />
        {phase === "loading" ? <LoadingState /> : null}
        {phase === "uncomputed" ? <UncomputedState /> : null}
        {phase === "error" ? <ErrorState fragility={fragility} onRefresh={onRefresh} /> : null}
        {phase === "ready" || phase === "na" || phase === "refreshing" ? (
          fragility ? <Body fragility={fragility} /> : null
        ) : null}
        <Footer phase={phase} fragility={fragility} />
      </section>
    </TooltipProvider>
  );
}

function Header({ showHeading, phase }: { showHeading: boolean; phase: ReturnType<typeof fragilityPhase> }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div className="min-w-0">
        {showHeading ? (
          <h3 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">Fragilitätsindex</h3>
        ) : null}
        <p className="text-[10px] text-muted-foreground">Konzentrationsrisiko · 0–100 · höher = fragiler</p>
      </div>
      <div className="flex items-center gap-1.5">
        {phase === "loading" ? <Chip testId="fragility-phase-chip">wird berechnet</Chip> : null}
        {phase === "refreshing" ? <Chip testId="fragility-phase-chip">wird aktualisiert</Chip> : null}
        <span
          data-testid="fragility-only-display"
          className="inline-flex items-center gap-1 text-[10px] font-medium border border-border rounded px-1.5 py-0.5 bg-muted/40"
        >
          <Eye className="w-[11px] h-[11px]" aria-hidden />
          Nur Anzeige
        </span>
      </div>
    </div>
  );
}

function Chip({ children, testId }: { children: string; testId?: string }) {
  return (
    <span data-testid={testId} className="text-[10px] font-medium border border-border rounded px-1.5 py-0.5 bg-muted/40">
      {children}
    </span>
  );
}

function LoadingState() {
  return (
    <div data-testid="fragility-loading" className="space-y-3" aria-busy="true">
      <div className="grid grid-cols-1 sm:grid-cols-[150px_minmax(0,1fr)_190px] gap-3.5">
        <div className="h-16 rounded-md bg-muted animate-pulse" />
        <div className="h-16 rounded-md bg-muted animate-pulse" />
        <div className="h-16 rounded-md bg-muted animate-pulse" />
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
        {FRAGILITY_COMPONENT_KEYS.map((key) => (
          <div key={key} className="h-24 rounded-lg bg-muted animate-pulse" />
        ))}
      </div>
    </div>
  );
}

function UncomputedState() {
  return (
    <div data-testid="fragility-uncomputed" className="rounded-md border border-border bg-muted/30 px-3 py-2 text-xs text-muted-foreground space-y-1">
      <div className="font-medium text-foreground/80">{FRAGILITY_UNCOMPUTED}</div>
      <p>{FRAGILITY_UNCOMPUTED_DETAIL}</p>
    </div>
  );
}

function ErrorState({ fragility, onRefresh }: { fragility: FragilityIndex | undefined; onRefresh?: () => void }) {
  return (
    <div data-testid="fragility-error" className="rounded-md border border-red-500/35 bg-red-500/8 px-3 py-2 text-xs space-y-2">
      <div className="flex items-start gap-2">
        <AlertTriangle className="w-4 h-4 text-red-500 shrink-0 mt-0.5" aria-hidden />
        <div>
          <div className="font-medium">{FRAGILITY_ERROR}</div>
          <p className="text-muted-foreground mt-0.5">{FRAGILITY_ERROR_REST}</p>
          {fragility?.error ? <p className="text-muted-foreground mt-1">{fragility.error}</p> : null}
        </div>
      </div>
      <button
        type="button"
        onClick={onRefresh}
        className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-[11px] hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <RotateCcw className="w-3 h-3" aria-hidden />
        Neu analysieren
      </button>
    </div>
  );
}

function Body({ fragility }: { fragility: FragilityIndex }) {
  const phase = fragilityPhase(fragility, false);
  const band = phase === "na" || fragility.status === "na" || fragility.value == null ? naBand(fragility) : null;
  return (
    <>
      {band ? (
        <div data-testid="fragility-na-reason" className="rounded-md border border-amber-500/35 bg-amber-500/8 px-3 py-2 text-xs">
          <div className="font-medium">{band.title}</div>
          <p className="text-muted-foreground mt-0.5">{band.detail}</p>
        </div>
      ) : null}
      <ScoreRow fragility={fragility} />
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
        {FRAGILITY_COMPONENT_KEYS.map((key) => (
          <ComponentCard key={key} fragility={fragility} componentKey={key} />
        ))}
      </div>
    </>
  );
}

function ScoreRow({ fragility }: { fragility: FragilityIndex }) {
  const style = levelStyle(fragility.value == null ? null : fragility.level);
  const zones = scaleZones(fragility.reference.thresholds);
  const marker = markerPct(fragility.value);
  const near = nearThreshold(fragility.value, fragility.reference.thresholds);
  const pct = coveragePct(fragility);
  const [help, setHelp] = useState(false);
  return (
    <div className="grid grid-cols-1 sm:grid-cols-[150px_minmax(0,1fr)_190px] gap-3.5 sm:gap-5 items-center">
      <div>
        <div className="flex items-baseline gap-1">
          <span data-testid="fragility-score" className={cn("text-4xl font-bold font-mono tabular-nums", style.text)}>
            {fragility.value == null ? "n/a" : fragilitySectionDigits(fragility.value)}
          </span>
          <span className="text-sm text-muted-foreground">/ 100</span>
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-1">
          <span data-testid="fragility-level" className={cn("inline-flex rounded border px-1.5 py-0.5 text-[10px] font-medium", style.chip)}>
            {style.label}
          </span>
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                aria-label="Erklärung der Stufe"
                aria-expanded={help}
                onClick={() => setHelp((open) => !open)}
                className="inline-flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <Info className="w-3.5 h-3.5" aria-hidden />
              </button>
            </TooltipTrigger>
            <TooltipContent className="hidden sm:block max-w-xs text-xs">{FRAGILITY_LEVEL_HELP}</TooltipContent>
          </Tooltip>
          {near ? (
            <span className="inline-flex rounded border border-amber-500/20 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-medium text-amber-500">
              Grenzbereich ±5
            </span>
          ) : null}
        </div>
        {help ? <p className="sm:hidden mt-1 text-[10px] text-muted-foreground">{FRAGILITY_LEVEL_HELP}</p> : null}
      </div>
      <div data-testid="fragility-scale">
        {zones && fragility.reference.thresholds ? (
          <>
            <div className="relative h-3 rounded-full overflow-hidden flex">
              <div className="h-full bg-emerald-500/30" style={{ width: `${zones.green}%` }} />
              <div className="h-full bg-amber-500/30" style={{ width: `${zones.amber}%` }} />
              <div className="h-full bg-red-500/30" style={{ width: `${zones.red}%` }} />
              {marker != null ? (
                <span className={cn("absolute -top-1 h-5 w-0 border-x-4 border-x-transparent border-b-8", style.text === "text-emerald-500" ? "border-b-emerald-500" : style.text === "text-amber-500" ? "border-b-amber-500" : style.text === "text-red-500" ? "border-b-red-500" : "border-b-muted-foreground")} style={{ left: `calc(${marker}% - 4px)` }} />
              ) : null}
            </div>
            <div className="mt-1 flex justify-between text-[10px] font-mono tabular-nums text-muted-foreground">
              <span>0</span>
              <span>{fragilitySectionDigits(fragility.reference.thresholds.yellow)}</span>
              <span>{fragilitySectionDigits(fragility.reference.thresholds.red)}</span>
              <span>100</span>
            </div>
          </>
        ) : (
          <>
            <div className={cn("h-3 rounded-full", HATCH)} />
            <p className="mt-1 text-[10px] text-muted-foreground">Skala folgt mit dem Referenzset</p>
          </>
        )}
      </div>
      <div data-testid="fragility-coverage">
        <div className={cn("text-xs font-medium", pct < 75 ? "text-red-500" : "text-foreground")}>Abdeckung {pct} %</div>
        <div className="mt-1 grid grid-cols-4 gap-1">
          {coverageBlocks(fragility).map((block) => (
            <div
              key={block.k}
              className={cn(
                "h-6 rounded text-[10px] font-mono flex items-center justify-center border",
                block.present ? "bg-primary/30 border-primary/50" : cn("border-dashed border-border", HATCH),
              )}
            >
              {block.k.toUpperCase()}
            </div>
          ))}
        </div>
        <p className="mt-1 text-[10px] text-muted-foreground">Mindestabdeckung 75 % · K1 Pflicht</p>
      </div>
    </div>
  );
}

function ComponentCard({ fragility, componentKey }: { fragility: FragilityIndex; componentKey: FragilityKey }) {
  const [open, setOpen] = useState(false);
  const view = componentView(componentKey, fragility.components[componentKey], fragility.weights[componentKey]);
  const percentile = fragility.components[componentKey].percentile;
  const width = view.naReason ? 0 : markerPct(percentile) ?? 0;
  const dashed = view.naReason != null;
  return (
    <div
      data-testid={`fragility-component-${componentKey}`}
      className={cn(
        "rounded-lg border p-2.5 space-y-1.5 min-w-0",
        dashed ? "border-dashed border-border bg-transparent" : "border-card-border bg-card",
      )}
    >
      <div className="flex items-center gap-1.5 text-[10px]">
        <span className="font-semibold">{componentKey.toUpperCase()}</span>
        <span className="text-muted-foreground truncate flex-1">{view.title}</span>
        <span className="font-mono tabular-nums text-muted-foreground">{view.weightLabel}</span>
      </div>
      <div className="text-xl font-bold font-mono tabular-nums">{view.percentileLabel}</div>
      <p className="text-[10px] text-muted-foreground">{view.hint}</p>
      <div className="relative h-1.5 rounded-full bg-muted">
        <div className="absolute inset-y-0 left-0 rounded-full bg-primary/60" style={{ width: `${width}%` }} />
        {componentKey !== "k4" ? (
          <>
            <span className="absolute top-0 h-1.5 w-px bg-foreground/40" style={{ left: "50%" }} />
            <span className="absolute top-0 h-1.5 w-px bg-foreground/40" style={{ left: "75%" }} />
          </>
        ) : null}
      </div>
      <p className="text-[11px]">{view.headline}</p>
      {view.naReason ? <p className="text-[10px] italic text-muted-foreground">{view.naReason}</p> : null}
      {componentKey === "k3" ? <StufeBar active={view.stufeIndex} /> : null}
      {view.flags.length > 0 ? (
        <div className="flex flex-wrap gap-1">
          {view.flags.map((flag) => (
            <span
              key={flag}
              className={cn(
                "rounded border px-1 py-0.5 text-[10px]",
                flag === "Distributor"
                  ? "border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-300"
                  : "border-border bg-muted/40 text-muted-foreground",
              )}
            >
              {flag}
            </span>
          ))}
        </div>
      ) : null}
      {view.ki ? (
        <span
          data-testid="fragility-ki-badge"
          title={FRAGILITY_KI_TITLE}
          className="inline-flex items-center gap-1 rounded border border-violet-500/40 bg-violet-500/10 px-1 text-[10px] font-medium text-violet-700 dark:text-violet-200"
        >
          <FileSearch className="w-2.5 h-2.5" aria-hidden />
          KI-extrahiert
        </span>
      ) : null}
      <div className={cn("space-y-1", open ? "block" : "hidden sm:block")}>
        {view.facts.length > 0 ? (
          <p className="font-mono text-[10px] text-muted-foreground">{view.facts.join(" · ")}</p>
        ) : null}
        {view.chips.length > 0 ? (
          <div className="flex flex-wrap gap-1">
            {view.chips.map((chip) => (
              <span key={chip} className="rounded border border-border bg-muted/30 px-1 py-0.5 text-[10px]">{chip}</span>
            ))}
          </div>
        ) : null}
        {view.band ? <p className="text-[10px] italic text-muted-foreground">{view.band}</p> : null}
      </div>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="inline-flex items-center gap-1 text-[10px] text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded"
      >
        {open ? <ChevronUp className="w-3 h-3" aria-hidden /> : <ChevronDown className="w-3 h-3" aria-hidden />}
        Details & Erklärung
      </button>
      {open ? <p className="text-[10px] leading-relaxed text-muted-foreground">{FRAGILITY_K_HELP[componentKey]}</p> : null}
    </div>
  );
}

function StufeBar({ active }: { active: number | null }) {
  return (
    <div className="grid grid-cols-5 gap-0.5" data-testid="fragility-k3-stufen">
      {K3_STUFE_LABELS.map((label, index) => (
        <span
          key={label}
          className={cn(
            "truncate rounded px-0.5 py-0.5 text-center text-[9px] border",
            active === index ? "border-primary bg-primary/15 font-medium" : "border-border text-muted-foreground",
          )}
        >
          {label}
        </span>
      ))}
    </div>
  );
}

function Footer({ phase, fragility }: { phase: ReturnType<typeof fragilityPhase>; fragility: FragilityIndex | undefined }) {
  if (phase === "loading") {
    return <p className="text-[10px] text-muted-foreground">{FRAGILITY_LOADING}</p>;
  }
  return (
    <div className="space-y-1 text-[10px] text-muted-foreground">
      <p className="inline-flex items-start gap-1">
        <Eye className="w-3 h-3 mt-0.5 shrink-0" aria-hidden />
        <span>{FRAGILITY_ONLY_DISPLAY}</span>
      </p>
      {phase === "error" || phase === "uncomputed" ? null : <p>{fragilityFooter(fragility)}</p>}
    </div>
  );
}
