/**
 * Sektion 9: tamCAGR, sonst Peer-Median/Spanne, sonst n/a. Kein fester 5-%-Wert.
 * Die gelöschte script/test-section7-sector-bar.ts bleibt gelöscht.
 *
 * Run: npx tsx --tsconfig script/tsconfig.jsx.json script/test-s9-branchen-quelle.ts
 */
import React from "react";
import { readFileSync } from "fs";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Router } from "wouter";
import { Section7, resolveSectorGrowthDisplay } from "../client/src/components/sections/Section7";
import { industryGrowthRejection } from "../server/industry-growth-estimate";

(globalThis as any).React = React;

let fail = 0;
const check = (name: string, ok: boolean, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? " — " + detail : ""}`);
  if (!ok) fail++;
};

check("n=5 Median, null ist nicht 0", (() => {
  const result = resolveSectorGrowthDisplay({ tamCAGR: null, peerRevenueGrowths: [10, null, 1, Number.NaN, 4, undefined, 8, 2] });
  return result.kind === "peer-median" && result.n === 5 && result.value === 4 && result.source === "Peer-Median (n=5)";
})());
check("n=6 Median ohne Rundung", (() => {
  const result = resolveSectorGrowthDisplay({ tamCAGR: null, peerRevenueGrowths: [1, 2, 3, 4, 5, 6] });
  return result.kind === "peer-median" && result.value === 3.5 && result.source === "Peer-Median (n=6)";
})());
check("n=4 nur Spanne", (() => {
  const result = resolveSectorGrowthDisplay({ tamCAGR: null, peerRevenueGrowths: [9, 1, 4, 8] });
  return result.kind === "peer-span" && result.n === 4 && result.min === 1 && result.max === 9 && result.source === "Peer-Spanne (n=4)" && !("value" in result);
})());
check("n=3 nur Spanne", (() => {
  const result = resolveSectorGrowthDisplay({ tamCAGR: null, peerRevenueGrowths: [3, -2, 7] });
  return result.kind === "peer-span" && result.min === -2 && result.max === 7 && result.source === "Peer-Spanne (n=3)";
})());
check("n=2 kein Wert", resolveSectorGrowthDisplay({ tamCAGR: null, peerRevenueGrowths: [13.7, 7.7] }).kind === "na");
check("n=1 kein Wert", resolveSectorGrowthDisplay({ tamCAGR: null, peerRevenueGrowths: [4] }).kind === "na");
check("tamCAGR 0 bleibt 0 und hat Vorrang", (() => {
  const result = resolveSectorGrowthDisplay({ tamCAGR: 0, tamSource: "Gartner IT Spending Forecast", peerRevenueGrowths: [1, 2, 3, 4, 5] });
  return result.kind === "tam" && result.value === 0 && result.source === "Gartner IT Spending Forecast";
})());
check("tamCAGR schlägt die Peer-Spanne", (() => {
  const result = resolveSectorGrowthDisplay({ tamCAGR: 17, tamSource: "BloombergNEF Energy Transition", peerRevenueGrowths: [-0.5, -2.5, 0.4, 5.2] });
  return result.kind === "tam" && result.value === 17 && result.source === "BloombergNEF Energy Transition";
})());
check("KI ohne Quelle ist kein Wert", (() => {
  const result = resolveSectorGrowthDisplay({ tamCAGR: null, peerRevenueGrowths: [1], ai: { value: 5, source: "", rationale: "" } });
  return result.kind === "na" && !("value" in result);
})());
check("KI mit Quelle nur wenn tamCAGR und Peers fehlen", (() => {
  const shown = resolveSectorGrowthDisplay({ tamCAGR: null, peerRevenueGrowths: [1, 2], ai: { value: 6.5, source: "IEA", rationale: "Outlook" } });
  const hidden = resolveSectorGrowthDisplay({ tamCAGR: 8, tamSource: "Katalog", peerRevenueGrowths: [], ai: { value: 6.5, source: "IEA", rationale: "Outlook" } });
  return shown.kind === "ai" && shown.value === 6.5 && hidden.kind === "tam" && hidden.value === 8;
})());
check("Global Market wird keine Zahl", (() => {
  const result = resolveSectorGrowthDisplay({
    tamCAGR: 5, tamLabel: "Global Market", tamSource: "IMF / World Bank GDP Growth Estimate", quality: "weak", peerRevenueGrowths: [],
  });
  return result.kind === "na" && !("value" in result) && result.reason.includes("Global Market");
})());
check("IMF 5 % wird keine Zahl", (() => {
  const result = resolveSectorGrowthDisplay({
    tamCAGR: 5, tamLabel: "Andere Branche", tamSource: "IMF / World Bank GDP Growth Estimate", quality: "weak", peerRevenueGrowths: [],
  });
  return result.kind === "na" && !("value" in result) && result.reason.includes("IMF");
})());
check("unreliable wird keine tam-Zahl", (() => {
  const result = resolveSectorGrowthDisplay({
    tamCAGR: 16, tamSource: "Gartner", quality: "unreliable", peerRevenueGrowths: [],
  });
  return result.kind === "na" && !("value" in result) && result.reason.includes("unzuverlässig");
})());
check("echtes 5 % aus einer anderen Quelle bleibt", (() => {
  const result = resolveSectorGrowthDisplay({
    tamCAGR: 5, tamLabel: "Global Banking Revenue Pool", tamSource: "McKinsey Global Banking Revenue", quality: "weak", peerRevenueGrowths: [],
  });
  return result.kind === "tam" && result.value === 5 && result.source === "McKinsey Global Banking Revenue";
})());
const rejectedCases = [
  { name: "Global Market Label", tam: { tamCAGR: 5, tamLabel: "Global Market", tamSource: "Gartner", quality: "weak" }, prefix: "Global Market ist keine Branchenquelle", banned: "+5.0%" },
  { name: "Global Market Source", tam: { tamCAGR: 8, tamLabel: "Andere", tamSource: "Global Market", quality: "weak" }, prefix: "Global Market ist keine Branchenquelle", banned: "+8.0%" },
  { name: "IMF 5 %", tam: { tamCAGR: 5, tamLabel: "Andere Branche", tamSource: "IMF / World Bank GDP Growth Estimate", quality: "weak" }, prefix: "IMF-Pauschale 5 % ist keine Branchenquelle", banned: "+5.0%" },
  { name: "unreliable", tam: { tamCAGR: 16, tamLabel: "Cloud", tamSource: "Gartner", quality: "unreliable" }, prefix: "tamCAGR verworfen: Segment-TAM unzuverlässig", banned: "+16.0%" },
] as const;
const validAi = { value: 6.5, source: "IEA", rationale: "Outlook" };
for (const item of rejectedCases) {
  check(`${item.name}: n=5 Peer-Median, nicht der abgelehnte Wert`, (() => {
    const result = resolveSectorGrowthDisplay({ ...item.tam, peerRevenueGrowths: [10, 1, 4, 8, 2] });
    return result.kind === "peer-median" && result.n === 5 && result.value === 4 && result.value !== item.tam.tamCAGR;
  })());
  check(`${item.name}: n=6 Peer-Median ohne Rundung`, (() => {
    const result = resolveSectorGrowthDisplay({ ...item.tam, peerRevenueGrowths: [1, 2, 3, 4, 5, 6] });
    return result.kind === "peer-median" && result.n === 6 && result.value === 3.5;
  })());
  check(`${item.name}: n=4 Peer-Spanne`, (() => {
    const result = resolveSectorGrowthDisplay({ ...item.tam, peerRevenueGrowths: [9, 1, 4, 8] });
    return result.kind === "peer-span" && result.n === 4 && result.min === 1 && result.max === 9 && !("value" in result);
  })());
  check(`${item.name}: n=3 Peer-Spanne`, (() => {
    const result = resolveSectorGrowthDisplay({ ...item.tam, peerRevenueGrowths: [3, -2, 7] });
    return result.kind === "peer-span" && result.n === 3 && result.min === -2 && result.max === 7;
  })());
  for (const rates of [[], [4], [13.7, 7.7]] as const) {
    check(`${item.name}: n=${rates.length} plus KI`, (() => {
      const result = resolveSectorGrowthDisplay({ ...item.tam, peerRevenueGrowths: rates, ai: validAi });
      return result.kind === "ai" && result.value === 6.5 && result.source === "IEA";
    })());
    check(`${item.name}: n=${rates.length} ohne KI ist n/a`, (() => {
      const result = resolveSectorGrowthDisplay({ ...item.tam, peerRevenueGrowths: rates });
      const peerBit = rates.length === 0 ? "keine Peer-Umsatzwachstumsraten" : `Peer-Umsatzwachstum n=${rates.length} (unter 3)`;
      return result.kind === "na" && !("value" in result) && result.reason.startsWith(item.prefix) && result.reason.includes(peerBit);
    })());
  }
}
check("Schreibweise: global market und Unreliable mit Peer-Fallback", (() => {
  const spaced = resolveSectorGrowthDisplay({ tamCAGR: 5, tamLabel: " global market ", quality: "weak", peerRevenueGrowths: [10, 1, 4, 8, 2] });
  const upper = resolveSectorGrowthDisplay({ tamCAGR: 5, tamSource: "GLOBAL MARKET", quality: "weak", peerRevenueGrowths: [3, -2, 7] });
  const unreliable = resolveSectorGrowthDisplay({ tamCAGR: 16, quality: "Unreliable", tamSource: "Gartner", peerRevenueGrowths: [10, 1, 4, 8, 2] });
  const padded = resolveSectorGrowthDisplay({ tamCAGR: 16, quality: " UNRELIABLE ", tamSource: "Gartner", peerRevenueGrowths: [13.7, 7.7] });
  return spaced.kind === "peer-median" && spaced.value === 4
    && upper.kind === "peer-span" && upper.min === -2 && upper.max === 7
    && unreliable.kind === "peer-median" && unreliable.value === 4
    && padded.kind === "na" && padded.reason.startsWith("tamCAGR verworfen: Segment-TAM unzuverlässig") && padded.reason.includes("n=2");
})());
check("Server: Schreibweise global market und Unreliable", 
  industryGrowthRejection({ label: " global market ", value: 5 }) === "Global Market ist keine Branchenquelle"
  && industryGrowthRejection({ source: "GLOBAL MARKET", value: 8 }) === "Global Market ist keine Branchenquelle"
  && (industryGrowthRejection({ quality: "Unreliable", value: 16 }) ?? "").includes("unzuverlässig")
  && (industryGrowthRejection({ quality: " UNRELIABLE ", value: 16 }) ?? "").includes("unzuverlässig"),
);
check("Server lehnt Global Market, IMF 5 % und unreliable ab", 
  industryGrowthRejection({ label: "Global Market", value: 8 }) === "Global Market ist keine Branchenquelle"
  && industryGrowthRejection({ source: "IMF / World Bank GDP Growth Estimate", value: 5 }) === "IMF-Pauschale 5 % ist keine Branchenquelle"
  && (industryGrowthRejection({ quality: "unreliable", source: "Gartner", value: 16 }) ?? "").includes("unzuverlässig")
  && industryGrowthRejection({ quality: "weak", label: "Global Banking Revenue Pool", source: "McKinsey Global Banking Revenue", value: 5 }) === null,
);
check("KI-Call hat AbortSignal-Timeout", readFileSync(new URL("../server/industry-growth-estimate.ts", import.meta.url), "utf8").includes("AbortSignal.timeout(SEGMENT_CHILDREN_KI_TIMEOUT_MS)"));

const source = readFileSync(new URL("../client/src/components/sections/Section7.tsx", import.meta.url), "utf8");
check("Section7 enthält kein tamCAGR ?? 5", !source.includes("?? 5"));
check("KI-Route steht nicht in einem useEffect", !/useEffect\(\(\) => \{[^}]*industry-growth-estimate/s.test(source));
check("KI-POST nur aus dem Klick-Handler", (() => {
  const posts = source.split('"/api/industry-growth-estimate"').length - 1;
  const calls = source.split("requestIndustryGrowthEstimate").length - 1;
  return posts === 1
    && calls === 2
    && source.includes("onClick={() => { if (!industryAiLoading) void requestIndustryGrowthEstimate(); }}")
    && !/useEffect\(\(\) => \{[^}]*requestIndustryGrowthEstimate/.test(source);
})());

function render(data: Record<string, unknown>) {
  return renderToStaticMarkup(
    React.createElement(Router, { ssrPath: "/" },
      React.createElement(QueryClientProvider, { client: new QueryClient() },
        React.createElement(Section7 as any, { data }))),
  );
}

const msft = JSON.parse(readFileSync(new URL("./fixtures/analysis-MSFT.json", import.meta.url), "utf8"));
const shel = JSON.parse(readFileSync(new URL("./fixtures/analysis-SHEL.L.json", import.meta.url), "utf8"));

check("TAM-Kachel Global Market: Zelle n/a, Grund darunter, kein 5-%-Wert", (() => {
  const html = render(withPeers(msft, [], {
    tamCAGR: 5, tamLabel: "Global Market", tamSource: "IMF / World Bank GDP Growth Estimate", quality: "weak", tamTotal: 5000, companyGrowth: 2,
  }));
  const tile = (html.match(/data-testid="tam-card-cagr">([^<]*)</) ?? [])[1] ?? "";
  const note = (html.match(/data-testid="tam-card-cagr-note">([^<]*)</) ?? [])[1] ?? "";
  return tile === "n/a" && note === "Global Market ist keine Branchenquelle" && !tile.includes("5");
})());
check("Pfad A Global Market mit outperforming: Fallbackbalken n/a, kein Vergleichssatz", (() => {
  const html = render(pathA(msft, "AAPL", {
    tamLabel: "Global Market",
    tamCAGR: 5,
    tamSource: "IMF / World Bank GDP Growth Estimate",
    quality: "weak",
    outperforming: false,
  }));
  const tile = (html.match(/data-testid="tam-card-cagr">([^<]*)</) ?? [])[1] ?? "";
  const note = (html.match(/data-testid="tam-card-cagr-note">([^<]*)</) ?? [])[1] ?? "";
  return html.includes('data-testid="s9-growth-vs-sector-rejected"')
    && html.includes("Wachstum Unternehmen vs. Branche: n/a (Global Market ist keine Branchenquelle)")
    && !html.includes("Wachstum: Unternehmen vs. Branche")
    && !/Pkt\. (langsamer|schneller) als die Branche/.test(html)
    && !html.includes("+5.0%")
    && tile === "n/a"
    && note === "Global Market ist keine Branchenquelle";
})());
check("Pfad A echtes Katalog-5 % mit outperforming bleibt der Balken", (() => {
  const html = render(pathA(msft, "NVO", {
    tamTotal: 7000,
    tamLabel: "Global Banking Revenue Pool",
    tamCAGR: 5,
    tamSource: "McKinsey Global Banking Revenue",
    quality: "weak",
    outperforming: false,
    companyGrowth: 2,
  }));
  const tile = (html.match(/data-testid="tam-card-cagr">([^<]*)</) ?? [])[1] ?? "";
  const note = (html.match(/data-testid="tam-card-cagr-note">([^<]*)</) ?? [])[1] ?? "";
  return html.includes("Wachstum: Unternehmen vs. Branche")
    && html.includes("+5.0%")
    && html.includes("Wächst 3.0 Pkt. langsamer als die Branche")
    && !html.includes("s9-growth-vs-sector-rejected")
    && tile === "5%"
    && note === "p.a. (5Y Prognose)"
    && html.includes("McKinsey Global Banking Revenue");
})());
for (const item of rejectedCases) {
  check(`${item.name}: Markup ohne den abgelehnten Wert`, (() => {
    const html = render(withPeers(msft, [10, 1, 4, 8, 2], { ...item.tam, companyGrowth: 2 }));
    return html.includes("Peer-Median (n=5)") && html.includes("+4.0%") && !html.includes(item.banned);
  })());
  check(`${item.name}: n=2 ohne Klick ist n/a, Knopf sichtbar, kein Request`, (() => {
    const calls: string[] = [];
    const orig = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      calls.push(String(typeof input === "string" ? input : input instanceof URL ? input.href : input.url));
      return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
    }) as typeof fetch;
    let html = "";
    try {
      html = render(withPeers(msft, [13.7, 7.7], { ...item.tam, companyGrowth: 2 }));
    } finally {
      globalThis.fetch = orig;
    }
    return html.includes('data-testid="button-industry-growth-estimate"')
      && html.includes(item.prefix)
      && html.includes("Peer-Umsatzwachstum n=2 (unter 3)")
      && !html.includes(item.banned)
      && !calls.some((url) => url.includes("industry-growth-estimate"));
  })());
}

function pathA(base: any, ticker: string, tam: Record<string, unknown>) {
  return {
    ...base,
    ticker,
    dataSource: "fmp",
    tamAnalysis: {
      tamTotal: 5000,
      companyGrowth: 2,
      companyRevenue: 10,
      marketShare: 0.2,
      ...tam,
    },
    peerComparison: { ...(base.peerComparison ?? {}), peers: [] },
  };
}

function withPeers(base: any, rates: Array<number | null>, tam: Record<string, unknown>) {
  return {
    ...base,
    dataSource: "fmp",
    tamAnalysis: { ...(base.tamAnalysis ?? {}), companyGrowth: 2, ...tam },
    peerComparison: { ...(base.peerComparison ?? {}), peers: rates.map((revenueGrowth, index) => ({ ...(base.peerComparison?.peers?.[0] ?? {}), ticker: `P${index}`, revenueGrowth })) },
  };
}

const medianHtml = render(withPeers(msft, [10, 1, 4, 8, 2], { tamCAGR: null, tamSource: "" }));
check("UI n=5 zeigt Peer-Median und nicht +5.0%", medianHtml.includes("Peer-Median (n=5)") && medianHtml.includes("+4.0%") && !medianHtml.includes("+5.0%"));
const spanHtml = render(withPeers(msft, [9, 1, 4, 8], { tamCAGR: null }));
check("UI n=4 zeigt die Spanne", spanHtml.includes("Peer-Spanne (n=4)") && spanHtml.includes("+1.0%") && spanHtml.includes("+9.0%") && !spanHtml.includes("Peer-Median"));
const fewHtml = render(withPeers(msft, [13.7, 7.7], { tamCAGR: null }));
check("UI n=2 ist n/a mit Grund und Knopf, ohne +5.0%", fewHtml.includes("n=2") && fewHtml.includes("KI-Schätzung") && fewHtml.includes(">n/a<") && !fewHtml.includes("+5.0%"));
const tamHtml = render(withPeers(msft, [1, 2, 3, 4, 5, 6], { tamCAGR: 8, tamSource: "Gartner IT Spending Forecast" }));
check("UI vorhandener tamCAGR bleibt +8.0% mit Quelle", tamHtml.includes("+8.0%") && tamHtml.includes("Gartner IT Spending Forecast") && !tamHtml.includes("Peer-Median"));

const shelResolved = resolveSectorGrowthDisplay({
  tamCAGR: shel.tamAnalysis?.tamCAGR,
  tamSource: shel.tamAnalysis?.tamSource,
  peerRevenueGrowths: (shel.peerComparison?.peers ?? []).map((peer: { revenueGrowth: number | null }) => peer.revenueGrowth),
});
const shelHtml = render({ ...shel, dataSource: "fmp" });
check(
  "Fixture SHEL.L bleibt der vorhandene tamCAGR",
  shelResolved.kind === "tam" && shelResolved.value === shel.tamAnalysis.tamCAGR && shelHtml.includes(`+${Number(shel.tamAnalysis.tamCAGR).toFixed(1)}%`),
  shelResolved.kind === "tam" ? `${shelResolved.value} ${shelResolved.source}` : shelResolved.kind,
);
check(
  "Fixture SHEL.L Fallbackbalken bleibt +17.0 % mit Vergleichssatz",
  shelHtml.includes("Wachstum: Unternehmen vs. Branche")
    && shelHtml.includes("+17.0%")
    && shelHtml.includes("langsamer als die Branche")
    && !shelHtml.includes("s9-growth-vs-sector-rejected"),
);

const msftResolved = resolveSectorGrowthDisplay({
  tamCAGR: msft.tamAnalysis?.tamCAGR ?? null,
  tamSource: msft.tamAnalysis?.tamSource ?? null,
  peerRevenueGrowths: (msft.peerComparison?.peers ?? []).map((peer: { revenueGrowth: number | null }) => peer.revenueGrowth),
});
console.log(`FIXTURE MSFT nachher: ${msftResolved.kind === "na" ? msftResolved.reason : JSON.stringify(msftResolved)}`);
console.log(`FIXTURE SHEL.L nachher: ${shelResolved.kind === "tam" ? `${shelResolved.value} ${shelResolved.source}` : shelResolved.kind}`);
console.log("FIXTURE AAPL NVO TSLA: offen, keine Offline-Fixture");

console.log(fail ? `\nFAIL ${fail}` : "\nPASS alle");
process.exit(fail ? 1 : 0);
