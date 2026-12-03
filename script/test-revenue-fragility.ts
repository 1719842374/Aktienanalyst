/**
 * Fragilitäts-Ampel Release 1. Nur Anzeige, kein Score-Einfluss.
 * Ausführen: npx tsx script/test-revenue-fragility.ts
 */
import { execSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { calculateDCF } from "../shared/valuation-signal";
import { computeOverallScore } from "../shared/bias-fixes";
import {
  FRAGILITY_BASIS_NOTE,
  FRAGILITY_MIN_COVERAGE_V1,
  FRAGILITY_RED_PCTL,
  FRAGILITY_REFERENCE_MIN,
  FRAGILITY_SINGLE_SEGMENT_RED_PCT_V1,
  FRAGILITY_THRESHOLDS_V1,
  FRAGILITY_YELLOW_PCTL,
  ACTIVE_FRAGILITY_THRESHOLDS,
  computeRevenueFragility,
  fragilityColorForF,
  fragilityReferenceBasis,
  percentileInclusive,
  resolveFragilityThresholds,
  thresholdsFromReferenceF,
  fragilityFStar,
  fragilityTooltip,
  isResidualSegmentName,
} from "../shared/revenue-fragility";

let failed = 0;
function check(name: string, condition: boolean, detail?: string) {
  if (condition) console.log(`  ✅ ${name}`);
  else {
    failed++;
    console.log(`  ❌ ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

function close(actual: number | undefined, expected: number, digits = 6): boolean {
  return typeof actual === "number" && Number.isFinite(actual) && Math.abs(actual - expected) < 10 ** -digits;
}

const filing = { source: "fmp" as const };

console.log("\n=== Schwellen, benannt und versioniert ===");
check("Fallback-Konstanten bleiben 25/50", FRAGILITY_THRESHOLDS_V1.yellow === 25 && FRAGILITY_THRESHOLDS_V1.red === 50);
check("ohne Set gelten die Startwerte", resolveFragilityThresholds(null).fromSet === false && resolveFragilityThresholds([1, 2, 3]).yellow === 25 && resolveFragilityThresholds([1, 2, 3]).red === 50);
{
  const basis = fragilityReferenceBasis();
  check("Grenzen kommen aus dem Set, n=27", basis.fromSet && basis.n === 27 && basis.createdAt === "2026-12-03", `${basis.n} ${basis.yellow} ${basis.red}`);
  check("P50 gelb aus dem Set", Math.abs(ACTIVE_FRAGILITY_THRESHOLDS.yellow - 50.043155414590366) < 1e-9);
  check("P75 rot aus dem Set", Math.abs(ACTIVE_FRAGILITY_THRESHOLDS.red - 62.09542357124991) < 1e-9);
  check("F gleich P50 ist gelb", fragilityColorForF(ACTIVE_FRAGILITY_THRESHOLDS.yellow) === "yellow");
  check("F knapp unter P50 ist grün", fragilityColorForF(ACTIVE_FRAGILITY_THRESHOLDS.yellow - 1e-9) === "green");
  check("F gleich P75 ist rot", fragilityColorForF(ACTIVE_FRAGILITY_THRESHOLDS.red) === "red");
  check("26,79 liegt unter P50 und ist grün", fragilityColorForF(26.79) === "green");
}
check("Perzentile sind benannt", FRAGILITY_YELLOW_PCTL === 50 && FRAGILITY_RED_PCTL === 75 && FRAGILITY_REFERENCE_MIN === 20);
{
  const sample = [1, 2, 3, 4];
  check("P50 von 1..4 ist 2,5", percentileInclusive(sample, FRAGILITY_YELLOW_PCTL) === 2.5);
  check("P75 von 1..4 ist 3,25", percentileInclusive(sample, FRAGILITY_RED_PCTL) === 3.25);
  const twenty = Array.from({ length: 20 }, (_, i) => i + 1);
  const limits = thresholdsFromReferenceF(twenty);
  check("Grenzen aus 20 Werten, gelb unter rot", limits.yellow < limits.red && limits.yellow === percentileInclusive(twenty, 50));
  let threw = false;
  try { thresholdsFromReferenceF(twenty.slice(0, 19)); } catch { threw = true; }
  check("unter 20 Werten keine Grenzen", threw);
}
check("Einzelregel strikt über 50", FRAGILITY_SINGLE_SEGMENT_RED_PCT_V1 === 50);
check("Abdeckung 70 %", FRAGILITY_MIN_COVERAGE_V1 === 0.7);

console.log("\n=== HHI, roh, nicht normiert ===");
{
  const even = computeRevenueFragility({
    product: {
      ...filing,
      companyRevenue: 100,
      segments: [
        { name: "A", revenue: 25, percentage: 25 },
        { name: "B", revenue: 25, percentage: 25 },
        { name: "C", revenue: 25, percentage: 25 },
        { name: "D", revenue: 25, percentage: 25 },
      ],
    },
    region: { ...filing, companyRevenue: 100, segments: [] },
  });
  check("vier gleiche Segmente: F = 25", close(even.f, 25), String(even.f));
  check("vier gleiche Segmente liegen unter P50 und sind grün", even.color === "green" && even.dimension === "product");
  check("N_eff = 100/F = 4", close(even.nEff, 4), String(even.nEff));
  check("F* bei Gleichverteilung ist 0", even.product.f != null && close(fragilityFStar(even.product.f, 4) ?? NaN, 0));

  const five = computeRevenueFragility({
    product: {
      ...filing,
      companyRevenue: 100,
      segments: [1, 2, 3, 4, 5].map((n) => ({ name: `S${n}`, revenue: 20, percentage: 20 })),
    },
    region: { source: "none", segments: [] },
  });
  check("fünf gleiche Segmente: F = 20, grün", close(five.f, 20) && five.color === "green", `${five.f} ${five.color}`);

  const half = computeRevenueFragility({
    product: {
      ...filing,
      companyRevenue: 100,
      segments: [
        { name: "Links", revenue: 50, percentage: 50 },
        { name: "Rechts", revenue: 50, percentage: 50 },
      ],
    },
    region: { source: "none", segments: [] },
  });
  check("50/50: F = 50", close(half.f, 50), String(half.f));
  check("50/50 liegt unter P50, Einzelregel greift nicht, grün", half.color === "green" && half.status === "ok");
  check("50/50 löst die Einzelregel nicht aus (Anteil nicht über 50)", half.singleSegmentRed === false);
  check("50/50: N_eff = 2", close(half.nEff, 2));
  check("50/50: F* = 0, nur Messgröße, Farbe kommt von den Grenzen", close(fragilityFStar(50, 2) ?? NaN, 0) && half.color === "green");
  check("grobe Berichtsstruktur bei 2 Segmenten", half.coarseReporting === true);
  const tip = fragilityTooltip(half);
  check("Tooltip nennt Abhängigkeit, Basis, Dimension und Segmentzahl", tip.includes("hohe Abhängigkeit, kein Verkaufssignal") && tip.includes(FRAGILITY_BASIS_NOTE) && tip.includes("Dimension: Produkt") && tip.includes("Segmentzahl 2") && tip.includes("grobe Berichtsstruktur"));
}

console.log("\n=== n/a, grau, nie grün ===");
{
  const one = computeRevenueFragility({
    product: {
      ...filing,
      companyRevenue: 100,
      segments: [{ name: "Nur", revenue: 100, percentage: 100 }],
    },
    region: { source: "none", segments: [] },
  });
  check("ein Segment: n/a", one.status === "na" && one.color === "na");
  check("ein Segment nennt den Grund", (one.reason ?? "").includes("Nur ein Segment gemeldet"));
  check("ein Segment ist nicht grün", one.color !== "green");

  const thin = computeRevenueFragility({
    product: {
      ...filing,
      companyRevenue: 1000,
      segments: [
        { name: "A", revenue: 349, percentage: 34.9 },
        { name: "B", revenue: 350, percentage: 35 },
      ],
    },
    region: { source: "none", segments: [] },
  });
  check("Abdeckung 69,9 %: n/a", thin.status === "na" && (thin.reason ?? "").includes("70"), thin.reason);

  const edge = computeRevenueFragility({
    product: {
      ...filing,
      companyRevenue: 1000,
      segments: [
        { name: "A", revenue: 350, percentage: 35 },
        { name: "B", revenue: 350, percentage: 35 },
      ],
    },
    region: { source: "none", segments: [] },
  });
  check("Abdeckung 70 % zählt", edge.status === "ok" && close(edge.f, 50), `${edge.status} ${edge.f} ${edge.reason ?? ""}`);

  const curated = computeRevenueFragility({
    product: {
      source: "curated",
      companyRevenue: 100,
      segments: [
        { name: "A", revenue: 40, percentage: 40 },
        { name: "B", revenue: 30, percentage: 30 },
        { name: "C", revenue: 30, percentage: 30 },
      ],
    },
    region: { source: "none", segments: [] },
  });
  check("kuratierte Liste: n/a ohne Zahl", curated.status === "na" && curated.f == null && (curated.reason ?? "").includes("kuratierter Liste"));
  check("kuratiert ist grau", curated.color === "na");
}

console.log("\n=== Restzeilen und 50-%-Regel ===");
{
  check("Other ist Restzeile", isResidualSegmentName("Other") && isResidualSegmentName("All Other"));
  check("Eliminierungen sind Restzeilen", isResidualSegmentName("Other activities and eliminations") && isResidualSegmentName("Intersegment eliminations"));
  check("Produktnamen mit Other bleiben", !isResidualSegmentName("Other Diabetes care") && !isResidualSegmentName("Insulin & Other Diabetes"));
  check("Rest of World bleibt Region", !isResidualSegmentName("Rest of World"));

  const apple = computeRevenueFragility({
    product: {
      ...filing,
      companyRevenue: 100,
      segments: [
        { name: "iPhone", revenue: 53, percentage: 53 },
        { name: "Services", revenue: 45, percentage: 45 },
        { name: "Other", revenue: 2, percentage: 2 },
      ],
    },
    region: {
      ...filing,
      companyRevenue: 100,
      segments: [
        { name: "Americas", revenue: 40, percentage: 40 },
        { name: "Europe", revenue: 30, percentage: 30 },
        { name: "Greater China", revenue: 20, percentage: 20 },
        { name: "Rest of World", revenue: 10, percentage: 10 },
      ],
    },
  });
  const expectedF = 100 * ((53 / 98) ** 2 + (45 / 98) ** 2);
  check("Other fällt aus dem HHI", apple.product.segmentCount === 2 && close(apple.product.f, expectedF), String(apple.product.f));
  check("angezeigter Anteil ist der Konzernanteil, iPhone 53 %", close(apple.largestSharePct, 53) && apple.largestName === "iPhone", String(apple.largestSharePct));
  check("Produkt-F über Region-F, Label Produkt", apple.dimension === "product" && apple.dimensionLabel === "Produkt");
  check("iPhone über 50 % ist rot", apple.color === "red" && apple.singleSegmentRed === true);
  const appleTip = fragilityTooltip(apple);
  check("Tooltip iPhone 53 %", appleTip.includes("iPhone 53 %") && appleTip.includes("N_eff"), appleTip);
  check("Region bleibt gewertet, Rest of World dabei", apple.region.status === "ok" && apple.region.segmentCount === 4);

  const spread = [46, ...Array.from({ length: 54 }, () => 1)];
  const names = spread.map((revenue, index) => ({ name: index === 0 ? "Kern" : `Klein ${index}`, revenue, percentage: revenue }));
  const quiet = computeRevenueFragility({
    product: { ...filing, companyRevenue: 100, segments: names },
    region: { source: "none", segments: [] },
  });
  check("46 % bei feiner Struktur ist nicht rot", quiet.color !== "red" && quiet.singleSegmentRed === false, quiet.color);

  const forced = computeRevenueFragility({
    product: {
      ...filing,
      companyRevenue: 100,
      segments: [
        { name: "Dominant", revenue: 51, percentage: 51 },
        { name: "B", revenue: 7, percentage: 7 },
        { name: "C", revenue: 7, percentage: 7 },
        { name: "D", revenue: 7, percentage: 7 },
        { name: "E", revenue: 7, percentage: 7 },
        { name: "F", revenue: 7, percentage: 7 },
        { name: "G", revenue: 7, percentage: 7 },
        { name: "H", revenue: 7, percentage: 7 },
      ],
    },
    region: { source: "none", segments: [] },
  });
  check("51 % macht rot, auch wenn F unter 50 liegt", forced.color === "red" && forced.singleSegmentRed === true && (forced.f ?? 100) < 50, `${forced.f} ${forced.color}`);

  const regionHigh = (1 + Math.sqrt(0.2)) / 4 * 100;
  const regionLow = (1 - Math.sqrt(0.2)) / 4 * 100;
  const cross = computeRevenueFragility({
    product: {
      ...filing,
      companyRevenue: 100,
      segments: [
        { name: "Kern", revenue: 51, percentage: 51 },
        { name: "B", revenue: 7, percentage: 7 },
        { name: "C", revenue: 7, percentage: 7 },
        { name: "D", revenue: 7, percentage: 7 },
        { name: "E", revenue: 7, percentage: 7 },
        { name: "F", revenue: 7, percentage: 7 },
        { name: "G", revenue: 7, percentage: 7 },
        { name: "H", revenue: 7, percentage: 7 },
      ],
    },
    region: {
      ...filing,
      companyRevenue: 100,
      segments: [
        { name: "Nord", revenue: 50, percentage: 50 },
        { name: "Mitte", revenue: regionHigh, percentage: regionHigh },
        { name: "Süd", revenue: regionLow, percentage: regionLow },
      ],
    },
  });
  check("Produkt 51 % bei Region-F 40 bleibt rot, Anzeige ist die Region", cross.color === "red" && cross.dimension === "region" && close(cross.region.f, 40, 4) && (cross.product.f ?? 100) < 40, `${cross.dimension} ${cross.region.f} ${cross.product.f} ${cross.color}`);
  const crossTip = fragilityTooltip(cross);
  check("Tooltip nennt die auslösende Produktdimension", crossTip.includes("Treiber: Produkt · Kern 51 %") && crossTip.includes(FRAGILITY_BASIS_NOTE), crossTip);

  const both = computeRevenueFragility({
    product: {
      ...filing,
      companyRevenue: 100,
      segments: [
        { name: "Alpha", revenue: 55, percentage: 55 },
        { name: "B", revenue: 15, percentage: 15 },
        { name: "C", revenue: 15, percentage: 15 },
        { name: "D", revenue: 15, percentage: 15 },
      ],
    },
    region: {
      ...filing,
      companyRevenue: 100,
      segments: [
        { name: "Nord", revenue: 50, percentage: 50 },
        { name: "Mitte", revenue: 30, percentage: 30 },
        { name: "Süd", revenue: 20, percentage: 20 },
      ],
    },
  });
  check("55/15/15/15 gegen Region 50/30/20 ist rot, Anzeige Region", both.color === "red" && both.dimension === "region" && close(both.product.f, 37, 4) && close(both.region.f, 38, 4), `${both.dimension} ${both.product.f} ${both.region.f}`);
  check("Region 50 % löst die Einzelregel nicht aus, Produkt 55 % schon", both.region.largestSharePct === 50 && both.singleSegmentTriggers?.length === 1 && both.singleSegmentTriggers[0]?.segmentName === "Alpha");
  check("Tooltip nennt Produkt Alpha", fragilityTooltip(both).includes("Dimension: Region") && fragilityTooltip(both).includes("Treiber: Produkt · Alpha 55 %"));

  const regionTrigger = computeRevenueFragility({
    product: {
      ...filing,
      companyRevenue: 100,
      segments: [
        { name: "A", revenue: 50, percentage: 50 },
        { name: "B", revenue: regionHigh, percentage: regionHigh },
        { name: "C", revenue: regionLow, percentage: regionLow },
      ],
    },
    region: {
      ...filing,
      companyRevenue: 100,
      segments: [
        { name: "Nord", revenue: 51, percentage: 51 },
        { name: "B", revenue: 7, percentage: 7 },
        { name: "C", revenue: 7, percentage: 7 },
        { name: "D", revenue: 7, percentage: 7 },
        { name: "E", revenue: 7, percentage: 7 },
        { name: "F", revenue: 7, percentage: 7 },
        { name: "G", revenue: 7, percentage: 7 },
        { name: "H", revenue: 7, percentage: 7 },
      ],
    },
  });
  check("Region Nord 51 % bei Produkt-F 40 bleibt rot, Treiber Region", regionTrigger.color === "red" && regionTrigger.dimension === "product" && close(regionTrigger.product.f, 40, 4) && (regionTrigger.region.f ?? 100) < 40, `${regionTrigger.dimension} ${regionTrigger.product.f} ${regionTrigger.region.f} ${regionTrigger.color}`);
  check("Tooltip nennt Treiber Region Nord", fragilityTooltip(regionTrigger).includes("Dimension: Produkt") && fragilityTooltip(regionTrigger).includes("Treiber: Region · Nord 51 %"));

  const regionBoth = computeRevenueFragility({
    product: {
      ...filing,
      companyRevenue: 100,
      segments: [
        { name: "Nord", revenue: 50, percentage: 50 },
        { name: "Mitte", revenue: 30, percentage: 30 },
        { name: "Süd", revenue: 20, percentage: 20 },
      ],
    },
    region: {
      ...filing,
      companyRevenue: 100,
      segments: [
        { name: "Nord", revenue: 55, percentage: 55 },
        { name: "B", revenue: 15, percentage: 15 },
        { name: "C", revenue: 15, percentage: 15 },
        { name: "D", revenue: 15, percentage: 15 },
      ],
    },
  });
  check("Region 55/15/15/15 gegen Produkt 50/30/20 ist rot, Treiber Region", regionBoth.color === "red" && regionBoth.dimension === "product" && close(regionBoth.region.f, 37, 4) && close(regionBoth.product.f, 38, 4), `${regionBoth.dimension} ${regionBoth.region.f} ${regionBoth.product.f}`);
  check("Produkt 50 % löst die Einzelregel nicht aus, Region 55 % schon", regionBoth.product.largestSharePct === 50 && regionBoth.singleSegmentTriggers?.length === 1 && regionBoth.singleSegmentTriggers[0]?.dimension === "region" && regionBoth.singleSegmentTriggers[0]?.segmentName === "Nord");
  check("Tooltip nennt Treiber Region Nord 55 %", fragilityTooltip(regionBoth).includes("Dimension: Produkt") && fragilityTooltip(regionBoth).includes("Treiber: Region · Nord 55 %"));

  // Fixture „10-K-Kategorien“, nicht der Live-Pfad. Acc. 0000320193-25-000079, Jahr bis 27.09.2025, Mio. USD.
  // Fünf Produktkategorien und fünf berichtspflichtige Segmente, Summe je 416161. Kein Korrekturfaktor.
  // F* bleibt eine Formelprobe und keine Live-Spalte.
  const aapl10k = computeRevenueFragility({
    product: {
      source: "sec",
      companyRevenue: 416161,
      segments: [
        { name: "iPhone", revenue: 209586 },
        { name: "Mac", revenue: 33708 },
        { name: "iPad", revenue: 28023 },
        { name: "Wearables, Home and Accessories", revenue: 35686 },
        { name: "Services", revenue: 109158 },
      ],
    },
    region: {
      source: "sec",
      companyRevenue: 416161,
      segments: [
        { name: "Americas", revenue: 178353 },
        { name: "Europe", revenue: 111032 },
        { name: "Greater China", revenue: 64377 },
        { name: "Japan", revenue: 28703 },
        { name: "Rest of Asia Pacific", revenue: 33696 },
      ],
    },
  });
  check("Fixture 10-K-Kategorien, nicht Live-Pfad: Produkt-F 34,09", close(aapl10k.product.f, 34.09, 2), String(aapl10k.product.f));
  check("Fixture 10-K-Kategorien, nicht Live-Pfad: Region-F 29,01", close(aapl10k.region.f, 29.01, 2), String(aapl10k.region.f));
  check("Fixture 10-K-Kategorien, nicht Live-Pfad: iPhone 50,36 % rot", close(aapl10k.largestSharePct, 50.36, 2) && aapl10k.largestName === "iPhone" && aapl10k.color === "red" && aapl10k.singleSegmentRed === true && aapl10k.dimension === "product", `${aapl10k.largestSharePct} ${aapl10k.color}`);
  check("AAPL Tooltip nennt Dimension Produkt", fragilityTooltip(aapl10k).includes("Dimension: Produkt") && fragilityTooltip(aapl10k).includes("Treiber: Produkt · iPhone"));
  check("AAPL fünf Regionen", aapl10k.region.segmentCount === 5);

  const ninety = computeRevenueFragility({
    product: {
      ...filing,
      companyRevenue: 100,
      segments: [
        { name: "Gross", revenue: 90, percentage: 90 },
        { name: "Klein", revenue: 10, percentage: 10 },
      ],
    },
    region: { source: "none", segments: [] },
  });
  check("Rechenfixture 90/10, kein Ticker: F 82 und rot", close(ninety.f, 82) && ninety.color === "red", String(ninety.f));

  // Microsoft 10-K, Acc. 0000950170-25-100235, Jahr bis 30.06.2025, Mio. USD. Kein Korrekturfaktor.
  const msft10k = computeRevenueFragility({
    product: {
      source: "sec",
      companyRevenue: 281724,
      segments: [
        { name: "Productivity and Business Processes", revenue: 120810 },
        { name: "Intelligent Cloud", revenue: 106265 },
        { name: "More Personal Computing", revenue: 54649 },
      ],
    },
    region: {
      source: "sec",
      companyRevenue: 281724,
      segments: [
        { name: "United States", revenue: 144546 },
        { name: "Other countries", revenue: 137178 },
      ],
    },
  });
  check("Fixture 10-K-Kategorien, nicht Live-Pfad: MSFT Produkt-F 36,38 und Region-F 50,03", close(msft10k.product.f, 36.38, 2) && close(msft10k.region.f, 50.03, 2), `${msft10k.product.f} ${msft10k.region.f}`);
  check("MSFT zwei Regionen, Anzeige Region, rot schon über F", msft10k.region.segmentCount === 2 && msft10k.dimension === "region" && msft10k.color === "red" && (msft10k.f ?? 0) >= 50);
}

console.log("\n=== max(Produkt, Region), ohne Ticker-Sonderfall ===");
{
  const regionWins = computeRevenueFragility({
    product: {
      source: "curated",
      companyRevenue: 100,
      segments: [
        { name: "A", revenue: 50, percentage: 50 },
        { name: "B", revenue: 50, percentage: 50 },
      ],
    },
    region: {
      source: "sec",
      companyRevenue: 100,
      segments: [
        { name: "Nord", revenue: 70, percentage: 70 },
        { name: "Süd", revenue: 30, percentage: 30 },
      ],
    },
  });
  check("kuratiertes Produkt bleibt n/a, Region aus dem Filing zählt", regionWins.product.status === "na" && regionWins.dimension === "region" && regionWins.dimensionLabel === "Region");
  check("SEC ist eine Filing-Quelle", regionWins.status === "ok" && regionWins.color === "red");

  const moduleSource = readFileSync(new URL("../shared/revenue-fragility.ts", import.meta.url), "utf8");
  check("keine Ticker-Sonderfälle in der Rechnung", !/\b(AAPL|MSFT|NVO|ASML|TSM)\b/.test(moduleSource));
  check("keine Hysterese mehr", !moduleSource.includes("FRAGILITY_SINGLE_SEGMENT_HYSTERESIS_PCT_V1") && !moduleSource.includes("previousSingleSegmentRed"));
}

console.log("\n=== Farbe nur Rahmen und Punkt, Klassen im Client-Scan ===");
{
  const card = readFileSync(new URL("../client/src/components/ExecSummaryCard.tsx", import.meta.url), "utf8");
  check("UI-Anker unter der Executive Summary", card.includes('data-testid="exec-summary-fragility"') && card.includes("Umsatzkonzentration"));
  check("grün, gelb und rot stehen als ganze Klassen in der Karte", card.includes("border-emerald-600") && card.includes("bg-emerald-600") && card.includes("border-amber-500") && card.includes("bg-amber-500") && card.includes("border-red-600") && card.includes("bg-red-600") && card.includes("bg-transparent"));
  check("n/a ist grau", card.includes("border-zinc-400") && card.includes("bg-zinc-400"));
  const shared = readFileSync(new URL("../shared/revenue-fragility.ts", import.meta.url), "utf8");
  check("shared/ trägt keine Tailwind-Farbklassen", !shared.includes("border-red-600") && !shared.includes("bg-red-600"));
  const cssDir = mkdtempSync(join(tmpdir(), "fragility-css-"));
  const cssPath = join(cssDir, "built.css");
  const built = spawnSync(
    "npx",
    ["tailwindcss", "-c", "tailwind.config.ts", "-i", "client/src/index.css", "-o", cssPath],
    {
      encoding: "utf8",
      timeout: 120000,
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        NODE_PATH: process.env.NODE_PATH,
      },
    },
  );
  const css = built.status === 0 ? readFileSync(cssPath, "utf8") : "";
  check("gebautes CSS enthält rot, gelb und grün", built.status === 0 && css.includes("border-red-600") && css.includes("bg-red-600") && css.includes("border-amber-500") && css.includes("bg-amber-500") && css.includes("border-emerald-600") && css.includes("bg-emerald-600"), built.stderr?.slice(0, 240));
}

console.log("\n=== Score, Rating, DCF byte-gleich ===");
{
  const score = computeOverallScore({
    quantitativeBase: 5,
    pestelFactor: 1,
    managementScore: 6,
    thesisScore: 6,
    moatMultiplier: 1,
    technicalComponent: 0.1,
    positiveGbPct: 4,
  });
  check("Gesamtscore bleibt 6.5", score.overallScore === 6.5, String(score.overallScore));
  check("Rating bleibt LEICHT ATTRAKTIV", score.overallRating === "LEICHT ATTRAKTIV", score.overallRating);
  const dcf = calculateDCF({
    fcfBase: 100,
    haircut: 0,
    wacc: 10,
    g1: 0,
    g2: 0,
    terminalG: 0,
    sharesOutstanding: 10,
    netDebt: 0,
  });
  check("DCF je Aktie bleibt 100", Math.abs(dcf.perShare - 100) < 1e-6 && Math.abs(dcf.intrinsicValue - 1000) < 1e-6, String(dcf.perShare));
  let diff = "";
  try {
    diff = execSync("git diff --name-only origin/main -- shared/bias-fixes.ts shared/valuation-signal.ts server/researcher.ts", { encoding: "utf8" });
  } catch (err) {
    diff = `git diff fehlgeschlagen: ${err instanceof Error ? err.message : "unbekannt"}`;
  }
  check("bias-fixes.ts, valuation-signal.ts und researcher.ts unverändert gegen origin/main", diff.trim() === "", diff.trim());
  const bias = readFileSync(new URL("../shared/bias-fixes.ts", import.meta.url), "utf8");
  check("computeOverallScore liest die Ampel nicht", !bias.includes("revenueFragility") && !bias.includes("revenue-fragility"));
}

if (failed > 0) {
  console.error(`\n${failed} Checks fehlgeschlagen`);
  process.exit(1);
}
console.log("\nAlle Fragilitäts-Checks grün");
