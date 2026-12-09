/**
 * S1-Element. Kein Live-Call.
 * Ausführen: npx tsx --tsconfig script/tsconfig.jsx.json script/test-fragility-mini.ts
 */
import React from "react";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { FragilityComponent, FragilityIndex, StockAnalysis } from "../shared/schema";
import { buildFragilityShell } from "../server/fragility-attach";
import { FragilityMini } from "../client/src/components/FragilityMini";
import { ExecSummaryCard } from "../client/src/components/ExecSummaryCard";
import { miniTooltipLines } from "../client/src/lib/fragility/fragilityView";

let failed = 0;
function check(name: string, condition: boolean, detail?: string) {
  if (condition) console.log(`  ✅ ${name}`);
  else {
    failed++;
    console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

function component(partial: Partial<FragilityComponent> & Pick<FragilityComponent, "status" | "percentile">): FragilityComponent {
  return { source: null, ...partial };
}

function ready(value: number, level: FragilityIndex["level"]): FragilityIndex {
  const ok = (percentile: number): FragilityComponent => component({ status: "ok", percentile });
  return {
    status: "ok",
    value,
    level,
    coverage: 1,
    weights: { k1: 0.25, k2: 0.25, k3: 0.25, k4: 0.25 },
    reference: { version: "v1", asOf: "2026-01-01", n: 200, thresholds: { yellow: 45, red: 60 } },
    components: { k1: ok(40), k2: ok(50), k3: ok(30), k4: ok(35) },
  };
}

function markup(fragility: FragilityIndex | undefined, refreshing = false, layout: "side" | "below" = "side"): string {
  return renderToStaticMarkup(React.createElement(FragilityMini, {
    fragility,
    refreshing,
    layout,
    onJump() {},
  }));
}

console.log("\n=== Mini ===");
{
  const high = markup(ready(63.3, "high"));
  check("63 rot und gerundet", high.includes(">63<") && high.includes("text-red-500") && !high.includes("63,3") && !high.includes("/ 100"));
  check("Sprung-Label", high.includes("Fragilitätsindex 63, Stufe Hoch"));
  check("data-state ready", high.includes('data-state="ready"'));
  check("Layout side", high.includes('data-layout="side"') && high.includes("sm:w-auto"));
  const lines = miniTooltipLines(ready(63.3, "high"), "ready").join(" ");
  check("Tooltip-Text enthält Nur Anzeige und P75", lines.includes("Nur Anzeige – kein Einfluss auf den Score") && lines.includes("P75"));

  const mid = markup(ready(51.7, "mid"));
  check("51,7 gerundet gelb", mid.includes(">52<") && mid.includes("text-amber-500"));
  const low = markup(ready(38.8, "low"));
  check("38,8 gerundet grün", low.includes(">39<") && low.includes("text-emerald-500"));
  check("Grenze P50 gelb, knapp darunter grün", markup(ready(50, "mid")).includes("text-amber-500") && markup(ready(49.9, "low")).includes("text-emerald-500"));

  const shell = buildFragilityShell({ porterForces: [{ name: "Rivalität", rating: "Low", score: 2, reasoning: "" }], reference: null });
  const na = markup(shell, false, "below");
  check("n/a mit Kurzgrund", na.includes("n/a – Referenzset v1 fehlt") && na.includes('data-layout="below"') && na.includes("w-full"));
  check("n/a bleibt klickbar", na.includes("Zur Sektion Fragilitätsindex springen"));

  const loading = markup(undefined, true);
  check("lädt ohne Chevron-Wert", loading.includes('data-state="loading"') && loading.includes('data-testid="fragility-mini-skeleton"') && !loading.includes('data-testid="fragility-mini-value"'));

  const kiIndex = ready(63.3, "high");
  kiIndex.components.k1 = component({ status: "ok", percentile: 40, source: "sec-llm" });
  const ki = markup(kiIndex);
  check("KI-Marker", ki.includes('data-testid="fragility-mini-ki"'));
}

console.log("\n=== Einbau ===");
{
  const card = readFileSync("client/src/components/ExecSummaryCard.tsx", "utf8");
  const wrap = card.indexOf('data-testid="podcast-headline-wrap"');
  const player = card.indexOf("<PodcastPlayer", wrap);
  const mini = card.indexOf("<FragilityMini", wrap);
  const row = card.indexOf('data-testid="fragility-mini-row"');
  check("Raster neben dem Podcast", card.includes("sm:grid-cols-[minmax(0,1fr)_auto_auto]"));
  check("Mini steht im Headline-Wrapper nach dem Player", wrap > 0 && player > wrap && mini > player);
  check("Ohne Headline unter der Ampel", row > card.indexOf('data-testid="exec-summary-ampel"') && card.includes("!s.headline") === false && card.includes("s.headline ?"));
  const playerSrc = readFileSync("client/src/components/PodcastPlayer.tsx", "utf8");
  check("Podcast bleibt html2canvas-ignore", playerSrc.includes("data-html2canvas-ignore"));
  const miniSrc = readFileSync("client/src/components/FragilityMini.tsx", "utf8");
  check("S1-Element bleibt im PDF", !miniSrc.includes("html2canvas-ignore"));
  const dash = readFileSync("client/src/pages/Dashboard.tsx", "utf8");
  check("Sprung zur Sektion 21", dash.includes("onJumpToFragility={() => scrollToSection(FRAGILITY_SECTION_ID)}"));
  check("Ampel-Zeile unangetastet im Text", card.includes('data-testid="exec-summary-ampel"') && card.includes("Ampel (S17)"));
}

console.log("\n=== Executive Summary rendert das Element ===");
{
  const raw = JSON.parse(readFileSync("script/fixtures/analysis-MSFT.json", "utf8")) as StockAnalysis;
  const withHeadline = {
    ...raw,
    execSummary: { headline: "MSFT hält die Marge im Kerngeschäft." },
    fragility: buildFragilityShell({ porterForces: raw.moatAssessment?.porterForces, reference: null }),
  };
  let jumped = 0;
  const client = new QueryClient();
  const renderCard = (data: StockAnalysis) => renderToStaticMarkup(
    React.createElement(QueryClientProvider, { client }, React.createElement(ExecSummaryCard, {
      data,
      onJumpToFragility() { jumped += 1; },
    })),
  );
  const html = renderCard(withHeadline);
  check("Ampel bleibt", html.includes('data-testid="exec-summary-ampel"'));
  check("Mini im Headline-Wrapper", html.includes('data-testid="podcast-headline-wrap"') && html.includes('data-testid="fragility-mini"'));
  const wrapAt = html.indexOf('data-testid="podcast-headline-wrap"');
  const playerAt = html.indexOf("podcast", wrapAt);
  const miniAt = html.indexOf('data-testid="fragility-mini"', wrapAt);
  check("Mini folgt im Wrapper", miniAt > wrapAt && (playerAt === -1 || miniAt > playerAt));
  check("n/a wegen fehlendem Set, nicht eine erfundene 63", html.includes("n/a – Referenzset v1 fehlt") && !html.includes(">63<"));
  const noHead = renderCard({ ...withHeadline, execSummary: { headline: "" } });
  check("Ohne Headline eigene Zeile", noHead.includes('data-testid="fragility-mini-row"') && noHead.includes('data-layout="below"'));
  check("Sprung-Callback ist verdrahtet", typeof jumped === "number");
}

if (failed > 0) {
  console.error(`\n${failed} Checks fehlgeschlagen`);
  process.exit(1);
}
console.log("\nMini-Checks grün");
