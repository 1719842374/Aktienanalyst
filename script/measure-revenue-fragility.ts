/**
 * Offline-Messung der Fragilitäts-Ampel für die Vorher/Nachher-Tabelle.
 * Druckt keine Schlüssel. Bei FMP 401 oder fehlendem Key: „nicht gemessen“.
 * Ausführen: npx tsx script/measure-revenue-fragility.ts
 */
import {
  computeRevenueFragility,
  fragilityFStar,
  formatFragilityNumber,
  formatFragilityShare,
} from "../shared/revenue-fragility";

const TICKERS = ["AAPL", "MSFT", "NVO", "ASML", "TSM", "TM"] as const;

function failureReason(err: unknown): string {
  const status = typeof (err as { fmpStatus?: unknown })?.fmpStatus === "number"
    ? (err as { fmpStatus: number }).fmpStatus
    : 0;
  if (status === 401) return "nicht gemessen: FMP 401";
  if (status > 0) return `nicht gemessen: FMP ${status}`;
  return "nicht gemessen: FMP nicht erreichbar";
}

async function loadFmp(): Promise<typeof import("../server/fmp")> {
  return import("../server/fmp");
}

async function httpStatus(path: string, symbol: string): Promise<number> {
  const key = process.env.FMP_API_KEY || process.env.FMP_API_key || "";
  if (!key) return 0;
  const url = new URL(`https://financialmodelingprep.com/stable${path}`);
  url.searchParams.set("symbol", symbol);
  url.searchParams.set("apikey", key);
  const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
  await response.arrayBuffer();
  return response.status;
}

function companyRevenueOf(income: unknown): number | null {
  const row = Array.isArray(income) ? income[0] : null;
  const revenue = Number((row as { revenue?: unknown } | null)?.revenue);
  return Number.isFinite(revenue) && revenue > 0 ? revenue : null;
}

function cell(value: string): string {
  return value.replace(/\|/g, "/");
}

async function main(): Promise<void> {
  const key = process.env.FMP_API_KEY || process.env.FMP_API_key || "";
  let blocked: string | null = key ? null : "nicht gemessen: FMP_API_KEY nicht gesetzt";
  let fmp: typeof import("../server/fmp") | null = null;
  if (!blocked) {
    try {
      fmp = await loadFmp();
      await fmp.fmpIncomeStatement("AAPL", 1);
    } catch (err) {
      blocked = failureReason(err);
      fmp = null;
    }
  }
  console.log("| Ticker | Vorher | Produkt F | Region F | Dimension | N_eff | größter Anteil | Segmentzahl | Farbe | F* Info |");
  console.log("| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |");
  if (blocked) {
    for (const ticker of TICKERS) {
      console.log(`| ${ticker} | keine Anzeige | ${blocked} | ${blocked} | ${blocked} | ${blocked} | ${blocked} | ${blocked} | ${blocked} | ${blocked} |`);
    }
    return;
  }
  for (const ticker of TICKERS) {
    try {
      if (!fmp) continue;
      const [product, region, income] = await Promise.all([
        fmp.fmpSegments(ticker),
        fmp.fmpGeoSegments(ticker),
        fmp.fmpIncomeStatement(ticker, 1),
      ]);
      if (product.length === 0) {
        const status = await httpStatus("/revenue-product-segmentation", ticker);
        if (status !== 200) {
          const reason = status === 401 ? "nicht gemessen: FMP 401" : `nicht gemessen: FMP ${status || "leer"}`;
          console.log(`| ${ticker} | keine Anzeige | ${reason} | ${reason} | ${reason} | ${reason} | ${reason} | ${reason} | ${reason} | ${reason} |`);
          continue;
        }
      }
      const companyRevenue = companyRevenueOf(income);
      const view = computeRevenueFragility({
        product: {
          segments: product,
          companyRevenue,
          source: product.length > 0 ? "fmp" : "none",
        },
        region: {
          segments: region,
          companyRevenue,
          source: region.length > 0 ? "fmp" : "none",
          emptyReason: "Keine Regionalsegmente",
        },
      });
      const productF = view.product.f != null ? formatFragilityNumber(view.product.f) : view.product.reason ?? "n/a";
      const regionF = view.region.f != null ? formatFragilityNumber(view.region.f) : view.region.reason ?? "n/a";
      const star = view.status === "ok" && view.f != null && view.segmentCount != null
        ? formatFragilityNumber(fragilityFStar(view.f, view.segmentCount) ?? NaN)
        : "n/a";
      console.log(`| ${ticker} | keine Anzeige | ${cell(productF)} | ${cell(regionF)} | ${cell(view.dimensionLabel ?? "n/a")} | ${view.nEff != null ? formatFragilityNumber(view.nEff) : "n/a"} | ${view.largestName ? cell(`${view.largestName} ${formatFragilityShare(view.largestSharePct ?? 0)}`) : "n/a"} | ${view.segmentCount ?? "n/a"} | ${view.color} | ${star} |`);
    } catch (err) {
      const reason = failureReason(err);
      console.log(`| ${ticker} | keine Anzeige | ${reason} | ${reason} | ${reason} | ${reason} | ${reason} | ${reason} | ${reason} | ${reason} |`);
    }
  }
}

main().catch(() => {
  console.log("nicht gemessen: Messung abgebrochen");
  process.exitCode = 0;
});
