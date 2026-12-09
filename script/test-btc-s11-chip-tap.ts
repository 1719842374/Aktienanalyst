/**
 * Pin: BTC Sektion 11 Chipreihen, Tap-Höhe nur unter 768px.
 * Die Klasse sitzt auf den beiden Chip-Containern. Gold, Rezession, Aktien-TA
 * und die geteilten CHIP-Konstanten (Marktphasen, QE/QT) bleiben ohne diesen Scope.
 * Ausführen: npx tsx script/test-btc-s11-chip-tap.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

function mediaBlocks(css: string, query: string): string[] {
  const needle = `@media ${query}`;
  const blocks: string[] = [];
  let from = 0;
  while (from < css.length) {
    const start = css.indexOf(needle, from);
    if (start < 0) break;
    const open = css.indexOf("{", start);
    assert.ok(open > start, "Media-Query ohne Block");
    let depth = 0;
    let end = open;
    for (; end < css.length; end++) {
      if (css[end] === "{") depth++;
      else if (css[end] === "}") {
        depth--;
        if (depth === 0) {
          end++;
          break;
        }
      }
    }
    assert.equal(depth, 0, "Media-Query nicht geschlossen");
    blocks.push(css.slice(start, end));
    from = end;
  }
  return blocks;
}

const css = readFileSync("client/src/index.css", "utf8");
const narrow = mediaBlocks(css, "(max-width: 767px)");
assert.equal(narrow.length, 2, `erwartet zwei 767px-Blöcke, ist ${narrow.length}`);

const recession = narrow.find(block => block.includes("html.recession-tap-scope"));
const s11 = narrow.find(block => block.includes(".btc-s11-chip-row"));
assert.ok(recession, "Rezessions-Scope bleibt im 767px-Block");
assert.ok(s11, "S11-Scope liegt im 767px-Block");
assert.ok(!recession.includes("btc-s11-chip-row"), "Rezessions-Scope nennt die BTC-Klasse nicht");
assert.ok(!s11.includes("recession-tap-scope"), "S11-Scope hängt nicht am Rezessions-html");
assert.ok(recession.includes("min-height: 44px") && recession.includes("min-width: 44px"));
assert.ok(s11.includes(".btc-s11-chip-row :is(button, span.inline-flex)"));
assert.ok(s11.includes("min-height: 44px"));
assert.ok(!s11.includes("min-width"), "S11 setzt keine Mindestbreite");
assert.ok(s11.includes(".btc-s11-chip-row button:not(.inline-flex)"));
assert.ok(s11.includes("display: inline-flex"));
assert.equal(css.split("btc-s11-chip-row").length - 1, 2, "Klasse nur in den beiden Selektoren des 767px-Blocks");
assert.equal(s11.split("btc-s11-chip-row").length - 1, 2);

const dash = readFileSync("client/src/pages/BTCDashboard.tsx", "utf8");
const rowMarker = 'className="btc-s11-chip-row ';
const rowHits = dash.match(/className="btc-s11-chip-row /g) ?? [];
assert.equal(rowHits.length, 2, "Klasse genau auf den beiden S11-Chipreihen");
const first = dash.indexOf(rowMarker);
const second = dash.indexOf(rowMarker, first + 1);
const presets = dash.indexOf('data-testid="btc-presets"');
const phases = dash.indexOf('testId="chip-market-phases"');
const dividend = dash.indexOf("<BtcDividendNa");
const qe = dash.indexOf("<QeQtBandsToggle");
const chart = dash.indexOf("Price Chart with MAs");
assert.ok(first < presets && presets < second, "Preset-Reihe liegt im ersten Scope");
assert.ok(second < qe && qe < dividend && dividend < phases && phases < chart, "Overlays, QE/QT, Dividende und Marktphasen liegen im zweiten Scope");
assert.ok(dash.includes("sm:min-h-0 sm:py-0.5 sm:text-[10px]"), "Desktop-Chipklasse sm:min-h-0 bleibt");
assert.ok(dash.includes("sm:min-h-0 sm:rounded-none sm:border-0 sm:py-1 sm:text-[10px]"), "Preset-Desktop bleibt");
assert.ok(dash.includes("min-h-11 shrink-0") && dash.includes("sm:min-h-8 sm:py-0.5"), "Crowding-Desktop bleibt sm:min-h-8");

const untouched = [
  "client/src/components/gold/GoldPriceChart.tsx",
  "client/src/components/sections/TechnicalChart.tsx",
  "client/src/pages/RecessionDashboard.tsx",
  "client/src/pages/Dashboard.tsx",
  "client/src/components/marketPhases.tsx",
  "client/src/components/qeQtBands.tsx",
];
for (const file of untouched) {
  const src = readFileSync(file, "utf8");
  assert.ok(!src.includes("btc-s11-chip-row"), `${file} ohne S11-Scope`);
}

const phasesSrc = readFileSync("client/src/components/marketPhases.tsx", "utf8");
const qeSrc = readFileSync("client/src/components/qeQtBands.tsx", "utf8");
const goldSrc = readFileSync("client/src/components/gold/GoldPriceChart.tsx", "utf8");
const chip = "inline-flex min-h-9 shrink-0 items-center gap-1 whitespace-nowrap rounded border px-2 text-[11px] font-mono transition-colors sm:min-h-0 sm:py-0.5 sm:text-[10px]";
assert.ok(phasesSrc.includes(chip), "Marktphasen-CHIP bleibt min-h-9 / sm:min-h-0");
assert.ok(qeSrc.includes(chip), "QE/QT-CHIP bleibt min-h-9 / sm:min-h-0");
assert.ok(goldSrc.includes("min-h-9 shrink-0") && goldSrc.includes("sm:min-h-0 sm:py-0.5 sm:text-[10px]"));
assert.ok(readFileSync("client/src/pages/RecessionDashboard.tsx", "utf8").includes('classList.add("recession-tap-scope")'));

console.log("btc s11 chip tap: OK");
