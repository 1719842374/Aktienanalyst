/**
 * Kuratierte Produktaufteilung, einzige Kopie.
 * analyze-route.ts bevorzugt diese Liste vor FMP-Produktzeilen.
 * FMP ist der Fallback, wenn für den Ticker keine Liste vorliegt.
 * segment-growth-route.ts liest nur die Namen.
 *
 * Jede Zeile ist ein Umsatzbetrag aus einem belegten Bericht, in der
 * Berichtswährung. percentage, prevPercentage und growth werden daraus
 * gerechnet und nicht auf 100 nachnormiert. Marktanteile stehen hier nicht.
 * Die Zeilen sind eine statische Quelle, kein Live-Messwert.
 */

export interface CuratedSegmentAmount {
  name: string;
  /** Umsatz der Berichtsperiode, Einheit steht am Filing. */
  revenue: number;
  /** Umsatz der Vorperiode, dieselbe Einheit. */
  prevRevenue: number;
}

export interface CuratedProductFiling {
  fiscalYear: string;
  prevFiscalYear: string;
  /** ISO-Währung der Beträge. */
  currency: string;
  /** Wie die Beträge in der Quelle stehen, z. B. "EUR million". */
  amountUnit: string;
  sourceLabel: string;
  /** Anzeige-Dimension, nur wenn der Bericht sie so nennt. */
  dimension?: string;
  accession?: string;
  url: string;
  segments: CuratedSegmentAmount[];
}

export interface CuratedSegmentShare {
  name: string;
  percentage: number;
  prevPercentage: number;
  /** null, wenn der Vorjahresbetrag nicht positiv ist. Kein NaN. */
  growth: number | null;
  revenue: number;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/** Umsatzanteile und YoY aus den Berichtsbeträgen. Kein zweiter Normierungsschritt. */
export function sharesFromFiling(filing: CuratedProductFiling): CuratedSegmentShare[] {
  const total = filing.segments.reduce((sum, row) => sum + row.revenue, 0);
  const prevTotal = filing.segments.reduce((sum, row) => sum + row.prevRevenue, 0);
  if (!(total > 0) || !(prevTotal > 0)) return [];
  return filing.segments.map((row) => ({
    name: row.name,
    percentage: round2((row.revenue / total) * 100),
    prevPercentage: round2((row.prevRevenue / prevTotal) * 100),
    growth: row.prevRevenue > 0 ? round2((row.revenue / row.prevRevenue - 1) * 100) : null,
    revenue: row.revenue,
  }));
}

export function filingSourceText(filing: CuratedProductFiling): string {
  return filing.accession ? `${filing.accession} ${filing.url}` : filing.url;
}

/**
 * Beträge aus dem jeweils jüngsten gefundenen Abschluss.
 * NVO, ASML, TSM, SAP, TM: SEC-Filing. NSRGY, LVMUY: öffentlicher Geschäftsbericht.
 */
export const CURATED_PRODUCT_FILINGS: Record<string, CuratedProductFiling> = {
  // 20-F FY2025, Acc. 0000353278-26-000012, Note Segment information.
  // DKK million. GLP-1 + Insulin + Other Diabetes care + Obesity care + Rare disease = 309064 bzw. 290403.
  NVO: {
    fiscalYear: "2025",
    prevFiscalYear: "2024",
    currency: "DKK",
    amountUnit: "DKK million",
    sourceLabel: "Novo Nordisk Form 20-F FY2025, segment net sales",
    accession: "0000353278-26-000012",
    url: "https://www.sec.gov/Archives/edgar/data/353278/000035327826000012/nvo-20251231.htm",
    segments: [
      { name: "GLP-1 diabetes", revenue: 152202, prevRevenue: 149125 },
      { name: "Insulin", revenue: 53137, prevRevenue: 55373 },
      { name: "Other Diabetes care", revenue: 1770, prevRevenue: 2120 },
      { name: "Obesity care", revenue: 82347, prevRevenue: 65146 },
      { name: "Rare disease", revenue: 19608, prevRevenue: 18639 },
    ],
  },
  // 20-F FY2025, Acc. 0001628280-26-011378, net system sales per technology
  // plus net service and field option sales. EUR million. Summe = total net sales 32667.3 / 28262.9.
  ASML: {
    fiscalYear: "2025",
    prevFiscalYear: "2024",
    currency: "EUR",
    amountUnit: "EUR million",
    sourceLabel: "ASML Form 20-F FY2025, net system sales per technology and net service sales",
    accession: "0001628280-26-011378",
    url: "https://www.sec.gov/Archives/edgar/data/937966/000162828026011378/asml-20251231.htm",
    segments: [
      { name: "EUV EXE", revenue: 1156.9, prevRevenue: 465.0 },
      { name: "EUV NXE", revenue: 10445.8, prevRevenue: 7856.4 },
      { name: "ArF immersion", revenue: 10311.4, prevRevenue: 9667.0 },
      { name: "ArF dry", revenue: 427.0, prevRevenue: 774.4 },
      { name: "KrF", revenue: 1001.3, prevRevenue: 1991.2 },
      { name: "I-line", revenue: 307.3, prevRevenue: 369.2 },
      { name: "Metrology & Inspection", revenue: 824.6, prevRevenue: 645.5 },
      { name: "Net service and field option sales", revenue: 8193.0, prevRevenue: 6494.2 },
    ],
  },
  // 20-F FY2025, Acc. 0001628280-26-025362, Note zur Plattform-Nettoumsatzzeile mit einer Nachkommastelle, NT$ million. Summe 3.809.054,3.
  TSM: {
    fiscalYear: "2025",
    prevFiscalYear: "2024",
    currency: "TWD",
    amountUnit: "NT$ million",
    sourceLabel: "TSMC Form 20-F FY2025, net revenue by platform",
    accession: "0001628280-26-025362",
    url: "https://www.sec.gov/Archives/edgar/data/1046179/000162828026025362/tsm-20251231.htm",
    segments: [
      { name: "High Performance Computing", revenue: 2192931.0, prevRevenue: 1476890.6 },
      { name: "Smartphone", revenue: 1110816.4, prevRevenue: 1005130.5 },
      { name: "Internet of Things", revenue: 191046.8, prevRevenue: 165516.2 },
      { name: "Automotive", revenue: 186667.0, prevRevenue: 139323.1 },
      { name: "Digital Consumer Electronics", revenue: 47996.5, prevRevenue: 47960.4 },
      { name: "Others", revenue: 79596.6, prevRevenue: 59486.9 },
    ],
  },
  // Geschäftsbericht 2025, Note 3.2 Products. CHF million. Kein 20-F.
  NSRGY: {
    fiscalYear: "2025",
    prevFiscalYear: "2024",
    currency: "CHF",
    amountUnit: "CHF million",
    sourceLabel: "Nestlé Financial Statements 2025, note 3.2 Products",
    url: "https://www.nestle.com/sites/default/files/2026-02/financial-statements-2025-en.pdf",
    segments: [
      { name: "Powdered and Liquid Beverages", revenue: 25144, prevRevenue: 24598 },
      { name: "PetCare", revenue: 18406, prevRevenue: 18882 },
      { name: "Nutrition and Health Science", revenue: 14304, prevRevenue: 15137 },
      { name: "Prepared dishes and cooking aids", revenue: 10114, prevRevenue: 10711 },
      { name: "Milk products and Ice cream", revenue: 9698, prevRevenue: 10397 },
      { name: "Confectionery", revenue: 8696, prevRevenue: 8449 },
      { name: "Water", revenue: 3128, prevRevenue: 3180 },
    ],
  },
  // 20-F FY2025, Acc. 0001104659-26-020058, IFRS revenue. EUR million.
  SAP: {
    fiscalYear: "2025",
    prevFiscalYear: "2024",
    currency: "EUR",
    amountUnit: "EUR million",
    sourceLabel: "SAP Form 20-F FY2025, IFRS revenue",
    accession: "0001104659-26-020058",
    url: "https://www.sec.gov/Archives/edgar/data/1000184/000110465926020058/sap-20251231x20f.htm",
    segments: [
      { name: "Cloud", revenue: 21023, prevRevenue: 17141 },
      { name: "Software licenses and support", revenue: 11515, prevRevenue: 12689 },
      { name: "Services", revenue: 4262, prevRevenue: 4346 },
    ],
  },
  // Pressemitteilung 27.01.2026, Umsatz nach Geschäftsbereichen. EUR million. Kein 20-F.
  LVMUY: {
    fiscalYear: "2025",
    prevFiscalYear: "2024",
    currency: "EUR",
    amountUnit: "EUR million",
    sourceLabel: "LVMH full-year 2025 revenue by business group, 27 January 2026",
    url: "https://www.lvmh.com/en/publications/solid-performance-in-a-disrupted-global-economic-and-geopolitical-environment",
    segments: [
      { name: "Wines & Spirits", revenue: 5358, prevRevenue: 5862 },
      { name: "Fashion & Leather Goods", revenue: 37770, prevRevenue: 41060 },
      { name: "Perfumes & Cosmetics", revenue: 8174, prevRevenue: 8418 },
      { name: "Watches & Jewelry", revenue: 10486, prevRevenue: 10577 },
      { name: "Selective Retailing", revenue: 18348, prevRevenue: 18262 },
      { name: "Other activities and eliminations", revenue: 671, prevRevenue: 504 },
    ],
  },
  // 20-F, year ended 31 March 2026, Acc. 0001193125-26-264811.
  // Yen million, Umsatz mit externen Kunden. Die Segmentzeilen summieren 1 Mio. Yen über der Konzernzeile 50.684.952.
  TM: {
    fiscalYear: "2026",
    prevFiscalYear: "2025",
    currency: "JPY",
    amountUnit: "JPY million",
    sourceLabel: "Toyota Form 20-F, Geschäftssegment, Umsatz mit externen Kunden, year ended 31 March 2026",
    dimension: "Geschäftssegment",
    accession: "0001193125-26-264811",
    url: "https://www.sec.gov/Archives/edgar/data/1094517/000119312526264811/d101983d20f.htm",
    segments: [
      { name: "Automotive", revenue: 45201924, prevRevenue: 42996299 },
      { name: "Financial Services", revenue: 4819003, prevRevenue: 4437827 },
      { name: "All Other", revenue: 664026, prevRevenue: 602578 },
    ],
  },
};

export function curatedFilingForTicker(ticker: string): CuratedProductFiling | undefined {
  return CURATED_PRODUCT_FILINGS[ticker.trim().toUpperCase()];
}

export function curatedSegmentNames(ticker: string): string[] {
  const filing = curatedFilingForTicker(ticker);
  return filing ? filing.segments.map((row) => row.name) : [];
}

export interface FilingProductRow {
  name: string;
  revenue: number;
  percentage: number;
  growth: number | null;
  prevPercentage: number;
  fiscalYear: string;
  source: "curated";
  reportedCurrency: string;
  filingSource: string;
  filingRevenue: number;
  filingAmountUnit: string;
  segmentDimension?: string;
}

export type ProductSegmentChoice<T> =
  | { source: "curated"; rows: FilingProductRow[]; sourceLabel: string }
  | { source: "fmp"; rows: T[] }
  | { source: "none"; rows: [] };

/**
 * Filing-Liste vor FMP-Produktzeilen. FMP nur, wenn keine Liste vorliegt
 * oder der Konzernumsatz nicht positiv ist (keine $0-Zeilen).
 * alternateTicker nur für das ADR-Symbol, dieselbe Suche wie bisher.
 */
export function chooseProductSegments<T>(input: {
  ticker: string;
  alternateTicker?: string | null;
  fmpRows: readonly T[];
  revenue: number;
}): ProductSegmentChoice<T> {
  const filing = input.revenue > 0
    ? curatedFilingForTicker(input.ticker) ?? (input.alternateTicker ? curatedFilingForTicker(input.alternateTicker) : undefined)
    : undefined;
  if (filing) {
    const shares = sharesFromFiling(filing);
    if (shares.length > 0) {
      const filingSource = filingSourceText(filing);
      return {
        source: "curated",
        sourceLabel: filing.sourceLabel,
        rows: shares.map((row) => ({
          name: row.name,
          revenue: Math.round(input.revenue * row.percentage / 100),
          percentage: row.percentage,
          growth: row.growth,
          prevPercentage: row.prevPercentage,
          fiscalYear: filing.fiscalYear,
          source: "curated" as const,
          reportedCurrency: filing.currency,
          filingSource,
          filingRevenue: row.revenue,
          filingAmountUnit: filing.amountUnit,
          ...(filing.dimension ? { segmentDimension: filing.dimension } : {}),
        })),
      };
    }
  }
  if (input.fmpRows.length > 0) return { source: "fmp", rows: [...input.fmpRows] };
  return { source: "none", rows: [] };
}
