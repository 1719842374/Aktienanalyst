import { useState } from "react";
import { ChevronRight, FileSearch, Info } from "lucide-react";
import type { FragilityIndex } from "@shared/schema";
import {
  FRAGILITY_KI_TITLE,
  fragilityMiniDigits,
  fragilityPhase,
  levelStyle,
  miniAria,
  miniShortReason,
  miniShowsKi,
  miniTooltipLines,
} from "@/lib/fragility/fragilityView";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

export interface FragilityMiniProps {
  fragility: FragilityIndex | undefined;
  refreshing?: boolean;
  onJump: () => void;
  /** side = rechts neben dem Podcast ab sm. below = volle Breite darunter. */
  layout: "side" | "below";
}

/**
 * Kompaktes S1-Element. Wert gerundet mit Math.round.
 * Die Stufe bleibt fragility.level des ungerundeten Werts.
 */
export function FragilityMini({ fragility, refreshing = false, onJump, layout }: FragilityMiniProps) {
  const phase = fragilityPhase(fragility, refreshing);
  const [help, setHelp] = useState(false);
  const lines = miniTooltipLines(fragility, phase);
  const showValue = (phase === "ready" || phase === "refreshing") && fragility?.value != null && Number.isFinite(fragility.value);
  const style = levelStyle(showValue ? fragility?.level ?? null : null);
  const ki = miniShowsKi(fragility);
  return (
    <TooltipProvider delayDuration={200}>
      <div
        data-testid="fragility-mini"
        data-state={phase}
        data-layout={layout}
        className={cn("min-w-0", layout === "below" ? "w-full" : "w-full sm:w-auto", phase === "refreshing" && "opacity-60")}
      >
        <div className={cn(
          "flex items-stretch gap-1 rounded-lg border border-card-border bg-card",
          layout === "below" ? "w-full" : "w-full sm:w-auto",
        )}>
          <button
            type="button"
            onClick={onJump}
            aria-label={miniAria(fragility, phase)}
            className="min-h-11 flex-1 flex items-center gap-2 px-3 text-left rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className={cn("h-2 w-2 rounded-full shrink-0", style.dot)} aria-hidden />
            <span className="text-[10px] uppercase tracking-wider text-muted-foreground">Fragilitätsindex</span>
            {phase === "loading" ? (
              <span className="h-5 w-10 rounded bg-muted animate-pulse" data-testid="fragility-mini-skeleton" />
            ) : (
              <span className={cn("text-2xl font-bold font-mono tabular-nums leading-none", style.text)} data-testid="fragility-mini-value">
                {showValue && fragility?.value != null ? fragilityMiniDigits(fragility.value) : "n/a"}
              </span>
            )}
            {!showValue && phase !== "loading" ? (
              <span className="text-[10px] text-muted-foreground truncate" data-testid="fragility-mini-reason">
                {miniShortReason(fragility, phase)}
              </span>
            ) : null}
            {ki ? (
              <span
                data-testid="fragility-mini-ki"
                title={FRAGILITY_KI_TITLE}
                className="inline-flex items-center text-violet-700 dark:text-violet-200"
              >
                <FileSearch className="w-[9.5px] h-[9.5px]" aria-hidden />
                <span className="sr-only">KI-extrahiert</span>
              </span>
            ) : null}
            {phase === "loading" ? null : <ChevronRight className="w-4 h-4 text-muted-foreground ml-auto shrink-0" aria-hidden />}
          </button>
          {phase === "loading" ? null : (
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  aria-label="Hinweis zum Fragilitätsindex"
                  aria-expanded={help}
                  onClick={() => setHelp((open) => !open)}
                  className="min-h-11 px-2 text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-r-lg"
                >
                  <Info className="w-3.5 h-3.5" aria-hidden />
                </button>
              </TooltipTrigger>
              <TooltipContent className="hidden sm:block max-w-xs text-xs space-y-1">
                {lines.map((line) => <p key={line}>{line}</p>)}
              </TooltipContent>
            </Tooltip>
          )}
        </div>
        {help ? (
          <div data-testid="fragility-mini-inline" className="sm:hidden mt-1 rounded-md border border-border bg-muted/20 px-2 py-1.5 text-[10px] text-muted-foreground space-y-1">
            {lines.map((line) => <p key={line}>{line}</p>)}
          </div>
        ) : null}
      </div>
    </TooltipProvider>
  );
}
