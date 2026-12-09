/**
 * Darstellungslogik des Fragilitätsindex. Kein Live-Call, kein Score.
 * Ausführen: npx tsx script/test-fragility-view.ts
 *
 * Die Indexzahlen 63,3 / 53,3 / 46,7 / 51,7 / 38,8 sind hypothetische
 * Fixtures aus der Spec, keine Live-Werte und keine K4-Abbildung.
 */
import type { FragilityComponent, FragilityIndex, FragilityLevel } from "../shared/schema";
import { levelFromThresholds } from "../shared/fragility-contract";
import { buildFragilityShell } from "../server/fragility-attach";
import {
  FRAGILITY_ERROR,
  FRAGILITY_K_HELP,
  FRAGILITY_NEAR_BAND,
  componentView,
  coverageBlocks,
  coveragePct,
  fragilityFooter,
  fragilityMiniDigits,
  fragilityPhase,
  fragilitySectionDigits,
  levelStyle,
  markerPct,
  miniShortReason,
  miniTooltipLines,
  naBand,
  nearThreshold,
  scaleZones,
} from "../client/src/lib/fragility/fragilityView";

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
  const na = component({ status: "na", percentile: null, reason: "Fixture n/a" });
  const ok = (percentile: number): FragilityComponent => component({ status: "ok", percentile, source: "fmp" });
  return {
    level: partial.level ?? null,
    naReason: partial.naReason,
    coverage: partial.coverage ?? 1,
    weights: partial.weights ?? { k1: 0.25, k2: 0.25, k3: 0.25, k4: 0.25 },
    reference: partial.reference ?? { version: "v1", asOf: "2026-01-01", n: 200, thresholds: { yellow: 45, red: 60 } },
    components: partial.components ?? { k1: ok(40), k2: ok(50), k3: ok(30), k4: ok(35) },
    error: partial.error,
    status: partial.status,
    value: partial.value,
  };
}

console.log("\n=== Phasen ===");
check("uncomputed", fragilityPhase(undefined, false) === "uncomputed");
check("loading", fragilityPhase(undefined, true) === "loading");
const ready = index({ status: "ok", value: 63.3, level: "high" });
check("refreshing", fragilityPhase(ready, true) === "refreshing");
check("ready", fragilityPhase(ready, false) === "ready");
check("error", fragilityPhase(index({ status: "error", value: null, error: "x" }), false) === "error");
check("value null → na", fragilityPhase(index({ status: "ok", value: null }), false) === "na");
check("status na → na", fragilityPhase(index({ status: "na", value: null, naReason: "Referenzset v1 fehlt" }), false) === "na");

console.log("\n=== Ampelgrenzen, Fixtures ===");
const edges = { yellow: 45, red: 60 };
check("63,3 liegt im Grenzband um 60", nearThreshold(63.3, edges) === true);
check("51,7 liegt nicht im Band", nearThreshold(51.7, edges) === false);
check("ohne Schwellen kein Grenzbereich", nearThreshold(63.3, null) === false);
check("Band heißt 5", FRAGILITY_NEAR_BAND === 5);
check("P75 ist rot", levelFromThresholds(60, { yellow: 50, red: 60 }) === "high");
check("P50 ist gelb", levelFromThresholds(50, { yellow: 50, red: 60 }) === "mid");
check("unter P50 ist grün", levelFromThresholds(49.9, { yellow: 50, red: 60 }) === "low");
check("63 ≥ 60 ist rot", levelFromThresholds(63, { yellow: 45, red: 60 }) === "high");
const high = levelStyle("high");
const mid = levelStyle("mid");
const low = levelStyle("low");
check("Hoch ist rot", high.label === "Hoch" && high.text.includes("red") && high.chip.includes("red"));
check("Mittel ist amber", mid.label === "Mittel" && mid.text.includes("amber"));
check("Niedrig ist emerald", low.label === "Niedrig" && low.text.includes("emerald"));

console.log("\n=== Skala und Abdeckung ===");
const zones = scaleZones(edges);
check("Zonen summieren sich auf 100", zones != null && Math.abs(zones.green + zones.amber + zones.red - 100) < 1e-9);
check("ohne Schwellen keine Zonen", scaleZones(null) === null);
check("Marker klemmt", markerPct(-4) === 0 && markerPct(140) === 100 && markerPct(null) === null);
check("Abdeckung in Prozent gerundet", coveragePct(index({ status: "ok", value: 1, coverage: 0.754 })) === 75);
const blocks = coverageBlocks(index({
  status: "na",
  value: null,
  components: {
    k1: component({ status: "ok", percentile: 10 }),
    k2: component({ status: "na", percentile: null, reason: "fehlt" }),
    k3: component({ status: "ok", percentile: 20 }),
    k4: component({ status: "na", percentile: null, reason: "fehlt" }),
  },
}));
check("Abdeckungsblöcke", blocks.map((b) => b.present).join() === "true,false,true,false");

console.log("\n=== Komponenten ===");
const ki = componentView("k1", component({ status: "ok", percentile: 90, source: "sec-llm", sourceLabel: "20-F 2025" }), 0.25);
check("ki nur bei sec-llm", ki.ki === true && componentView("k2", component({ status: "ok", percentile: 10, source: "fmp" }), 0.25).ki === false);
check("K1 ohne erfundene Anteil-Zeile", ki.headline === "Perzentil 90");
check("Gewicht 25 %", ki.weightLabel === "25 %");
const k4 = componentView("k4", component({ status: "ok", percentile: 35, source: null, sourceLabel: "S13 Porter" }), 0.25);
check("K4 zeigt den Porter-Avg.", k4.headline === "Porter-Avg. 2,4 / 5", k4.headline);
check("K4-Zahl ohne P-Präfix", k4.percentileLabel === "35");
check("K4-Erklärung ohne Proxys", FRAGILITY_K_HELP.k4.includes("Sektion 13") && !FRAGILITY_K_HELP.k4.includes("DSO"));
check("K1 erklärt das normierte HHI", FRAGILITY_K_HELP.k1.includes("HHI") && FRAGILITY_K_HELP.k1.includes("Perzentil"));
check("K1–K3 nennen keine Beispielregionen und keine effektive Anzahl", !/N_eff|Americas|EMEA|APAC/.test(`${FRAGILITY_K_HELP.k1} ${FRAGILITY_K_HELP.k2} ${FRAGILITY_K_HELP.k3}`));
const missing = componentView("k3", component({ status: "na", percentile: null, reason: "Filing nicht lesbar" }), 0.25);
check("fehlende Zahl ist n/a mit Grund", missing.percentileLabel === "n/a" && missing.naReason === "Filing nicht lesbar" && !missing.headline.includes("NaN") && !missing.headline.includes("undefined"));

console.log("\n=== n/a-Bänder ===");
const refMissing = buildFragilityShell({ porterForces: [{ name: "Rivalität", rating: "Low", score: 2, reasoning: "" }], reference: null });
check("Produktionshülle: Referenzset fehlt", naBand(refMissing).title === "n/a – Referenzset v1 fehlt");
check("Fußzeile ist der Soll-Satz", fragilityFooter(refMissing) === "n/a – Referenzset v1 fehlt");
const k1Missing = index({ status: "na", value: null, naReason: "Abdeckung zu gering", coverage: 0, reference: { version: "v1", asOf: null, n: 0, thresholds: null }, components: { k1: component({ status: "na", percentile: null, reason: "nicht berechnet" }), k2: component({ status: "na", percentile: null, reason: "x" }), k3: component({ status: "na", percentile: null, reason: "x" }), k4: component({ status: "na", percentile: null, reason: "x" }) } });
check("Fehlende Abdeckung, nicht eine K1-Sonderregel", naBand(k1Missing).title === "n/a – Abdeckung zu gering");
const notApproved = index({ status: "na", value: null, naReason: undefined, coverage: 0, reference: { version: "v1", asOf: null, n: 0, thresholds: null }, components: { ...k1Missing.components, k1: component({ status: "na", percentile: null, source: "sec-llm", reason: "nur KI-extrahiert vorhanden, nicht freigegeben" }) } });
check("K1 nicht freigegeben", naBand(notApproved).title === "n/a – K1 nicht freigegeben");
const lowCov = index({ status: "na", value: null, coverage: 0.5, naReason: undefined, reference: { version: "v1", asOf: null, n: 0, thresholds: null }, components: { k1: component({ status: "ok", percentile: 10 }), k2: component({ status: "ok", percentile: 20 }), k3: component({ status: "na", percentile: null, reason: "Filing nicht lesbar" }), k4: component({ status: "na", percentile: null, reason: "Porter-Score fehlt" }) } });
check("Abdeckung zu gering", naBand(lowCov).title === "n/a – Abdeckung zu gering" && naBand(lowCov).detail.includes("50 %"));

console.log("\n=== S1-Rundung ===");
check("63,3 wird 63", fragilityMiniDigits(63.3) === "63");
check("Sektion behält eine Stelle", fragilitySectionDigits(63.3) === "63,3");
check("Kurzgrund Referenzset", miniShortReason(refMissing, "na") === "n/a – Referenzset v1 fehlt");
check("Tooltip ohne Set ist der Soll-Satz", miniTooltipLines(refMissing, "na").includes("n/a – Referenzset v1 fehlt"));
check("Kurzgrund Fehler", miniShortReason(index({ status: "error", value: null }), "error") === "Fehler");
const tip = miniTooltipLines(ready, "ready").join(" ");
check("Tooltip nennt Nur Anzeige", tip.includes("Nur Anzeige – kein Einfluss auf den Score"));
check("Tooltip nennt die gerundete Zahl", tip.includes("63"));
check("Fehlertext bleibt der Satz", FRAGILITY_ERROR.startsWith("Fragilitätsindex konnte nicht"));

console.log("\n=== hypothetische Spec-Fixtures, nur Phase ===");
const spec: Array<[string, number, FragilityLevel]> = [
  ["ASML", 63.3, "high"],
  ["NVO", 53.3, "mid"],
  ["TM", 46.7, "mid"],
  ["AAPL", 51.7, "mid"],
  ["MSFT", 38.8, "low"],
];
for (const [ticker, value, level] of spec) {
  const row = index({ status: "ok", value, level });
  check(`${ticker} Fixture ready und Stufe ${level}`, fragilityPhase(row, false) === "ready" && levelStyle(row.level).label === levelStyle(level).label);
}

console.log("\n=== kein Score-Import ===");
{
  const src = await import("node:fs").then((fs) => fs.readFileSync("client/src/lib/fragility/fragilityView.ts", "utf8"));
  check("View importiert kein Score-Modul", !/bias-fixes|fazit-signal|fazit-entry|management-score|execEntryFromFazit/.test(src));
}

if (failed > 0) {
  console.error(`\n${failed} Checks fehlgeschlagen`);
  process.exit(1);
}
console.log("\nView-Checks grün");
