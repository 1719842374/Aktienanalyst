/**
 * Sektion 21 / Badge 13a sitzt nach S13. PDF sortiert wie SECTIONS.
 * Ausführen: npx tsx --tsconfig script/tsconfig.jsx.json script/test-fragility-sections.ts
 */
import React from "react";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { FRAGILITY_SECTION_BADGE, FRAGILITY_SECTION_ID, STOCK_SECTION_IDS } from "../shared/ui-locale";
import { buildStockChatContext, STOCK_SECTION_LABELS } from "../shared/chat-context";
import { orderSectionsForPdf, pdfSectionCaption } from "../client/src/lib/exportPdf";
import { FragilityIndexSection } from "../client/src/components/sections/FragilityIndexSection";
import type { StockAnalysis } from "../shared/schema";

let failed = 0;
function check(name: string, condition: boolean, detail?: string) {
  if (condition) console.log(`  ✅ ${name}`);
  else {
    failed++;
    console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

console.log("\n=== Reihenfolge ===");
{
  const dash = readFileSync("client/src/pages/Dashboard.tsx", "utf8");
  const start = dash.indexOf("const SECTIONS");
  const end = dash.indexOf("];", start);
  const block = dash.slice(start, end);
  const ids = [...block.matchAll(/id: (FRAGILITY_SECTION_ID|\d+)/g)].map((match) => (
    match[1] === "FRAGILITY_SECTION_ID" ? FRAGILITY_SECTION_ID : Number(match[1])
  ));
  check("Sidebar-Reihenfolge ist STOCK_SECTION_IDS", ids.join() === [...STOCK_SECTION_IDS].join(), ids.join());
  check("Badge 13a nur an der neuen Sektion", block.includes(`badge: FRAGILITY_SECTION_BADGE`) && !block.includes('badge: "14"'));
  const moatAt = dash.indexOf('sectionLabel="Moat / Porter"');
  const fragAt = dash.indexOf('sectionLabel="Fragilitätsindex"');
  const pestAt = dash.indexOf('sectionLabel="PESTEL"');
  check("DOM: Moat, dann Fragilität, dann PESTEL", moatAt > 0 && fragAt > moatAt && pestAt > fragAt);
  check("S13 bleibt MoatPorterSection", dash.includes("<MoatPorterSection data={data} />"));
  check("gatesSectionId bleibt 20", dash.includes("gatesSectionId: 20"));
}

console.log("\n=== PDF ===");
{
  const ordered = orderSectionsForPdf([
    { id: 14, label: "pestel" },
    { id: 21, label: "frag" },
    { id: 20, label: "sum" },
    { id: 13, label: "moat" },
    { id: 1, label: "exec" },
  ]);
  check("PDF 13 → 21 → 14, 20 am Ende", ordered.map((row) => row.id).join() === "1,13,21,14,20");
  check("Beschriftung 13a", pdfSectionCaption(21, "FRAGILITÄTSINDEX") === "13a · FRAGILITÄTSINDEX");
  check("S13-Beschriftung unverändert numerisch", pdfSectionCaption(13, "MOAT & PORTER'S FIVE FORCES") === "13 · MOAT & PORTER'S FIVE FORCES");
  check("S14 bleibt 14", pdfSectionCaption(14, "PESTEL") === "14 · PESTEL");
  const ids = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20];
  const sorted = orderSectionsForPdf(ids.map((id) => ({ id }))).map((row) => row.id);
  check("1–20 ohne 21 behalten die numerische Reihenfolge", sorted.join() === ids.join());
}

console.log("\n=== Chat ===");
{
  const ctx = buildStockChatContext({ ticker: "AAPL" } as StockAnalysis);
  check("Chat-IDs", ctx.sections.map((s) => s.id).join() === [...STOCK_SECTION_IDS].join());
  const frag = ctx.sections.find((s) => s.id === FRAGILITY_SECTION_ID);
  check("Label Fragilitätsindex", frag?.label === "Fragilitätsindex" && STOCK_SECTION_LABELS[21] === "Fragilitätsindex");
  check("ohne Feld: Soll-Satz, kein erfundener Wert", frag?.facts.fragilityStatus === "n/a – Referenzset v1 fehlt" && frag?.facts.fragilityGrund === "n/a – Referenzset v1 fehlt" && frag?.facts.fragilityWert === null);
  const moat = ctx.sections.findIndex((s) => s.id === 13);
  const next = ctx.sections[moat + 1];
  check("direkt nach 13", next?.id === 21);
  check("Zusammenfassung bleibt 20", ctx.sections[ctx.sections.length - 1]?.id === 20);
}

console.log("\n=== Sektion rendert ===");
{
  const markup = renderToStaticMarkup(React.createElement(FragilityIndexSection, {
    data: { ticker: "AAPL" } as StockAnalysis,
  }));
  check("Badge 13a", markup.includes('data-testid="section-13a"') && markup.includes("13a"));
  check("Titel", markup.includes("FRAGILITÄTSINDEX"));
  check("n/a Referenzset oder noch nicht berechnet", markup.includes("Noch nicht berechnet") || markup.includes("Referenzset"));
  check("Karte steckt in der Sektion", markup.includes('data-testid="fragility-card"'));
}

if (failed > 0) {
  console.error(`\n${failed} Checks fehlgeschlagen`);
  process.exit(1);
}
console.log("\nSektions-Checks grün");
