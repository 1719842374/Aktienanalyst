/**
 * GET /api/chart/earnings-yield/:symbol und GET /api/chart/roic/:symbol.
 * Nur Anzeige. analyze-route wird nicht berührt. Fehlendes = n/a, nie 0.
 * Earnings Yield = Quartals-EPS (TTM rechnet der Chart je Kerze). ROIC point-in-time
 * ab dem Filing-Datum. .DE (Xetra): zuerst Yahoo, dann FMP nur für fehlende
 * Perioden derselben Währung. Die Quelle steht am Wert.
 * Andere Ticker: FMP, bei 402 oder leerer Serie Yahoo.
 * 6h-Memory-Cache nur bei mindestens einem belastbaren Punkt.
 */
import type { Express, Request, Response } from "express";
import type { EarningsYieldResponse, FundamentalPoint, RoicSeriesResponse } from "../shared/schema";
import {
  EARNINGS_YIELD_FORMULA,
  EARNINGS_YIELD_SOURCE,
  FUNDAMENTAL_ANNUAL_LIMIT,
  FUNDAMENTAL_QUARTER_LIMIT,
  ROIC_ANNUAL_FORMULA,
  ROIC_ANNUAL_LABEL,
  overlayHistoryStart,
  rollingRoicSeries,
  earningsYieldPct,
  finiteNumber,
  supplementPrints,
  supplementQuarters,
  type EpsQuarter,
  type FxObservation,
  type RoicPeriod,
  type TtmPrint,
} from "../shared/earnings-yield-roic";
import { YAHOO_EPS_ASOF_NOTE, YAHOO_QUARTER_ROIC_SOURCE, YAHOO_TS_EPS_SOURCE, type ReportedSeries } from "../shared/yahoo-fundamental-series";
import { extractRoicPercentFromRow, sanitizeRoic } from "./news-peers";
import {
  fmpEnterpriseValues,
  fmpIncomeStatement,
  fmpIncomeStatementQuarterly,
  fmpKeyMetrics,
  fmpKeyMetricsQuarterly,
  fmpProfile,
  fmpRatios,
  fmpRatiosQuarterly,
  fmpSearchTicker,
} from "./fmp";
import { loadYahooFundamentalBundle, type YahooSeriesBundle } from "./yahoo-fundamental-fallback";
import { isGermanXetraTicker } from "./yahoo-fetcher";
import { yahooFxCloses } from "./history-fallback";
import { registerPeerPriceRoute } from "./chart-peer-price-route";
import {
  MAX_LISTING_CANDIDATES,
  profileHitFromRow,
  resolveGermanListing,
  searchHitFromRow,
  type FmpProfileHit,
  type FmpSearchHit,
  type FmpSymbolResolution,
} from "./fmp-listing-resolve";

export const FUNDAMENTAL_CACHE_MS = 6 * 60 * 60 * 1000;
const ROIC_DECIMAL_FIELDS = ["returnOnInvestedCapital"] as const;
/** ratios.roic ist eine Dezimalquote. |Wert| über 1 wird nicht als Quote gelesen. */
const ROIC_RATIO_ABS_MAX = 1;

type Row = Record<string, unknown>;

export interface FundamentalDeps {
  income: (symbol: string, limit: number) => Promise<unknown>;
  enterpriseValues: (symbol: string, limit: number) => Promise<unknown>;
  keyMetrics: (symbol: string, limit: number) => Promise<unknown>;
  incomeQuarterly?: (symbol: string, limit: number) => Promise<unknown>;
  keyMetricsQuarterly?: (symbol: string, limit: number) => Promise<unknown>;
  ratios?: (symbol: string, limit: number) => Promise<unknown>;
  ratiosQuarterly?: (symbol: string, limit: number) => Promise<unknown>;
  /** .DE zuerst. Sonst Ersatz, wenn FMP leer ist oder 402 liefert. */
  yahooBundle?: (symbol: string, years: number) => Promise<YahooSeriesBundle>;
  /** .DE: Suche und Profil, um das FMP-Symbol datengetrieben zu finden. */
  search?: (query: string) => Promise<FmpSearchHit[]>;
  profile?: (symbol: string) => Promise<FmpProfileHit>;
}

const defaultDeps: FundamentalDeps = {
  income: (symbol, limit) => fmpIncomeStatement(symbol, limit),
  enterpriseValues: (symbol, limit) => fmpEnterpriseValues(symbol, limit),
  keyMetrics: (symbol, limit) => fmpKeyMetrics(symbol, limit),
  incomeQuarterly: (symbol, limit) => fmpIncomeStatementQuarterly(symbol, limit),
  keyMetricsQuarterly: (symbol, limit) => fmpKeyMetricsQuarterly(symbol, limit),
  ratios: (symbol, limit) => fmpRatios(symbol, limit),
  ratiosQuarterly: (symbol, limit) => fmpRatiosQuarterly(symbol, limit),
  yahooBundle: (symbol, years) => loadYahooFundamentalBundle(symbol, years),
  search: async (query) => {
    const rows = await fmpSearchTicker(query, MAX_LISTING_CANDIDATES);
    return rows.map(searchHitFromRow).filter((row): row is FmpSearchHit => row != null);
  },
  profile: async (symbol) => {
    try {
      const row = await fmpProfile(symbol);
      return profileHitFromRow(symbol, row, !!row);
    } catch {
      return profileHitFromRow(symbol, null, false);
    }
  },
};

let eyCache = new Map<string, { at: number; body: EarningsYieldResponse }>();
let roicCache = new Map<string, { at: number; body: RoicSeriesResponse }>();

export function resetFundamentalCacheForTests(): void {
  eyCache = new Map();
  roicCache = new Map();
}

export function isChartSymbol(raw: string): boolean {
  return /^[A-Z0-9.]{1,15}$/.test(raw.trim().toUpperCase());
}

function asRows(raw: unknown): Row[] {
  if (Array.isArray(raw)) return raw.filter(r => r && typeof r === "object") as Row[];
  return [];
}

function dateOf(row: Row): string | null {
  const d = typeof row.date === "string" ? row.date.slice(0, 10) : "";
  return /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : null;
}

function yearOf(date: string): string {
  return date.slice(0, 4);
}

function ebitOf(row: Row): { value: number | null; field: string | null } {
  const ebit = finiteNumber(row.ebit);
  if (ebit != null) return { value: ebit, field: "ebit" };
  const op = finiteNumber(row.operatingIncome);
  if (op != null) return { value: op, field: "operatingIncome" };
  return { value: null, field: null };
}

function evOf(row: Row): number | null {
  return finiteNumber(row.enterpriseValue) ?? finiteNumber(row.enterpriseValueTTM);
}

export function buildEarningsYieldPoints(incomeRaw: unknown, evRaw: unknown, metricsRaw: unknown): { points: FundamentalPoint[]; note: string | null } {
  const income = asRows(incomeRaw);
  const evByYear = new Map<string, number>();
  for (const row of asRows(evRaw)) {
    const date = dateOf(row);
    const ev = evOf(row);
    if (date && ev != null && ev > 0 && !evByYear.has(yearOf(date))) evByYear.set(yearOf(date), ev);
  }
  let evSource = "enterprise-values";
  if (evByYear.size === 0) {
    evSource = "key-metrics";
    for (const row of asRows(metricsRaw)) {
      const date = dateOf(row);
      const ev = evOf(row);
      if (date && ev != null && ev > 0 && !evByYear.has(yearOf(date))) evByYear.set(yearOf(date), ev);
    }
  }
  if (income.length === 0) {
    return { points: [], note: "n/a — Income Statement leer" };
  }
  const points: FundamentalPoint[] = [];
  for (const row of income) {
    const date = dateOf(row);
    if (!date) continue;
    const ebit = ebitOf(row);
    const ev = evByYear.get(yearOf(date)) ?? null;
    const y = earningsYieldPct(ebit.value, ev);
    points.push({
      date,
      value: y.value,
      note: y.value == null
        ? y.note
        : (evSource === "key-metrics" ? "Enterprise Value aus key-metrics (enterprise-values leer)" : null),
    });
  }
  points.sort((a, b) => a.date.localeCompare(b.date));
  const any = points.some(p => p.value != null);
  return {
    points,
    note: any ? null : (points.find(p => p.note)?.note ?? "n/a — Earnings Yield nicht berechenbar"),
  };
}

export function buildRoicPoints(metricsRaw: unknown): { points: FundamentalPoint[]; note: string | null } {
  const rows = asRows(metricsRaw);
  if (rows.length === 0) return { points: [], note: "n/a — key-metrics leer" };
  const points: FundamentalPoint[] = [];
  for (const row of rows) {
    const date = dateOf(row);
    if (!date) continue;
    const value = extractRoicPercentFromRow(row);
    points.push({
      date,
      value,
      note: value == null ? "n/a — ROIC fehlt oder unplausibel" : null,
    });
  }
  points.sort((a, b) => a.date.localeCompare(b.date));
  const any = points.some(p => p.value != null);
  return { points, note: any ? null : "n/a — ROIC fehlt oder unplausibel" };
}

function errorNote(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  return `n/a — Abruf fehlgeschlagen: ${msg.slice(0, 160)}`;
}

function hasValue(points: FundamentalPoint[]): boolean {
  return points.some(p => p.value != null && Number.isFinite(p.value));
}

async function captureCall(run: () => Promise<unknown>): Promise<{ raw: unknown; error: string | null }> {
  try {
    return { raw: await run(), error: null };
  } catch (err) {
    return { raw: [], error: err instanceof Error ? err.message : String(err) };
  }
}

function joinNotes(a: string | null, b: string | null): string | null {
  const parts = [a, b].filter((n): n is string => !!n);
  return parts.length > 0 ? parts.join(" · ") : null;
}

function firstIso(...values: unknown[]): string | null {
  for (const value of values) {
    const text = typeof value === "string" ? value.slice(0, 10) : "";
    if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  }
  return null;
}

function filingMapFromIncome(raw: unknown): Map<string, string> {
  const map = new Map<string, string>();
  for (const row of asRows(raw)) {
    const period = dateOf(row);
    const filing = firstIso(row.filingDate, row.fillingDate, row.acceptedDate);
    if (period && filing && !map.has(period)) map.set(period, filing);
  }
  return map;
}

/** Quartals-EPS nur mit Filing-Datum. Jahreszeilen und Zeilen ohne Filing bleiben draußen. */
export function epsQuartersFromIncomeRows(raw: unknown): { quarters: EpsQuarter[]; note: string | null } {
  const rows = asRows(raw);
  if (rows.length === 0) return { quarters: [], note: "n/a — Income Statement (Quartal) leer" };
  const byPeriod = new Map<string, EpsQuarter>();
  let skippedFiling = 0;
  for (const row of rows) {
    const period = dateOf(row);
    if (!period) continue;
    const kind = String(row.period ?? "").toUpperCase();
    if (kind === "FY" || kind === "ANNUAL" || kind === "YEAR") continue;
    const eps = finiteNumber(row.epsDiluted) ?? finiteNumber(row.epsdiluted) ?? finiteNumber(row.eps);
    if (eps == null) continue;
    const asOf = firstIso(row.filingDate, row.fillingDate, row.acceptedDate);
    if (!asOf) {
      skippedFiling += 1;
      continue;
    }
    const currency = typeof row.reportedCurrency === "string" && row.reportedCurrency.trim() ? row.reportedCurrency.trim() : null;
    const prev = byPeriod.get(period);
    if (!prev || asOf >= prev.asOf) byPeriod.set(period, { periodEnd: period, asOf, eps, currency });
  }
  const quarters = Array.from(byPeriod.values()).sort((a, b) => a.periodEnd.localeCompare(b.periodEnd));
  if (quarters.length === 0) {
    return { quarters: [], note: skippedFiling > 0 ? "n/a — Quartals-EPS ohne Filing-Datum" : "n/a — Quartals-EPS fehlt" };
  }
  return { quarters, note: null };
}

function roicFromRow(row: Row): { value: number | null; field: string | null; note: string | null } {
  for (const field of ROIC_DECIMAL_FIELDS) {
    if (row[field] == null || row[field] === "") continue;
    const raw = finiteNumber(row[field]);
    if (raw == null) return { value: null, field, note: `n/a — ${field} nicht numerisch` };
    const pct = sanitizeRoic(raw * 100);
    const rounded = pct == null ? null : +pct.toFixed(1);
    if (rounded == null) return { value: null, field, note: "n/a — ROIC fehlt oder unplausibel" };
    return { value: rounded, field, note: null };
  }
  if (row.roic != null && row.roic !== "") {
    const raw = finiteNumber(row.roic);
    if (raw == null) return { value: null, field: "roic", note: "n/a — Feld roic nicht numerisch" };
    if (Math.abs(raw) > ROIC_RATIO_ABS_MAX) {
      return { value: null, field: "roic", note: "n/a — Feld roic ist keine Dezimalquote (returnOnInvestedCapital fehlt)" };
    }
    const pct = sanitizeRoic(raw * 100);
    const rounded = pct == null ? null : +pct.toFixed(1);
    if (rounded == null) return { value: null, field: "roic", note: "n/a — ROIC fehlt oder unplausibel" };
    return { value: rounded, field: "roic", note: null };
  }
  return { value: null, field: null, note: "n/a — weder returnOnInvestedCapital noch roic" };
}

/**
 * ROIC-Punkte nur ab dem Filing-Datum. Das Periodenende allein wäre Look-ahead
 * und wird nicht als Stichtag benutzt. `filings` kommt aus dem Income Statement
 * derselben Periode, wenn die Kennzahlzeile selbst kein Filing trägt.
 */
export function buildPitRoicPoints(raw: unknown, filings: Map<string, string>): { points: FundamentalPoint[]; note: string | null; field: string | null } {
  const rows = asRows(raw);
  if (rows.length === 0) return { points: [], note: "n/a — ROIC-Quelle leer", field: null };
  const staged: Array<FundamentalPoint & { periodEnd: string }> = [];
  let missingFiling = 0;
  let missingValue = 0;
  let field: string | null = null;
  let valueNote: string | null = null;
  for (const row of rows) {
    const period = dateOf(row);
    const parsed = roicFromRow(row);
    if (parsed.field) field = parsed.field;
    if (parsed.value == null) {
      missingValue += 1;
      valueNote = parsed.note;
      continue;
    }
    const asOf = firstIso(row.filingDate, row.fillingDate, row.acceptedDate) ?? (period ? filings.get(period) ?? null : null);
    if (!asOf) {
      missingFiling += 1;
      continue;
    }
    staged.push({ date: asOf, value: parsed.value, note: null, periodEnd: period ?? asOf });
  }
  staged.sort((a, b) => a.date.localeCompare(b.date) || a.periodEnd.localeCompare(b.periodEnd));
  const points = staged.map(({ periodEnd: _period, ...point }) => point);
  if (points.length === 0) {
    const note = missingFiling > 0 && missingValue === 0
      ? "n/a — ROIC ohne Filing-Datum"
      : (valueNote ?? "n/a — ROIC fehlt oder unplausibel");
    return { points: [], note, field };
  }
  return { points, note: null, field };
}

function yieldBody(symbol: string, quarters: EpsQuarter[], source: string, note: string | null, ttmPrints: TtmPrint[] = [], annualEps: TtmPrint[] = []): EarningsYieldResponse {
  return {
    symbol,
    quarters,
    ttmPrints,
    annualEps,
    points: quarters.map(quarter => ({ date: quarter.asOf, value: quarter.eps, note: null })),
    formula: EARNINGS_YIELD_FORMULA,
    source,
    note,
  };
}

function roicBody(symbol: string, points: FundamentalPoint[], source: string, note: string | null, formula = ROIC_ANNUAL_FORMULA, label = ROIC_ANNUAL_LABEL): RoicSeriesResponse {
  return { symbol, points, formula, label, source, note };
}

function pitRoicPeriods(raw: unknown, filings: Map<string, string>): RoicPeriod[] {
  const out: RoicPeriod[] = [];
  for (const row of asRows(raw)) {
    const period = dateOf(row);
    const parsed = roicFromRow(row);
    if (parsed.value == null) continue;
    const asOf = firstIso(row.filingDate, row.fillingDate, row.acceptedDate) ?? (period ? filings.get(period) ?? null : null);
    if (!asOf || !period) continue;
    out.push({ asOf, periodEnd: period, value: parsed.value });
  }
  return out;
}

function runOptional(
  fn: ((symbol: string, limit: number) => Promise<unknown>) | undefined,
  symbol: string,
  limit: number,
): Promise<{ raw: unknown; error: string | null }> {
  if (!fn) return Promise.resolve({ raw: [], error: null });
  return captureCall(() => fn(symbol, limit));
}

async function yahooSeries(symbol: string, deps: FundamentalDeps): Promise<YahooSeriesBundle> {
  const load = deps.yahooBundle ?? defaultDeps.yahooBundle;
  if (!load) {
    const empty: ReportedSeries = { points: [], source: "Yahoo", note: "n/a — Yahoo nicht verfügbar" };
    return { earningsYield: empty, roic: empty, epsQuarters: [], epsNote: "n/a — Yahoo nicht verfügbar", ttmPrints: [], annualEps: [], roicQuarters: [] };
  }
  const body = await load(symbol, FUNDAMENTAL_ANNUAL_LIMIT);
  return {
    ...body,
    epsQuarters: body.epsQuarters ?? [],
    epsNote: body.epsNote ?? null,
    ttmPrints: body.ttmPrints ?? [],
    annualEps: body.annualEps ?? [],
  };
}

async function earningsYieldFromYahoo(symbol: string, deps: FundamentalDeps, now: number): Promise<EarningsYieldResponse> {
  const yahoo = await yahooSeries(symbol, deps);
  const quarters = yahoo.epsQuarters ?? [];
  const prints = yahoo.ttmPrints ?? [];
  const annualEps = yahoo.annualEps ?? [];
  const source = prints.length > 0 || annualEps.length > 0
    ? `${YAHOO_TS_EPS_SOURCE}; trailingDilutedEPS oder Jahres-EPS, wenn das Quartalsfenster nicht steht`
    : YAHOO_TS_EPS_SOURCE;
  const body = quarters.length > 0 || prints.length > 0 || annualEps.length > 0
    ? yieldBody(symbol, quarters, source, yahoo.epsNote, prints, annualEps)
    : yieldBody(symbol, [], source, yahoo.epsNote ?? "n/a — keine Quartals-EPS", prints, annualEps);
  if (body.quarters.length > 0 || body.ttmPrints.length > 0 || body.annualEps.length > 0) eyCache.set(symbol, { at: now, body });
  return body;
}

async function roicFromYahoo(symbol: string, deps: FundamentalDeps, now: number): Promise<RoicSeriesResponse> {
  const yahoo = await yahooSeries(symbol, deps);
  const series = yahoo.roic;
  const body = roicBody(
    symbol,
    series.points,
    series.source,
    hasValue(series.points) ? (series.note ?? YAHOO_EPS_ASOF_NOTE) : series.note,
  );
  if (hasValue(body.points)) roicCache.set(symbol, { at: now, body });
  return body;
}

function finishEy(body: EarningsYieldResponse, listing: FmpSymbolResolution | null): EarningsYieldResponse {
  if (!listing) return body;
  return {
    ...body,
    quarters: body.quarters.map(quarter => quarter.currency ? quarter : { ...quarter, currency: listing.currency }),
    source: `${listing.source}. ${body.source}`,
  };
}

async function germanFmpSymbol(symbol: string, deps: FundamentalDeps, now: number): Promise<{ fetchSymbol: string; listing: FmpSymbolResolution | null; miss: EarningsYieldResponse | null }> {
  if (!isGermanXetraTicker(symbol)) return { fetchSymbol: symbol, listing: null, miss: null };
  if (!deps.search || !deps.profile) {
    return { fetchSymbol: symbol, listing: null, miss: yieldBody(symbol, [], "FMP", "n/a — FMP-Suche für .DE nicht verfügbar") };
  }
  const listing = await resolveGermanListing(symbol, deps.search, deps.profile, now);
  if (!listing) {
    return { fetchSymbol: symbol, listing: null, miss: yieldBody(symbol, [], "FMP", "n/a — kein FMP-Symbol für XETRA aufgelöst (Suche/Profil ohne ISIN- oder Namens-Treffer)") };
  }
  return { fetchSymbol: listing.fmpSymbol, listing, miss: null };
}

function epsCurrencyOf(body: EarningsYieldResponse): string | null {
  return body.quarters.find(row => row.currency)?.currency
    ?? body.ttmPrints.find(row => row.currency)?.currency
    ?? body.annualEps.find(row => row.currency)?.currency
    ?? null;
}

/** Tagesreihe aus history-fallback.yahooFxCloses, dieselbe Quelle wie die Heimatbörsen-Lücken. */
async function fxHistoryFor(currency: string | null, now: number): Promise<FxObservation[]> {
  const code = (currency ?? "").trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(code) || code === "USD") return [];
  const from = overlayHistoryStart(new Date(now));
  const to = new Date(now).toISOString().slice(0, 10);
  const rates = await yahooFxCloses(code, "USD", from, to).catch(() => new Map<string, number>());
  return Array.from(rates.entries())
    .filter((entry): entry is [string, number] => typeof entry[1] === "number" && entry[1] > 0)
    .map(([date, rate]) => ({ date, rate, source: `Yahoo ${code}USD=X` }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

async function attachFxHistory(body: EarningsYieldResponse, now: number): Promise<EarningsYieldResponse> {
  const fxHistory = await fxHistoryFor(epsCurrencyOf(body), now);
  if (fxHistory.length === 0) return body;
  return { ...body, fxHistory };
}

function tagQuarters(rows: EpsQuarter[], source: string): EpsQuarter[] {
  return rows.map(row => ({ ...row, source: row.source ?? source }));
}

function tagPrints(rows: TtmPrint[], source: string): TtmPrint[] {
  return rows.map(row => ({ ...row, source: row.source ?? source }));
}

function periodsCover(rows: Array<{ periodEnd: string }>, start: string): boolean {
  return rows.some(row => row.periodEnd <= start);
}

function supplementPeriods(primary: RoicPeriod[], extra: RoicPeriod[]): { periods: RoicPeriod[]; added: number } {
  const have = new Set(primary.map(row => row.periodEnd));
  const added = extra.filter(row => row.periodEnd && !have.has(row.periodEnd));
  return {
    periods: [...primary, ...added].sort((a, b) => a.periodEnd.localeCompare(b.periodEnd) || a.asOf.localeCompare(b.asOf)),
    added: added.length,
  };
}

const ANNUAL_ROIC_NOT_DRAWN = "n/a — keine Quartals-ROIC für TTM oder 5J-Mittel. Jahresreihe wird nicht als Stufen gezeichnet";

function annualEpsFromIncomeRows(raw: unknown, currency: string | null, source: string): TtmPrint[] {
  const out: TtmPrint[] = [];
  for (const row of asRows(raw)) {
    const kind = String(row.period ?? "").toUpperCase();
    if (kind.startsWith("Q")) continue;
    const period = dateOf(row);
    const eps = finiteNumber(row.epsDiluted) ?? finiteNumber(row.epsdiluted) ?? finiteNumber(row.eps);
    const asOf = firstIso(row.filingDate, row.fillingDate, row.acceptedDate) ?? period;
    if (!asOf || eps == null) continue;
    const rowCcy = typeof row.reportedCurrency === "string" && row.reportedCurrency.trim() ? row.reportedCurrency.trim() : currency;
    out.push({ asOf, eps, currency: rowCcy, source });
  }
  return out;
}

async function loadGermanEarningsYield(symbol: string, deps: FundamentalDeps, now: number): Promise<EarningsYieldResponse> {
  const yahoo = await yahooSeries(symbol, deps);
  let quarters = tagQuarters(yahoo.epsQuarters ?? [], "Yahoo");
  let prints = tagPrints(yahoo.ttmPrints ?? [], "Yahoo");
  let annual = tagPrints(yahoo.annualEps ?? [], "Yahoo");
  const yahooHas = (yahoo.epsQuarters?.length ?? 0) + (yahoo.ttmPrints?.length ?? 0) + (yahoo.annualEps?.length ?? 0) > 0;
  const parts = [yahooHas
    ? (prints.length || annual.length ? `${YAHOO_TS_EPS_SOURCE}; trailingDilutedEPS oder Jahres-EPS, wenn das Quartalsfenster nicht steht` : YAHOO_TS_EPS_SOURCE)
    : "Yahoo ohne EPS"];
  let heldBack: string | null = null;
  if (deps.search && deps.profile) {
    const listing = await resolveGermanListing(symbol, deps.search, deps.profile, now);
    if (listing) {
      const symbols = listing.fmpSymbol === symbol ? [listing.fmpSymbol] : [symbol, listing.fmpSymbol];
      let addedQ = 0;
      let addedA = 0;
      for (const fetchSymbol of symbols) {
        const incomeQ = await runOptional(deps.incomeQuarterly, fetchSymbol, FUNDAMENTAL_QUARTER_LIMIT);
        const built = epsQuartersFromIncomeRows(incomeQ.raw);
        const fallbackCcy = fetchSymbol === listing.fmpSymbol ? listing.currency : null;
        const fmpQuarters = tagQuarters(built.quarters.flatMap(row => {
          const currency = row.currency ?? fallbackCcy;
          return currency ? [{ ...row, currency }] : [];
        }), listing.source);
        const mergedQ = supplementQuarters(quarters, fmpQuarters);
        quarters = mergedQ.quarters;
        addedQ += mergedQ.added;
        if (mergedQ.heldBack) heldBack = heldBack ?? mergedQ.heldBack;
        const incomeA = await captureCall(() => deps.income(fetchSymbol, FUNDAMENTAL_ANNUAL_LIMIT));
        const fmpAnnual = annualEpsFromIncomeRows(incomeA.raw, fallbackCcy, listing.source).filter(row => row.currency);
        const mergedA = supplementPrints(annual, fmpAnnual);
        annual = mergedA.prints;
        addedA += mergedA.added;
        if (mergedA.heldBack) heldBack = heldBack ?? mergedA.heldBack;
      }
      if (addedQ > 0 || addedA > 0) parts.push(`ergänzt um ${listing.source}`);
      else if (!quarters.length && !prints.length && !annual.length) parts.push(listing.source);
      else parts.push(`${listing.source} ohne zusätzliche Periode`);
    } else {
      parts.push("FMP-Auflösung ohne XETRA-Treffer");
    }
  }
  if (heldBack) parts.push(heldBack);
  const source = parts.filter((part): part is string => !!part).join("; ") || "Yahoo";
  const note = joinNotes(yahoo.epsNote, heldBack);
  const body = quarters.length || prints.length || annual.length
    ? yieldBody(symbol, quarters, source, note, prints, annual)
    : yieldBody(symbol, [], source, note ?? "n/a — weder Yahoo noch FMP mit EPS", prints, annual);
  const withFx = await attachFxHistory(body, now);
  if (withFx.quarters.length > 0 || withFx.ttmPrints.length > 0 || withFx.annualEps.length > 0) eyCache.set(symbol, { at: now, body: withFx });
  return withFx;
}

async function quarterlyRoicFromFmp(symbol: string, deps: FundamentalDeps): Promise<RoicPeriod[]> {
  const [metricsQ, ratiosQ, incomeQ] = await Promise.all([
    runOptional(deps.keyMetricsQuarterly, symbol, FUNDAMENTAL_QUARTER_LIMIT),
    runOptional(deps.ratiosQuarterly, symbol, FUNDAMENTAL_QUARTER_LIMIT),
    runOptional(deps.incomeQuarterly, symbol, FUNDAMENTAL_QUARTER_LIMIT),
  ]);
  const filings = filingMapFromIncome(incomeQ.raw);
  const metrics = pitRoicPeriods(metricsQ.raw, filings);
  const ratios = pitRoicPeriods(ratiosQ.raw, filings);
  return metrics.length > 0 ? metrics : ratios;
}

async function loadGermanRoic(symbol: string, deps: FundamentalDeps, now: number): Promise<RoicSeriesResponse> {
  const yahoo = await yahooSeries(symbol, deps);
  let periods = yahoo.roicQuarters ?? [];
  const parts = [periods.length ? YAHOO_QUARTER_ROIC_SOURCE : "Yahoo ohne Quartals-ROIC"];
  if (deps.search && deps.profile) {
    const listing = await resolveGermanListing(symbol, deps.search, deps.profile, now);
    if (listing) {
      const symbols = listing.fmpSymbol === symbol ? [listing.fmpSymbol] : [symbol, listing.fmpSymbol];
      let added = 0;
      for (const fetchSymbol of symbols) {
        const extra = await quarterlyRoicFromFmp(fetchSymbol, deps);
        const merged = supplementPeriods(periods, extra);
        periods = merged.periods;
        added += merged.added;
      }
      parts.push(added > 0 ? `ergänzt um ${listing.source}` : `${listing.source} ohne zusätzliches Quartal`);
    } else if (periods.length === 0) {
      parts.push("FMP-Auflösung ohne XETRA-Treffer");
    }
  }
  const rolled = rollingRoicSeries(periods);
  const source = parts.join("; ");
  const annualSource = yahoo.roic.source || "Yahoo";
  const annualPoints = (yahoo.roic.points ?? []).filter(point => point.value != null && Number.isFinite(point.value));
  const firstQuarter = rolled.points[0]?.date ?? "9999-99-99";
  const earlier = annualPoints.filter(point => point.date < firstQuarter).map(point => ({
    date: point.date,
    value: point.value,
    note: `Formel: ${ROIC_ANNUAL_FORMULA} · Quelle: ${annualSource}`,
  }));
  const quarterPoints = rolled.points.map(point => ({
    ...point,
    note: point.note ? `${point.note} · Quelle: ${source}` : `Quelle: ${source}`,
  }));
  const points = [...earlier, ...quarterPoints].sort((a, b) => a.date.localeCompare(b.date));
  if (points.length === 0) {
    return roicBody(symbol, [], source, joinNotes(yahoo.roic.note, ANNUAL_ROIC_NOT_DRAWN));
  }
  const formula = quarterPoints.length > 0 ? rolled.formula : ROIC_ANNUAL_FORMULA;
  const label = quarterPoints.length > 0 ? rolled.label : ROIC_ANNUAL_LABEL;
  const note = earlier.length > 0 && quarterPoints.length > 0
    ? "Vor dem ersten Quartals-TTM steht der Jahres-ROIC aus NOPAT/Invested Capital."
    : (quarterPoints.length > 0 ? rolled.note : null);
  const body = roicBody(symbol, points, earlier.length ? `${annualSource}; ${source}` : source, note, formula, label);
  roicCache.set(symbol, { at: now, body });
  return body;
}

export async function loadEarningsYield(symbol: string, deps: FundamentalDeps = defaultDeps, now = Date.now()): Promise<EarningsYieldResponse> {
  const hit = eyCache.get(symbol);
  if (hit && now - hit.at < FUNDAMENTAL_CACHE_MS) return hit.body;
  if (isGermanXetraTicker(symbol)) return loadGermanEarningsYield(symbol, deps, now);
  const german = await germanFmpSymbol(symbol, deps, now);
  if (german.miss) return german.miss;
  const fetchSymbol = german.fetchSymbol;
  try {
    const income = await runOptional(deps.incomeQuarterly, fetchSymbol, FUNDAMENTAL_QUARTER_LIMIT);
    const built = epsQuartersFromIncomeRows(income.raw);
    let quarters = tagQuarters(built.quarters, EARNINGS_YIELD_SOURCE);
    let prints: TtmPrint[] = [];
    let annual: TtmPrint[] = [];
    const parts = [quarters.length ? EARNINGS_YIELD_SOURCE : "FMP ohne Quartals-EPS"];
    let heldBack: string | null = null;
    const start = overlayHistoryStart(new Date(now));
    if (!periodsCover(quarters, start)) {
      const yahoo = await yahooSeries(symbol, deps);
      const mergedQ = supplementQuarters(quarters, tagQuarters(yahoo.epsQuarters ?? [], "Yahoo"));
      quarters = mergedQ.quarters;
      if (mergedQ.heldBack) heldBack = mergedQ.heldBack;
      const mergedP = supplementPrints(prints, tagPrints(yahoo.ttmPrints ?? [], "Yahoo"));
      prints = mergedP.prints;
      const mergedA = supplementPrints(annual, tagPrints(yahoo.annualEps ?? [], "Yahoo"));
      annual = mergedA.prints;
      if (mergedQ.added > 0 || mergedP.added > 0 || mergedA.added > 0) parts.push(`ergänzt um ${YAHOO_TS_EPS_SOURCE}`);
      else parts.push("Yahoo ohne zusätzliche Periode");
      if (mergedQ.heldBack) heldBack = heldBack ?? mergedQ.heldBack;
    }
    const source = parts.join("; ");
    const note = joinNotes(income.error ? errorNote(new Error(income.error)) : built.note, heldBack);
    const builtBody = quarters.length || prints.length || annual.length
      ? finishEy(yieldBody(symbol, quarters, source, note, prints, annual), german.listing)
      : finishEy(yieldBody(symbol, [], source, note ?? "n/a — weder FMP noch Yahoo mit EPS", prints, annual), german.listing);
    const body = await attachFxHistory(builtBody, now);
    if (body.quarters.length > 0 || body.ttmPrints.length > 0 || body.annualEps.length > 0) eyCache.set(symbol, { at: now, body });
    return body;
  } catch (err) {
    return yieldBody(symbol, [], EARNINGS_YIELD_SOURCE, errorNote(err));
  }
}

export async function loadRoicSeries(symbol: string, deps: FundamentalDeps = defaultDeps, now = Date.now()): Promise<RoicSeriesResponse> {
  const hit = roicCache.get(symbol);
  if (hit && now - hit.at < FUNDAMENTAL_CACHE_MS) return hit.body;
  if (isGermanXetraTicker(symbol)) return loadGermanRoic(symbol, deps, now);
  const german = await germanFmpSymbol(symbol, deps, now);
  if (german.miss) return roicBody(symbol, [], "FMP", german.miss.note);
  const fetchSymbol = german.fetchSymbol;
  const fmpSource = german.listing ? german.listing.source : "FMP key-metrics";
  try {
    let periods = await quarterlyRoicFromFmp(fetchSymbol, deps);
    const parts = [periods.length ? fmpSource : "FMP ohne Quartals-ROIC"];
    const start = overlayHistoryStart(new Date(now));
    if (!periodsCover(periods, start)) {
      const yahoo = await yahooSeries(symbol, deps);
      const merged = supplementPeriods(periods, yahoo.roicQuarters ?? []);
      periods = merged.periods;
      parts.push(merged.added > 0 ? `ergänzt um ${YAHOO_QUARTER_ROIC_SOURCE}` : "Yahoo ohne zusätzliches Quartal");
    }
    const rolled = rollingRoicSeries(periods);
    const source = parts.join("; ");
    if (rolled.points.length === 0) {
      return roicBody(symbol, [], source, ANNUAL_ROIC_NOT_DRAWN);
    }
    const points = rolled.points.map(point => ({
      ...point,
      note: point.note ? `${point.note} · Quelle: ${source}` : `Quelle: ${source}`,
    }));
    const body = roicBody(symbol, points, source, rolled.note, rolled.formula, rolled.label);
    roicCache.set(symbol, { at: now, body });
    return body;
  } catch (err) {
    return roicBody(symbol, [], fmpSource, errorNote(err));
  }
}

export function registerEarningsYieldRoicRoutes(app: Express, deps: FundamentalDeps = defaultDeps): void {
  app.get("/api/chart/earnings-yield/:symbol", async (req: Request, res: Response) => {
    const symbol = String(req.params.symbol ?? "").trim().toUpperCase();
    if (!isChartSymbol(symbol)) return res.status(400).json({ error: "ticker ungültig" });
    res.json(await loadEarningsYield(symbol, deps));
  });
  app.get("/api/chart/roic/:symbol", async (req: Request, res: Response) => {
    const symbol = String(req.params.symbol ?? "").trim().toUpperCase();
    if (!isChartSymbol(symbol)) return res.status(400).json({ error: "ticker ungültig" });
    res.json(await loadRoicSeries(symbol, deps));
  });
  registerPeerPriceRoute(app);
}
