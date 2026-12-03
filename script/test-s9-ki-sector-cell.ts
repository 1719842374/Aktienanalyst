/**
 * Sektion 9, Branchenzelle.
 * Kette: Dashboard.tsx setzt setData(result) aus POST /api/analyze (apiRequest, Roh-JSON)
 * → Section7 liest data.tamAnalysis.kiEstimate. Die Fact-Zahl tamCAGR bleibt unangetastet.
 *
 * Ausführen: npx tsx --tsconfig script/tsconfig.jsx.json script/test-s9-ki-sector-cell.ts
 */
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Router } from "wouter";
import { Section7 } from "../client/src/components/sections/Section7";
import { generateTAMAnalysis } from "../server/sector-data";
import fixture from "./fixtures/analysis-MSFT.json" with { type: "json" };

(globalThis as any).React = React;

let failed = 0;
function check(name: string, cond: boolean, detail?: string) {
  if (cond) console.log(`  ✅ ${name}`);
  else {
    failed += 1;
    console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

function render(tamAnalysis: unknown) {
  const data = { ...(fixture as object), dataSource: "fmp", ticker: "TEST", tamAnalysis };
  const html = renderToStaticMarkup(
    React.createElement(
      Router,
      { ssrPath: "/" },
      React.createElement(QueryClientProvider, { client: new QueryClient() }, React.createElement(Section7 as any, { data })),
    ),
  );
  return html;
}

function growthCells(html: string): string[] {
  const row = (html.match(/<tr[^>]*>(?:(?!<\/tr>).)*Revenue Growth(?:(?!<\/tr>).)*<\/tr>/) ?? [""])[0];
  return [...row.matchAll(/<td[^>]*>((?:(?!<\/td>).)*)<\/td>/g)].map((m) => m[1].replace(/<[^>]+>/g, "").replace(/<!-- -->/g, ""));
}

const ki = {
  label: "Schätzung (Peer-Formel)" as const,
  tamCagrPct: 4.2,
  tamTotalBn: 70,
  marketSharePct: 28.6,
  source: "FMP income-statement revenue nach convertFmpRowsToUsd",
  formula: "medianPeerRevenueCagr = Perzentil(50) der Peer-CAGR über 3 Jahre = 4.2",
  naReason: null,
  peerCount: 3,
  cagrCount: 3,
  deviationPp: null,
  sampleNote: "Basis: 3 Peers",
};

console.log("\nOhne Sektor-Treffer, Schätzung vorhanden");
{
  const tam: any = generateTAMAnalysis("Consumer Goods", "Packaged", "household", 40e9, 9, undefined);
  tam.kiEstimate = ki;
  check("Fact-CAGR bleibt null", tam.tamCAGR == null);
  const html = render(tam);
  const cells = growthCells(html);
  check("Branchenzelle zeigt 4,2 % und das Formel-Label", cells[2] === "+4.2%Schätzung (Peer-Formel) Basis: 3 Peers", JSON.stringify(cells));
  check("Balken heißt Basis: 3 Peers statt Branche", html.includes(">Basis: 3 Peers</span>"));
  check("Tooltip nennt Quelle, Formel und die Basis", html.includes("title=\"Schätzung (Peer-Formel) Basis: 3 Peers. Quelle: FMP income-statement revenue nach convertFmpRowsToUsd. Formel: medianPeerRevenueCagr = Perzentil(50) der Peer-CAGR über 3 Jahre = 4.2\""));
  check("Kachel Branchen-CAGR zeigt die Schätzung", /Branchen-CAGR<\/div><div class="[^"]*" title="Schätzung \(Peer-Formel\) Basis: 3 Peers\. Quelle: [^"]*">4\.2%<\/div>/.test(html));
  check("kein unbeschriftetes +5,0 %", !html.includes("+5.0%"));
  check("tamCAGR nach dem Rendern weiter null", tam.tamCAGR == null);
}

console.log("\nOhne Sektor-Treffer, FMP-Inputs fehlen");
{
  const tam: any = generateTAMAnalysis("Consumer Goods", "Packaged", "household", 40e9, 9, undefined);
  tam.kiEstimate = { ...ki, tamCagrPct: null, tamTotalBn: null, marketSharePct: null, cagrCount: 0, naReason: "keine FMP-Peer-Umsatz-CAGR über 3 Jahre" };
  const html = render(tam);
  const cells = growthCells(html);
  check("Branchenzelle ist n/a", cells[2] === "n/a", JSON.stringify(cells));
  check("Tooltip nennt den Grund", html.includes("title=\"n/a: keine FMP-Peer-Umsatz-CAGR über 3 Jahre\""));
  check("kein +5,0 %", !html.includes("+5.0%"));
  check("0 Peers ist nicht Basis: 0", !html.includes("Basis: 0"));
}

console.log("\n0 Peers, n/a mit Grund");
{
  const tam: any = generateTAMAnalysis("Consumer Goods", "Packaged", "household", 40e9, 9, undefined);
  tam.kiEstimate = { ...ki, tamCagrPct: null, tamTotalBn: null, marketSharePct: null, peerCount: 0, cagrCount: 0, sampleNote: null, naReason: "keine FMP-Peer-Umsatz-CAGR über 3 Jahre" };
  const html = render(tam);
  const cells = growthCells(html);
  check("Zelle ist n/a", cells[2] === "n/a", JSON.stringify(cells));
  check("Tooltip nennt den Grund bei 0 Peers", html.includes("title=\"n/a: keine FMP-Peer-Umsatz-CAGR über 3 Jahre\""));
  const growth = html.split("Revenue Growth vs. Branche")[1]?.split("TAM &amp; Marktposition")[0] ?? "";
  check("Balken bleibt Branche", growth.includes(">Branche</span>") && !growth.includes("Basis:"), growth.slice(0, 400));
}

console.log("\nAAPL, Katalog-CAGR hat Vorrang");
{
  const tam: any = generateTAMAnalysis("Technology", "Consumer Electronics", "designs smartphones and computers", 400e9, 6, undefined);
  check("Katalog ist 8", tam.tamCAGR === 8, String(tam.tamCAGR));
  tam.kiEstimate = { ...ki, tamCagrPct: 3.9, deviationPp: -4.1, sampleNote: "Basis: 3 Peers" };
  const html = render(tam);
  const cells = growthCells(html);
  check("Branchenzelle zeigt den Katalog, nicht die Schätzung", cells[2] === "+8.0%" && !cells[2].includes("Schätzung"), JSON.stringify(cells));
  check("Tooltip nennt Formel-Schätzung und Differenz", html.includes("title=\"Schätzung (Peer-Formel): 3.9%. Differenz: -4.1 Pp.\""));
  check("Katalogzahl bleibt ohne Formel-Block", !html.includes("data-testid=\"tam-ki-estimate\""));
  check("Balken bleibt Branche, weil der Katalog gezeigt wird", html.includes(">Branche</span>"));
  check("Fact-CAGR bleibt 8", tam.tamCAGR === 8);
}

console.log(`\n${failed === 0 ? "PASS" : "FAIL"} (${failed} fehlgeschlagen)`);
process.exit(failed === 0 ? 0 : 1);
