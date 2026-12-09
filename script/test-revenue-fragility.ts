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
import { chooseProductSegments, CURATED_PRODUCT_FILINGS } from "../server/curated-product-segments";
import {
  FRAGILITY_BASIS_NOTE,
  FRAGILITY_MEASURE_ID,
  FRAGILITY_MIN_COVERAGE_V1,
  FRAGILITY_RED_PCTL,
  FRAGILITY_REFERENCE_MIN,
  FRAGILITY_SINGLE_SEGMENT_RED_PCT_V1,
  FRAGILITY_THRESHOLDS_V1,
  FRAGILITY_YELLOW_PCTL,
  computeRevenueFragility,
  fragilityColorForF,
  fragilityMeasurePoints,
  fragilityReferenceBasis,
  fragilityThresholdsForTicker,
  measuresExcludingTicker,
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
  const stored = JSON.parse(readFileSync(new URL("../shared/fragility-reference-set.json", import.meta.url), "utf8")) as {
    measure?: string;
    rows: Array<{ ticker?: string; status?: string; measure?: number | null; singleSegmentRed?: boolean; color?: string }>;
  };
  const loader = readFileSync(new URL("../shared/revenue-fragility.ts", import.meta.url), "utf8");
  const builder = readFileSync(new URL("./build-fragility-reference-set.ts", import.meta.url), "utf8");
  check("Set speichert keine Farbe", stored.rows.every((row) => !Object.prototype.hasOwnProperty.call(row, "color")));
  check("Loader liest die gespeicherte Farbe nicht", !loader.includes("row.color") && !loader.includes(".color"));
  check("Builder schreibt keine Farbe", !builder.includes("color:"));
  check("Maß heißt fStarPoints", FRAGILITY_MEASURE_ID === "fStarPoints");
  if (stored.measure !== FRAGILITY_MEASURE_ID) {
    check("ohne fStarPoints gelten die Startwerte", basis.fromSet === false && basis.yellow === 25 && basis.red === 50, `${basis.fromSet} ${basis.yellow} ${basis.red}`);
  } else {
    const full = measuresExcludingTicker(stored.rows, stored.measure, null);
    const limits = resolveFragilityThresholds(full.values);
    check("Grenzen sind P50/P75 des rohen HHI", limits.fromSet && basis.fromSet && close(basis.yellow, limits.yellow) && close(basis.red, limits.red) && basis.n === full.values.length && basis.yellow > 40, `${basis.n} ${basis.yellow} ${basis.red}`);
    const colorsMatch = stored.rows.every((row) => {
      if (!Object.prototype.hasOwnProperty.call(row, "color")) return true;
      const series = measuresExcludingTicker(stored.rows, stored.measure, row.ticker);
      const own = resolveFragilityThresholds(series.values);
      const expected = row.status !== "ok" || typeof row.f !== "number"
        ? "na"
        : fragilityColorForF(row.f, own);
      return row.color === expected;
    });
    check("gespeicherte Farbe gleicht der Laufzeit", colorsMatch);
  }
  check("Maß gleich der gelben Grenze ist gelb", fragilityColorForF(basis.yellow, basis) === "yellow");
  check("Maß knapp unter der gelben Grenze ist grün", fragilityColorForF(basis.yellow - 1e-9, basis) === "green");
  check("Maß gleich der roten Grenze ist rot", fragilityColorForF(basis.red, basis) === "red");
}
{
  const withMsft = Array.from({ length: 22 }, (_, index) => ({
    ticker: index === 10 ? "MSFT" : `T${index}`,
    status: "ok",
    f: index + 1,
  }));
  const full = measuresExcludingTicker(withMsft, FRAGILITY_MEASURE_ID, null);
  const without = measuresExcludingTicker(withMsft, FRAGILITY_MEASURE_ID, "MSFT");
  const fullLimits = resolveFragilityThresholds(full.values);
  const ownLimits = resolveFragilityThresholds(without.values);
  check("Leave-one-out nimmt MSFT aus der Reihe", without.excludedTicker === "MSFT" && without.values.length === 21 && !without.values.includes(11));
  check("MSFT setzt nicht die eigene gelbe Grenze", ownLimits.fromSet && fullLimits.yellow !== ownLimits.yellow, `${fullLimits.yellow} ${ownLimits.yellow}`);
  const bare = Array.from({ length: 20 }, (_, index) => ({ ticker: index === 0 ? "MSFT" : `T${index}`, status: "ok", f: index + 1 }));
  check("unter 20 verbleibenden Werten gelten die Startwerte", resolveFragilityThresholds(measuresExcludingTicker(bare, FRAGILITY_MEASURE_ID, "MSFT").values).fromSet === false);
  check("fremder Ticker bleibt in der vollen Reihe", measuresExcludingTicker(withMsft, FRAGILITY_MEASURE_ID, "AAPL").values.length === 22);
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
  check("50/50 liegt zwischen den HHI-Perzentilen und ist gelb", half.color === "yellow" && half.status === "ok");
  check("50/50 löst die Einzelregel nicht aus (Anteil nicht über 50)", half.singleSegmentRed === false);
  check("50/50: N_eff = 2", close(half.nEff, 2));
  check("50/50: F* = 0 und färbt nicht", close(fragilityFStar(50, 2) ?? NaN, 0) && half.measure === 0 && half.color === fragilityColorForF(half.f ?? 0, fragilityThresholdsForTicker(null)));
  check("rohes F 50 ist an den Startwerten rot und am Set gelb", fragilityColorForF(50, FRAGILITY_THRESHOLDS_V1) === "red" && half.color === "yellow");
  check("grobe Berichtsstruktur bei 2 Segmenten", half.coarseReporting === true);
  const tip = fragilityTooltip(half);
  check("Tooltip nennt Abhängigkeit, Basis, HHI und F* als Info", tip.includes("hohe Abhängigkeit, kein Verkaufssignal") && tip.includes(FRAGILITY_BASIS_NOTE) && tip.includes("Maß rohes HHI") && tip.includes("100·F*") && tip.includes("Dimension: Produkt") && tip.includes("Segmentzahl 2") && tip.includes("grobe Berichtsstruktur"));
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
  check("kuratierte Filing-Segmente zählen", curated.status === "ok" && curated.color !== "na" && curated.f != null, `${curated.status} ${curated.reason ?? ""}`);
  check("kuratiert ist nicht die alte Ablehnung", !(curated.reason ?? "").includes("kuratierter Liste"));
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
  check("iPhone 53 % bleibt Info, Farbe ist das Perzentil", close(apple.largestSharePct, 53) && apple.singleSegmentRed === true && apple.color === fragilityColorForF(apple.f ?? 0), `${apple.color} ${apple.measure}`);
  const appleTip = fragilityTooltip(apple);
  check("Tooltip iPhone 53 % ohne Farbregel", appleTip.includes("iPhone 53 %") && appleTip.includes("N_eff") && !appleTip.includes("Treiber:"), appleTip);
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
  check("51 % färbt nicht, die Farbe ist das Perzentil", forced.singleSegmentRed === true && (forced.f ?? 100) < 50 && forced.color === fragilityColorForF(forced.f ?? 0) && forced.color !== "red", `${forced.f} ${forced.measure} ${forced.color}`);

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
  check("Produkt 51 % lässt die Regionsfarbe beim Perzentil, Anzeige ist die Region", cross.color === fragilityColorForF(cross.f ?? 0) && cross.color !== "red" && cross.dimension === "region" && close(cross.region.f, 40, 4) && (cross.product.f ?? 100) < 40, `${cross.dimension} ${cross.region.f} ${cross.product.f} ${cross.color}`);
  const crossTip = fragilityTooltip(cross);
  check("Tooltip nennt den Anteil als Info, nicht als Farbtreiber", crossTip.includes("Dimension: Region") && crossTip.includes(FRAGILITY_BASIS_NOTE) && !crossTip.includes("Treiber:"), crossTip);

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
  check("55/15/15/15 gegen Region 50/30/20 färbt das Perzentil, Anzeige Region", both.color === fragilityColorForF(both.f ?? 0) && both.dimension === "region" && close(both.product.f, 37, 4) && close(both.region.f, 38, 4), `${both.dimension} ${both.product.f} ${both.region.f} ${both.color}`);
  check("Produkt 55 % bleibt gemessen, färbt aber nicht", both.region.largestSharePct === 50 && both.singleSegmentTriggers?.length === 1 && both.singleSegmentTriggers[0]?.segmentName === "Alpha" && both.color !== "red");
  check("Tooltip zeigt die Region und keinen Farbtreiber", fragilityTooltip(both).includes("Dimension: Region") && !fragilityTooltip(both).includes("Treiber:"));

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
  check("Region Nord 51 % lässt die Produktfarbe beim Perzentil", regionTrigger.color === fragilityColorForF(regionTrigger.f ?? 0) && regionTrigger.color !== "red" && regionTrigger.dimension === "product" && close(regionTrigger.product.f, 40, 4) && (regionTrigger.region.f ?? 100) < 40, `${regionTrigger.dimension} ${regionTrigger.product.f} ${regionTrigger.region.f} ${regionTrigger.color}`);
  check("Tooltip nennt Produkt und keinen Farbtreiber", fragilityTooltip(regionTrigger).includes("Dimension: Produkt") && !fragilityTooltip(regionTrigger).includes("Treiber:"));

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
  check("Region 55/15/15/15 gegen Produkt 50/30/20 färbt das Perzentil", regionBoth.color === fragilityColorForF(regionBoth.f ?? 0) && regionBoth.dimension === "product" && close(regionBoth.region.f, 37, 4) && close(regionBoth.product.f, 38, 4), `${regionBoth.dimension} ${regionBoth.region.f} ${regionBoth.product.f} ${regionBoth.color}`);
  check("Region 55 % bleibt gemessen, färbt aber nicht", regionBoth.product.largestSharePct === 50 && regionBoth.singleSegmentTriggers?.length === 1 && regionBoth.singleSegmentTriggers[0]?.dimension === "region" && regionBoth.singleSegmentTriggers[0]?.segmentName === "Nord" && regionBoth.color !== "red");
  check("Tooltip nennt Produkt und keinen Farbtreiber der Region", fragilityTooltip(regionBoth).includes("Dimension: Produkt") && !fragilityTooltip(regionBoth).includes("Treiber:"));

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
  check("Fixture 10-K-Kategorien, nicht Live-Pfad: iPhone 50,36 % färbt nicht", close(aapl10k.largestSharePct, 50.36, 2) && aapl10k.largestName === "iPhone" && aapl10k.singleSegmentRed === true && aapl10k.dimension === "product" && aapl10k.color === fragilityColorForF(aapl10k.f ?? 0), `${aapl10k.largestSharePct} ${aapl10k.color} ${aapl10k.measure}`);
  check("AAPL Tooltip nennt Dimension Produkt und den Anteil", fragilityTooltip(aapl10k).includes("Dimension: Produkt") && fragilityTooltip(aapl10k).includes("iPhone") && !fragilityTooltip(aapl10k).includes("Treiber:"));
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
  check("MSFT zwei Regionen, Anzeige Region, Farbe ist das Perzentil", msft10k.region.segmentCount === 2 && msft10k.dimension === "region" && msft10k.singleSegmentRed === true && (msft10k.region.largestSharePct ?? 0) > 50 && msft10k.color === fragilityColorForF(msft10k.f ?? 0));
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
  check("kuratiertes Produkt zählt, Region mit höherem F wird angezeigt", regionWins.product.status === "ok" && regionWins.dimension === "region" && regionWins.dimensionLabel === "Region");
  check("SEC ist eine Filing-Quelle, der Anteil über 50 % färbt nicht", regionWins.status === "ok" && regionWins.singleSegmentRed === true && regionWins.color === fragilityColorForF(regionWins.f ?? 0));

  const moduleSource = readFileSync(new URL("../shared/revenue-fragility.ts", import.meta.url), "utf8");
  check("keine Ticker-Sonderfälle in der Rechnung", !/\b(AAPL|MSFT|NVO|ASML|TSM)\b/.test(moduleSource));
  check("keine Hysterese mehr", !moduleSource.includes("FRAGILITY_SINGLE_SEGMENT_HYSTERESIS_PCT_V1") && !moduleSource.includes("previousSingleSegmentRed"));
}

console.log("\n=== Farbe nur Rahmen und Punkt, Klassen im Client-Scan ===");
{
  const card = readFileSync(new URL("../client/src/components/ExecSummaryCard.tsx", import.meta.url), "utf8");
  check("UI-Anker unter der Executive Summary", card.includes('data-testid="exec-summary-fragility"') && card.includes("Umsatzkonzentration"));
  check("Tap nutzt dieselbe Schaltung wie die Gold-Korridor-Marke", card.includes("reduceComboTooltip") && card.includes('"tap"') && card.includes("onPointerDownOutside") && card.includes('"hover-in"') && card.includes('"hover-out"'));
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

console.log("\n=== Filing-Listen über chooseProductSegments ===");
{
  function filingView(ticker: string) {
    const filing = CURATED_PRODUCT_FILINGS[ticker];
    const revenue = filing.segments.reduce((sum, row) => sum + row.revenue, 0);
    const choice = chooseProductSegments({ ticker, fmpRows: [], revenue });
    return {
      choice,
      view: computeRevenueFragility({
        ticker,
        product: { segments: choice.rows, companyRevenue: revenue, source: choice.source },
        region: { source: "none", segments: [], emptyReason: "Keine Regionalsegmente" },
      }),
    };
  }
  const nvo = filingView("NVO");
  const nsgy = filingView("NSRGY");
  check("NVO kommt aus der Filing-Liste und bleibt nicht wegen curated grau", nvo.choice.source === "curated" && nvo.view.status === "ok" && nvo.view.product.segmentCount === 5, `${nvo.view.status} ${nvo.view.reason ?? ""} ${nvo.view.product.segmentCount}`);
  check("NSRGY kommt aus der Filing-Liste und bleibt nicht wegen curated grau", nsgy.choice.source === "curated" && nsgy.view.status === "ok" && nsgy.view.product.segmentCount === 7, `${nsgy.view.status} ${nsgy.view.reason ?? ""}`);
  check("Other Diabetes care bleibt im NVO-Produkt", nvo.view.product.status === "ok");
  const tsm = filingView("TSM");
  check("TSM Others fällt als Restzeile, der Rest zählt", tsm.view.status === "ok" && tsm.view.product.segmentCount === 5, `${tsm.view.status} ${tsm.view.product.segmentCount} ${tsm.view.reason ?? ""}`);
  const tm = filingView("TM");
  check("TM All Other fällt, Farbe ist das Perzentil", tm.view.status === "ok" && tm.view.singleSegmentRed === true && (tm.view.largestSharePct ?? 0) > 50 && tm.view.color === fragilityColorForF(tm.view.f ?? 0), `${tm.view.color} ${tm.view.measure} ${tm.view.largestSharePct}`);
  const route = readFileSync(new URL("../server/analyze-route.ts", import.meta.url), "utf8");
  check("Handler gibt den Ticker an die Ampel", route.includes("ticker: upperTicker") && route.includes("ticker: analysis.ticker"));
  const builder = readFileSync(new URL("./build-fragility-reference-set.ts", import.meta.url), "utf8");
  check("Set-Script misst über chooseProductSegments", builder.includes("chooseProductSegments({"));
  check("100·F* ist das benannte Maß", fragilityMeasurePoints(50, 2) === 0 && close(fragilityMeasurePoints(82, 2) ?? NaN, 64));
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
