/**
 * Schreibt shared/fragility-reference-set.json.
 *
 * K1: kuratierte Filing-Segmente, sonst FMP-Produktzeilen, sonst die feinste
 * XBRL-Aufteilung, die sich zum Konzernumsatz addiert.
 * K2: FMP-Regionen, sonst XBRL-Geografie.
 * K3: HHI-Untergrenze der im XBRL belegten Großkunden (Umsatz, nicht Forderungen).
 * Schwellen: P50 und P75 des Index aus K1–K3, K4 bleibt draußen.
 *
 * FMP_API_KEY muss für den FMP-Pfad gesetzt sein. Bei 401 bleibt der XBRL-Pfad.
 * Der Schlüssel wird nicht gedruckt.
 *
 * Ausführen im Repo-Wurzelverzeichnis:
 * npx tsx script/build-fragility-reference-set.ts
 */
import { execSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { curatedFilingForTicker } from "../server/curated-product-segments";
import { clearFilingConcentrationCache, loadFilingConcentration } from "../server/fragility-filing";
import { fmpGeoSegments, fmpObserved, fmpSegments } from "../server/fmp";
import { fragilityIndexValue, naComponent } from "../shared/fragility-contract";
import { FRAGILITY_PERCENTILE_MIN, customerHhiFloor, measureMix } from "../shared/fragility-measure";
import { indexThresholds, referencePercentile, type FragilityReferenceFile, type FragilityReferenceRow } from "../shared/fragility-reference";

const OUT = "shared/fragility-reference-set.json";
const INDEX_MIN = FRAGILITY_PERCENTILE_MIN;

/** Dieselbe Messliste wie der FMP-Lauf vom 2026-12-03, breit über Sektoren. */
const UNIVERSE = [
  "AAPL", "MSFT", "GOOGL", "AMZN", "NVDA", "META", "AVGO", "JPM", "JNJ", "XOM",
  "CAT", "WMT", "KO", "NVO", "ASML", "SAP", "SHEL", "AZN", "NSRGY", "TM",
  "SONY", "TSM", "BHP", "UL", "PG", "PEP", "HD", "ORCL", "MCD", "NKE",
  "UNH", "LIN", "AMD", "QCOM", "MU", "INTC", "AMAT", "LRCX", "TXN", "LLY",
  "PFE", "MRK", "ABBV", "AMGN", "BA", "LMT", "RTX", "DE", "HON", "CRM",
] as const;

function finiteMeasure(measure: number | undefined): number | null {
  return typeof measure === "number" && Number.isFinite(measure) ? measure : null;
}

async function fmpAvailable(): Promise<boolean> {
  const probe = await fmpObserved("/quote", { symbol: "AAPL" });
  if (probe.status === 200) return true;
  console.log(`FMP nicht verwendet: Status ${probe.status}. K1/K2 fallen auf das Filing zurück.`);
  return false;
}

async function main(): Promise<void> {
  clearFilingConcentrationCache();
  const useFmp = await fmpAvailable();
  const rows: FragilityReferenceRow[] = [];
  for (const ticker of UNIVERSE) {
    const filing = await loadFilingConcentration(ticker).catch(() => null);
    const curated = curatedFilingForTicker(ticker);
    let k1Source = "keine";
    let k1 = measureMix(null);
    if (curated) {
      k1 = measureMix(curated.segments.map((segment) => ({ name: segment.name, revenue: segment.revenue })));
      k1Source = "kuratiert";
    } else if (useFmp) {
      const product = await fmpSegments(ticker).catch(() => []);
      k1 = measureMix(product);
      k1Source = k1.status === "ok" ? "fmp" : "keine";
    }
    if (k1.status !== "ok" && filing?.product) {
      k1 = measureMix(filing.product.lines);
      k1Source = "xbrl";
    }
    let k2 = measureMix(null);
    let k2Source = "keine";
    if (useFmp) {
      const geo = await fmpGeoSegments(ticker).catch(() => []);
      k2 = measureMix(geo);
      k2Source = k2.status === "ok" ? "fmp" : "keine";
    }
    if (k2.status !== "ok" && filing?.geo) {
      k2 = measureMix(filing.geo.lines);
      k2Source = "xbrl";
    }
    const k3 = filing && filing.customers.length > 0
      ? customerHhiFloor(filing.customers.map((customer) => customer.pct / 100))
      : null;
    rows.push({
      ticker,
      k1: k1.status === "ok" ? finiteMeasure(k1.measure) : null,
      k2: k2.status === "ok" ? finiteMeasure(k2.measure) : null,
      k3,
    });
    console.log(`${ticker} K1=${rows.at(-1)?.k1?.toFixed(4) ?? "n/a"} (${k1Source}) K2=${rows.at(-1)?.k2?.toFixed(4) ?? "n/a"} (${k2Source}) K3=${k3?.toFixed(4) ?? "n/a"} ${filing?.customerReason ?? ""}`);
    await new Promise((resolve) => setTimeout(resolve, 150));
  }

  const draft: FragilityReferenceFile = {
    version: "v1",
    createdAt: new Date().toISOString().slice(0, 10),
    mainSha: "",
    origin: "",
    percentile: "empiricalCdf",
    measures: { k1: "normalizedHhi", k2: "normalizedHhi", k3: "hhiFloor" },
    yellowPctl: 50,
    redPctl: 75,
    thresholds: null,
    nIndex: 0,
    rows,
  };
  const indexValues: number[] = [];
  for (const row of rows) {
    const k1 = row.k1 == null ? null : referencePercentile(draft, "k1", row.k1, row.ticker);
    const k2 = row.k2 == null ? null : referencePercentile(draft, "k2", row.k2, row.ticker);
    const k3 = row.k3 == null ? null : referencePercentile(draft, "k3", row.k3, row.ticker);
    const value = fragilityIndexValue({
      k1: k1 == null ? naComponent("n/a") : { status: "ok", source: null, percentile: k1 },
      k2: k2 == null ? naComponent("n/a") : { status: "ok", source: null, percentile: k2 },
      k3: k3 == null ? naComponent("n/a") : { status: "ok", source: null, percentile: k3 },
      k4: naComponent("n/a"),
    });
    if (value != null) indexValues.push(value);
  }
  let thresholds: { yellow: number; red: number } | null = null;
  if (indexValues.length >= INDEX_MIN) {
    thresholds = indexThresholds(indexValues, INDEX_MIN);
  } else {
    console.error(`Keine Schwellen: ${indexValues.length} Indexwerte, mindestens ${INDEX_MIN}`);
  }
  let mainSha = "";
  try {
    mainSha = execSync("git rev-parse origin/main", { encoding: "utf8" }).trim();
  } catch {
    mainSha = "";
  }
  const k1n = rows.filter((row) => row.k1 != null).length;
  const k2n = rows.filter((row) => row.k2 != null).length;
  const k3n = rows.filter((row) => row.k3 != null).length;
  const origin = [
    "script/build-fragility-reference-set.ts.",
    `K1 n=${k1n}: kuratiertes Filing vor FMP-Produktzeilen, sonst feinste XBRL-Aufteilung (eine Summenzeile fällt weg).`,
    `K2 n=${k2n}: FMP-Regionen, sonst XBRL-Geografie.`,
    `K3 n=${k3n}: HHI-Untergrenze Σ s² der im 10-K/20-F belegten Großkundenanteile. Großhändler zählen. Forderungen und Sammelzeilen ohne Einzelanteil zählen nicht.`,
    "Perzentil = empirische Verteilungsfunktion, der eigene Ticker ist bei der Einordnung aus der Vergleichsreihe.",
    "Schwellen = P50 und P75 des Index aus K1–K3. K4 Porter ist live und nicht in dieser Verteilung.",
    useFmp ? "FMP-Abruf war erreichbar." : "FMP-Abruf war nicht erreichbar (HTTP nicht 200). K1/K2 ohne Kuratierung kommen aus dem Filing.",
    `Basis-Commit origin/main ${mainSha || "unbekannt"}.`,
  ].join(" ");
  const payload: FragilityReferenceFile = {
    ...draft,
    createdAt: new Date().toISOString().slice(0, 10),
    mainSha,
    origin,
    thresholds,
    nIndex: indexValues.length,
  };
  writeFileSync(OUT, `${JSON.stringify(payload, null, 2)}\n`);
  console.log(`geschrieben ${OUT} Index-n=${indexValues.length} gelb=${thresholds?.yellow ?? "n/a"} rot=${thresholds?.red ?? "n/a"}`);
  if (!thresholds) process.exitCode = 2;
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : "unbekannt";
  console.error(message);
  process.exitCode = 1;
});
