/**
 * Anzeige-Helfer des Crowding-Panes. Kein Live-Call, kein Score.
 * Ausführen: npx tsx script/test-btc-crowding-pane.ts
 */
import { readFileSync } from "node:fs";
import { BTC_POSITIONING_PARAMS, fundingAnnualFactor, type BtcPositioningResponse, type CotField, type CotWeek, type CrowdingIndexSeries } from "../shared/btc-positioning";
import {
  CROWD_FOOTER,
  GAP_RATIO_TOOLTIP,
  QUANTILE_TOOLTIP,
  alignCrowding,
  archiveStand,
  bandHint,
  componentCards,
  cotView,
  crowdErrorReason,
  crowdYDomain,
  gapRatioText,
  gapSummary,
  methodLine,
  panePhase,
  readoutLine,
} from "../client/src/lib/btc/crowdingPane";
import { GOLD_FALLBACK_REFETCH_MS } from "../client/src/lib/goldFetchPolicy";
import {
  BTC_POSITIONING_MAX_POLLS,
  BTC_POSITIONING_POLL_MS,
  BTC_POSITIONING_READY_STALE_MS,
  applyPositioningResponse,
  btcPositioningRefetchInterval,
  btcPositioningStaleTime,
  type PositioningPollCursor,
} from "../client/src/lib/btc/positioningPoll";

let failed = 0;
function check(name: string, condition: boolean, detail?: string) {
  if (condition) console.log(`  ✅ ${name}`);
  else {
    failed++;
    console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

function indexOf(partial: Partial<CrowdingIndexSeries> & Pick<CrowdingIndexSeries, "values" | "bands" | "priorCount">): CrowdingIndexSeries {
  return {
    asOf: partial.asOf ?? partial.values?.at(-1)?.date ?? null,
    source: partial.source ?? "Test",
    values: partial.values,
    gaps: partial.gaps ?? [],
    naReason: partial.naReason,
    priorCount: partial.priorCount,
    bands: partial.bands,
    bandsReason: partial.bandsReason ?? null,
    gapRatio: partial.gapRatio ?? null,
    components: BTC_POSITIONING_PARAMS.indexComponents,
  };
}

console.log("\n=== Crowding-Pane, Anzeige ===");
{
  const points = alignCrowding(
    ["2026-12-01", "2026-12-02", "2026-12-03"],
    indexOf({
      values: [
        { date: "2026-12-01", value: 0.2, q10: -1, q90: 0.5, percentilePct: 40, zCount: 3, extreme: false },
        { date: "2026-12-02", value: null, q10: null, q90: null, percentilePct: null, zCount: 0, extreme: null },
        { date: "2026-12-03", value: 1.125, q10: -1, q90: 0.9, percentilePct: 96.2, zCount: 3, extreme: true },
      ],
      gaps: ["2026-12-02"],
      bands: true,
      priorCount: 300,
      gapRatio: 1 / 3,
    }),
  );
  check("Lücke unterbricht die Linie und setzt keine Zahl", points[1]?.value === null && points[1]?.gap === true && points[1]?.gapMark === 0);
  check("Nachbarn behalten den Index", points[0]?.value === 0.2 && points[2]?.value === 1.125);
  check("Extremfläche nur über Q90", points[2]?.extBase === 0.9 && points[2]?.extSpan != null && Math.abs(points[2].extSpan - 0.225) < 1e-9 && points[0]?.extSpan === null);
  check("Band ist Q90 minus Q10", points[0]?.bandBase === -1 && points[0]?.bandSpan === 1.5);

  const mature = indexOf({
    asOf: "2026-12-01",
    values: [{ date: "2026-12-01", value: 1.125, q10: -2, q90: 0.9, percentilePct: 96.2, zCount: 3, extreme: true }],
    bands: true,
    priorCount: 300,
    gapRatio: 0.01,
    gaps: [],
  });
  check("Readout nennt Zahl, Perzentil und Text", readoutLine(mature) === "Index +1,125 · P 96,2 % · ▲ über Q90", readoutLine(mature) ?? "");
  const young = indexOf({
    asOf: "2026-12-01",
    values: [{ date: "2026-12-01", value: 0.4, q10: null, q90: null, percentilePct: null, zCount: 2, extreme: null }],
    bands: false,
    priorCount: 40,
    bandsReason: "erst ab 250",
    gapRatio: 0,
  });
  const priorHint = `erst ab ${BTC_POSITIONING_PARAMS.minPriorForBands} Vorwerten`;
  check("unter der Vorwert-Schwelle kein Perzentil", readoutLine(young) === "Index +0,400" && bandHint(young) === priorHint);
  check("Y-Skala trägt −2 und +2 und wächst mit", crowdYDomain(alignCrowding(["2026-12-03"], mature))[0] < -2 && crowdYDomain([{ date: "a", value: 5, q10: null, q90: null, bandBase: null, bandSpan: null, extBase: null, extSpan: null, gap: false, gapMark: null, percentilePct: null, extreme: false, zCount: 2 }])[1] > 5);

  check("Methodenzeile nennt Typ 7 und Tagesmittel ×1095", methodLine().includes("Typ 7") && methodLine().includes(`Tagesmittel ×${fundingAnnualFactor()}`) && fundingAnnualFactor() === 1095);
  check("Tooltip nennt die 20-%-Regel und das Indexfenster", GAP_RATIO_TOOLTIP.includes("20 %") && GAP_RATIO_TOOLTIP.includes("Indexfenster") && QUANTILE_TOOLTIP.includes("Typ 7"));
  check("eine Lücke nennt das Datum", gapSummary(["2026-11-15"]) === "Lücken 1 (15.11.2026)");
  check("Lückenquote formatiert den Bruch", gapRatioText(0.2) === "Lückenquote 20,0 %" && gapRatioText(null) === "Lückenquote n/a");
  check("Fuß bleibt ohne Score", CROWD_FOOTER.includes("Kein Einfluss auf GIS"));
  check("Zeitüberschreitung behält den Satz", crowdErrorReason(new Error("Timeout: Server hat nicht innerhalb von 20s geantwortet"), undefined) === "Zeitüberschreitung nach 20 s");

  check("Laden, Backfill, Fehler, bereit", panePhase({ isLoading: true, isError: false }) === "loading"
    && panePhase({ isLoading: false, isError: false, data: body("backfilling") }) === "backfilling"
    && panePhase({ isLoading: false, isError: true }) === "error"
    && panePhase({ isLoading: false, isError: false, data: body("ready") }) === "ready");
}

console.log("\n=== Karten und COT, unbereinigt ===");
{
  const ready = body("ready");
  ready.asOf = "2026-12-01";
  ready.meta.fapiHttp = 451;
  ready.meta.fetchErrorCount = 1;
  ready.series.oiImpulse = series(null, "OI leer");
  ready.series.fundingAnn = series([{ date: "2026-12-01", value: 0.1095 }], null);
  ready.series.lsAccounts = series([{ date: "2026-12-01", value: 2.44 }], null);
  ready.index.gapRatio = 0.004;
  const cards = componentCards(ready);
  check("drei Karten, kein Retail", cards.map(card => card.title).join("|") === "OI-Impuls (Coin)|Funding annualisiert|L/S Binance-Konten" && cards.every(card => !card.title.includes("Retail") && !card.formula.includes("Retail")));
  check("fehlender Impuls ist n/a mit Grund", cards[0]?.valueText === null && cards[0]?.naReason === "OI leer");
  check("Funding zeigt das Tagesmittel als Prozent", cards[1]?.formula === "Tagesmittel ×1095" && cards[1]?.valueText === "+10,95 %");
  check("Long/Short bleibt ein Verhältnis", cards[2]?.valueText === "2,44");
  check("451 bleibt der Archivstand", archiveStand(ready) === "Stand 01.12.2026 des letzten Archivpunkts, HTTP 451.");

  const week: CotWeek = {
    date: "2026-11-24",
    value: 87,
    publishedDate: "2026-11-30",
    publishedAtEt: "15:30 ET",
    levLong: 4787,
    levShort: 5728,
    levNetShort: 941,
    assetMgrLong: 1,
    assetMgrShort: 1,
    openInterest: 100,
    btcPerContract: 5,
    cmeBasisAnn: 0.3,
    cmeBasisAsOf: "2026-11-24",
  };
  const cot: CotField = {
    status: "ready",
    asOf: "2026-11-24",
    source: "CFTC",
    values: [week],
    gaps: [],
    pendingReason: null,
    expectedReportDate: null,
    expectedPublishedDate: null,
    expectedPublishedAtEt: null,
    lastReportDate: "2026-11-24",
    overdue: false,
    btcPerContract: 5,
    adjustment: "unbereinigt",
  };
  const view = cotView(cot, false);
  check("COT-Zeile ist unbereinigt und nennt beide Daten", view.adjustment === "unbereinigt" && view.valueText === "+87" && view.asOfText === "Positionsstand Di 24.11.2026" && view.publishedText === "veröffentlicht Mo 30.11.2026, 15:30 ET");
  check("Tooltip sagt unbereinigt, nie vor 7 T", (view.tooltip ?? "").includes("unbereinigt") && !(view.tooltip ?? "").includes("vor 7"));
  const pending = cotView({
    ...cot,
    status: "pending",
    pendingReason: "noch nicht veröffentlicht. Stichtag Di 01.12.2026, erwartet Mo 07.12.2026, 15:30 ET.",
    expectedReportDate: "2026-12-01",
    expectedPublishedDate: "2026-12-07",
    expectedPublishedAtEt: "15:30 ET",
  }, false);
  check("offene Woche bleibt gestrichelt, der letzte Wert gilt", pending.status === "pending" && pending.weeks.some(bar => bar.pending && !bar.gap && bar.date === "2026-12-01") && pending.valueText === "+87");
  const gapped = cotView({ ...cot, gaps: ["2026-11-17"] }, false);
  const gapBar = gapped.weeks.find(bar => bar.date === "2026-11-17");
  check("fehlende COT-Woche ist eine Lücke, kein Balkenwert", gapBar?.gap === true && gapBar.value === null && gapBar.pending === false);
  check("eine vorhandene Woche ohne Lücke bekommt keinen Gap", view.weeks.every(bar => bar.gap === false));
  check("COT-Fehler ist ein eigener Status", cotView({ ...cot, status: "error", values: null, naReason: "CFTC nicht erreichbar" }, false).status === "error");
  check("Laden liegt nur auf dem COT-Feld", cotView(cot, true).status === "loading");
}

console.log("\n=== Einbau, ohne Score ===");
{
  const dash = readFileSync("client/src/pages/BTCDashboard.tsx", "utf8");
  const hook = readFileSync("client/src/hooks/useBtcPositioning.ts", "utf8");
  const pane = readFileSync("client/src/components/btc/CrowdingPositioningPane.tsx", "utf8");
  const shared = readFileSync("shared/btc-positioning.ts", "utf8");
  const hintSrc = readFileSync("client/src/lib/btc/crowdingPane.ts", "utf8");
  const hintFn = hintSrc.slice(hintSrc.indexOf("export function bandHint"), hintSrc.indexOf("export function standLine"));
  const workflow = readFileSync(".github/workflows/btc-positioning-test.yml", "utf8");
  check("Schalter default aus, neben Signale", dash.includes('data-testid="toggle-btc-crowding"') && /const \[showCrowding, setShowCrowding\] = useState\(false\)/.test(dash));
  check("Abruf erst wenn das Pane an ist", dash.includes("useBtcPositioning(showCrowding)"));
  check("Pane liegt nach dem RSI im TaPlotScroll", dash.indexOf('dataKey="rsi14"') < dash.indexOf("<CrowdingChart") && dash.indexOf("<CrowdingChart") < dash.indexOf("</TaPlotScroll>"));
  check("Detail liegt unter dem Scroll", dash.indexOf("</TaPlotScroll>") < dash.indexOf("<CrowdingDetail"));
  check("keine Karte 11b", !dash.includes('number="11b"') && !dash.includes("11b Leverage"));
  check("Hook nutzt den eigenen Key und die Route", hook.includes('["btc-positioning"]') && hook.includes('"/api/analyze-btc/positioning"'));
  check("UI importiert keine Score-Rechnung", !pane.includes("btcAnalysis") && !pane.includes("researcher") && !hook.includes("btcAnalysis"));
  check("inScore bleibt false in der Datenantwort", shared.includes("inScore: false"));
  check("bandHint setzt die Schwelle aus minPriorForBands", hintFn.includes("minPriorForBands") && !/\b250\b/.test(hintFn));
  check("COT-Lücke zeichnet den bestehenden GapDot", pane.includes("payload?.gap") && pane.includes("<GapDot"));
  check("Workflow bleibt contents: read und nimmt client/** mit", workflow.includes("contents: read") && workflow.includes('"client/**"') && workflow.includes("script/test-btc-crowding-pane.ts") && !/secrets\./.test(workflow));
  check("Hook hält backfilling nicht 15 Minuten und fragt nach", hook.includes("btcPositioningStaleTime(query.state.data)") && hook.includes("btcPositioningRefetchInterval(query.state.data, query.state.error)") && !hook.includes("staleTime: 15 * 60 * 1000") && hook.includes("if (!enabled) cursor.current.nonReadyCount = 0"));
  const hookCalls = dash.match(/useBtcPositioning\(/g) ?? [];
  check("Overlay und Detail teilen denselben Hook", hookCalls.length === 1 && dash.includes("query={positioningQuery}") && dash.includes("<CrowdingDetail query={positioningQuery}"));
}

console.log("\n=== Nachladen, bis die Antwort ready ist ===");
{
  check("Abstand ist der Gold-Fallback, nichts Neues", BTC_POSITIONING_POLL_MS === GOLD_FALLBACK_REFETCH_MS && BTC_POSITIONING_POLL_MS === 15_000);
  check("ready bleibt 15 Minuten, backfilling ist sofort veraltet", btcPositioningStaleTime({ status: "ready" }) === BTC_POSITIONING_READY_STALE_MS
    && btcPositioningStaleTime({ status: "backfilling" }) === 0
    && btcPositioningStaleTime({ status: "error" }) === 0
    && btcPositioningStaleTime(undefined) === 0);
  check("ohne Antwort kein Intervall, Nicht-ready fragt nach, ready hört auf", btcPositioningRefetchInterval(undefined, null) === false
    && btcPositioningRefetchInterval({ status: "backfilling" }, null) === BTC_POSITIONING_POLL_MS
    && btcPositioningRefetchInterval({ status: "error" }, null) === BTC_POSITIONING_POLL_MS
    && btcPositioningRefetchInterval({ status: "ready" }, null) === false);

  const followed = followPolls([body("backfilling"), body("backfilling"), filledReady()]);
  check("backfilling bleibt das Skeleton, bis ready kommt", followed.phases.join(",") === "backfilling,backfilling,ready", followed.phases.join(","));
  check("ready füllt Index und Karte ohne neuen Seitenlauf", followed.shown?.status === "ready"
    && readoutLine(followed.shown.index) === "Index +1,125 · P 96,2 % · ▲ über Q90"
    && followed.shown.series.fundingAnn.values?.[0]?.value === 0.1095);
  check("danach kein Intervall und 15 Minuten Cache", followed.intervals.at(-1) === false && followed.stale === BTC_POSITIONING_READY_STALE_MS && followed.error == null);

  const capped = followPolls(Array.from({ length: BTC_POSITIONING_MAX_POLLS }, () => body("backfilling")));
  check("nach der Obergrenze Fehler statt Skeleton", capped.phases.at(-1) === "error" && capped.phases[0] === "backfilling", capped.phases.join(","));
  check("der Fehler nennt die Zahl der Abrufe", crowdErrorReason(capped.error, capped.shown) === capped.error?.message
    && (capped.error?.message ?? "").includes(String(BTC_POSITIONING_MAX_POLLS))
    && (capped.error?.message ?? "").includes("backfilling"));
  check("die Obergrenze beendet das Intervall", capped.intervals.at(-1) === false && btcPositioningRefetchInterval(capped.shown, capped.error) === false);

  const recovered = followPolls([body("error"), filledReady()]);
  check("ein Server-error wird nachgeladen und ready ersetzt ihn", recovered.phases.join(",") === "error,ready" && recovered.intervals[0] === BTC_POSITIONING_POLL_MS && recovered.intervals[1] === false);
  check("eine fertige Antwort bleibt sichtbar, wenn der nächste Abruf scheitert", panePhase({ isLoading: false, isError: true, error: new Error("HTTP 503"), data: filledReady() }) === "ready");
}

function filledReady(): BtcPositioningResponse {
  const ready = body("ready");
  ready.asOf = "2026-12-01";
  ready.index = indexOf({
    asOf: "2026-12-01",
    values: [{ date: "2026-12-01", value: 1.125, q10: -2, q90: 0.9, percentilePct: 96.2, zCount: 3, extreme: true }],
    bands: true,
    priorCount: 300,
    gapRatio: 0.01,
    gaps: [],
  });
  ready.series.fundingAnn = series([{ date: "2026-12-01", value: 0.1095 }], null);
  return ready;
}

function followPolls(responses: BtcPositioningResponse[]) {
  const cursor: PositioningPollCursor = { nonReadyCount: 0 };
  let shown: BtcPositioningResponse | undefined;
  let error: Error | null = null;
  const phases: string[] = [];
  const intervals: Array<number | false> = [];
  for (const response of responses) {
    const step = applyPositioningResponse(cursor, response);
    if (step.error) error = step.error;
    else {
      shown = step.data ?? undefined;
      error = null;
    }
    phases.push(panePhase({ data: shown, isLoading: false, isError: error != null, error }));
    intervals.push(btcPositioningRefetchInterval(shown, error));
  }
  return { shown, error, phases, intervals, stale: btcPositioningStaleTime(shown) };
}

function series(values: { date: string; value: number }[] | null, naReason: string | null): BtcPositioningResponse["series"]["oiBtc"] {
  return {
    asOf: values?.at(-1)?.date ?? null,
    source: "Fixture",
    values,
    gaps: [],
    ...(naReason ? { naReason } : {}),
    basisLabel: values ? "Basis 10 T" : null,
    basisDays: values?.length ?? null,
    percentilePct: null,
    percentileReason: null,
  };
}

function body(status: BtcPositioningResponse["status"]): BtcPositioningResponse {
  const empty = series(null, "leer");
  return {
    status,
    asOf: null,
    fetchedAt: "2026-12-03T00:00:00.000Z",
    inScore: false,
    series: {
      oiBtc: empty,
      oiUsd: empty,
      oiImpulse: empty,
      fundingAnn: empty,
      lsAccounts: empty,
      lsTop: empty,
      cmeBasisAnn: empty,
    },
    index: {
      asOf: null,
      source: "Fixture",
      values: null,
      gaps: [],
      naReason: "kein Indexwert",
      priorCount: 0,
      bands: false,
      bandsReason: "kein Indexwert",
      gapRatio: null,
      components: BTC_POSITIONING_PARAMS.indexComponents,
    },
    cot: {
      status: "na",
      asOf: null,
      source: "CFTC",
      values: null,
      gaps: [],
      naReason: "leer",
      pendingReason: null,
      expectedReportDate: null,
      expectedPublishedDate: null,
      expectedPublishedAtEt: null,
      lastReportDate: null,
      overdue: false,
      btcPerContract: null,
      adjustment: "unbereinigt",
    },
    meta: {
      renderRegion: null,
      renderRegionSource: "fehlt",
      binanceTransport: "vision",
      binanceReason: "Test",
      fapiHttp: null,
      backfill: { durationMs: null, bytes: null, files: null },
      fetchErrorCount: 0,
    },
  };
}

if (failed > 0) {
  console.error(`\n❌ ${failed} Test(s) fehlgeschlagen`);
  process.exit(1);
}
console.log("\n✅ Alle Crowding-Pane-Tests bestanden");
