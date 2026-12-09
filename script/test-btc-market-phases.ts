/**
 * BTC-TA: Marktphasen nur im Dashboard, Default aus, Log an den Chip gekoppelt.
 * Ausführen: npx tsx --tsconfig script/tsconfig.jsx.json script/test-btc-market-phases.ts
 */
import { readFileSync } from "node:fs";
import { execSync } from "node:child_process";

let failed = 0;
const check = (name: string, ok: boolean, info?: unknown) => {
  console.log(`  ${ok ? "OK" : "FAIL"} ${name}${ok || info === undefined ? "" : ` → ${JSON.stringify(info)}`}`);
  if (!ok) failed++;
};

const dash = readFileSync("client/src/pages/BTCDashboard.tsx", "utf8");
const bands = readFileSync("client/src/components/qeQtBands.tsx", "utf8");

check("Chip Marktphasen in der Gruppe Zyklus",
  dash.includes('testId="chip-market-phases"') && dash.includes(">Zyklus:</span>"));
check("Phasen aus der vollen Reihe, Klasse crypto",
  dash.includes("fullChart.map(point => ({ date: point.date, price: point.price }))")
  && dash.includes('useMarketPhases(phasePoints, "crypto", qeDates)'));
check("Log-Skala ist an den Chip gekoppelt, kein eigener Log-Chip",
  dash.includes("const logScale = phasesOn")
  && dash.includes("const phasesOn = showMarketPhases && marketPhases.status === \"ready\"")
  && !dash.includes("chip-log-scale")
  && !dash.includes("LogScaleToggle"));
check("Boxen und Labels nur bei eingeschaltetem Chip",
  dash.includes("marketPhaseBoxNodes(phaseBoxes, phasesOn)")
  && dash.includes("marketPhaseLabelNodes(phaseBoxes, phasesOn"));
check("QE/QT wird nur hier auf die Hälfte gedimmt",
  dash.includes("fillOpacity: opacity * 0.5")
  && bands.includes('fillOpacity={band.regime === "neutral" ? 0.05 : 0.14}'));
check("TA-Sektion bleibt Nummer 11",
  dash.includes('number={11} title="Technische Analyse"')
  && dash.includes('{ id: 11, label: "Technische Analyse"'));
check("Keine Punkte auf der Kurslinie",
  !dash.includes("ReferenceDot") && dash.includes('dataKey="price"') && dash.includes("dot={false}"));
check("QE/QT-Hook bleibt der gemeinsame",
  dash.includes("useQeQtOverlay") && dash.includes("qeQtBandNodes") && !dash.includes("changeWindowDays"));

const untouched = [
  "shared/schema.ts",
  "server/analyze-route.ts",
  "server/researcher.ts",
  "shared/gold-qe-qt.ts",
  "client/src/components/qeQtBands.tsx",
  "client/src/components/gold/GoldPriceChart.tsx",
  "client/src/components/sections/TechnicalChart.tsx",
];
const diff = execSync("git diff --name-only origin/main", { encoding: "utf8" });
for (const file of untouched) {
  check(`unberührt ${file}`, !diff.split("\n").includes(file));
}

console.log(failed === 0 ? "\nAlle BTC-Marktphasen-Checks grün." : `\n${failed} Check(s) fehlgeschlagen.`);
process.exit(failed === 0 ? 0 : 1);
