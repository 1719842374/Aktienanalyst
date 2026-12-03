/**
 * Schreibt das eingefrorene Fragilitäts-Referenzset.
 * Produktsegmente kommen aus chooseProductSegments, wie im Handler.
 * Die Ampel-Grenzen sind P50 und P75 von 100·F*, nicht vom rohen HHI.
 * Kuratierte Filing-Segmente zählen. Die SEC-LLM-Suche des Handlers
 * ist nicht Teil dieses Laufs.
 *
 * Ohne mindestens 20 gemessene Maße wird keine Datei geschrieben.
 * Druckt keine Schlüssel. Bei FMP 401: Abbruch, nichts erfinden.
 *
 * Ausführen, im Repo-Wurzelverzeichnis, FMP_API_KEY muss gesetzt sein:
 * npx tsx script/build-fragility-reference-set.ts
 */
import { execSync } from "node:child_process";
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { chooseProductSegments } from "../server/curated-product-segments";
import {
  FRAGILITY_MEASURE_ID,
  FRAGILITY_RED_PCTL,
  FRAGILITY_REFERENCE_MIN,
  FRAGILITY_THRESHOLDS_V1,
  FRAGILITY_YELLOW_PCTL,
  computeRevenueFragility,
  fragilityColorForF,
  resolveFragilityThresholds,
} from "../shared/revenue-fragility";

const OUT = "shared/fragility-reference-set.json";

/** Breit über Sektoren und Regionen. Keine Score-Logik, nur die Messliste. */
const UNIVERSE: ReadonlyArray<{ ticker: string; sector: string; region: string }> = [
  { ticker: "AAPL", sector: "Technology", region: "US" },
  { ticker: "MSFT", sector: "Technology", region: "US" },
  { ticker: "GOOGL", sector: "Communication", region: "US" },
  { ticker: "AMZN", sector: "Consumer", region: "US" },
  { ticker: "NVDA", sector: "Technology", region: "US" },
  { ticker: "JPM", sector: "Financials", region: "US" },
  { ticker: "JNJ", sector: "Health", region: "US" },
  { ticker: "XOM", sector: "Energy", region: "US" },
  { ticker: "CAT", sector: "Industrials", region: "US" },
  { ticker: "WMT", sector: "Consumer", region: "US" },
  { ticker: "KO", sector: "Consumer", region: "US" },
  { ticker: "NVO", sector: "Health", region: "Europe" },
  { ticker: "ASML", sector: "Technology", region: "Europe" },
  { ticker: "SAP", sector: "Technology", region: "Europe" },
  { ticker: "SHEL", sector: "Energy", region: "Europe" },
  { ticker: "AZN", sector: "Health", region: "Europe" },
  { ticker: "NSRGY", sector: "Consumer", region: "Europe" },
  { ticker: "TM", sector: "Consumer", region: "Japan" },
  { ticker: "SONY", sector: "Consumer", region: "Japan" },
  { ticker: "TSM", sector: "Technology", region: "Taiwan" },
  { ticker: "BHP", sector: "Materials", region: "Australia" },
  { ticker: "UL", sector: "Consumer", region: "Europe" },
  { ticker: "PG", sector: "Consumer", region: "US" },
  { ticker: "PEP", sector: "Consumer", region: "US" },
  { ticker: "HD", sector: "Consumer", region: "US" },
  { ticker: "ORCL", sector: "Technology", region: "US" },
  { ticker: "MCD", sector: "Consumer", region: "US" },
  { ticker: "NKE", sector: "Consumer", region: "US" },
  { ticker: "UNH", sector: "Health", region: "US" },
  { ticker: "LIN", sector: "Materials", region: "US" },
];

function failureReason(err: unknown): string {
  const status = typeof (err as { fmpStatus?: unknown })?.fmpStatus === "number"
    ? (err as { fmpStatus: number }).fmpStatus
    : 0;
  if (status === 401) return "FMP 401";
  if (status > 0) return `FMP ${status}`;
  return "FMP nicht erreichbar";
}

function companyRevenueOf(income: unknown): number | null {
  const row = Array.isArray(income) ? income[0] : null;
  const revenue = Number((row as { revenue?: unknown } | null)?.revenue);
  return Number.isFinite(revenue) && revenue > 0 ? revenue : null;
}

/** Stehen in der PR-Tabelle, LVMUY aber nicht in der Perzentilreihe. */
const FOCUS = ["AAPL", "MSFT", "NVO", "ASML", "TSM", "TM", "NSRGY", "LVMUY"] as const;

interface BuiltRow {
  ticker: string;
  sector: string;
  region: string;
  status: "ok" | "na";
  f: number | null;
  fStar: number | null;
  measure: number | null;
  dimension: string | null;
  productF: number | null;
  regionF: number | null;
  productFStar: number | null;
  regionFStar: number | null;
  source: string;
  regionCount: number | null;
  largestSharePct: number | null;
  singleSegmentRed: boolean;
  reason: string | null;
}

async function main(): Promise<void> {
  const key = process.env.FMP_API_KEY || process.env.FMP_API_key || "";
  if (!key) {
    console.error("Referenzset nicht geschrieben: FMP_API_KEY nicht gesetzt");
    process.exitCode = 2;
    return;
  }
  const fmp = await import("../server/fmp");
  try {
    await fmp.fmpIncomeStatement("AAPL", 1);
  } catch (err) {
    console.error(`Referenzset nicht geschrieben: ${failureReason(err)}`);
    process.exitCode = 2;
    return;
  }

  async function measureEntry(entry: { ticker: string; sector: string; region: string }): Promise<BuiltRow> {
    const [productRaw, regionRaw, income] = await Promise.all([
      fmp.fmpSegments(entry.ticker),
      fmp.fmpGeoSegments(entry.ticker),
      fmp.fmpIncomeStatement(entry.ticker, 1).catch(() => null),
    ]);
    const fmpProduct = fmp.dedupeSegmentsByName(productRaw).slice(0, 8);
    const companyRevenue = companyRevenueOf(income);
    const choice = chooseProductSegments({
      ticker: entry.ticker,
      fmpRows: fmpProduct,
      revenue: companyRevenue ?? 0,
    });
    const product = fmp.dedupeSegmentsByName(choice.rows);
    const geoClean = fmp.dedupeSegmentsByName(regionRaw);
    const spec = fmp.filterGeographicDuplicates(product, geoClean);
    const alias = fmp.dropAliasRevenueDuplicates(product, spec.geographic);
    const productSource = choice.source === "none" ? "none" : choice.source;
    const view = computeRevenueFragility({
      ticker: entry.ticker,
      product: {
        segments: product,
        companyRevenue,
        source: productSource,
      },
      region: {
        segments: alias.geographic,
        companyRevenue,
        source: alias.geographic.length > 0 ? "fmp" : "none",
        emptyReason: "Keine Regionalsegmente",
      },
    });
    return {
      ticker: entry.ticker,
      sector: entry.sector,
      region: entry.region,
      status: view.status,
      f: view.f ?? null,
      fStar: view.fStar ?? null,
      measure: view.measure ?? null,
      dimension: view.dimension ?? null,
      productF: view.product.f ?? null,
      regionF: view.region.f ?? null,
      productFStar: view.product.fStar ?? null,
      regionFStar: view.region.fStar ?? null,
      source: productSource,
      regionCount: view.region.segmentCount ?? null,
      largestSharePct: view.largestSharePct ?? null,
      singleSegmentRed: view.singleSegmentRed === true,
      reason: view.reason ?? null,
    };
  }

  const rows: BuiltRow[] = [];
  for (const entry of UNIVERSE) {
    const row = await measureEntry(entry);
    rows.push(row);
    console.log(`${row.ticker} ${row.status} F=${row.f ?? "n/a"} Maß=${row.measure ?? "n/a"} ${row.dimension ?? ""} ${row.source}`);
  }

  const measured = rows.filter((row) => row.status === "ok" && typeof row.measure === "number");
  if (measured.length < FRAGILITY_REFERENCE_MIN) {
    console.error(`Referenzset nicht geschrieben: ${measured.length} gemessene Maße, mindestens ${FRAGILITY_REFERENCE_MIN}`);
    process.exitCode = 2;
    return;
  }
  const limits = resolveFragilityThresholds(measured.map((row) => row.measure as number));
  const mainSha = execSync("git rev-parse origin/main", { encoding: "utf8" }).trim();
  const payload = {
    createdAt: new Date().toISOString().slice(0, 10),
    mainSha,
    measure: FRAGILITY_MEASURE_ID,
    yellowPctl: FRAGILITY_YELLOW_PCTL,
    redPctl: FRAGILITY_RED_PCTL,
    yellow: limits.yellow,
    red: limits.red,
    rows,
  };
  const body = `${JSON.stringify(payload, null, 2)}\n`;
  writeFileSync(OUT, body);
  const sha = createHash("sha256").update(body).digest("hex");
  console.log(`geschrieben ${OUT} n=${measured.length} gelb=${limits.yellow} rot=${limits.red}`);
  console.log(`sha256 ${sha}`);

  const focusRows: BuiltRow[] = [];
  for (const ticker of FOCUS) {
    const known = rows.find((row) => row.ticker === ticker);
    if (known) {
      focusRows.push(known);
      continue;
    }
    focusRows.push(await measureEntry({ ticker, sector: "", region: "" }));
  }
  printDistribution(measured, limits);
  printFocus(focusRows, measured);
}

function percentileColor(measure: number, limits: { yellow: number; red: number; fromSet: boolean }): string {
  const thresholds = limits.fromSet ? limits : FRAGILITY_THRESHOLDS_V1;
  return fragilityColorForF(measure, thresholds);
}

function printDistribution(
  measured: readonly BuiltRow[],
  limits: { yellow: number; red: number; fromSet: boolean },
): void {
  const only = { green: 0, yellow: 0, red: 0 };
  const withRule = { green: 0, yellow: 0, red: 0 };
  for (const row of measured) {
    const series = measured.filter((other) => other.ticker !== row.ticker).map((other) => other.measure as number);
    const own = resolveFragilityThresholds(series);
    const base = percentileColor(row.measure as number, own);
    only[base] += 1;
    const finalColor = row.singleSegmentRed ? "red" : base;
    withRule[finalColor] += 1;
  }
  console.log(`Verteilung nur Perzentil, Leave-one-out: grün ${only.green}, gelb ${only.yellow}, rot ${only.red}`);
  console.log(`Verteilung mit Einzelregel >50 %: grün ${withRule.green}, gelb ${withRule.yellow}, rot ${withRule.red}`);
  console.log(`Grenzen des vollen Sets, ohne Leave-one-out: gelb ${limits.yellow}, rot ${limits.red}`);
}

function printFocus(focusRows: readonly BuiltRow[], measured: readonly BuiltRow[]): void {
  console.log("Fokus AAPL MSFT NVO ASML TSM TM NSRGY LVMUY");
  for (const row of focusRows) {
    const series = measured.filter((other) => other.ticker !== row.ticker).map((other) => other.measure as number);
    const own = resolveFragilityThresholds(series);
    const base = row.status === "ok" && typeof row.measure === "number" ? percentileColor(row.measure, own) : "na";
    const color = row.singleSegmentRed ? "red" : base;
    console.log(`${row.ticker} F=${row.f ?? "n/a"} F*=${row.fStar ?? "n/a"} Produkt-F=${row.productF ?? "n/a"} Regions-F=${row.regionF ?? "n/a"} Quelle=${row.source} Perzentil=${base} mitRegel=${color} ${row.reason ?? ""}`);
  }
}

main().catch((err: unknown) => {
  console.error(`Referenzset nicht geschrieben: ${failureReason(err)}`);
  process.exitCode = 2;
});
