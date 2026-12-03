/**
 * Schreibt das eingefrorene Fragilitäts-Referenzset.
 * Dieselbe Funktion wie der Handler: computeRevenueFragility.
 * Dieselben Eingaben wie analyze-route nach der bestehenden Segmentwahl:
 * FMP-Produktzeilen, auf 8 gekürzt und nach Namen dedupliziert,
 * Geografie nach denselben Dedup-Helfern, Konzernumsatz aus der Income-Zeile.
 * Die Segmentauswahl wird hier nicht neu gebaut.
 *
 * Ohne mindestens 20 gemessene F-Werte wird keine Datei geschrieben.
 * Druckt keine Schlüssel. Bei FMP 401: Abbruch, nichts erfinden.
 *
 * Ausführen: npx tsx script/build-fragility-reference-set.ts
 */
import { execSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import {
  FRAGILITY_RED_PCTL,
  FRAGILITY_REFERENCE_MIN,
  FRAGILITY_YELLOW_PCTL,
  computeRevenueFragility,
  fragilityFStar,
  thresholdsFromReferenceF,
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

  const rows: Array<Record<string, unknown>> = [];
  for (const entry of UNIVERSE) {
    const [productRaw, regionRaw, income] = await Promise.all([
      fmp.fmpSegments(entry.ticker),
      fmp.fmpGeoSegments(entry.ticker),
      fmp.fmpIncomeStatement(entry.ticker, 1).catch(() => null),
    ]);
    const product = fmp.dedupeSegmentsByName(productRaw).slice(0, 8);
    const geoClean = fmp.dedupeSegmentsByName(regionRaw);
    const spec = fmp.filterGeographicDuplicates(product, geoClean);
    const alias = fmp.dropAliasRevenueDuplicates(product, spec.geographic);
    const companyRevenue = companyRevenueOf(income);
    const view = computeRevenueFragility({
      product: {
        segments: product,
        companyRevenue,
        source: product.length > 0 ? "fmp" : "none",
      },
      region: {
        segments: alias.geographic,
        companyRevenue,
        source: alias.geographic.length > 0 ? "fmp" : "none",
        emptyReason: "Keine Regionalsegmente",
      },
    });
    const fStar = view.status === "ok" && view.f != null && view.segmentCount != null
      ? fragilityFStar(view.f, view.segmentCount)
      : null;
    rows.push({
      ticker: entry.ticker,
      sector: entry.sector,
      region: entry.region,
      status: view.status,
      f: view.f ?? null,
      dimension: view.dimension ?? null,
      color: view.color,
      regionCount: view.region.segmentCount ?? null,
      fStar,
      reason: view.reason ?? null,
    });
    console.log(`${entry.ticker} ${view.status} ${view.f ?? "n/a"} ${view.dimension ?? ""}`);
  }

  const measured = rows.filter((row) => row.status === "ok" && typeof row.f === "number");
  if (measured.length < FRAGILITY_REFERENCE_MIN) {
    console.error(`Referenzset nicht geschrieben: ${measured.length} gemessene F-Werte, mindestens ${FRAGILITY_REFERENCE_MIN}`);
    process.exitCode = 2;
    return;
  }
  const limits = thresholdsFromReferenceF(measured.map((row) => row.f as number));
  const mainSha = execSync("git rev-parse origin/main", { encoding: "utf8" }).trim();
  const payload = {
    createdAt: new Date().toISOString().slice(0, 10),
    mainSha,
    yellowPctl: FRAGILITY_YELLOW_PCTL,
    redPctl: FRAGILITY_RED_PCTL,
    yellow: limits.yellow,
    red: limits.red,
    rows,
  };
  writeFileSync(OUT, `${JSON.stringify(payload, null, 2)}\n`);
  console.log(`geschrieben ${OUT} n=${measured.length} gelb=${limits.yellow} rot=${limits.red}`);
}

main().catch((err: unknown) => {
  console.error(`Referenzset nicht geschrieben: ${failureReason(err)}`);
  process.exitCode = 2;
});
