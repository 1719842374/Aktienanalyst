/**
 * Innenansicht der Fragilitätskarte, ohne Browser.
 * Ausführen: npx tsx --tsconfig script/tsconfig.jsx.json script/test-fragility-card.ts
 */
import React from "react";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import type { FragilityComponent, FragilityIndex } from "../shared/schema";
import { buildFragilityShell } from "../server/fragility-attach";
import { FRAGILITY_REFERENCE_MISSING } from "../shared/fragility-contract";
import { FragilityIndexCard } from "../client/src/components/sections/FragilityIndexCard";
import { fragilityPhase, levelTooltipText, naBand } from "../client/src/lib/fragility/fragilityView";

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

function index(partial: Partial<FragilityIndex> & Pick<FragilityIndex, "status" | "value">): FragilityIndex {
  const ok = (percentile: number): FragilityComponent => component({ status: "ok", percentile, source: "curated", sourceLabel: "20-F 2025" });
  return {
    level: partial.level ?? null,
    naReason: partial.naReason,
    coverage: partial.coverage ?? 1,
    weights: { k1: 0.25, k2: 0.25, k3: 0.25, k4: 0.25 },
    reference: partial.reference ?? { version: "v1", asOf: "2026-01-01", n: 200, thresholds: { yellow: 45, red: 60 } },
    components: partial.components ?? {
      k1: ok(90),
      k2: ok(40),
      k3: ok(20),
      k4: component({ status: "ok", percentile: 35, sourceLabel: "S13 Porter" }),
    },
    error: partial.error,
    status: partial.status,
    value: partial.value,
  };
}

function html(fragility: FragilityIndex | undefined, refreshing = false): string {
  return renderToStaticMarkup(React.createElement(FragilityIndexCard, { fragility, refreshing, onRefresh() {} }));
}

function stateOf(markup: string): string | null {
  const match = markup.match(/data-state="([^"]+)"/);
  return match?.[1] ?? null;
}

console.log("\n=== Karte, Zustände ===");
{
  const loading = html(undefined, true);
  check("loading", stateOf(loading) === "loading" && loading.includes('data-testid="fragility-loading"') && loading.includes("wird berechnet"));
  check("loading-Phase", stateOf(loading) === fragilityPhase(undefined, true));

  const old = html(undefined, false);
  check("uncomputed", stateOf(old) === "uncomputed" && old.includes('data-testid="fragility-uncomputed"') && old.includes("Noch nicht berechnet"));

  const err = index({ status: "error", value: null, error: "Zeitüberschreitung" });
  const errorHtml = html(err);
  check("error", stateOf(errorHtml) === "error" && errorHtml.includes('data-testid="fragility-error"') && errorHtml.includes("Neu analysieren") && errorHtml.includes("unverändert"));
  check("error-Phase", stateOf(errorHtml) === fragilityPhase(err, false));

  const high = index({ status: "ok", value: 63.3, level: "high" });
  const highHtml = html(high);
  check("ready hoch", stateOf(highHtml) === "ready" && highHtml.includes("63,3") && highHtml.includes("Hoch") && highHtml.includes("Grenzbereich"));
  check("ready-Phase", stateOf(highHtml) === fragilityPhase(high, false));
  check("kein NaN und kein undefined im Text", !highHtml.includes("NaN") && !highHtml.includes(">undefined<"));

  const mid = html(index({ status: "ok", value: 51.7, level: "mid" }));
  check("ready mittel ohne Grenzband", mid.includes("Mittel") && mid.includes("51,7") && !mid.includes("Grenzbereich"));

  const low = html(index({ status: "ok", value: 38.8, level: "low" }));
  check("ready niedrig", low.includes("Niedrig") && low.includes("38,8"));

  const refreshing = html(high, true);
  check("refreshing behält den Wert", stateOf(refreshing) === "refreshing" && refreshing.includes("63,3") && refreshing.includes("wird aktualisiert") && refreshing.includes("opacity-60"));

  const partial = index({
    status: "ok",
    value: 40,
    level: "low",
    coverage: 0.75,
    components: {
      k1: component({ status: "ok", percentile: 40, source: "fmp" }),
      k2: component({ status: "ok", percentile: 30, source: "curated" }),
      k3: component({ status: "na", percentile: null, reason: "Filing nicht lesbar" }),
      k4: component({ status: "ok", percentile: 35, sourceLabel: "S13 Porter" }),
    },
  });
  const partialHtml = html(partial);
  check("Teilwert n/a mit Grund", partialHtml.includes("Filing nicht lesbar") && partialHtml.includes('data-testid="fragility-component-k3"') && partialHtml.includes("Porter-Avg."));

  const ki = index({
    status: "na",
    value: null,
    naReason: undefined,
    coverage: 0,
    reference: { version: "v1", asOf: null, n: 0, thresholds: null },
    components: {
      k1: component({ status: "na", percentile: null, source: "sec-llm", reason: "nur KI-extrahiert vorhanden, nicht freigegeben" }),
      k2: component({ status: "na", percentile: null, reason: "Referenzset v1 fehlt" }),
      k3: component({ status: "na", percentile: null, reason: "Referenzset v1 fehlt" }),
      k4: component({ status: "na", percentile: null, reason: "Porter-Score fehlt" }),
    },
  });
  const kiHtml = html(ki);
  check("KI-Badge und Band", kiHtml.includes('data-testid="fragility-ki-badge"') && kiHtml.includes("n/a – K1 nicht freigegeben") && kiHtml.includes("KI-extrahiert"));

  const shell = buildFragilityShell({
    porterForces: [
      { name: "Rivalität", rating: "Medium", score: 3, reasoning: "" },
      { name: "Lieferanten", rating: "Low", score: 2, reasoning: "" },
    ],
    reference: null,
  });
  const shellHtml = html(shell);
  check("Hülle: n/a Referenzset und K4 sichtbar", stateOf(shellHtml) === "na" && shellHtml.includes("n/a – Referenzset v1 fehlt") && shellHtml.includes("Porter-Avg.") && shellHtml.includes('data-testid="fragility-coverage"'));
  check("Hülle zeigt keine erfundene Indexzahl", !shellHtml.includes(">63<") && shellHtml.includes(">n/a<"));
  check("Nur-Anzeige-Zeile", shellHtml.includes("kein Einfluss auf Score, Rating, Entry oder Peers"));
  const ohneSchwellen = levelTooltipText(shell);
  check("(a) ohne Schwellen: Konstante, kein P75", ohneSchwellen === FRAGILITY_REFERENCE_MISSING && ohneSchwellen === naBand(shell).detail && !ohneSchwellen.includes("P75"));
  const mitSchwellenOhneWert = index({
    status: "na",
    value: null,
    coverage: 0.5,
    naReason: undefined,
    reference: { version: "v1", asOf: "2026-01-01", n: 200, thresholds: { yellow: 45, red: 60 } },
    components: {
      k1: component({ status: "ok", percentile: 10, source: "fmp" }),
      k2: component({ status: "ok", percentile: 20, source: "fmp" }),
      k3: component({ status: "na", percentile: null, reason: "Filing nicht lesbar" }),
      k4: component({ status: "na", percentile: null, reason: "Porter-Score fehlt" }),
    },
  });
  const tipB = levelTooltipText(mitSchwellenOhneWert);
  check("(b) Schwellen da, value null: n/a-Grund, kein P75", tipB === naBand(mitSchwellenOhneWert).detail && tipB.includes("Abdeckung") && !tipB.includes("P75"));
  const mitWert = index({ status: "ok", value: 63.3, level: "high" });
  const tipC = levelTooltipText(mitWert);
  check("(c) Wert und Schwellen: Stufentext", tipC.includes("roten Schwelle") && tipC.includes("P75") && !tipC.startsWith("n/a"));
}

console.log("\n=== Quelltext ===");
{
  const src = readFileSync("client/src/components/sections/FragilityIndexCard.tsx", "utf8");
  check("kein window", !src.includes("window"));
  check("kein Score-Import", !/bias-fixes|fazit-signal|fazit-entry|management-score|execEntryFromFazit/.test(src));
  check("kein apiRequest", !src.includes("apiRequest"));
  const helpUses = src.match(/\{levelHelp\}/g) ?? [];
  check("Desktop-Tooltip und mobiler Absatz nutzen levelHelp", helpUses.length === 2 && src.includes("const levelHelp = levelTooltipText(fragility)"));
}

if (failed > 0) {
  console.error(`\n${failed} Checks fehlgeschlagen`);
  process.exit(1);
}
console.log("\nKarten-Checks grün");
