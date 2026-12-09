/**
 * Klickbarkeit: KI-Badge ist ein Button und schickt den Kontext an die Route.
 * Bestätigen ohne Zahl ist disabled mit Grund. Regionen-Button bleibt bei vorhandenen Regionen.
 * Aufruf: npx tsx --tsconfig script/tsconfig.jsx.json script/test-segment-n35.ts
 */
import React, { act } from "react";
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import express from "express";
import type { AddressInfo } from "node:net";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { SegmentChildrenList, SegmentChildrenPanel } from "../client/src/components/sections/SegmentChildren";
import { SegmentEstimateBlock } from "../client/src/components/sections/Section2";
import { SegmentSupplementBody } from "../client/src/components/sections/SegmentSupplementView";
import { formatNumber } from "../client/src/lib/formatters";
import { installFakeDom, findByTestId, reactPropsOf } from "./lib/fake-dom";
import { chooseProductSegments } from "../server/curated-product-segments";
import { KI_UNAVAILABLE } from "../shared/segment-children";
import type { SegmentSupplement } from "../shared/segment-supplement";
import type { StockAnalysis } from "../shared/schema";

delete process.env.OPENROUTER_API_KEY;
(globalThis as { React?: typeof React }).React = React;

const gaps: string[] = [];
function gap(name: string, ok: boolean, detail: string) {
  console.log(`${ok ? "PASS" : "FAIL"} ${name}: ${detail}`);
  if (!ok) gaps.push(`${name}: ${detail}`);
}

const kiChild = {
  parent: "Automotive",
  name: "FSD",
  revenue: null,
  shareOfParentPct: null,
  growthPct: null,
  source: "KI" as const,
  basis: "Lücke",
};

const listHtml = renderToStaticMarkup(createElement(SegmentChildrenList, {
  data: { parent: "Automotive", children: [kiChild], reason: null },
}));
gap(
  "ki-badge-is-button",
  listHtml.includes("<button") && listHtml.includes('data-testid="segment-child-source"') && listHtml.includes("KI-Schätzung"),
  listHtml.replace(/\s+/g, " ").slice(0, 400),
);

const supplement = (growth: number | null): SegmentSupplement => ({
  parents: [],
  growth: [{
    name: "Automotive",
    reportedGrowthPct: null,
    nextYearGrowthPct: growth,
    observations: growth == null ? 0 : 2,
    source: growth == null ? null : "FMP revenue-product-segmentation",
    override: false,
    label: growth == null ? "n/a — nicht schätzbar" : "Median",
  }],
  subItems: [],
  reportedSharePct: 100,
  reportedShareReason: null,
  undisclosedNote: "Hinweis",
  childShareNotes: [],
  historyNote: null,
});
const disabledHtml = renderToStaticMarkup(createElement(SegmentSupplementBody, { data: supplement(null), drafts: {} }));
gap(
  "confirm-disabled-without-number",
  disabledHtml.includes('data-testid="segment-override-confirm"')
    && disabledHtml.includes("disabled")
    && disabledHtml.includes("Keine Zahl zum Bestätigen"),
  disabledHtml.replace(/\s+/g, " ").slice(0, 500),
);
const enabledHtml = renderToStaticMarkup(createElement(SegmentSupplementBody, { data: supplement(8.2), drafts: {} }));
gap(
  "confirm-enabled-with-number",
  enabledHtml.includes('data-testid="segment-override-confirm"') && !enabledHtml.includes("disabled"),
  enabledHtml.replace(/\s+/g, " ").slice(0, 400),
);

const analysis = {
  ticker: "TSLA",
  companyName: "Tesla, Inc.",
  currency: "USD",
  description: "Tesla baut Fahrzeuge.",
  revenue: 900,
  revenueSegments: [{ name: "Automotive", revenue: 700, percentage: 80, growth: 12, fiscalYear: "2025" }],
  geoSegments: [
    { name: "United States", revenue: 400, percentage: 50, growth: undefined },
    { name: "China", revenue: 200, percentage: 25, growth: 4 },
  ],
} as unknown as StockAnalysis;
const regionHtml = renderToStaticMarkup(createElement(QueryClientProvider, { client: new QueryClient() }, createElement(SegmentEstimateBlock, { data: analysis })));
gap(
  "region-button-when-regions-exist",
  regionHtml.includes('data-testid="button-segment-outline-geo"') && regionHtml.includes("N/A mit KI schätzen"),
  regionHtml.includes("button-segment-outline-geo") ? "Button ohne Text" : "kein Regionen-Button",
);

const { doc } = installFakeDom();
const calls: { method: string; url: string; data?: unknown }[] = [];
const container = doc.createElement("div");
doc.body.appendChild(container);
const root = createRoot(container);
await act(async () => {
  root.render(createElement(QueryClientProvider, { client: new QueryClient() }, createElement(SegmentChildrenPanel, {
    ticker: "TSLA",
    parent: "Automotive",
    kind: "product" as const,
    context: {
      parentRevenue: 700,
      parentYoy: 12,
      fiscalYear: "2025",
      currency: "USD",
      regions: [{ name: "United States", revenue: 400, growth: null }, { name: "China", revenue: 200, growth: 4 }],
    },
    request: async (method: string, url: string, data?: unknown) => {
      calls.push({ method, url, data });
      if (method === "GET") {
        return new Response(JSON.stringify({ parent: "Automotive", children: [kiChild], reason: null }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(JSON.stringify({
        child: { ...kiChild, shareOfParentPct: 18, growthPct: 9, basis: "Tesla Annual Report 2025" },
      }), { status: 200, headers: { "content-type": "application/json" } });
    },
  })));
});
await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
const button = findByTestId(container, "segment-child-source");
const props = button ? reactPropsOf(button) : null;
if (button && props && typeof props.onClick === "function") {
  await act(async () => { props.onClick({ stopPropagation() {} }); });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
}
const posted = calls.find((call) => call.method === "POST");
const body = posted?.data as { parentRevenue?: number; parentYoy?: number; fiscalYear?: string; currency?: string; knownChildren?: string[]; regions?: { name: string }[] } | undefined;
gap(
  "click-posts-context",
  !!posted
    && body?.parentRevenue === 700
    && body?.parentYoy === 12
    && body?.fiscalYear === "2025"
    && body?.currency === "USD"
    && Array.isArray(body?.knownChildren)
    && body.knownChildren.includes("FSD")
    && (body.regions ?? []).some((row) => row.name === "United States"),
  JSON.stringify(posted ?? calls),
);
const after = container.textContent ?? "";
gap("click-shows-share-and-growth", after.includes("18.0") && after.includes("9.0"), after.slice(0, 300));
await act(async () => { root.unmount(); });

const CHECK_TICKERS = ["AAPL", "NVO", "ASML", "TM"] as const;
const NA_REASON = "n/a — KI-Schätzung ohne Beleg";

function analysisFor(ticker: (typeof CHECK_TICKERS)[number]): { data: StockAnalysis; markers: string[] } {
  const geoSegments = [
    { name: "Americas", revenue: 600, percentage: 60, growth: null },
    { name: "Europe", revenue: 400, percentage: 40, growth: 2 },
  ];
  if (ticker === "AAPL") {
    const rows = [
      { name: "iPhone", revenue: 500, percentage: 50, growth: 3, fiscalYear: "2025" },
      { name: "Services", revenue: 500, percentage: 50, growth: 8, fiscalYear: "2025" },
    ];
    return {
      data: {
        ticker,
        companyName: "Apple",
        currency: "USD",
        description: "Fixture",
        revenue: 1000,
        revenueSegmentsSource: "fmp",
        revenueSegments: rows,
        geoSegments,
      } as unknown as StockAnalysis,
      markers: ["Quelle: FMP", "iPhone", "Services", "Americas", "Europe"],
    };
  }
  const choice = chooseProductSegments({ ticker, fmpRows: [], revenue: 1000 });
  if (choice.source !== "curated") throw new Error(`Filing-Liste fehlt für ${ticker}`);
  const first = choice.rows[0];
  return {
    data: {
      ticker,
      companyName: ticker,
      currency: first.reportedCurrency,
      description: "Fixture",
      revenue: 1000,
      revenueSegmentsSource: "curated",
      revenueSegments: choice.rows,
      geoSegments,
    } as unknown as StockAnalysis,
    markers: [
      "Quelle: Geschäftsbericht",
      first.fiscalYear,
      first.reportedCurrency,
      first.filingAmountUnit,
      formatNumber(first.filingRevenue, 1),
      ...choice.rows.map((row) => row.name),
      "Americas",
      "Europe",
    ],
  };
}

const originalFetch = globalThis.fetch;
const outlineBodies: { ticker?: string; kind?: string; rows?: { name?: string; growth?: number | null }[] }[] = [];
let fillChildGaps = false;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  const method = (init?.method ?? "GET").toUpperCase();
  if (method === "GET" && url.includes("/api/segment-children/")) {
    const parent = new URL(url, "http://local.test").searchParams.get("parent") ?? "";
    const names = parent === "Americas"
      ? ["United States", "Canada", "Mexico", "Brazil"]
      : parent === "North America"
        ? ["USA", "Kanada"]
        : [];
    return new Response(JSON.stringify({
      parent,
      reason: null,
      children: names.map((name) => ({
        parent,
        name,
        revenue: null,
        shareOfParentPct: null,
        growthPct: null,
        source: "KI",
        basis: null,
      })),
    }), { status: 200, headers: { "content-type": "application/json" } });
  }
  if (url.includes("/api/segment-outline")) {
    const body = init?.body ? JSON.parse(String(init.body)) as { rows?: { name?: string; growth?: number | null }[] } : {};
    outlineBodies.push(body);
    if (fillChildGaps) {
      const items = (body.rows ?? []).filter((row) => row.growth == null).map((row) => ({
        name: row.name,
        shareOfParentPct: null,
        growthPct: row.name === "Kanada" ? 2.5 : 3.5,
        basis: row.name === "Kanada" ? "Novo Nordisk Form 20-F 2025" : "Apple Form 10-K 2025",
        origin: "KI",
      }));
      return new Response(JSON.stringify({ items, reason: null }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    return new Response(JSON.stringify({ error: KI_UNAVAILABLE }), {
      status: 503,
      headers: { "content-type": "application/json" },
    });
  }
  if (url.includes("/api/segment-supplement")) {
    return new Response(JSON.stringify({ error: "not_found" }), {
      status: 404,
      headers: { "content-type": "application/json" },
    });
  }
  return new Response(JSON.stringify({
    ticker: "FIXTURE",
    business: [],
    geographic: [],
    source: "fixture",
    currency: "USD",
  }), { status: 200, headers: { "content-type": "application/json" } });
}) as typeof fetch;

try {
  for (const ticker of CHECK_TICKERS) {
    const { data, markers } = analysisFor(ticker);
    const host = doc.createElement("div");
    doc.body.appendChild(host);
    const view = createRoot(host);
    outlineBodies.length = 0;
    await act(async () => {
      view.render(createElement(QueryClientProvider, { client: new QueryClient() }, createElement(SegmentEstimateBlock, { data })));
    });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)); });
    const before = host.textContent ?? "";
    const regionButton = findByTestId(host, "button-segment-outline-geo");
    const regionProps = regionButton ? reactPropsOf(regionButton) : null;
    const regionEnabled = !!regionButton && regionButton.getAttribute("disabled") == null;
    if (regionButton && regionProps && typeof regionProps.onClick === "function" && regionEnabled) {
      await act(async () => { regionProps.onClick(); });
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)); });
    }
    const afterText = host.textContent ?? "";
    const errorNode = findByTestId(host, "segment-outline-error-geo");
    const posted = outlineBodies[0];
    gap(
      `${ticker}-segments-stay`,
      markers.every((marker) => before.includes(marker) && afterText.includes(marker)),
      markers.filter((marker) => !afterText.includes(marker)).join(", ") || "sichtbar",
    );
    gap(
      `${ticker}-region-one-request`,
      outlineBodies.length === 1
        && posted?.ticker === ticker
        && posted.kind === "geographic"
        && posted.rows?.length === 2
        && posted.rows.some((row) => row.name === "Americas" && row.growth == null)
        && posted.rows.some((row) => row.name === "Europe" && row.growth === 2),
      JSON.stringify(outlineBodies),
    );
    gap(
      `${ticker}-region-error-na`,
      (errorNode?.textContent ?? "").includes(KI_UNAVAILABLE),
      errorNode?.textContent ?? "kein Fehlertext",
    );
    await act(async () => { view.unmount(); });

    const parent = data.revenueSegments?.[0]?.name ?? "";
    const childCalls: { method: string; url: string; data?: { ticker?: string; parent?: string; child?: string } }[] = [];
    const childHost = doc.createElement("div");
    doc.body.appendChild(childHost);
    const childRoot = createRoot(childHost);
    await act(async () => {
      childRoot.render(createElement(QueryClientProvider, { client: new QueryClient() }, createElement(SegmentChildrenPanel, {
        ticker,
        parent,
        kind: "product" as const,
        context: {
          parentRevenue: 500,
          parentYoy: 3,
          fiscalYear: "2025",
          currency: "USD",
          regions: [{ name: "Americas", revenue: 600, growth: null }],
        },
        request: async (method: string, url: string, data?: unknown) => {
          const body = data && typeof data === "object" ? data as { ticker?: string; parent?: string; child?: string } : undefined;
          childCalls.push({ method, url, data: body });
          if (method === "GET") {
            return new Response(JSON.stringify({
              parent,
              children: [{ parent, name: "Unterposten", revenue: null, shareOfParentPct: null, growthPct: null, source: "KI", basis: "Lücke" }],
              reason: null,
            }), { status: 200, headers: { "content-type": "application/json" } });
          }
          return new Response(JSON.stringify({ error: NA_REASON }), {
            status: 422,
            headers: { "content-type": "application/json" },
          });
        },
      })));
    });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
    const badge = findByTestId(childHost, "segment-child-source");
    const badgeProps = badge ? reactPropsOf(badge) : null;
    if (badge && badgeProps && typeof badgeProps.onClick === "function") {
      await act(async () => { badgeProps.onClick({ stopPropagation() {} }); });
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
    }
    const posts = childCalls.filter((call) => call.method === "POST");
    const childError = findByTestId(childHost, "segment-child-estimate-error");
    gap(
      `${ticker}-badge-one-request`,
      posts.length === 1
        && posts[0].url.includes(`/api/segment-children/${ticker}`)
        && posts[0].data?.parent === parent
        && posts[0].data?.child === "Unterposten"
        && (childHost.textContent ?? "").includes("Unterposten"),
      `posts=${JSON.stringify(posts)} text=${(childHost.textContent ?? "").slice(0, 180)}`,
    );
    gap(
      `${ticker}-badge-error-na`,
      (childError?.textContent ?? "").includes(NA_REASON),
      childError?.textContent ?? "kein Fehlertext",
    );
    await act(async () => { childRoot.unmount(); });

    let confirms = 0;
    const withNumber = supplement(4.5);
    withNumber.growth[0].name = parent;
    const confirmHost = doc.createElement("div");
    doc.body.appendChild(confirmHost);
    const confirmRoot = createRoot(confirmHost);
    await act(async () => {
      confirmRoot.render(createElement(SegmentSupplementBody, {
        data: withNumber,
        drafts: {},
        onConfirm: () => { confirms += 1; },
      }));
    });
    const confirmButton = findByTestId(confirmHost, "segment-override-confirm");
    const confirmProps = confirmButton ? reactPropsOf(confirmButton) : null;
    if (confirmButton && confirmProps && typeof confirmProps.onClick === "function") {
      await act(async () => { confirmProps.onClick(); });
    }
    const confirmText = confirmHost.textContent ?? "";
    gap(
      `${ticker}-confirm-one-action`,
      confirms === 1 && confirmText.includes(parent) && !confirmText.includes("Keine Zahl zum Bestätigen"),
      `confirms=${confirms} ${confirmText.slice(0, 160)}`,
    );
    await act(async () => { confirmRoot.unmount(); });

    const emptyHost = doc.createElement("div");
    doc.body.appendChild(emptyHost);
    const emptyRoot = createRoot(emptyHost);
    let emptyConfirms = 0;
    const withoutNumber = supplement(null);
    withoutNumber.growth[0].name = parent;
    await act(async () => {
      emptyRoot.render(createElement(SegmentSupplementBody, {
        data: withoutNumber,
        drafts: {},
        onConfirm: () => { emptyConfirms += 1; },
      }));
    });
    const emptyButton = findByTestId(emptyHost, "segment-override-confirm");
    const emptyProps = emptyButton ? reactPropsOf(emptyButton) : null;
    if (emptyButton && emptyProps && typeof emptyProps.onClick === "function") {
      await act(async () => { emptyProps.onClick(); });
    }
    gap(
      `${ticker}-confirm-without-number`,
      emptyConfirms === 0
        && (emptyHost.textContent ?? "").includes(parent)
        && (emptyHost.textContent ?? "").includes("Keine Zahl zum Bestätigen")
        && emptyButton?.getAttribute("disabled") != null,
      `confirms=${emptyConfirms} ${(emptyHost.textContent ?? "").slice(0, 160)}`,
    );
    await act(async () => { emptyRoot.unmount(); });
  }

  fillChildGaps = true;
  const nested = [
    {
      ticker: "AAPL",
      parent: "Americas",
      children: ["United States", "Canada", "Mexico", "Brazil"],
      chip: "KI-Schätzung +3.5% Apple Form 10-K 2025",
      data: {
        ticker: "AAPL",
        companyName: "Apple",
        currency: "USD",
        description: "Fixture",
        revenue: 1000,
        revenueSegmentsSource: "fmp",
        revenueSegments: [{ name: "iPhone", revenue: 500, percentage: 50, growth: 3, fiscalYear: "2025" }],
        geoSegments: [
          { name: "Americas", revenue: 600, percentage: 60, growth: 4 },
          { name: "Europe", revenue: 400, percentage: 40, growth: 2 },
        ],
      } as unknown as StockAnalysis,
    },
    {
      ticker: "NVO",
      parent: "North America",
      children: ["USA", "Kanada"],
      chip: "KI-Schätzung +2.5% Novo Nordisk Form 20-F 2025",
      data: {
        ticker: "NVO",
        companyName: "Novo Nordisk",
        currency: "DKK",
        description: "Fixture",
        revenue: 1000,
        revenueSegmentsSource: "curated",
        revenueSegments: [{ name: "GLP-1 diabetes", revenue: 500, percentage: 50, growth: 2, fiscalYear: "2025", source: "curated", reportedCurrency: "DKK", filingRevenue: 152202, filingAmountUnit: "DKK million" }],
        geoSegments: [
          { name: "North America", revenue: 700, percentage: 70, growth: 5 },
          { name: "Europe", revenue: 300, percentage: 30, growth: 1 },
        ],
      } as unknown as StockAnalysis,
    },
  ];
  for (const item of nested) {
    const host = doc.createElement("div");
    doc.body.appendChild(host);
    const view = createRoot(host);
    outlineBodies.length = 0;
    await act(async () => {
      view.render(createElement(QueryClientProvider, { client: new QueryClient() }, createElement(SegmentEstimateBlock, { data: item.data })));
    });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
    const closed = findByTestId(host, "button-segment-outline-geo");
    gap(
      `${item.ticker}-region-closed-while-children-hidden`,
      closed?.getAttribute("disabled") != null && closed?.getAttribute("title") === "Keine N/A-Zellen",
      `disabled=${closed?.getAttribute("disabled") ?? "none"} title=${closed?.getAttribute("title") ?? ""}`,
    );
    const toggle = findByTestId(host, `segment-toggle-${item.parent}`);
    const toggleProps = toggle ? reactPropsOf(toggle) : null;
    if (toggleProps && typeof toggleProps.onClick === "function") {
      await act(async () => { toggleProps.onClick(); });
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)); });
    }
    const opened = findByTestId(host, "button-segment-outline-geo");
    const openedProps = opened ? reactPropsOf(opened) : null;
    const text = host.textContent ?? "";
    gap(
      `${item.ticker}-child-na-enables-button`,
      opened?.getAttribute("disabled") == null
        && opened?.getAttribute("title") === "N/A mit KI schätzen"
        && item.children.every((name) => text.includes(name)),
      `disabled=${opened?.getAttribute("disabled") ?? "none"} title=${opened?.getAttribute("title") ?? ""} text=${text.slice(0, 220)}`,
    );
    if (openedProps && typeof openedProps.onClick === "function") {
      await act(async () => { openedProps.onClick(); });
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)); });
    }
    const posted = outlineBodies[0];
    const after = host.textContent ?? "";
    gap(
      `${item.ticker}-child-gaps-one-request`,
      outlineBodies.length === 1
        && item.children.every((name) => (posted?.rows ?? []).some((row) => row.name === name && row.growth == null))
        && (posted?.rows ?? []).some((row) => row.name === item.parent && typeof row.growth === "number")
        && after.includes(item.parent)
        && after.includes(item.chip),
      `bodies=${JSON.stringify(outlineBodies)} text=${after.slice(0, 280)}`,
    );
    await act(async () => { view.unmount(); });
  }
} finally {
  globalThis.fetch = originalFetch;
}

const route = await import("../server/segment-growth-route");
route.resetSegmentChildrenGuardsForTests();
const prompts: string[] = [];
let llmDown = false;
const app = express();
app.use(express.json());
route.registerSegmentGrowthRoute(app, {
  fmpAvailable: () => false,
  raw: async () => [],
  ki: async () => null,
  identity: async (ticker: string) => {
    if (ticker.toUpperCase() === "AAPL") {
      return {
        companyName: "Apple Inc.",
        exchange: "NASDAQ",
        country: "US",
        sector: "Technology",
        industry: "Consumer Electronics",
        description: "Apple verkauft Geräte.",
        fiscalYear: "2025",
        currency: "USD",
      };
    }
    if (ticker.toUpperCase() === "NVO") {
      return {
        companyName: "Novo Nordisk",
        exchange: "NYSE",
        country: "DK",
        sector: "Healthcare",
        industry: "Biotechnology",
        description: "Novo Nordisk verkauft Arzneimittel.",
        fiscalYear: "2025",
        currency: "DKK",
      };
    }
    return {
      companyName: "Tesla, Inc.",
      exchange: "NASDAQ",
      country: "US",
      sector: "Consumer Cyclical",
      industry: "Auto Manufacturers",
      description: "Tesla baut Fahrzeuge.",
      fiscalYear: "2025",
      currency: "USD",
    };
  },
  peers: async () => [],
  rateLimit: { max: 40, windowMs: 60_000 },
  llm: async (opts: { prompt: string }) => {
    prompts.push(opts.prompt);
    if (llmDown) return null;
    const regionChild = opts.prompt.includes('Schätze nur "USA"') ? "USA" : opts.prompt.includes('Schätze nur "Kanada"') ? "Kanada" : "";
    if (regionChild) {
      const firm = regionChild === "Kanada" ? "Novo Nordisk" : "Apple Inc.";
      return {
        modelUsed: "mock-model",
        data: {
          companyEcho: firm,
          industryEcho: "",
          children: [{
            name: regionChild,
            owner: "",
            basis: "Umsatzregion",
            source: regionChild === "Kanada" ? "Novo Nordisk Form 20-F 2025" : "Apple Form 10-K 2025",
            growthPct: regionChild === "Kanada" ? 2.5 : 3.5,
            shareOfParentPct: null,
          }],
        },
      };
    }
    const region = opts.prompt.includes("Nur Regionen mit YoY");
    return {
      modelUsed: "mock-model",
      data: region ? {
        companyEcho: "Tesla, Inc.",
        industryEcho: "Auto Manufacturers",
        children: [{
          name: "United States",
          owner: "Tesla, Inc.",
          basis: "Fehlendes Regionenwachstum",
          source: "Tesla Annual Report 2025",
          growthPct: 6,
          shareOfParentPct: null,
        }, {
          name: "China",
          owner: "Tesla, Inc.",
          basis: "nicht anfassen",
          source: "Tesla Annual Report 2025",
          growthPct: 99,
          shareOfParentPct: null,
        }],
      } : {
        companyEcho: "Tesla, Inc.",
        industryEcho: "Auto Manufacturers",
        children: [{
          name: "FSD",
          owner: "Tesla, Inc.",
          brand: "",
          brandOwner: null,
          basis: "Software im Fahrzeugsegment",
          source: "Tesla Annual Report 2025",
          shareOfParentPct: 18,
          growthPct: 9,
        }],
      },
    };
  },
});
const server = app.listen(0);
const port = (server.address() as AddressInfo).port;
try {
  const childRes = await fetch(`http://127.0.0.1:${port}/api/segment-children/TSLA`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      parent: "Automotive",
      kind: "product",
      child: "FSD",
      knownChildren: ["FSD", "Model 3"],
      parentRevenue: 700,
      parentYoy: 12,
      fiscalYear: "FY2025",
      currency: "usd",
      regions: [{ name: "United States", revenue: 400, growth: null }],
    }),
  });
  const childText = await childRes.text();
  const childJson = (() => { try { return JSON.parse(childText) as { child?: { shareOfParentPct?: number; growthPct?: number }; error?: string }; } catch { return { error: childText.slice(0, 80) }; } })();
  const childPrompt = prompts[0] ?? "";
  gap("route-child-status", childRes.status === 200, `status=${childRes.status} ${childJson.error ?? ""}`);
  gap("route-child-context", childPrompt.includes("700") && childPrompt.includes("12") && childPrompt.includes("2025") && childPrompt.includes("USD") && childPrompt.includes("United States") && childPrompt.includes("Model 3") && childPrompt.includes('"owner":"Tesla, Inc."') && !childPrompt.includes('"owner":""'), childPrompt.slice(0, 400) || "kein Prompt");
  gap("route-child-numbers", childJson.child?.shareOfParentPct === 18 && childJson.child?.growthPct === 9, JSON.stringify(childJson));

  prompts.length = 0;
  const bad = await fetch(`http://127.0.0.1:${port}/api/segment-children/TSLA`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      parent: "Automotive",
      kind: "product",
      child: "FSD",
      currency: "dollar",
      fiscalYear: "soon",
      parentRevenue: "viel",
      knownChildren: "nope",
    }),
  });
  const badPrompt = prompts[0] ?? "";
  gap(
    "invalid-context-stays-empty",
    bad.status === 200 && badPrompt.includes("Währung: n/a") && badPrompt.includes("Geschäftsjahr: n/a") && !badPrompt.includes("soon") && !badPrompt.includes("dollar") && !badPrompt.includes("viel"),
    badPrompt.slice(0, 300) || `status=${bad.status}`,
  );

  prompts.length = 0;
  const regionRes = await fetch(`http://127.0.0.1:${port}/api/segment-outline`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      ticker: "TSLA",
      kind: "geographic",
      rows: [
        { name: "United States", revenue: 400, share: 50, growth: null },
        { name: "China", revenue: 200, share: 25, growth: 4 },
      ],
      context: {
        currency: "USD",
        fiscalYear: "2025",
        totalRevenue: 900,
        segments: [{ name: "Automotive", revenue: 700, growth: 12 }],
      },
    }),
  });
  const regionText = await regionRes.text();
  const regionJson = (() => { try { return JSON.parse(regionText) as { items?: { name: string; growthPct: number | null }[]; reason?: string; error?: string }; } catch { return { error: regionText.slice(0, 80) }; } })();
  const regionPrompt = prompts[0] ?? "";
  gap("route-region-status", regionRes.status === 200, `status=${regionRes.status} ${regionJson.error ?? ""}`);
  gap("route-region-context", regionPrompt.includes("Automotive") && regionPrompt.includes("700") && regionPrompt.includes("USD") && regionPrompt.includes("2025"), regionPrompt.slice(0, 400) || "kein Prompt");
  gap(
    "route-region-only-gap",
    regionJson.items?.length === 1 && regionJson.items[0].name === "United States" && regionJson.items[0].growthPct === 6,
    JSON.stringify(regionJson),
  );

  for (const item of [
    { ticker: "AAPL", parent: "Americas", child: "USA", firm: "Apple Inc.", growth: 3.5 },
    { ticker: "NVO", parent: "North America", child: "Kanada", firm: "Novo Nordisk", growth: 2.5 },
  ]) {
    prompts.length = 0;
    const response = await fetch(`http://127.0.0.1:${port}/api/segment-children/${item.ticker}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        parent: item.parent,
        kind: "geographic",
        child: item.child,
        knownChildren: [item.child],
        parentRevenue: 600,
        parentYoy: 4,
        fiscalYear: "2025",
        currency: "USD",
      }),
    });
    const json = await response.json() as { child?: { name?: string; growthPct?: number }; error?: string };
    const prompt = prompts[0] ?? "";
    gap(
      `${item.ticker}-region-child-status`,
      response.status === 200 && json.child?.name === item.child && json.child.growthPct === item.growth,
      `status=${response.status} ${JSON.stringify(json)}`,
    );
    gap(
      `${item.ticker}-region-child-not-foreign-brand`,
      prompt.includes(`"owner":"${item.firm}"`)
        && prompt.includes("ist eine Region")
        && !prompt.includes('"owner":""')
        && !String(json.error ?? "").includes("Fremdmarke"),
      `error=${json.error ?? ""} prompt=${prompt.slice(0, 240)}`,
    );
  }

  llmDown = true;
  for (const ticker of CHECK_TICKERS) {
    prompts.length = 0;
    const body = JSON.stringify({
      parent: "Segment",
      kind: "product",
      child: "Unterposten",
      knownChildren: ["Unterposten"],
    });
    const first = await fetch(`http://127.0.0.1:${port}/api/segment-children/${ticker}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body,
    });
    const second = await fetch(`http://127.0.0.1:${port}/api/segment-children/${ticker}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body,
    });
    const firstJson = await first.json() as { error?: string };
    const secondJson = await second.json() as { error?: string };
    gap(
      `${ticker}-route-error-not-cached`,
      first.status === 503
        && second.status === 503
        && firstJson.error === KI_UNAVAILABLE
        && secondJson.error === KI_UNAVAILABLE
        && prompts.length === 2,
      `status=${first.status}/${second.status} prompts=${prompts.length} ${firstJson.error ?? ""}`,
    );
  }
} finally {
  server.close();
}

if (gaps.length > 0) {
  console.error(`n35 FAIL ${gaps.length}`);
  process.exit(1);
}
console.log("n35 PASS");
