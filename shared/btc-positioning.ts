/**
 * Crowding / Positionierung für das BTC-Pane. Nur Anzeige.
 * Kein Import in den GIS, kein GWS, keine 4/4-Ampel, kein Score.
 *
 * Jede Reihe: { asOf, source, values | null, gaps, naReason? }.
 * z, Q10 und Q90 sehen nur strikt frühere Werte. Bänder und Perzentil erst ab 250 Vorwerten.
 * OI und Long/Short kommen aus den Vision-Tagesdateien, Fenster archiveLookbackDays.
 * Das Label nennt die tatsächliche Anzahl, zum Beispiel „Basis 650 T“.
 * COT ist ein eigenes Wochenfeld, unbereinigt, und geht nicht in den Index.
 * gapRatio (Lücken / Punkte im Indexfenster) steht in der Antwort. Ab maxGapRatio bleiben Bänder leer.
 */

export const BTC_POSITIONING_PARAMS = {
  /** Bänder, Extrem und Perzentil erst ab so vielen strikt früheren Indexwerten. */
  minPriorForBands: 250,
  /** Index = Mittel, sobald mindestens so viele robuste z-Werte da sind. */
  minZForIndex: 2,
  /** Konsistenzfaktor der MAD für eine Normalverteilung. */
  madScale: 1.4826,
  /** Darunter ist der robuste z nicht definiert. Kein Ersatz durch 0. */
  minMad: 1e-12,
  /** So viele frühere Komponentenwerte braucht ein robuster z. */
  minPriorForZ: 250,
  /** OI-Impuls: Median der früheren Tage in diesem Fenster, ohne den Tag selbst. */
  oiMedianDays: 30,
  /** Weniger frühere OI-Tage: Impuls bleibt null. */
  oiMedianMin: 8,
  /** fapi-Livefenster. Die Archivroute nutzt es nicht als Perzentil-Basis. */
  binanceLiveBasisDays: 30,
  /**
   * Geschlossene UTC-Tage im Vision-Backfill.
   * Nach 250 z-Vorwerten bleiben damit mindestens 250 Index-Vorwerte für die Bänder.
   */
  archiveLookbackDays: 650,
  /** Ab dieser Lückenquote im Indexfenster bleiben Bänder und Extrem leer. */
  maxGapRatio: 0.2,
  /** Funding: Tagesmittel der 8h-Sätze × 3 × 365 = 1095. Ergebnis ist ein Bruch pro Jahr. */
  fundingPeriodsPerDay: 3,
  fundingDaysPerYear: 365,
  /** Ein Tag ohne Satz ist eine Lücke, kein 0. */
  fundingMinPrints: 1,
  qLow: 0.1,
  qHigh: 0.9,
  /** Extrem nur streng über Q90. Q10 färbt nicht. */
  extremeAbove: "q90" as const,
  /** Quantil: Hyndman-Fan Typ 7. */
  quantileType: 7 as const,
  /** CME-Bitcoin-Future, nur wenn contract_units fehlt. */
  btcPerContract: 5,
  cftcMarketCode: "133741",
  cotPublishHourEt: 15,
  cotPublishMinuteEt: 30,
  cotPublishedAtEt: "15:30 ET" as const,
  cotDisplayWeeks: 52,
  /** Ein fehlender Schluss innerhalb dieser Tage davor darf die Basis tragen. */
  basisMaxLookbackDays: 3,
  /** Am Verfallstag ist die Annualisierung nicht definiert. */
  minDaysToExpiry: 1,
  /** Offener UTC-Tag bleibt draußen (Stand T−1). */
  dropOpenUtcDay: true,
  /** Funding-Archiv, gleiche Tiefe wie OI und Long/Short, mindestens 365 Tage. */
  fundingLookbackDays: 650,
  /** Nach dem Backfill wartet ein Request höchstens auf so viele neue Tagesdateien. */
  incrementalAwaitDays: 3,
  fetchTimeoutMs: 20_000,
  fetchConcurrency: 4,
  /** Komponenten des Index. Top-Trader und COT sind nicht dabei. */
  indexComponents: ["oiImpulse", "fundingAnn", "lsAccounts"] as const,
} as const;

/** Vision-Fenster für OI und Long/Short. */
export function metricsLookbackDays(params = BTC_POSITIONING_PARAMS): number {
  return params.archiveLookbackDays;
}

/** 3 × 365. Tagesmittel der Funding-Sätze mal diesen Faktor. */
export function fundingAnnualFactor(params = BTC_POSITIONING_PARAMS): number {
  return params.fundingPeriodsPerDay * params.fundingDaysPerYear;
}

export function basisLabelFor(days: number): string {
  return `Basis ${days} T`;
}

export const BTC_POSITIONING_BACKFILL_REASON = "Backfill läuft. Die Vision-Historie wird einmal geladen. Dieser Request wartet nicht und blockiert /api/analyze-btc nicht.";

export const BTC_POSITIONING_CACHE_MS = {
  perp: 15 * 60 * 1000,
  funding: 60 * 60 * 1000,
  cot: 6 * 60 * 60 * 1000,
  basis: 15 * 60 * 1000,
} as const;

export const BTC_POSITIONING_SOURCES = {
  visionMetrics: "data.binance.vision futures/um/daily/metrics/BTCUSDT",
  visionFunding: "data.binance.vision futures/um fundingRate/BTCUSDT",
  fapiOi: "fapi.binance.com/futures/data/openInterestHist BTCUSDT 1d",
  fapiLs: "fapi.binance.com/futures/data/globalLongShortAccountRatio BTCUSDT 1d",
  fapiTop: "fapi.binance.com/futures/data/topLongShortPositionRatio BTCUSDT 1d",
  fapiFunding: "fapi.binance.com/fapi/v1/fundingRate BTCUSDT",
  cftc: "CFTC Socrata gpe5-46if Code 133741 BITCOIN-CME",
  basis: "Yahoo BTC=F gegen BTC-USD, Proxy",
} as const;

const DAY_MS = 86_400_000;
const ISO = /^\d{4}-\d{2}-\d{2}$/;

export interface PositioningPoint {
  date: string;
  value: number | null;
}

export interface PositioningSeries {
  asOf: string | null;
  source: string;
  values: PositioningPoint[] | null;
  gaps: string[];
  naReason?: string;
  basisLabel: string | null;
  basisDays: number | null;
  percentilePct: number | null;
  percentileReason: string | null;
}

export interface CrowdingIndexPoint {
  date: string;
  value: number | null;
  q10: number | null;
  q90: number | null;
  percentilePct: number | null;
  zCount: number;
  extreme: boolean | null;
}

export interface CrowdingIndexSeries {
  asOf: string | null;
  source: string;
  values: CrowdingIndexPoint[] | null;
  gaps: string[];
  naReason?: string;
  priorCount: number;
  bands: boolean;
  bandsReason: string | null;
  /** Lücken geteilt durch Punkte im Indexfenster. Null, wenn kein Fenster da ist. */
  gapRatio: number | null;
  components: readonly ["oiImpulse", "fundingAnn", "lsAccounts"];
}

export interface CotWeek {
  date: string;
  value: number | null;
  publishedDate: string;
  publishedAtEt: "15:30 ET";
  levLong: number;
  levShort: number;
  levNetShort: number;
  assetMgrLong: number;
  assetMgrShort: number;
  openInterest: number;
  btcPerContract: number | null;
  cmeBasisAnn: number | null;
  cmeBasisAsOf: string | null;
}

/** Keine Formel für „bereinigt um die CME-Basis“. Der Wert ist das rohe Δ. */
export const COT_ADJUSTMENT = "unbereinigt" as const;

export type CotStatus = "ready" | "pending" | "na" | "error";

export interface CotField {
  status: CotStatus;
  asOf: string | null;
  source: string;
  values: CotWeek[] | null;
  gaps: string[];
  naReason?: string;
  pendingReason: string | null;
  expectedReportDate: string | null;
  expectedPublishedDate: string | null;
  expectedPublishedAtEt: "15:30 ET" | null;
  lastReportDate: string | null;
  overdue: boolean;
  btcPerContract: number | null;
  adjustment: typeof COT_ADJUSTMENT;
}

export type PositioningLoadStatus = "ready" | "backfilling" | "error";

export interface BtcPositioningBackfill {
  durationMs: number | null;
  bytes: number | null;
  files: number | null;
}

export interface BtcPositioningMeta {
  renderRegion: string | null;
  renderRegionSource: "env" | "render.yaml" | "fehlt";
  binanceTransport: "fapi" | "vision";
  binanceReason: string;
  fapiHttp: number | null;
  backfill: BtcPositioningBackfill;
  /** Antworten 5xx oder 451. Keine stillen Lücken. */
  fetchErrorCount: number;
}

export interface BtcPositioningResponse {
  status: PositioningLoadStatus;
  asOf: string | null;
  fetchedAt: string;
  inScore: false;
  series: {
    oiBtc: PositioningSeries;
    oiUsd: PositioningSeries;
    oiImpulse: PositioningSeries;
    fundingAnn: PositioningSeries;
    lsAccounts: PositioningSeries;
    lsTop: PositioningSeries;
    cmeBasisAnn: PositioningSeries;
  };
  index: CrowdingIndexSeries;
  cot: CotField;
  meta: BtcPositioningMeta;
}

export interface DatedNumber {
  date: string;
  value: number;
}

export function addDays(iso: string, days: number): string {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

export function utcToday(now: Date): string {
  return now.toISOString().slice(0, 10);
}

export function daysBetweenUtc(earlier: string, later: string): number {
  return Math.round((Date.parse(`${later}T00:00:00Z`) - Date.parse(`${earlier}T00:00:00Z`)) / DAY_MS);
}

export function weekdayUtc(iso: string): number {
  return new Date(`${iso}T00:00:00Z`).getUTCDay();
}

function finite(value: number): number | null {
  return Number.isFinite(value) ? value : null;
}

export function parseFinite(raw: unknown): number | null {
  if (typeof raw === "number") return finite(raw);
  if (typeof raw !== "string" || raw.trim() === "") return null;
  return finite(Number(raw));
}

export function medianSorted(sorted: readonly number[]): number | null {
  const n = sorted.length;
  if (n === 0) return null;
  const mid = Math.floor(n / 2);
  if (n % 2 === 1) return sorted[mid] ?? null;
  const left = sorted[mid - 1];
  const right = sorted[mid];
  if (left == null || right == null) return null;
  return (left + right) / 2;
}

/** Hyndman-Fan Typ 7. `sorted` muss aufsteigend sein. */
export function quantileSorted(sorted: readonly number[], p: number): number | null {
  const n = sorted.length;
  if (n === 0 || p < 0 || p > 1) return null;
  if (n === 1) return sorted[0] ?? null;
  const h = 1 + (n - 1) * p;
  const lo = Math.floor(h);
  const hi = Math.ceil(h);
  const a = sorted[lo - 1];
  const b = sorted[hi - 1];
  if (a == null || b == null) return null;
  return a + (h - lo) * (b - a);
}

export function priorQuantile(priors: readonly number[], p: number): number | null {
  if (priors.length === 0) return null;
  return quantileSorted([...priors].sort((a, b) => a - b), p);
}

export function mad(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const center = medianSorted([...values].sort((a, b) => a - b));
  if (center == null) return null;
  const dev = values.map(value => Math.abs(value - center));
  return medianSorted(dev.sort((a, b) => a - b));
}

/** Robuster z aus den übergebenen Vorwerten. Der aktuelle Wert darf nicht in `priors` stehen. */
export function robustZ(value: number, priors: readonly number[], params = BTC_POSITIONING_PARAMS): number | null {
  if (!Number.isFinite(value) || priors.length < params.minPriorForZ) return null;
  const center = medianSorted([...priors].sort((a, b) => a - b));
  const scale = mad(priors);
  if (center == null || scale == null || scale < params.minMad) return null;
  const z = (value - center) / (params.madScale * scale);
  return Number.isFinite(z) ? z : null;
}

export function parseCsv(text: string): Record<string, string>[] {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/).filter(line => line.trim().length > 0);
  if (lines.length < 2) return [];
  const header = lines[0]!.split(",").map(cell => cell.trim());
  const rows: Record<string, string>[] = [];
  for (let i = 1; i < lines.length; i++) {
    const cells = lines[i]!.split(",");
    if (cells.length < header.length) continue;
    const row: Record<string, string> = {};
    header.forEach((key, index) => {
      row[key] = cells[index]?.trim() ?? "";
    });
    rows.push(row);
  }
  return rows;
}

export function utcDateFromBinanceTime(raw: string): string | null {
  if (/^\d{4}-\d{2}-\d{2}/.test(raw)) return raw.slice(0, 10);
  const ms = Number(raw);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString().slice(0, 10);
}

export interface MetricSnapshot {
  time: string;
  oiBtc: number | null;
  oiUsd: number | null;
  lsAccounts: number | null;
  lsTop: number | null;
}

export function parseMetricSnapshots(text: string): MetricSnapshot[] {
  return parseCsv(text).map(row => {
    const time = row.create_time ?? "";
    return {
      time,
      oiBtc: parseFinite(row.sum_open_interest),
      oiUsd: parseFinite(row.sum_open_interest_value),
      lsAccounts: parseFinite(row.count_long_short_ratio),
      lsTop: parseFinite(row.sum_toptrader_long_short_ratio),
    };
  }).filter(row => utcDateFromBinanceTime(row.time) != null);
}

export interface FundingPrint {
  timeMs: number;
  rate: number;
}

export function parseFundingCsv(text: string): FundingPrint[] {
  const out: FundingPrint[] = [];
  for (const row of parseCsv(text)) {
    const timeMs = Number(row.calc_time);
    const rate = parseFinite(row.last_funding_rate);
    if (!Number.isFinite(timeMs) || rate == null) continue;
    out.push({ timeMs, rate });
  }
  return out;
}

export function parseFapiOi(json: unknown): { oiBtc: DatedNumber[]; oiUsd: DatedNumber[] } {
  if (!Array.isArray(json)) return { oiBtc: [], oiUsd: [] };
  const oiBtc: DatedNumber[] = [];
  const oiUsd: DatedNumber[] = [];
  const ranked = [...json].sort((a, b) => Number(a?.timestamp ?? 0) - Number(b?.timestamp ?? 0));
  for (const row of ranked) {
    const date = utcDateFromBinanceTime(String(row?.timestamp ?? ""));
    const btc = parseFinite(row?.sumOpenInterest);
    const usd = parseFinite(row?.sumOpenInterestValue);
    if (!date) continue;
    if (btc != null) pushLast(oiBtc, date, btc);
    if (usd != null) pushLast(oiUsd, date, usd);
  }
  return { oiBtc, oiUsd };
}

export function parseFapiRatio(json: unknown): DatedNumber[] {
  if (!Array.isArray(json)) return [];
  const out: DatedNumber[] = [];
  const ranked = [...json].sort((a, b) => Number(a?.timestamp ?? 0) - Number(b?.timestamp ?? 0));
  for (const row of ranked) {
    const date = utcDateFromBinanceTime(String(row?.timestamp ?? ""));
    const value = parseFinite(row?.longShortRatio);
    if (!date || value == null) continue;
    pushLast(out, date, value);
  }
  return out;
}

export function parseFapiFunding(json: unknown): FundingPrint[] {
  if (!Array.isArray(json)) return [];
  const out: FundingPrint[] = [];
  for (const row of json) {
    const timeMs = Number(row?.fundingTime);
    const rate = parseFinite(row?.fundingRate);
    if (!Number.isFinite(timeMs) || rate == null) continue;
    out.push({ timeMs, rate });
  }
  return out;
}

function pushLast(points: DatedNumber[], date: string, value: number): void {
  const last = points[points.length - 1];
  if (last && last.date === date) last.value = value;
  else points.push({ date, value });
}

export function dailyLevelsFromSnapshots(rows: readonly MetricSnapshot[]): {
  oiBtc: DatedNumber[];
  oiUsd: DatedNumber[];
  lsAccounts: DatedNumber[];
  lsTop: DatedNumber[];
} {
  const grouped = new Map<string, MetricSnapshot[]>();
  for (const row of rows) {
    const date = utcDateFromBinanceTime(row.time);
    if (!date) continue;
    const list = grouped.get(date) ?? [];
    list.push(row);
    grouped.set(date, list);
  }
  const oiBtc: DatedNumber[] = [];
  const oiUsd: DatedNumber[] = [];
  const lsAccounts: DatedNumber[] = [];
  const lsTop: DatedNumber[] = [];
  for (const date of Array.from(grouped.keys()).sort()) {
    const list = (grouped.get(date) ?? []).slice().sort((a, b) => a.time.localeCompare(b.time));
    const lastOi = [...list].reverse().find(row => row.oiBtc != null);
    const lastUsd = [...list].reverse().find(row => row.oiUsd != null);
    if (lastOi?.oiBtc != null) oiBtc.push({ date, value: lastOi.oiBtc });
    if (lastUsd?.oiUsd != null) oiUsd.push({ date, value: lastUsd.oiUsd });
    const accounts = mean(list.map(row => row.lsAccounts));
    const top = mean(list.map(row => row.lsTop));
    if (accounts != null) lsAccounts.push({ date, value: accounts });
    if (top != null) lsTop.push({ date, value: top });
  }
  return { oiBtc, oiUsd, lsAccounts, lsTop };
}

function mean(values: readonly (number | null)[]): number | null {
  const finiteValues = values.filter((value): value is number => value != null && Number.isFinite(value));
  if (finiteValues.length === 0) return null;
  return finiteValues.reduce((sum, value) => sum + value, 0) / finiteValues.length;
}

/** Tagesmittel der 8h-Sätze, mal 3 mal 365. Bruch pro Jahr, nicht Prozent. */
export function fundingAnnualized(prints: readonly FundingPrint[], params = BTC_POSITIONING_PARAMS): DatedNumber[] {
  const grouped = new Map<string, number[]>();
  for (const print of prints) {
    if (!Number.isFinite(print.timeMs) || !Number.isFinite(print.rate)) continue;
    const date = new Date(print.timeMs).toISOString().slice(0, 10);
    const list = grouped.get(date) ?? [];
    list.push(print.rate);
    grouped.set(date, list);
  }
  const out: DatedNumber[] = [];
  for (const date of Array.from(grouped.keys()).sort()) {
    const rates = grouped.get(date) ?? [];
    if (rates.length < params.fundingMinPrints) continue;
    const daily = rates.reduce((sum, rate) => sum + rate, 0) / rates.length;
    const value = daily * fundingAnnualFactor(params);
    if (Number.isFinite(value)) out.push({ date, value });
  }
  return out;
}

export function oiImpulse(levels: readonly DatedNumber[], params = BTC_POSITIONING_PARAMS): DatedNumber[] {
  const sorted = [...levels].sort((a, b) => a.date.localeCompare(b.date));
  const out: DatedNumber[] = [];
  for (const point of sorted) {
    const from = addDays(point.date, -params.oiMedianDays);
    const priors = sorted.filter(row => row.date >= from && row.date < point.date).map(row => row.value);
    if (priors.length < params.oiMedianMin) continue;
    const center = medianSorted([...priors].sort((a, b) => a - b));
    if (center == null || center === 0) continue;
    const value = point.value / center - 1;
    if (Number.isFinite(value)) out.push({ date: point.date, value });
  }
  return out;
}

export function buildCrowdingIndex(
  components: readonly { points: readonly DatedNumber[] }[],
  params = BTC_POSITIONING_PARAMS,
): CrowdingIndexPoint[] {
  const maps = components.map(component => new Map(component.points.map(point => [point.date, point.value])));
  const dates = Array.from(new Set(components.flatMap(component => component.points.map(point => point.date)))).sort();
  const priorByComponent: number[][] = components.map(() => []);
  const indexPriors: number[] = [];
  const history: CrowdingIndexPoint[] = [];
  for (const date of dates) {
    const zs: number[] = [];
    components.forEach((_, index) => {
      const value = maps[index]?.get(date);
      if (value == null || !Number.isFinite(value)) return;
      const z = robustZ(value, priorByComponent[index] ?? [], params);
      if (z != null) zs.push(z);
      priorByComponent[index]?.push(value);
    });
    const indexValue = zs.length >= params.minZForIndex
      ? zs.reduce((sum, z) => sum + z, 0) / zs.length
      : null;
    let q10: number | null = null;
    let q90: number | null = null;
    let percentilePct: number | null = null;
    let extreme: boolean | null = null;
    if (indexValue != null && indexPriors.length >= params.minPriorForBands) {
      q10 = priorQuantile(indexPriors, params.qLow);
      q90 = priorQuantile(indexPriors, params.qHigh);
      percentilePct = (indexPriors.filter(prior => prior <= indexValue).length / indexPriors.length) * 100;
      extreme = q90 != null ? indexValue > q90 : null;
    }
    history.push({
      date,
      value: indexValue != null && Number.isFinite(indexValue) ? indexValue : null,
      q10,
      q90,
      percentilePct,
      zCount: zs.length,
      extreme,
    });
    if (indexValue != null && Number.isFinite(indexValue)) indexPriors.push(indexValue);
  }
  const first = history.findIndex(point => point.value != null);
  if (first < 0) return [];
  let last = first;
  for (let i = history.length - 1; i >= 0; i--) {
    if (history[i]?.value != null) {
      last = i;
      break;
    }
  }
  return history.slice(first, last + 1);
}

export function closedUtcDays(now: Date, count: number): string[] {
  const today = utcToday(now);
  const out: string[] = [];
  for (let offset = count; offset >= 1; offset--) out.push(addDays(today, -offset));
  return out;
}

export function dropOpenDay<T extends { date: string }>(points: readonly T[], now: Date, params = BTC_POSITIONING_PARAMS): T[] {
  if (!params.dropOpenUtcDay) return [...points];
  const today = utcToday(now);
  return points.filter(point => point.date < today);
}

export interface SeriesInput {
  points: readonly DatedNumber[];
  gaps: readonly string[];
  source: string;
  error: string | null;
  basisDays?: number | null;
  /** Tage mit HTTP 5xx oder 451. Zählen nicht als Lücke. */
  errorDates?: readonly string[];
}

export function toPositioningSeries(input: SeriesInput, params = BTC_POSITIONING_PARAMS): PositioningSeries {
  const points = [...input.points].filter(point => Number.isFinite(point.value)).sort((a, b) => a.date.localeCompare(b.date));
  const errorDates = new Set(input.errorDates ?? []);
  const gaps = uniqueSorted([...input.gaps.filter(date => ISO.test(date)), ...interiorGaps(points)].filter(date => !errorDates.has(date)));
  const basisDays = input.basisDays ?? (points.length > 0 ? points.length : null);
  if (input.error || points.length === 0) {
    return {
      asOf: null,
      source: input.source,
      values: null,
      gaps,
      naReason: input.error ?? "leere Antwort",
      basisLabel: null,
      basisDays: null,
      percentilePct: null,
      percentileReason: null,
    };
  }
  const values = withGapPoints(points, gaps);
  const days = basisDays ?? points.length;
  const priors = points.slice(0, -1).map(point => point.value);
  const today = points[points.length - 1]!.value;
  let percentilePct: number | null = null;
  let percentileReason: string | null = null;
  if (priors.length < params.minPriorForBands) {
    percentileReason = `kein Perzentil vor ${params.minPriorForBands} Vorwerten`;
  } else {
    percentilePct = (priors.filter(prior => prior <= today).length / priors.length) * 100;
  }
  return {
    asOf: points[points.length - 1]!.date,
    source: input.source,
    values,
    gaps,
    basisLabel: basisLabelFor(days),
    basisDays: days,
    percentilePct,
    percentileReason,
  };
}

function interiorGaps(points: readonly DatedNumber[]): string[] {
  if (points.length < 2) return [];
  const present = new Set(points.map(point => point.date));
  const out: string[] = [];
  let date = points[0]!.date;
  const last = points[points.length - 1]!.date;
  while (date <= last) {
    if (!present.has(date)) out.push(date);
    date = addDays(date, 1);
  }
  return out;
}

function withGapPoints(points: readonly DatedNumber[], gaps: readonly string[]): PositioningPoint[] {
  if (points.length === 0) return [];
  const first = points[0]!.date;
  const last = points[points.length - 1]!.date;
  const byDate = new Map(points.map(point => [point.date, point.value]));
  for (const gap of gaps) {
    if (gap >= first && gap <= last) byDate.set(gap, Number.NaN);
  }
  return Array.from(byDate.keys()).sort().map(date => {
    const value = byDate.get(date);
    return { date, value: value != null && Number.isFinite(value) ? value : null };
  });
}

function uniqueSorted(values: readonly string[]): string[] {
  return Array.from(new Set(values)).sort();
}

export function bandsReason(priorCount: number, hasIndex: boolean, params = BTC_POSITIONING_PARAMS): string | null {
  if (!hasIndex) return "kein Indexwert: weniger als 2 robuste z-Werte";
  if (priorCount < params.minPriorForBands) {
    return `Index vorhanden (n = ${priorCount}). Perzentil, Q10/Q90 und Extrem-Färbung erscheinen erst ab ${params.minPriorForBands} Vorwerten, vorher kein Wert.`;
  }
  return null;
}

export function indexSeries(
  components: { oiImpulse: readonly DatedNumber[]; fundingAnn: readonly DatedNumber[]; lsAccounts: readonly DatedNumber[] },
  source: string,
  params = BTC_POSITIONING_PARAMS,
): CrowdingIndexSeries {
  const points = buildCrowdingIndex([
    { points: components.oiImpulse },
    { points: components.fundingAnn },
    { points: components.lsAccounts },
  ], params);
  if (points.length === 0) {
    return {
      asOf: null,
      source,
      values: null,
      gaps: [],
      naReason: "kein Indexwert: weniger als 2 robuste z-Werte",
      priorCount: 0,
      bands: false,
      bandsReason: "kein Indexwert: weniger als 2 robuste z-Werte",
      gapRatio: null,
      components: params.indexComponents,
    };
  }
  const filled = withEmptyComponentDays(points);
  const lastFinite = [...filled.points].reverse().find(point => point.value != null) ?? null;
  const priorsBeforeLast = lastFinite
    ? filled.points.filter(point => point.date < lastFinite.date && point.value != null).length
    : 0;
  const gapRatio = filled.points.length === 0 ? 0 : filled.gaps.length / filled.points.length;
  const suspended = gapRatio >= params.maxGapRatio;
  const values = suspended ? filled.points.map(point => ({ ...point, q10: null, q90: null, percentilePct: null, extreme: null })) : filled.points;
  const reason = suspended
    ? `Lückenquote ${(gapRatio * 100).toFixed(1)} % im Fenster. Bänder und Extrem bleiben leer ab ${params.maxGapRatio * 100} %.`
    : bandsReason(priorsBeforeLast, true, params);
  const last = [...values].reverse().find(point => point.value != null) ?? null;
  return {
    asOf: last?.date ?? null,
    source,
    values,
    gaps: filled.gaps,
    priorCount: priorsBeforeLast,
    bands: !suspended && last?.q10 != null && last?.q90 != null,
    bandsReason: reason,
    gapRatio,
    components: params.indexComponents,
  };
}

function withEmptyComponentDays(points: readonly CrowdingIndexPoint[]): { points: CrowdingIndexPoint[]; gaps: string[] } {
  const first = points[0]?.date;
  const last = points[points.length - 1]?.date;
  if (!first || !last) return { points: [...points], gaps: [] };
  const byDate = new Map(points.map(point => [point.date, point]));
  const filled: CrowdingIndexPoint[] = [];
  const gaps: string[] = [];
  for (let date = first; date <= last; date = addDays(date, 1)) {
    const existing = byDate.get(date);
    if (!existing) {
      gaps.push(date);
      filled.push({ date, value: null, q10: null, q90: null, percentilePct: null, zCount: 0, extreme: null });
      continue;
    }
    filled.push(existing);
    if (existing.value == null) gaps.push(date);
  }
  return { points: filled, gaps };
}

const WEEKDAY_DE = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"] as const;

export function weekdayDe(iso: string): string {
  return WEEKDAY_DE[weekdayUtc(iso)] ?? "";
}

export function formatDe(iso: string): string {
  const [year, month, day] = iso.split("-");
  return `${day}.${month}.${year}`;
}

function iso(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function nthWeekday(year: number, month: number, weekday: number, n: number): string {
  const first = new Date(Date.UTC(year, month - 1, 1));
  const delta = (weekday - first.getUTCDay() + 7) % 7;
  return iso(year, month, 1 + delta + (n - 1) * 7);
}

function lastWeekday(year: number, month: number, weekday: number): string {
  const last = new Date(Date.UTC(year, month, 0));
  const back = (last.getUTCDay() - weekday + 7) % 7;
  return iso(year, month, last.getUTCDate() - back);
}

/** Anonymer gregorianischer Computus. Oster-Sonntag. */
export function easterSunday(year: number): string {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return iso(year, month, day);
}

function observe(date: string): string {
  const weekday = weekdayUtc(date);
  if (weekday === 6) return addDays(date, -1);
  if (weekday === 0) return addDays(date, 1);
  return date;
}

/** Bundesfeiertage, beobachtet, plus Karfreitag und der Freitag nach Thanksgiving. */
export function cftcClosedDates(year: number): Set<string> {
  const closed = new Set<string>();
  const fixed = [
    iso(year, 1, 1),
    iso(year, 6, 19),
    iso(year, 7, 4),
    iso(year, 11, 11),
    iso(year, 12, 25),
  ];
  for (const date of fixed) {
    closed.add(date);
    closed.add(observe(date));
  }
  closed.add(nthWeekday(year, 1, 1, 3));
  closed.add(nthWeekday(year, 2, 1, 3));
  closed.add(lastWeekday(year, 5, 1));
  closed.add(nthWeekday(year, 9, 1, 1));
  closed.add(nthWeekday(year, 10, 1, 2));
  const thanksgiving = nthWeekday(year, 11, 4, 4);
  closed.add(thanksgiving);
  closed.add(addDays(thanksgiving, 1));
  closed.add(addDays(easterSunday(year), -2));
  return closed;
}

export function cftcClosedAround(year: number): Set<string> {
  const closed = new Set<string>();
  for (const candidate of [year - 1, year, year + 1]) {
    for (const date of Array.from(cftcClosedDates(candidate))) closed.add(date);
  }
  return closed;
}

export function nextOpenDay(isoDate: string, closed: ReadonlySet<string>): string {
  let date = isoDate;
  while (weekdayUtc(date) === 0 || weekdayUtc(date) === 6 || closed.has(date)) date = addDays(date, 1);
  return date;
}

/** Freitag der Berichtswoche, sonst der nächste CFTC-Öffnungstag. */
export function cotPublicationDate(reportDate: string): string {
  const friday = addDays(reportDate, (5 - weekdayUtc(reportDate) + 7) % 7);
  const year = Number(friday.slice(0, 4));
  return nextOpenDay(friday, cftcClosedAround(year));
}

export function latestTuesdayOnOrBefore(isoDate: string): string {
  return addDays(isoDate, -((weekdayUtc(isoDate) - 2 + 7) % 7));
}

export function lastFriday(year: number, month: number): string {
  return lastWeekday(year, month, 5);
}

/** Letzter Freitag des Kontraktmonats, der am oder nach dem Kurstag liegt. */
export function cmeBtcExpiry(quoteDate: string): string {
  let year = Number(quoteDate.slice(0, 4));
  let month = Number(quoteDate.slice(5, 7));
  for (let step = 0; step < 4; step++) {
    const expiry = lastFriday(year, month);
    if (expiry >= quoteDate) return expiry;
    month += 1;
    if (month === 13) {
      month = 1;
      year += 1;
    }
  }
  return lastFriday(year, month);
}

/** (Future/Spot − 1) × 365 / Tage. Bruch pro Jahr. Unter einem Tag: null. */
export function annualizedBasis(futures: number, spot: number, daysToExpiry: number, params = BTC_POSITIONING_PARAMS): number | null {
  if (!Number.isFinite(futures) || !Number.isFinite(spot) || spot === 0) return null;
  if (!Number.isFinite(daysToExpiry) || daysToExpiry < params.minDaysToExpiry) return null;
  const value = (futures / spot - 1) * (params.fundingDaysPerYear / daysToExpiry);
  return Number.isFinite(value) ? value : null;
}

export function basisOnDates(
  futures: readonly DatedNumber[],
  spot: readonly DatedNumber[],
  params = BTC_POSITIONING_PARAMS,
): { points: DatedNumber[]; gaps: string[] } {
  const spotByDate = new Map(spot.map(point => [point.date, point.value]));
  const points: DatedNumber[] = [];
  const gaps: string[] = [];
  for (const bar of [...futures].sort((a, b) => a.date.localeCompare(b.date))) {
    let spotValue: number | null = null;
    let spotDate: string | null = null;
    for (let back = 0; back <= params.basisMaxLookbackDays; back++) {
      const date = addDays(bar.date, -back);
      const value = spotByDate.get(date);
      if (value != null && Number.isFinite(value)) {
        spotValue = value;
        spotDate = date;
        break;
      }
    }
    if (spotValue == null || spotDate == null) {
      gaps.push(bar.date);
      continue;
    }
    const expiry = cmeBtcExpiry(bar.date);
    const value = annualizedBasis(bar.value, spotValue, daysBetweenUtc(bar.date, expiry), params);
    if (value == null) gaps.push(bar.date);
    else points.push({ date: bar.date, value });
  }
  return { points, gaps };
}

export interface CftcRow {
  reportDate: string;
  levLong: number;
  levShort: number;
  assetMgrLong: number;
  assetMgrShort: number;
  openInterest: number;
  contractUnits: string | null;
}

export function parseCftcRows(json: unknown, marketCode = BTC_POSITIONING_PARAMS.cftcMarketCode): CftcRow[] {
  if (!Array.isArray(json)) return [];
  const out: CftcRow[] = [];
  for (const row of json) {
    const code = String(row?.cftc_contract_market_code ?? "");
    if (code !== marketCode) continue;
    const reportDate = String(row?.report_date_as_yyyy_mm_dd ?? "").slice(0, 10);
    const levLong = parseFinite(row?.lev_money_positions_long);
    const levShort = parseFinite(row?.lev_money_positions_short);
    const assetMgrLong = parseFinite(row?.asset_mgr_positions_long);
    const assetMgrShort = parseFinite(row?.asset_mgr_positions_short);
    const openInterest = parseFinite(row?.open_interest_all);
    if (!ISO.test(reportDate) || levLong == null || levShort == null || assetMgrLong == null || assetMgrShort == null || openInterest == null) {
      continue;
    }
    out.push({
      reportDate,
      levLong,
      levShort,
      assetMgrLong,
      assetMgrShort,
      openInterest,
      contractUnits: typeof row?.contract_units === "string" ? row.contract_units : null,
    });
  }
  return out.sort((a, b) => a.reportDate.localeCompare(b.reportDate));
}

export function btcPerContractFromUnits(contractUnits: string | null, fallback: number): { value: number | null; fromSource: boolean; reason: string | null } {
  if (contractUnits == null || contractUnits.trim() === "") {
    return { value: fallback, fromSource: false, reason: null };
  }
  const match = contractUnits.match(/(\d+(?:\.\d+)?)/);
  const value = match ? Number(match[1]) : Number.NaN;
  if (!Number.isFinite(value) || value <= 0) {
    return { value: null, fromSource: false, reason: `contract_units nicht lesbar: ${contractUnits}` };
  }
  return { value, fromSource: true, reason: null };
}

export function buildCotField(
  rows: readonly CftcRow[] | null,
  error: string | null,
  basisByDate: ReadonlyMap<string, number>,
  now: Date,
  params = BTC_POSITIONING_PARAMS,
): CotField {
  const source = BTC_POSITIONING_SOURCES.cftc;
  if (error || rows == null) {
    return emptyCot("error", error ?? "CFTC nicht erreichbar", source);
  }
  if (rows.length === 0) {
    return emptyCot("na", "CFTC lieferte keine Zeile für Code 133741", source);
  }
  const contract = btcPerContractFromUnits(rows[rows.length - 1]?.contractUnits ?? null, params.btcPerContract);
  const today = utcToday(now);
  const visible = rows.filter(row => row.reportDate <= today);
  if (visible.length === 0) return emptyCot("na", "CFTC lieferte keine Zeile bis zum Stichtag", source);
  const weeks: CotWeek[] = [];
  const brokenWeeks: string[] = [];
  for (let i = 0; i < visible.length; i++) {
    const row = visible[i]!;
    const previous = i > 0 ? visible[i - 1] : null;
    const net = row.levShort - row.levLong;
    const prevNet = previous ? previous.levShort - previous.levLong : null;
    const weekApart = previous != null && daysBetweenUtc(previous.reportDate, row.reportDate) === 7;
    const basis = lookupBasis(row.reportDate, basisByDate, params.basisMaxLookbackDays);
    if (previous && !weekApart) brokenWeeks.push(row.reportDate);
    weeks.push({
      date: row.reportDate,
      value: weekApart && prevNet != null ? net - prevNet : null,
      publishedDate: cotPublicationDate(row.reportDate),
      publishedAtEt: params.cotPublishedAtEt,
      levLong: row.levLong,
      levShort: row.levShort,
      levNetShort: net,
      assetMgrLong: row.assetMgrLong,
      assetMgrShort: row.assetMgrShort,
      openInterest: row.openInterest,
      btcPerContract: contract.value,
      cmeBasisAnn: basis?.value ?? null,
      cmeBasisAsOf: basis?.date ?? null,
    });
  }
  const shown = weeks.slice(-params.cotDisplayWeeks);
  const first = shown[0]?.date ?? visible[0]!.reportDate;
  const last = shown[shown.length - 1]!.date;
  const present = new Set(shown.map(week => week.date));
  const gaps = uniqueSorted([...tuesdaysFrom(first, last).filter(date => !present.has(date)), ...brokenWeeks]);
  const openTuesday = latestTuesdayOnOrBefore(today);
  const pending = !present.has(openTuesday) && openTuesday > last;
  const expectedPublished = pending ? cotPublicationDate(openTuesday) : null;
  const publishInstant = expectedPublished
    ? zonedToUtc(expectedPublished, params.cotPublishHourEt, params.cotPublishMinuteEt, "America/New_York")
    : null;
  const overdue = publishInstant != null && now.getTime() >= publishInstant;
  const pendingReason = pending && expectedPublished
    ? `noch nicht veröffentlicht. Stichtag ${weekdayDe(openTuesday)} ${formatDe(openTuesday)}, erwartet ${weekdayDe(expectedPublished)} ${formatDe(expectedPublished)}, ${params.cotPublishedAtEt}.`
    : null;
  return {
    status: pending ? "pending" : "ready",
    asOf: last,
    source,
    values: shown,
    gaps,
    pendingReason,
    expectedReportDate: pending ? openTuesday : null,
    expectedPublishedDate: expectedPublished,
    expectedPublishedAtEt: pending ? params.cotPublishedAtEt : null,
    lastReportDate: last,
    overdue,
    btcPerContract: contract.value,
    adjustment: COT_ADJUSTMENT,
    ...(contract.reason ? { naReason: contract.reason } : {}),
  };
}

function lookupBasis(date: string, basisByDate: ReadonlyMap<string, number>, maxBack: number): { date: string; value: number } | null {
  for (let back = 0; back <= maxBack; back++) {
    const key = addDays(date, -back);
    const value = basisByDate.get(key);
    if (value != null && Number.isFinite(value)) return { date: key, value };
  }
  return null;
}

function tuesdaysFrom(start: string, end: string): string[] {
  let date = latestTuesdayOnOrBefore(start);
  if (date < start) date = addDays(date, 7);
  const out: string[] = [];
  while (date <= end) {
    out.push(date);
    date = addDays(date, 7);
  }
  return out;
}

function emptyCot(status: "na" | "error", naReason: string, source: string): CotField {
  return {
    status,
    asOf: null,
    source,
    values: null,
    gaps: [],
    naReason,
    pendingReason: null,
    expectedReportDate: null,
    expectedPublishedDate: null,
    expectedPublishedAtEt: null,
    lastReportDate: null,
    overdue: false,
    btcPerContract: null,
    adjustment: COT_ADJUSTMENT,
  };
}

export function tzOffsetMs(instant: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(instant));
  const pick = (type: string) => parts.find(part => part.type === type)?.value ?? "0";
  const hour = Number(pick("hour")) % 24;
  const asUtc = Date.UTC(Number(pick("year")), Number(pick("month")) - 1, Number(pick("day")), hour, Number(pick("minute")), Number(pick("second")));
  return asUtc - instant;
}

export function zonedToUtc(isoDate: string, hour: number, minute: number, timeZone: string): number {
  const utc = Date.parse(`${isoDate}T${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:00Z`);
  const first = utc - tzOffsetMs(utc, timeZone);
  return utc - tzOffsetMs(first, timeZone);
}

const US_REGION = /^(oregon|ohio|virginia|iowa|us-east|us-west|us-central)/i;

export function parseRenderRegion(yaml: string | null | undefined): string | null {
  if (!yaml) return null;
  const match = yaml.match(/^\s*region:\s*["']?([A-Za-z0-9._-]+)["']?\s*$/m);
  return match?.[1] ?? null;
}

export function binanceTransportForRegion(region: string | null | undefined): { transport: "fapi" | "vision"; reason: string } {
  if (region == null || region.trim() === "") {
    return {
      transport: "vision",
      reason: "Render-Region steht nicht im Repo (kein render.yaml). Der Render-Default ist Oregon (US). fapi.binance.com antwortet von dort mit HTTP 451. Quelle: data.binance.vision.",
    };
  }
  const name = region.trim();
  if (US_REGION.test(name)) {
    return {
      transport: "vision",
      reason: `Render-Region ${name} liegt in den USA. fapi.binance.com antwortet mit HTTP 451. Quelle: data.binance.vision.`,
    };
  }
  return {
    transport: "fapi",
    reason: `Render-Region ${name} ist keine US-Region. Zuerst fapi.binance.com, bei HTTP 451 oder Ausfall data.binance.vision.`,
  };
}

export interface YahooBar {
  date: string;
  close: number;
}

export function parseYahooChart(json: unknown): { bars: YahooBar[]; shortName: string | null; error: string | null } {
  const root = json as {
    chart?: {
      result?: Array<{
        timestamp?: number[];
        indicators?: { quote?: Array<{ close?: (number | null)[] }> };
        meta?: { shortName?: string };
      }>;
      error?: { description?: string };
    };
  } | null;
  const chartError = root?.chart?.error?.description;
  if (chartError) return { bars: [], shortName: null, error: chartError };
  const result = root?.chart?.result?.[0];
  if (!result) return { bars: [], shortName: null, error: "Yahoo-Chart ohne Ergebnis" };
  const timestamps = Array.isArray(result.timestamp) ? result.timestamp : [];
  const closes = result.indicators?.quote?.[0]?.close ?? [];
  const bars: YahooBar[] = [];
  for (let i = 0; i < timestamps.length; i++) {
    const close = closes[i];
    const stamp = timestamps[i];
    if (stamp == null || close == null || !Number.isFinite(close)) continue;
    bars.push({ date: new Date(stamp * 1000).toISOString().slice(0, 10), close });
  }
  const shortName = typeof result.meta?.shortName === "string" ? result.meta.shortName : null;
  return { bars, shortName, error: bars.length === 0 ? "Yahoo-Chart ohne Schlüsse" : null };
}

export interface PositioningParts {
  now: Date;
  fetchedAt: string;
  meta: BtcPositioningMeta;
  oiBtc: SeriesInput;
  oiUsd: SeriesInput;
  lsAccounts: SeriesInput;
  lsTop: SeriesInput;
  funding: SeriesInput;
  futures: DatedNumber[];
  futuresError: string | null;
  spot: DatedNumber[];
  cotRows: CftcRow[] | null;
  cotError: string | null;
}

export function assembleBtcPositioning(parts: PositioningParts, params = BTC_POSITIONING_PARAMS): BtcPositioningResponse {
  const oiBtcPoints = dropOpenDay(parts.oiBtc.points, parts.now, params);
  const oiUsdPoints = dropOpenDay(parts.oiUsd.points, parts.now, params);
  const lsPoints = dropOpenDay(parts.lsAccounts.points, parts.now, params);
  const topPoints = dropOpenDay(parts.lsTop.points, parts.now, params);
  const fundingPoints = dropOpenDay(parts.funding.points, parts.now, params);
  const impulse = parts.oiBtc.error ? [] : oiImpulse(oiBtcPoints, params);
  const impulseError = parts.oiBtc.error
    ?? (oiBtcPoints.length > 0 && impulse.length === 0
      ? `weniger als ${params.oiMedianMin} Vorwerte im Fenster von ${params.oiMedianDays} Tagen`
      : null);
  const basis = parts.futuresError
    ? { points: [] as DatedNumber[], gaps: [] as string[] }
    : basisOnDates(dropOpenDay(parts.futures, parts.now, params), dropOpenDay(parts.spot, parts.now, params), params);
  const basisMap = new Map(basis.points.map(point => [point.date, point.value]));
  const oiSeries = toPositioningSeries({ ...parts.oiBtc, points: oiBtcPoints }, params);
  const impulseSeries = toPositioningSeries({
    points: impulse,
    gaps: parts.oiBtc.gaps,
    source: parts.oiBtc.source,
    error: impulseError,
    basisDays: oiBtcPoints.length > 0 ? oiBtcPoints.length : null,
  }, params);
  const fundingSeries = toPositioningSeries({ ...parts.funding, points: fundingPoints }, params);
  const lsSeries = toPositioningSeries({ ...parts.lsAccounts, points: lsPoints }, params);
  const indexSource = [parts.oiBtc.source, parts.funding.source, parts.lsAccounts.source].filter(Boolean).join(" · ");
  const index = impulse.length + fundingPoints.length + lsPoints.length === 0
    ? {
      ...indexSeries({ oiImpulse: [], fundingAnn: [], lsAccounts: [] }, indexSource, params),
      naReason: [parts.oiBtc.error, parts.funding.error, parts.lsAccounts.error].filter((reason): reason is string => !!reason).join(". ")
        || "kein Indexwert: weniger als 2 robuste z-Werte",
      bandsReason: [parts.oiBtc.error, parts.funding.error, parts.lsAccounts.error].filter((reason): reason is string => !!reason).join(". ")
        || "kein Indexwert: weniger als 2 robuste z-Werte",
    }
    : indexSeries({ oiImpulse: impulse, fundingAnn: fundingPoints, lsAccounts: lsPoints }, indexSource, params);
  const cot = buildCotField(parts.cotError ? null : parts.cotRows, parts.cotError, basisMap, parts.now, params);
  const asOf = [index.asOf, oiSeries.asOf, fundingSeries.asOf, lsSeries.asOf].filter((date): date is string => !!date).sort().at(-1) ?? null;
  return {
    status: "ready",
    asOf,
    fetchedAt: parts.fetchedAt,
    inScore: false,
    series: {
      oiBtc: oiSeries,
      oiUsd: toPositioningSeries({ ...parts.oiUsd, points: oiUsdPoints }, params),
      oiImpulse: impulseSeries,
      fundingAnn: fundingSeries,
      lsAccounts: lsSeries,
      lsTop: toPositioningSeries({ ...parts.lsTop, points: topPoints }, params),
      cmeBasisAnn: toPositioningSeries({
        points: basis.points,
        gaps: basis.gaps,
        source: BTC_POSITIONING_SOURCES.basis,
        error: parts.futuresError,
      }, params),
    },
    index,
    cot,
    meta: {
      ...parts.meta,
      backfill: parts.meta.backfill ?? { durationMs: null, bytes: null, files: null },
      fetchErrorCount: parts.meta.fetchErrorCount ?? 0,
    },
  };
}

export function emptyBtcPositioning(reason: string, meta?: Partial<BtcPositioningMeta>, fetchedAt = new Date().toISOString()): BtcPositioningResponse {
  const series = (source: string): PositioningSeries => ({
    asOf: null,
    source,
    values: null,
    gaps: [],
    naReason: reason,
    basisLabel: null,
    basisDays: null,
    percentilePct: null,
    percentileReason: null,
  });
  const transport = binanceTransportForRegion(meta?.renderRegion);
  return {
    status: "error",
    asOf: null,
    fetchedAt,
    inScore: false,
    series: {
      oiBtc: series(BTC_POSITIONING_SOURCES.visionMetrics),
      oiUsd: series(BTC_POSITIONING_SOURCES.visionMetrics),
      oiImpulse: series(BTC_POSITIONING_SOURCES.visionMetrics),
      fundingAnn: series(BTC_POSITIONING_SOURCES.visionFunding),
      lsAccounts: series(BTC_POSITIONING_SOURCES.visionMetrics),
      lsTop: series(BTC_POSITIONING_SOURCES.visionMetrics),
      cmeBasisAnn: series(BTC_POSITIONING_SOURCES.basis),
    },
    index: {
      asOf: null,
      source: BTC_POSITIONING_SOURCES.visionMetrics,
      values: null,
      gaps: [],
      naReason: reason,
      priorCount: 0,
      bands: false,
      bandsReason: reason,
      gapRatio: null,
      components: BTC_POSITIONING_PARAMS.indexComponents,
    },
    cot: emptyCot("error", reason, BTC_POSITIONING_SOURCES.cftc),
    meta: {
      renderRegion: meta?.renderRegion ?? null,
      renderRegionSource: meta?.renderRegionSource ?? "fehlt",
      binanceTransport: meta?.binanceTransport ?? transport.transport,
      binanceReason: meta?.binanceReason ?? transport.reason,
      fapiHttp: meta?.fapiHttp ?? null,
      backfill: meta?.backfill ?? { durationMs: null, bytes: null, files: null },
      fetchErrorCount: meta?.fetchErrorCount ?? 0,
    },
  };
}

export function backfillingBtcPositioning(meta?: Partial<BtcPositioningMeta>, fetchedAt = new Date().toISOString()): BtcPositioningResponse {
  const body = emptyBtcPositioning(BTC_POSITIONING_BACKFILL_REASON, meta, fetchedAt);
  return {
    ...body,
    status: "backfilling",
    cot: { ...body.cot, status: "na", naReason: BTC_POSITIONING_BACKFILL_REASON },
  };
}

function assertNever(value: never): never {
  throw new Error(`unbehandelt: ${String(value)}`);
}

export function cotStatusPhrase(status: CotStatus): string {
  switch (status) {
    case "ready":
      return "Daten vorhanden";
    case "pending":
      return "noch nicht veröffentlicht";
    case "na":
      return "Quelle ohne Zeile";
    case "error":
      return "Quelle nicht erreichbar";
    default:
      return assertNever(status);
  }
}
