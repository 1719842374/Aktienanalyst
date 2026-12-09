/**
 * Render-Bausteine der Marktphasen. Kein Dashboard.
 * Ausführen: npx tsx --tsconfig script/tsconfig.jsx.json script/test-market-phases-ui.ts
 */
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { marketPhaseView, type MarketPhase, type MarketPhaseView } from "../shared/market-phases";
import {
  MarketPhaseList,
  MarketPhasesToggle,
  PHASE_COLORS,
  buildMarketPhaseBoxes,
  choosePhaseLabels,
  formatLogPriceTick,
  formatPhaseDate,
  formatPhaseDays,
  formatPhasePct,
  logAxis,
  marketPhaseBoxNodes,
  marketPhaseLabelNodes,
  marketPhaseTooltipLines,
  phaseLabelVisible,
  useMarketPhases,
} from "../client/src/components/marketPhases";

(globalThis as { React?: typeof React }).React = React;

let failed = 0;
const check = (name: string, ok: boolean, info?: unknown) => {
  console.log(`  ${ok ? "OK" : "FAIL"} ${name}${ok || info === undefined ? "" : ` → ${JSON.stringify(info)}`}`);
  if (!ok) failed++;
};

const day = (i: number) => new Date(Date.UTC(2010, 0, 1) + i * 86400000).toISOString().slice(0, 10);
function path(waypoints: [number, number][]) {
  const out: { date: string; price: number }[] = [];
  for (let k = 0; k + 1 < waypoints.length; k++) {
    const [d0, p0] = waypoints[k];
    const [d1, p1] = waypoints[k + 1];
    const last = k + 2 === waypoints.length;
    for (let d = d0; d < (last ? d1 + 1 : d1); d++) {
      out.push({ date: day(d), price: p0 * Math.pow(p1 / p0, (d - d0) / (d1 - d0)) });
    }
  }
  return out;
}
const P = { bearDrawdown: 0.5, bullRally: 0.5, minBearDays: 0, vRecoveryMergeDays: 0, minHistoryDays: 1460 };

check("Prozent +1.234 %", formatPhasePct(12.34) === "+1.234\u00A0%");
check("Prozent −62,5 %", formatPhasePct(-0.625) === "\u221262,5\u00A0%");
check("Prozent unter 10 eine Stelle", formatPhasePct(0.092) === "+9,2\u00A0%" && formatPhasePct(0.09) === "+9,0\u00A0%");
check("Tage 1.114 d", formatPhaseDays(1114) === "1.114 d");
check("Datum 11.06.2011", formatPhaseDate("2011-06-11") === "11.06.2011");

check("Label ab 62 px Desktop", phaseLabelVisible(61, false) === false && phaseLabelVisible(62, false) === true);
check("Label ab 34 px Mobil", phaseLabelVisible(33, true) === false && phaseLabelVisible(34, true) === true);

const series = path([[0, 100], [700, 400], [1100, 150], [1800, 800], [1900, 700]]);
const view = marketPhaseView(series, "crypto", P);
const sampled = series.filter((_, index) => index % 10 === 0 || index === series.length - 1);
const prices = new Map(sampled.map(point => [point.date, point.price]));
const boxes = buildMarketPhaseBoxes(view, sampled.map(point => point.date), prices);
check("Boxen liegen auf sichtbaren Tagen und y1 < y2",
  boxes.length === 3
  && boxes.every(box => sampled.some(point => point.date === box.x1) && sampled.some(point => point.date === box.x2) && box.y1 < box.y2));

const windowDates = sampled.map(point => point.date).filter(date => date >= "2014-06-01" && date <= "2014-12-01");
const windowPrices = new Map(windowDates.map(date => [date, prices.get(date) ?? series.find(point => point.date === date)!.price]));
const clipped = buildMarketPhaseBoxes(view, windowDates, windowPrices);
check("Phase außerhalb entfällt, der laufende Bulle ist rechts geklemmt",
  clipped.length === 1 && clipped[0].kind === "bull" && clipped[0].clippedRight && clipped[0].x2 === windowDates[windowDates.length - 1]);

const mid = sampled.map(point => point.date).filter(date => date >= "2012-03-01" && date <= "2012-09-01");
const midPrices = new Map(mid.map(date => [date, series.find(point => point.date === date)!.price]));
const leftCut = buildMarketPhaseBoxes(view, mid, midPrices);
const bearBox = leftCut.find(box => box.kind === "bear");
check("Bär links geklemmt, Bullen außerhalb entfallen",
  leftCut.length === 1 && !!bearBox && bearBox.clippedLeft && bearBox.clippedRight && bearBox.x1 === mid[0],
  leftCut.map(box => ({ kind: box.kind, x1: box.x1, left: box.clippedLeft, right: box.clippedRight })));

check("Boxen aus: leeres Array", marketPhaseBoxNodes(boxes, false).length === 0);
const nodes = marketPhaseBoxNodes(boxes, true);
const isArea = (node: { type?: { displayName?: string; name?: string } }) =>
  node.type?.displayName === "ReferenceArea" || node.type?.name === "ReferenceArea";
check("Boxen sind ReferenceArea mit Klassen",
  nodes.length === boxes.length
  && nodes.every(isArea)
  && nodes.some(node => String(node.props.className).includes("market-phase-bear"))
  && nodes.some(node => String(node.props.className).includes("market-phase-open"))
  && nodes.every(node => node.props.fillOpacity === 0.1 && (node.props.y1 as number) < (node.props.y2 as number)));
check("Farben sind die QE/QT-Hexwerte", PHASE_COLORS.bull === "#22c55e" && PHASE_COLORS.bear === "#ef4444");
check("Labels aus: leeres Array", marketPhaseLabelNodes(boxes, false, { narrow: false }).length === 0);
check("Labels an: ReferenceArea ohne Füllung",
  marketPhaseLabelNodes(boxes, true, { narrow: false }).every(node => isArea(node) && node.props.fill === "none"));

const wide = choosePhaseLabels(boxes, {
  narrow: false,
  plotWidthPx: 200,
  domainStart: sampled[0].date,
  domainEnd: sampled[sampled.length - 1].date,
});
check("Enge Plotbreite lässt schmale Pillen weg", wide.length < boxes.length && wide.length >= 1);

const onHtml = renderToStaticMarkup(createElement(MarketPhasesToggle, { view, show: true, onToggle: () => {}, testId: "chip-market-phases" }));
const offHtml = renderToStaticMarkup(createElement(MarketPhasesToggle, { view, show: false, onToggle: () => {} }));
check("Chip an: aria-pressed und Himmelblau",
  onHtml.includes('aria-pressed="true"') && onHtml.includes("border-sky-500/60") && onHtml.includes("Marktphasen") && onHtml.includes('data-testid="chip-market-phases"'));
check("Chip aus: aria-pressed false", offHtml.includes('aria-pressed="false"') && !offHtml.includes("border-sky-500/60"));

const short = marketPhaseView(path([[0, 100], [730, 400]]), "crypto", P);
const naHtml = renderToStaticMarkup(createElement(MarketPhasesToggle, { view: short, show: false, onToggle: () => {}, status: "na" }));
check("n/a-Chip disabled und Grund im Titel",
  naHtml.includes("disabled") && naHtml.includes("Marktphasen n/a") && naHtml.includes("2 statt mindestens 4 Jahre"));
const loadingHtml = renderToStaticMarkup(createElement(MarketPhasesToggle, {
  view: short,
  show: false,
  onToggle: () => {},
  status: "loading",
}));
check("loading-Chip nennt die Berechnung", loadingHtml.includes("Marktphasen werden berechnet …") && loadingHtml.includes("disabled"));

const listHtml = renderToStaticMarkup(createElement(MarketPhaseList, { view, show: true, status: "ready" }));
const laufendCount = listHtml.split("laufend").length - 1;
check("Liste nennt laufend genau einmal", laufendCount === 1, listHtml);
check("Legende nennt −50 % / +50 %", listHtml.includes("Bär ab \u221250 % / Bulle ab +50 %"));
const naList = renderToStaticMarkup(createElement(MarketPhaseList, { view: short, show: true, status: "na" }));
check("n/a-Liste zeigt den Grund", naList.includes("n/a — Historie zu kurz für Marktphasen (2 statt mindestens 4 Jahre)"));
const errorList = renderToStaticMarkup(createElement(MarketPhaseList, { view, show: true, status: "error" }));
check("Fehlerzeile ohne roten Banner",
  errorList.includes("Marktphasen konnten nicht berechnet werden.") && !errorList.includes("text-red"));
const skeleton = renderToStaticMarkup(createElement(MarketPhaseList, { view, show: false, status: "loading" }));
check("loading-Liste ist eine Skeleton-Zeile", skeleton.includes("animate-pulse"));
const hiddenList = renderToStaticMarkup(createElement(MarketPhaseList, { view, show: false, status: "ready" }));
check("Liste bei Chip aus leer", hiddenList === "");

const many: MarketPhase[] = Array.from({ length: 9 }, (_, index) => ({
  kind: index % 2 === 0 ? "bull" as const : "bear" as const,
  start: day(index * 100),
  end: day(index * 100 + 90),
  startPrice: 100,
  endPrice: index % 2 === 0 ? 200 : 40,
  change: index % 2 === 0 ? 1 : -0.6,
  days: 90,
  open: index === 8,
  leftCensored: false,
}));
const manyView: MarketPhaseView = { ...view, phases: many };
const manyHtml = renderToStaticMarkup(createElement(MarketPhaseList, { view: manyView, show: true }));
check("Höchstens 8 Zeilen, Rest hinter Alle anzeigen",
  manyHtml.split('data-testid="market-phase-row"').length - 1 === 8 && manyHtml.includes("Alle anzeigen"));

const closed = view.phases.find(phase => phase.kind === "bear");
const open = view.phases.find(phase => phase.open);
const closedTip = closed ? marketPhaseTooltipLines(closed, view.params, closed.start) : null;
const openTip = open ? marketPhaseTooltipLines(open, view.params, open.end) : null;
check("Tooltip geschlossen: Start, Ende, Veränderung, Dauer, Schwelle",
  !!closedTip
  && closedTip.title === "Bärenmarkt"
  && closedTip.lines[0].startsWith("Start: 02.12.2011 · ")
  && closedTip.lines[1].startsWith("Ende: 05.01.2013 · ")
  && closedTip.lines[2] === "Veränderung: \u221262,5\u00A0%"
  && closedTip.lines[3] === "Dauer: 400 Tage"
  && closedTip.lines[4] === "Schwelle: Bär ab \u221250 % vom Hoch (aus Schlusskursen)");
check("Tooltip offen: laufend und bis heute",
  !!openTip && openTip.title === "Bullenmarkt · laufend" && openTip.lines[1].startsWith("Ende: bis heute ("));
check("Tooltip außerhalb der Phase ist leer",
  closed ? marketPhaseTooltipLines(closed, view.params, "2010-01-01") === null : false);

const axis = logAxis([0, -4, 0.08, 120000]);
const narrowAxis = logAxis([0.08, 120000], { narrow: true });
check("Log-Ticks aufsteigend und positiv",
  axis.ticks.every((tick, index) => tick > 0 && (index === 0 || tick > axis.ticks[index - 1]))
  && axis.ticks.length <= 8
  && axis.domain[0] <= 0.08
  && axis.domain[1] >= 120000
  && axis.domain[0] > 0);
check("Log-Ticks mobil höchstens 5", narrowAxis.ticks.length <= 5 && narrowAxis.ticks.every(tick => tick > 0));
check("Log-Tick-Text für die Achse", formatLogPriceTick(0.1) === "$0.1" && formatLogPriceTick(1000) === "$1k" && formatLogPriceTick(1_000_000) === "$1.0M");

function Probe({ points }: { points: { date: string; price: number | null }[] | undefined }) {
  const state = useMarketPhases(points, "crypto", []);
  return createElement("div", { "data-status": state.status }, state.view.unavailableReason ?? state.status);
}
check("Hook loading bei leerer Reihe",
  renderToStaticMarkup(createElement(Probe, { points: undefined })).includes('data-status="loading"')
  && renderToStaticMarkup(createElement(Probe, { points: [] })).includes('data-status="loading"'));
check("Hook n/a bei kurzer Historie",
  renderToStaticMarkup(createElement(Probe, { points: path([[0, 100], [730, 400]]) })).includes("data-status=\"na\""));
check("Hook ready",
  renderToStaticMarkup(createElement(Probe, { points: series })).includes('data-status="ready"'));

const bad = {
  length: 2,
  [Symbol.iterator](): Iterator<never> {
    throw new Error("kaputt");
  },
};
const errors: unknown[][] = [];
const original = console.error;
console.error = (...args: unknown[]) => {
  errors.push(args);
};
const errorHtml = renderToStaticMarkup(createElement(Probe, { points: bad as unknown as { date: string; price: number }[] }));
console.error = original;
check("Hook error loggt einmal und bricht nicht ab",
  errorHtml.includes('data-status="error"') && errors.length === 1 && String(errors[0][0]).includes("Marktphasen konnten nicht berechnet werden."));

console.log(failed === 0 ? "\nAlle Marktphasen-UI-Checks grün." : `\n${failed} Check(s) fehlgeschlagen.`);
process.exit(failed === 0 ? 0 : 1);
