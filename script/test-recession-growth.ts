/**
 * Gewinnwachstum und Growth Gap (#/recession). Offline, plus ein Stub-HTTP-Lauf.
 * Run: npx tsx --tsconfig script/tsconfig.jsx.json script/test-recession-growth.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  GSTAR_NA_REASON,
  GROWTH_GAP_PARAMS,
  LLM_NA_REASON,
  buildGrowthBody,
  describeAnalystEstimates,
  emptyGrowthBody,
  epsPairFromYahooHtml,
  FORWARD_FORMULA_YAHOO_HTML,
  forwardFromEps,
  forwardFromYahooQuoteSummary,
  gapReading,
  growthChartPoints,
  growthFazit,
  holdingsFromYahooHtml,
  indexReferenceReading,
  multplGrowthPrints,
  nextConsensusEps,
  realizedStats,
  sliceGrowthChart,
  REALIZED_FORMULA_HOLDINGS,
  weightedHoldingsForward,
  weightedHoldingsRealized,
  isNearZeroEpsBase,
  yoyFromAnnualEps,
  yoyFromAnnualEpsHoldings,
  type RecessionGrowthBody,
} from "../shared/recession-growth";

(globalThis as any).React = React;

let n = 0;
const ok = async (name: string, fn: () => Promise<void> | void) => {
  await fn();
  n++;
  console.log(`✓ ${name}`);
};

const HTML = `
<table>
<tr><th>Date</th><th>Value</th></tr>
<tr><td>Sep 30, 2025</td><td>&#x2002; 16.87%</td></tr>
<tr><td>Just a moment</td><td>no</td></tr>
<tr><td>Jun 30, 2025</td><td>13.58%</td></tr>
<tr><td>not a date</td><td>4%</td></tr>
</table>`;

await ok("Multpl liest Prozent und lässt ungültige Zeilen weg", () => {
  const rows = multplGrowthPrints(HTML);
  assert.deepEqual(rows, [
    { date: "2025-06-30", yoyPct: 13.58 },
    { date: "2025-09-30", yoyPct: 16.87 },
  ]);
  assert.deepEqual(multplGrowthPrints("Just a moment"), []);
});

await ok("Jahres-YoY überspringt ein fehlendes Jahr und eine nicht positive Basis", () => {
  const rows = yoyFromAnnualEps([
    { date: "2018-12-31", eps: 10 },
    { date: "2020-12-31", eps: 20 },
    { date: "2021-12-31", eps: 22 },
    { date: "2022-12-31", eps: -1 },
    { date: "2023-12-31", eps: 5 },
  ]);
  assert.deepEqual(rows.map(r => r.date), ["2021-12-31"]);
  assert.ok(Math.abs(rows[0].yoyPct - 10) < 1e-9);
});

await ok("Forward ist Konsens/TTM − 1, sonst n/a ohne 0", () => {
  const g = forwardFromEps(110, 100, "2026-12-31", "FMP Test");
  assert.equal(g.available, true);
  if (g.available) {
    assert.ok(Math.abs(g.gFwdPct - 10) < 1e-9);
    assert.match(g.formula, /EPS_consensus \/ EPS_TTM/);
  }
  const zero = forwardFromEps(10, 0, "2026-12-31", "x");
  assert.equal(zero.available, false);
  assert.match(zero.available ? "" : zero.reason, /nicht positiv/);
  assert.equal(JSON.stringify(zero).includes("\"gFwdPct\""), false);
  assert.equal(nextConsensusEps([{ date: "2020-01-01", epsAvg: 5 }, { date: "2027-12-31", epsAvg: 8 }], "2026-11-02")?.eps, 8);
  assert.equal(nextConsensusEps([{ date: "2020-01-01", epsAvg: 5 }], "2026-11-02"), null);
});

function quarterly(): { date: string; yoyPct: number }[] {
  const out: { date: string; yoyPct: number }[] = [];
  for (let year = 2016; year <= 2025; year++) {
    for (const md of ["03-31", "06-30", "09-30", "12-31"]) {
      const date = `${year}-${md}`;
      if (date > "2025-09-30") continue;
      out.push({ date, yoyPct: date === "2025-09-30" ? 10 : 4 });
    }
  }
  return out;
}

await ok("Median, σ und Perzentil kommen aus dem 10J-Fenster", () => {
  const stats = realizedStats(quarterly());
  assert.equal(stats.available, true);
  if (!stats.available) return;
  assert.equal(stats.realizedPct, 10);
  assert.equal(stats.asOf, "2025-09-30");
  assert.ok(stats.prints >= GROWTH_GAP_PARAMS.minPrints);
  assert.ok(stats.std10y > 0);
  assert.equal(stats.coneHigh, stats.median10y + GROWTH_GAP_PARAMS.coneSigma * stats.std10y);
  assert.ok(stats.percentile > 50);
});

await ok("zu wenig Drucke bleiben n/a, nicht 0", () => {
  const stats = realizedStats([{ date: "2024-12-31", yoyPct: 5 }]);
  assert.equal(stats.available, false);
  if (!stats.available) assert.match(stats.reason, /^n\/a — /);
});

await ok("Growth Gap warnt ab 2σ und erfindet ohne Forward kein Gap", () => {
  const stats = realizedStats(quarterly());
  assert.equal(stats.available, true);
  if (!stats.available) return;
  const calm = gapReading(stats.realizedPct, "", stats);
  assert.equal(calm.available && calm.direction, "nahe_null");
  assert.equal(calm.available && calm.warn, false);
  const hot = gapReading(stats.realizedPct + stats.std10y * 3, "", stats);
  assert.equal(hot.available && hot.warn, true);
  assert.equal(hot.available && hot.direction, "positiv");
  const missing = gapReading(null, "n/a — Forward-Konsens: FMP nicht konfiguriert", stats);
  assert.equal(missing.available, false);
  if (!missing.available) assert.match(missing.reason, /FMP nicht konfiguriert/);
  assert.equal(JSON.stringify(missing).includes("gapPp"), false);
});

await ok("Chart hält den letzten Druck und interpoliert nicht", () => {
  const price = [
    { date: "2025-09-30", close: 100 },
    { date: "2025-10-31", close: 110 },
    { date: "2026-02-27", close: 120 },
  ];
  const points = growthChartPoints(price, [
    { date: "2025-06-30", yoyPct: 4 },
    { date: "2025-09-30", yoyPct: 10 },
  ], GROWTH_GAP_PARAMS.quarterMaxAgeDays);
  const byDate = Object.fromEntries(points.map(p => [p.date, p.yoyPct]));
  assert.equal(byDate["2025-09-30"], 10);
  assert.equal(byDate["2025-10-31"], 10);
  assert.equal(byDate["2026-02-27"], null);
  assert.ok(!points.some(p => p.yoyPct === 7));
  const sliced = sliceGrowthChart(points, "5Y", "2026-02-27");
  assert.equal(sliced.length, 3);
  assert.equal(sliceGrowthChart(points, "Max", "2026-02-27").length, 3);
});

await ok("g* und LLM bleiben n/a mit Grund, der Kurs bleibt", () => {
  const body = buildGrowthBody({
    index: "SPY",
    price: [{ date: "2025-10-31", close: 500 }],
    priceSource: "yahoo",
    priceError: null,
    realized: quarterly(),
    realizedSource: "Multpl",
    realizedError: null,
    realizedFrequency: "quarterly",
    forward: { available: false, reason: "n/a — Forward-Konsens: FMP nicht konfiguriert" },
    vixPoints: [],
    vixSource: "FRED VIXCLS",
    vixError: "n/a — VIX: Test",
  });
  assert.equal(body.gStar.available, false);
  if (!body.gStar.available) assert.equal(body.gStar.reason, GSTAR_NA_REASON);
  assert.equal(body.llm.reason, LLM_NA_REASON);
  assert.equal(body.impliedGap.available, false);
  assert.equal(body.chart.length, 1);
  assert.equal(body.chart[0].close, 500);
  const unknown = emptyGrowthBody("n/a — unbekannter Index (erlaubt: SPY, VGK, ASHR)");
  assert.equal(unknown.index, null);
  assert.equal(unknown.chart.length, 0);
});

await ok("Cache speichert einen vollständigen Körper nur einmal", async () => {
  const { getRecessionGrowth, resetRecessionGrowthCache } = await import("../server/recession-growth-route");
  resetRecessionGrowthCache();
  let calls = 0;
  const body = buildGrowthBody({
    index: "VGK",
    price: [{ date: "2025-10-31", close: 70 }],
    priceSource: "yahoo",
    priceError: null,
    realized: quarterly(),
    realizedSource: "FMP",
    realizedError: null,
    realizedFrequency: "annual",
    forward: { available: false, reason: "n/a — Forward-Konsens: FMP nicht konfiguriert" },
    vixPoints: [],
    vixSource: "FRED VIXCLS",
    vixError: "n/a — kein VIX",
  });
  const load = async () => { calls++; return body; };
  await getRecessionGrowth("VGK", { now: 1, ttlMs: 1000, load });
  await getRecessionGrowth("VGK", { now: 2, ttlMs: 1000, load });
  assert.equal(calls, 1);
});

await ok("leerer Fehlschlag wird nicht gecacht", async () => {
  const { getRecessionGrowth, resetRecessionGrowthCache } = await import("../server/recession-growth-route");
  resetRecessionGrowthCache();
  let calls = 0;
  const load = async () => { calls++; return emptyGrowthBody("n/a — Multpl nicht erreichbar"); };
  await getRecessionGrowth("ASHR", { now: 10, ttlMs: 1000, load });
  await getRecessionGrowth("ASHR", { now: 11, ttlMs: 1000, load });
  assert.equal(calls, 2);
});

function yahooChart(): string {
  const start = Date.parse("2025-01-02T00:00:00Z") / 1000;
  const timestamp: number[] = [];
  const close: number[] = [];
  for (let i = 0; i < 450; i++) {
    timestamp.push(start + i * 86400);
    close.push(400 + i * 0.1);
  }
  return JSON.stringify({ chart: { result: [{ timestamp, indicators: { quote: [{ close, open: close, high: close, low: close, volume: close.map(() => 1) }] } }] } });
}

function vixCsv(): string {
  const lines = ["observation_date,VIXCLS"];
  for (let i = 0; i < 400; i++) {
    const d = new Date(Date.UTC(2024, 0, 2) + i * 86400000);
    lines.push(`${d.toISOString().slice(0, 10)},${12 + (i % 7)}`);
  }
  return lines.join("\n");
}

function multplTable(): string {
  const rows = quarterly().map(p => {
    const [y, m, d] = p.date.split("-");
    const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    return `<tr><td>${months[Number(m) - 1]} ${Number(d)}, ${y}</td><td>${p.yoyPct.toFixed(2)}%</td></tr>`;
  });
  return `<table>${rows.join("")}</table>`;
}

await ok("HTTP-Kette: beide Pfade, n/a ohne erfundene Lücke", async () => {
  const express = (await import("express")).default;
  const { registerRecessionGrowthRoutes, resetRecessionGrowthCache } = await import("../server/recession-growth-route");
  const { setYahooHtmlEnabledForTests } = await import("../server/recession-growth");
  setYahooHtmlEnabledForTests(false);
  resetRecessionGrowthCache();
  const orig = globalThis.fetch;
  globalThis.fetch = (async (url: string | URL | Request) => {
    const u = String(url);
    if (u.includes("multpl.com")) return new Response(multplTable(), { status: 200, headers: { "content-type": "text/html" } });
    if (u.includes("finance.yahoo.com")) return new Response(yahooChart(), { status: 200, headers: { "content-type": "application/json" } });
    if (u.includes("fred.stlouisfed.org")) return new Response(vixCsv(), { status: 200, headers: { "content-type": "text/csv" } });
    throw new Error(`unerwartet ${u.slice(0, 80)}`);
  }) as typeof fetch;
  delete process.env.FMP_API_KEY;
  delete process.env.FMP_API_key;
  const app = express();
  registerRecessionGrowthRoutes(app);
  const server = await new Promise<import("node:http").Server>(resolve => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  try {
    const port = (server.address() as { port: number }).port;
    const plotRes = await orig(`http://127.0.0.1:${port}/api/recession/earnings-growth/SPY`);
    const gapRes = await orig(`http://127.0.0.1:${port}/api/recession/growth-gap/SPY`);
    const unknown = await orig(`http://127.0.0.1:${port}/api/recession/earnings-growth/QQQ`);
    const plot = await plotRes.json() as RecessionGrowthBody;
    const gap = await gapRes.json() as RecessionGrowthBody;
    const other = await unknown.json() as RecessionGrowthBody;
    assert.equal(plotRes.status, 200);
    assert.equal(gapRes.status, 200);
    assert.equal(plot.index, "SPY");
    assert.equal(plot.stats.available, true);
    assert.equal(gap.growthGap.available, false);
    if (!gap.growthGap.available) assert.match(gap.growthGap.reason, /FMP nicht konfiguriert/);
    assert.equal(gap.gStar.available, false);
    if (!gap.gStar.available) assert.equal(gap.gStar.reason, GSTAR_NA_REASON);
    assert.equal(plot.chart.some(p => p.yoyPct === 10), true);
    assert.equal(plot.chart.some(p => p.yoyPct == null), true);
    assert.equal(plot.chart.some(p => p.yoyPct === 7), false);
    assert.equal(plot.vix.available, true);
    assert.equal(other.index, null);
    assert.match(other.priceError ?? "", /unbekannter Index/);
    assert.equal(JSON.stringify(gap.growthGap).includes("\"gapPp\":0"), false);
  } finally {
    const { setYahooHtmlEnabledForTests } = await import("../server/recession-growth");
    setYahooHtmlEnabledForTests(true);
    globalThis.fetch = orig;
    await new Promise(resolve => server.close(() => resolve(null)));
  }
});

await ok("Karte zeigt den Gap-Grund und kein erfundenes g*", async () => {
  const body = buildGrowthBody({
    index: "SPY",
    price: [{ date: "2025-10-31", close: 500 }, { date: "2025-09-30", close: 490 }],
    priceSource: "yahoo",
    priceError: null,
    realized: quarterly(),
    realizedSource: "Multpl",
    realizedError: null,
    realizedFrequency: "quarterly",
    forward: { available: false, reason: "n/a — Forward-Konsens: FMP nicht konfiguriert" },
    vixPoints: [],
    vixSource: "FRED VIXCLS",
    vixError: "n/a — VIX: Test",
  });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity, refetchOnMount: false } },
  });
  client.setQueryData(["/api/recession/earnings-growth", "SPY"], body);
  client.setQueryData(["/api/recession/growth-gap", "SPY"], body);
  const { RecessionGrowthSection } = await import("../client/src/components/recession/RecessionGrowthSection");
  const html = renderToStaticMarkup(
    React.createElement(QueryClientProvider, { client }, React.createElement(RecessionGrowthSection, { number: 17 })),
  );
  assert.match(html, /Gewinnwachstum &amp; Growth Gap|Gewinnwachstum & Growth Gap/);
  assert.match(html, /FMP nicht konfiguriert/);
  assert.match(html, /braucht Philip/);
  assert.equal(html.includes(">+0,0 %<") || html.includes(">0,0 %<"), false);
  assert.match(html, /data-testid="recession-growth-gap"/);
  assert.match(html, /data-testid="recession-growth-fazit"/);
  assert.match(html, /nearZeroSigma|coneSigma/);
  assert.match(html, /EPS_t \/ EPS_/);
});

await ok("Yahoo +1y/trailingEps ist der Quotient, fehlendes Modul bleibt n/a", () => {
  const raw = {
    defaultKeyStatistics: { trailingEps: { raw: 8.72 } },
    earningsTrend: { trend: [{ period: "+1y", endDate: "2027-09-30", earningsEstimate: { avg: { raw: 9.5687 }, growth: { raw: 0.0806 } } }] },
  };
  const g = forwardFromYahooQuoteSummary(raw, "2026-11-02", "Yahoo Test");
  assert.equal(g.available, true);
  if (g.available) {
    assert.ok(Math.abs(g.gFwdPct - (9.5687 / 8.72 - 1) * 100) < 1e-9);
    assert.match(g.formula, /trailingEps/);
  }
  const missing = forwardFromYahooQuoteSummary({ defaultKeyStatistics: {} }, "2026-11-02", "Yahoo Test");
  assert.equal(missing.available, false);
  if (!missing.available) assert.match(missing.reason, /earningsTrend fehlt/);
  assert.equal(describeAnalystEstimates([], "2026-11-02"), "0 Zeilen");
  assert.match(describeAnalystEstimates([{ date: "2027-12-31", revenueAvg: 1 }], "2026-11-02"), /keine EPS-Felder/);
  const html = String.raw`{\"symbol\":\"NVDA\",\"holdingName\":\"Nvidia\",\"holdingPercent\":{\"raw\":0.0836162,\"fmt\":\"8.36%\"}},{\"symbol\":\"AAPL\",\"holdingName\":\"Apple Inc\",\"holdingPercent\":{\"raw\":0.0735303}}`;
  const rows = holdingsFromYahooHtml(html);
  assert.deepEqual(rows.map(r => r.symbol), ["NVDA", "AAPL"]);
  assert.ok(Math.abs(rows[0].weight - 0.0836162) < 1e-9);
  const pair = epsPairFromYahooHtml(String.raw`\"trailingEps\":{\"raw\":8.72},\"forwardEps\":{\"raw\":9.55226}`);
  const fromHtml = forwardFromEps(pair.forward, pair.trailing, "2026-11-02", "Yahoo Quote-HTML", FORWARD_FORMULA_YAHOO_HTML);
  assert.equal(fromHtml.available, true);
  if (fromHtml.available) {
    assert.ok(Math.abs(fromHtml.gFwdPct - (9.55226 / 8.72 - 1) * 100) < 1e-9);
    assert.equal(fromHtml.formula, FORWARD_FORMULA_YAHOO_HTML);
  }
});

await ok("ein einzelnes Holding bleibt n/a, zwei Holdings werden gewichtet", () => {
  const one = weightedHoldingsForward([{ symbol: "AAA", weight: 0.2, gFwdPct: 5 }]);
  assert.equal(one.available, false);
  const two = weightedHoldingsForward([
    { symbol: "AAA", weight: 0.2, gFwdPct: 20 },
    { symbol: "BBB", weight: 0.1, gFwdPct: 10 },
  ]);
  assert.equal(two.available, true);
  if (two.available) assert.ok(Math.abs(two.gFwdPct - (0.2 * 20 + 0.1 * 10) / 0.3) < 1e-9);
});

await ok("Fazit liest Median-z an nearZeroSigma und coneSigma, nicht an festen Pp", () => {
  const stats = realizedStats(quarterly());
  assert.equal(stats.available, true);
  if (!stats.available) return;
  const calm = growthFazit(stats, gapReading(stats.realizedPct, "", stats));
  assert.equal(calm.available, true);
  if (calm.available) {
    assert.match(calm.text, /nearZeroSigma/);
    assert.match(calm.text, /coneSigma/);
    assert.equal(calm.gapBand, "innerhalb_nearZero");
  }
  const hot = growthFazit(stats, gapReading(stats.realizedPct + stats.std10y * (GROWTH_GAP_PARAMS.coneSigma + 0.5), "", stats));
  assert.equal(hot.available, true);
  if (hot.available) assert.equal(hot.gapBand, "ausserhalb_cone");
  const missing = growthFazit(stats, { available: false, reason: "n/a — Forward-Konsens: Test" });
  assert.equal(missing.available, true);
  if (missing.available) {
    assert.equal(missing.gapBand, null);
    assert.match(missing.text, /Forward-Konsens: Test/);
  }
});

await ok("402 am Index fällt auf Holdings-Konsens, Direkt-Treffer fragt Holdings nicht", async () => {
  const { loadRecessionGrowth } = await import("../server/recession-growth");
  const probes: string[] = [];
  const probe = async (path: string, params: Record<string, string>) => {
    probes.push(`${path}:${params.symbol ?? ""}:${params.period ?? ""}:${params.limit ?? ""}`);
    const symbol = params.symbol;
    if (path === "/analyst-estimates" && symbol === "SPY") return { status: 200, json: [], detail: "" };
    if (path === "/analyst-estimates" && symbol === "^GSPC") return { status: 402, json: null, detail: "Premium Query Parameter: symbol" };
    if (path === "/financial-estimates") return { status: 402, json: null, detail: "Premium Query Parameter" };
    if (path === "/etf/holdings") return { status: 402, json: null, detail: "Premium Query Parameter: ETF holdings" };
    if (path === "/earnings") return { status: 200, json: [{ date: "2026-12-31", epsEstimated: 2 }], detail: "" };
    if (path === "/analyst-estimates" && (symbol === "AAA" || symbol === "BBB")) {
      return { status: 200, json: [{ date: "2027-12-31", epsAvg: symbol === "AAA" ? 12 : 22 }], detail: "" };
    }
    if (path === "/ratios-ttm" && (symbol === "AAA" || symbol === "BBB")) {
      return { status: 200, json: [{ netIncomePerShareTTM: symbol === "AAA" ? 10 : 20 }], detail: "" };
    }
    return { status: 404, json: null, detail: "unbekannt" };
  };
  const deps = {
    loadBars: async () => ({ bars: [{ date: "2025-10-31", close: 500 }], source: "yahoo" as const, error: null }),
    fetchMultpl: async () => multplTable(),
    probeFmp: probe,
    loadIncome: async () => [],
    loadYahooSummary: async (_symbol: string, modules: readonly string[]) => {
      if (modules.includes("topHoldings")) {
        return { topHoldings: { holdings: [
          { symbol: "AAA", holdingPercent: { raw: 0.2 } },
          { symbol: "BBB", holdingPercent: { raw: 0.1 } },
        ] } };
      }
      return { defaultKeyStatistics: {} };
    },
    loadVix: async () => [],
    fmpAvailable: true,
    today: "2026-11-02",
  };
  const mixed = await loadRecessionGrowth("SPY", deps);
  assert.equal(mixed.forward.available, true);
  if (mixed.forward.available) {
    assert.ok(Math.abs(mixed.forward.gFwdPct - (0.2 * 20 + 0.1 * 10) / 0.3) < 1e-6);
    assert.match(mixed.forward.formula, /Σ/);
    assert.match(mixed.forward.source, /Yahoo quoteSummary topHoldings/);
  }
  assert.match(mixed.consensusTrace, /HTTP 402/);
  assert.match(mixed.consensusTrace, /Premium Query Parameter/);
  assert.match(mixed.consensusTrace, /v3 nicht abgefragt/);
  assert.match(mixed.consensusTrace, /Berichtstermine/);
  assert.equal(probes.some(p => p.startsWith("/analyst-estimates:^GSPC") && p.endsWith(":")), true);
  assert.equal(mixed.growthGap.available, true);
  assert.equal(mixed.fazit.available, true);
  if (mixed.fazit.available) assert.match(mixed.fazit.text, /Growth Gap/);

  const directProbes: string[] = [];
  const direct = await loadRecessionGrowth("SPY", {
    ...deps,
    probeFmp: async (path, params) => {
      directProbes.push(path);
      if (path === "/analyst-estimates" && params.symbol === "SPY") return { status: 200, json: [{ date: "2027-12-31", epsAvg: 110 }], detail: "" };
      if (path === "/ratios-ttm" && params.symbol === "SPY") return { status: 200, json: [{ netIncomePerShareTTM: 100 }], detail: "" };
      return { status: 500, json: null, detail: "soll nicht laufen" };
    },
  });
  assert.equal(direct.forward.available, true);
  if (direct.forward.available) {
    assert.ok(Math.abs(direct.forward.gFwdPct - 10) < 1e-9);
    assert.equal(direct.forward.formula.includes("Σ"), false);
  }
  assert.equal(directProbes.includes("/analyst-estimates"), true);
});

function annualIncome(base: number): { date: string; epsDiluted: number }[] {
  const rows: { date: string; epsDiluted: number }[] = [];
  let eps = base;
  for (let year = 2013; year <= 2025; year++) {
    rows.push({ date: `${year}-12-31`, epsDiluted: +eps.toFixed(4) });
    eps *= 1 + 0.05 + (year % 4) * 0.04;
  }
  return rows;
}

await ok("Abdeckung ist Label, ein einzelner Name bleibt, ein fehlender Druck wird nicht 0", () => {
  const thin = weightedHoldingsRealized([
    { symbol: "AAA", weight: 20, prints: [{ date: "2024-12-31", yoyPct: 10 }] },
  ], "2026-12-09");
  assert.equal(thin.available, true);
  if (thin.available) {
    assert.equal(thin.prints[0].yoyPct, 10);
    assert.match(thin.label, /^Schätzung · Top-Holdings · Abdeckung 20,0 % · 1 Namen · Stand 2024-12-31$/);
    assert.match(thin.note, /Abdeckung 20,0 %/);
    assert.match(thin.note, /2026-12-09/);
    assert.match(thin.note, /umbasiert/);
    assert.equal(thin.label.includes("auffällig"), false);
  }
  const none = weightedHoldingsRealized([
    { symbol: "AAA", weight: 20, prints: [] },
  ], "2026-12-09");
  assert.equal(none.available, false);
  if (!none.available) assert.match(none.reason, /kein Holding mit Jahres-EPS-YoY/);
  const mixed = weightedHoldingsRealized([
    { symbol: "AAA", weight: 40, prints: [{ date: "2023-12-31", yoyPct: 10 }, { date: "2024-12-31", yoyPct: 20 }] },
    { symbol: "BBB", weight: 25, prints: [{ date: "2024-12-31", yoyPct: 5 }] },
  ], "2026-12-09");
  assert.equal(mixed.available, true);
  if (mixed.available) {
    assert.deepEqual(mixed.prints.map(p => p.date), ["2023-12-31", "2024-12-31"]);
    assert.equal(mixed.prints[0].yoyPct, 10);
    assert.ok(Math.abs(mixed.prints[1].yoyPct - (40 * 20 + 25 * 5) / 65) < 1e-9);
    assert.equal(mixed.formula, REALIZED_FORMULA_HOLDINGS);
    assert.match(mixed.note, /Abdeckung/);
  }
});

await ok("direkter Jahres-YoY behält die zusammengebrochene Basis, Holdings verwerfen sie", () => {
  const levels: { date: string; eps: number }[] = [];
  for (let year = 2012; year <= 2020; year++) levels.push({ date: `${year}-12-31`, eps: 10 });
  levels.push({ date: "2021-12-31", eps: 0.2 });
  levels.push({ date: "2022-12-31", eps: 10 });
  const direct = yoyFromAnnualEps(levels);
  const holdings = yoyFromAnnualEpsHoldings(levels);
  assert.equal(direct.some(p => p.date === "2021-12-31"), true);
  assert.equal(direct.some(p => p.date === "2022-12-31"), true);
  assert.equal(holdings.some(p => p.date === "2021-12-31"), true);
  assert.equal(holdings.some(p => p.date === "2022-12-31"), false);
  assert.equal(direct.length, holdings.length + 1);
  assert.equal(isNearZeroEpsBase(levels.filter(r => r.date <= "2021-12-31").map(r => r.eps), 0.2), true);
  const negative = yoyFromAnnualEps([
    { date: "2020-12-31", eps: -1 },
    { date: "2021-12-31", eps: 5 },
  ]);
  assert.equal(negative.length, 0);
});

await ok("Holdings unter der Mehrheit liefern YoY mit Abdeckung, g* bleibt aus", async () => {
  const { loadRecessionGrowth } = await import("../server/recession-growth");
  const body = await loadRecessionGrowth("VGK", {
    loadBars: async () => ({ bars: [{ date: "2025-12-31", close: 70 }], source: "yahoo" as const, error: null }),
    fetchMultpl: async () => { throw new Error("fetch failed (ECONNRESET)"); },
    probeFmp: async (path, params) => {
      if (path === "/income-statement" && params.symbol === "ASML.AS") {
        return { status: 402, json: null, detail: "Special Endpoint: symbol" };
      }
      if (path === "/income-statement" && (params.symbol === "ASML" || params.symbol === "SHEL.L")) {
        return { status: 200, json: annualIncome(params.symbol === "ASML" ? 10 : 4), detail: "" };
      }
      if (path === "/analyst-estimates" && (params.symbol === "ASML.AS" || params.symbol === "ASML" || params.symbol === "SHEL.L")) {
        return { status: 200, json: [{ date: "2027-12-31", epsAvg: params.symbol.startsWith("ASML") ? 20 : 8 }], detail: "" };
      }
      if (path === "/ratios-ttm" && (params.symbol === "ASML.AS" || params.symbol === "ASML" || params.symbol === "SHEL.L")) {
        return { status: 200, json: [{ netIncomePerShareTTM: params.symbol.startsWith("ASML") ? 16 : 6 }], detail: "" };
      }
      if (path === "/etf/holdings") return { status: 402, json: null, detail: "Restricted Endpoint" };
      return { status: 404, json: null, detail: "leer" };
    },
    loadIncome: async () => [],
    loadYahooSummary: async (_symbol: string, modules: readonly string[]) => {
      if (modules.includes("topHoldings")) {
        return { topHoldings: { holdings: [
          { symbol: "ASML.AS", holdingPercent: { raw: 8 } },
          { symbol: "SHEL.L", holdingPercent: { raw: 5 } },
        ] } };
      }
      return null;
    },
    loadYahooHtml: async () => ({ status: null, html: null, error: "im Test aus" }),
    loadVix: async () => [],
    fmpAvailable: true,
    today: "2026-12-09",
  });
  assert.equal(body.realizedError, null);
  assert.equal(body.stats.available, true);
  if (body.stats.available) assert.ok(body.stats.prints >= GROWTH_GAP_PARAMS.minPrints);
  assert.match(body.realizedSource, /Abdeckung/);
  assert.match(body.estimateLabel ?? "", /^Schätzung · Top-Holdings · Abdeckung .+ · \d+ Namen · Stand \d{4}-\d{2}-\d{2}$/);
  if (body.stats.available) assert.match(body.estimateLabel ?? "", new RegExp(`Stand ${body.stats.asOf}`));
  assert.match(body.realizedSource, /2026-12-09/);
  assert.match(body.realizedSource, /umbasiert/);
  assert.equal(body.indexReference, null);
  assert.match(body.consensusTrace, /statt ASML\.AS/);
  assert.equal(body.forward.available, true);
  assert.equal(body.growthGap.available, true);
  assert.equal(body.gStar.available, false);
  if (!body.gStar.available) assert.equal(body.gStar.reason, GSTAR_NA_REASON);
  assert.equal(body.impliedGap.available, false);
});

function yoyYears(from: number, to: number, yoyPct: number): { date: string; yoyPct: number }[] {
  const out: { date: string; yoyPct: number }[] = [];
  for (let year = from; year <= to; year++) out.push({ date: `${year}-12-31`, yoyPct });
  return out;
}

await ok("stabil niedrige Abdeckung bleibt sichtbar, ein Einbruch gegen die eigene Historie wird markiert", () => {
  const steady = weightedHoldingsRealized([
    { symbol: "AAA", weight: 20, prints: yoyYears(2014, 2024, 8) },
  ], "2026-12-09");
  assert.equal(steady.available, true);
  if (steady.available) assert.equal(steady.label.includes("auffällig"), false);
  const dropped = weightedHoldingsRealized([
    { symbol: "AAA", weight: 50, prints: yoyYears(2014, 2024, 10) },
    { symbol: "BBB", weight: 40, prints: yoyYears(2014, 2023, 12) },
  ], "2026-12-09");
  assert.equal(dropped.available, true);
  if (dropped.available) {
    assert.match(dropped.label, /auffällig niedrig gegenüber der eigenen Historie/);
    assert.match(dropped.prints[dropped.prints.length - 1].yoyPct.toString(), /10/);
  }
});

await ok("Shiller-Strom liest Dezember-EPS, ein Bruch bleibt leer", async () => {
  const { decemberEarningsFromStream, decemberEarningsFromXls, shillerMonth } = await import("../server/shiller-ie");
  assert.deepEqual(shillerMonth(2022.12), { year: 2022, month: 12 });
  assert.equal(shillerMonth(2022.9583), null);
  const rk = (row: number, col: number, value: number) => {
    const body = Buffer.alloc(10);
    body.writeUInt16LE(row, 0);
    body.writeUInt16LE(col, 2);
    body.writeUInt32LE((Math.round(value * 100) << 2) | 0b11, 6);
    const head = Buffer.alloc(4);
    head.writeUInt16LE(0x027E, 0);
    head.writeUInt16LE(body.length, 2);
    return Buffer.concat([head, body]);
  };
  const mulrk = (row: number, col: number, value: number) => {
    const body = Buffer.alloc(12);
    body.writeUInt16LE(row, 0);
    body.writeUInt16LE(col, 2);
    body.writeUInt32LE((Math.round(value * 100) << 2) | 0b11, 6);
    body.writeUInt16LE(col, 10);
    const head = Buffer.alloc(4);
    head.writeUInt16LE(0x00BD, 0);
    head.writeUInt16LE(body.length, 2);
    return Buffer.concat([head, body]);
  };
  const stream = Buffer.concat([
    rk(1, 0, 2021.12), mulrk(1, 3, 197.87),
    rk(2, 0, 2022.12), mulrk(2, 3, 172.75),
  ]);
  const rows = decemberEarningsFromStream(stream);
  assert.deepEqual(rows.map(r => r.year), [2021, 2022]);
  assert.ok(Math.abs(rows[1].eps - 172.75) < 1e-6);
  assert.equal(decemberEarningsFromXls(Buffer.from("kein ole")).length, 0);
});

await ok("veralteter Indexwert bleibt Referenz und bildet den Growth Gap nicht", () => {
  const realized = yoyYears(2015, 2025, 37.3).map((row, i) => ({ ...row, yoyPct: 20 + (i % 5) }));
  const reference = indexReferenceReading(
    { date: "2022-12-31", yoyPct: -12.7 },
    true,
    "2026-09-26",
    "2026-12-09",
    "Shiller ie_data.xls Spalte E",
    "g_t = E_Dez,t / E_Dez,t−1 − 1",
  );
  assert.equal(reference.available, true);
  if (reference.available) {
    assert.equal(reference.role, "referenz");
    assert.equal(reference.asOf, "2022-12");
    assert.match(reference.note, /nicht der aktuelle Wert/);
    assert.match(reference.note, /Growth Gap wird daraus nicht gebildet/);
  }
  const fresh = indexReferenceReading(
    { date: "2026-12-31", yoyPct: 4 },
    true,
    "2026-09-26",
    "2026-12-09",
    "Shiller",
    "g",
  );
  assert.equal(fresh.available && fresh.role, "aktuell");
  const broken = indexReferenceReading(null, false, "2026-09-26", "2026-12-09", "Shiller", "g");
  assert.equal(broken.available, false);
  const body = buildGrowthBody({
    index: "SPY",
    price: [{ date: "2026-09-26", close: 500 }],
    priceSource: "yahoo",
    priceError: null,
    realized,
    realizedSource: "Schätzung · Top-Holdings",
    estimateLabel: "Schätzung · Top-Holdings · Abdeckung 19,7 % · 3 Namen",
    indexReference: reference,
    realizedError: null,
    realizedFrequency: "annual",
    forward: { available: true, gFwdPct: 15.8, epsConsensus: 11, epsTtm: 10, asOf: "2026-12-09", source: "FMP", formula: "g_fwd = EPS_consensus / EPS_TTM − 1" },
    vixPoints: [],
    vixSource: "FRED VIXCLS",
    vixError: null,
  });
  assert.equal(body.stats.available, true);
  assert.equal(body.growthGap.available, true);
  if (body.stats.available && body.growthGap.available) {
    assert.ok(Math.abs(body.growthGap.gapPp - (15.8 - body.stats.realizedPct)) < 1e-9);
    assert.ok(Math.abs(body.stats.realizedPct - (-12.7)) > 1);
  }
  assert.equal(body.indexReference, reference);
});

await ok("Shiller-Fixture wird gelesen, ein Formatbruch bleibt n/a", async () => {
  const { decemberEarningsFromStream, shillerDecemberYoy, shillerSeriesValid } = await import("../server/shiller-ie");
  const buf = readFileSync("script/fixtures/shiller-december-excerpt.biff");
  const rows = decemberEarningsFromStream(buf);
  assert.equal(shillerSeriesValid(rows), true);
  assert.equal(rows[0].year, 2011);
  assert.equal(rows[rows.length - 1].year, 2022);
  assert.ok(Math.abs(rows[rows.length - 1].eps - 168) < 1e-6);
  const yoy = shillerDecemberYoy(rows);
  const ref = indexReferenceReading(yoy[yoy.length - 1], true, "2026-09-26", "2026-12-09", "Shiller", "g");
  assert.equal(ref.available, true);
  if (ref.available) {
    assert.equal(ref.asOf, "2022-12");
    assert.equal(ref.role, "referenz");
  }
  const broken = decemberEarningsFromStream(buf.subarray(0, 8));
  assert.equal(shillerSeriesValid(broken), false);
  const na = indexReferenceReading(null, false, "2026-09-26", "2026-12-09", "Shiller", "g");
  assert.equal(na.available, false);
});

await ok("Shiller-Datei bleibt einen Tag im Arbeitsspeicher, ein Fehlschlag nicht", async () => {
  const { loadCachedShillerFile, resetShillerFileCache } = await import("../server/recession-growth");
  resetShillerFileCache();
  let calls = 0;
  const load = async () => {
    calls += 1;
    return Buffer.from("xls");
  };
  const first = await loadCachedShillerFile(load, 1_000);
  const second = await loadCachedShillerFile(load, 1_000 + 23 * 60 * 60 * 1000);
  assert.equal(calls, 1);
  assert.equal(first, second);
  await loadCachedShillerFile(load, 1_000 + 24 * 60 * 60 * 1000);
  assert.equal(calls, 2);
  resetShillerFileCache();
  await assert.rejects(loadCachedShillerFile(async () => { throw new Error("weg"); }, 5));
  const afterMiss = await loadCachedShillerFile(load, 6);
  assert.equal(calls, 3);
  assert.equal(afterMiss.toString(), "xls");
  resetShillerFileCache();
});

await ok("CN-A-Aktie nur über dieselbe Firma aus FMP search-symbol", async () => {
  const { cnSecondListings, loadRecessionGrowth, resetCnGateNote } = await import("../server/recession-growth");
  const search = [
    { symbol: "601318.SS", name: "Ping An Insurance Group", exchangeShortName: "SHH" },
    { symbol: "2318.HK", name: "Ping An Insurance Group", exchangeShortName: "HKSE" },
    { symbol: "PNGAY", name: "Other Bank", exchangeShortName: "OTC" },
  ];
  assert.deepEqual(cnSecondListings("601318.SS", search).map(row => row.symbol), ["2318.HK"]);
  assert.deepEqual(cnSecondListings("601318.SS", [{ symbol: "2318.HK", name: "Ping An Insurance Group", exchangeShortName: "HKSE" }]), []);
  resetCnGateNote();
  const body = await loadRecessionGrowth("ASHR", {
    loadBars: async () => ({ bars: [{ date: "2025-12-31", close: 30 }], source: "yahoo" as const, error: null }),
    fetchMultpl: async () => { throw new Error("fetch failed"); },
    probeFmp: async (path, params) => {
      if (path === "/income-statement" && params.symbol === "601318.SS") return { status: 402, json: null, detail: "Premium Query Parameter: Special Endpoint" };
      if (path === "/income-statement" && params.symbol === "601318") return { status: 200, json: [], detail: "" };
      if (path === "/income-statement" && params.symbol === "2318.HK") return { status: 200, json: annualIncome(4), detail: "" };
      if (path === "/search-symbol" && params.query === "601318") return { status: 200, json: search, detail: "" };
      if (path === "/etf/holdings") return { status: 402, json: null, detail: "Restricted Endpoint" };
      if (params.symbol === "601318.SS") return { status: 402, json: null, detail: "Premium Query Parameter: Special Endpoint" };
      return { status: 404, json: null, detail: "leer" };
    },
    loadIncome: async () => [],
    loadYahooSummary: async (_symbol: string, modules: readonly string[]) => {
      if (modules.includes("topHoldings")) {
        return { topHoldings: { holdings: [{ symbol: "601318.SS", holdingPercent: { raw: 9.4 } }] } };
      }
      return null;
    },
    loadYahooHtml: async () => ({ status: null, html: null, error: "im Test aus" }),
    loadVix: async () => [],
    fmpAvailable: true,
    today: "2026-12-09",
  });
  assert.equal(body.realizedError, null);
  assert.equal(body.stats.available, true);
  assert.match(body.realizedSource, /2318\.HK/);
  assert.match(body.realizedSource, /Ping An Insurance Group/);
  assert.match(body.realizedSource, /nicht erfüllt/);
  assert.match(body.consensusTrace, /financial-growth/);
  assert.match(body.consensusTrace, /key-metrics/);
  assert.match(body.consensusTrace, /HTTP 402/);
  assert.equal(body.gStar.available, false);
});

await ok("Pins und Score-Pfade bleiben", () => {
  const head = JSON.parse(readFileSync("script/fixtures/prod-analyze-dcf-2026-10-25.json", "utf8")).expectOldHead;
  const round6 = (x: number) => Math.round(x * 1e6) / 1e6;
  assert.equal(round6(head.VWAGY.overallScore), 4.735718);
  assert.equal(round6(head.SAP.overallScore), 5.174758);
  assert.equal(round6(head.MSFT.overallScore), 4.058138);
  const glued = [
    "shared/recession-growth.ts",
    "server/recession-growth.ts",
    "server/recession-growth-route.ts",
    "client/src/components/recession/RecessionGrowthSection.tsx",
    "client/src/hooks/useRecessionGrowth.ts",
  ].map(p => readFileSync(p, "utf8")).join("\n");
  assert.equal(/analyze-route|scoring-gates|researcher\.ts/.test(glued), false);
  assert.match(readFileSync("client/src/pages/RecessionDashboard.tsx", "utf8"), /RecessionGrowthSection/);
  assert.match(readFileSync("client/src/hooks/useRecessionGrowth.ts", "utf8"), /\/api\/recession\/earnings-growth/);
  assert.match(readFileSync("client/src/hooks/useRecessionGrowth.ts", "utf8"), /\/api\/recession\/growth-gap/);
  const card = readFileSync("client/src/components/recession/RecessionGrowthSection.tsx", "utf8");
  assert.match(card, /<details[\s\S]*Quellen-Log[\s\S]*recession-growth-trace/);
  assert.equal(/queryFn\s*:/.test(readFileSync("client/src/hooks/useRecessionGrowth.ts", "utf8")), false);
});

console.log(`\n${n} checks passed`);
