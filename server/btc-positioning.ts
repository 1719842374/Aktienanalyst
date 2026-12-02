/**
 * GET /api/analyze-btc/positioning — Abruf.
 * OI und Long/Short kommen aus den Vision-Tagesdateien (minPriorForBands + Puffer).
 * Funding kommt von fapi, bei HTTP 451 aus den Vision-fundingRate-Dateien.
 * Der Backfill läuft einmal im Hintergrund. Der Request antwortet sofort mit
 * status "backfilling" und blockiert /api/analyze-btc nicht. Danach fehlt nur
 * noch die neue Tagesdatei. Eine Lücke ist null und wird gezählt.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { inflateRawSync } from "node:zlib";
import {
  BTC_POSITIONING_CACHE_MS,
  BTC_POSITIONING_PARAMS,
  BTC_POSITIONING_SOURCES,
  assembleBtcPositioning,
  backfillingBtcPositioning,
  emptyBtcPositioning,
  binanceTransportForRegion,
  closedUtcDays,
  dailyLevelsFromSnapshots,
  fundingAnnualized,
  metricsLookbackDays,
  parseCftcRows,
  parseFapiFunding,
  parseFundingCsv,
  parseMetricSnapshots,
  parseRenderRegion,
  parseYahooChart,
  type BtcPositioningMeta,
  type BtcPositioningResponse,
  type CftcRow,
  type DatedNumber,
  type FundingPrint,
  type SeriesInput,
} from "../shared/btc-positioning";

const FAPI = "https://fapi.binance.com";
const VISION = "https://data.binance.vision/data/futures/um";
const CFTC = "https://publicreporting.cftc.gov/resource/gpe5-46if.json?cftc_contract_market_code=133741&$order=report_date_as_yyyy_mm_dd%20DESC&$limit=60";
const UA = "Mozilla/5.0 (compatible; Aktienanalyst/btc-positioning)";

export interface BuildBtcPositioningOptions {
  fetchImpl?: typeof fetch;
  now?: Date;
  region?: string | null;
  regionSource?: BtcPositioningMeta["renderRegionSource"];
  renderYaml?: string | null;
  /** Nur für den Test des Backfill-catch. */
  failBackfill?: boolean;
}

interface CacheEntry<T> {
  at: number;
  data: T;
}

interface MetricDay {
  oiBtc: number | null;
  oiUsd: number | null;
  lsAccounts: number | null;
  lsTop: number | null;
}

interface Archive {
  metrics: Map<string, MetricDay | null>;
  funding: Map<string, number | null>;
  fundingMonths: Set<string>;
  fundingVia: "fapi" | "vision";
  bytes: number;
  files: number;
  durationMs: number;
  error: string | null;
  fatal: boolean;
  fapiHttp: number | null;
  transport: "fapi" | "vision";
  finishedAt: number;
  metricErrorDays: Set<string>;
  fundingErrorDays: Set<string>;
  fetchErrors: number;
}

interface CotCache {
  rows: CftcRow[] | null;
  error: string | null;
}

interface BasisCache {
  futures: DatedNumber[];
  spot: DatedNumber[];
  error: string | null;
}

let generation = 0;
let archive: Archive | null = null;
let job: Promise<void> | null = null;
let cotCache: CacheEntry<CotCache> | null = null;
let basisCache: CacheEntry<BasisCache> | null = null;

export function resetBtcPositioningCache(): void {
  generation += 1;
  archive = null;
  job = null;
  cotCache = null;
  basisCache = null;
  archiveFundingError = null;
  loggedStatus.clear();
}

export function waitForBtcPositioningBackfill(): Promise<void> {
  return job ?? Promise.resolve();
}

export function unzipFirst(buf: Buffer): Buffer {
  if (buf.length < 30) throw new Error("ZIP zu kurz");
  if (buf.readUInt32LE(0) !== 0x04034b50) throw new Error("kein ZIP");
  const flags = buf.readUInt16LE(6);
  const method = buf.readUInt16LE(8);
  const compressed = buf.readUInt32LE(18);
  const nameLen = buf.readUInt16LE(26);
  const extraLen = buf.readUInt16LE(28);
  if (flags & 0x8) throw new Error("ZIP data descriptor");
  const start = 30 + nameLen + extraLen;
  const data = buf.subarray(start, start + compressed);
  if (method === 0) return Buffer.from(data);
  if (method === 8) return inflateRawSync(data);
  throw new Error(`ZIP-Methode ${method}`);
}

function fresh<T>(entry: CacheEntry<T> | null, ttl: number, now: number): T | null {
  if (!entry || now - entry.at >= ttl) return null;
  return entry.data;
}

function resolveRegion(options: BuildBtcPositioningOptions): { region: string | null; source: BtcPositioningMeta["renderRegionSource"] } {
  if (options.region !== undefined || options.regionSource) {
    const region = options.region ?? null;
    return { region, source: options.regionSource ?? (region ? "env" : "fehlt") };
  }
  const env = process.env.RENDER_REGION?.trim();
  if (env) return { region: env, source: "env" };
  const yaml = options.renderYaml !== undefined ? options.renderYaml : readRenderYaml();
  const region = parseRenderRegion(yaml);
  return { region, source: region ? "render.yaml" : "fehlt" };
}

function readRenderYaml(): string | null {
  try {
    return readFileSync(join(process.cwd(), "render.yaml"), "utf8");
  } catch {
    return null;
  }
}

async function getBuffer(fetchImpl: typeof fetch, url: string): Promise<{ status: number; body: Buffer; error: string | null }> {
  try {
    const response = await fetchImpl(url, {
      signal: AbortSignal.timeout(BTC_POSITIONING_PARAMS.fetchTimeoutMs),
      headers: { accept: "*/*", "user-agent": UA },
    });
    const body = Buffer.from(await response.arrayBuffer());
    return { status: response.status, body, error: null };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Netzwerkfehler";
    return { status: 0, body: Buffer.alloc(0), error: message };
  }
}

async function mapPool<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, Math.max(items.length, 1)) }, async () => {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      out[index] = await fn(items[index]!);
    }
  });
  if (items.length === 0) return out;
  await Promise.all(workers);
  return out;
}

function httpReason(status: number, error: string | null, host: string): string {
  if (status === 451) return `HTTP 451 von ${host}`;
  if (status === 0) return `${host} nicht erreichbar${error ? ` (${error})` : ""}`;
  return `HTTP ${status} von ${host}`;
}

function blank(source: string, error: string, gaps: string[] = []): SeriesInput {
  return { points: [], gaps, source, error, basisDays: null };
}

function metricDayFromCsv(text: string, day: string): MetricDay | null {
  const daily = dailyLevelsFromSnapshots(parseMetricSnapshots(text));
  const oiBtc = daily.oiBtc.find(point => point.date === day)?.value ?? null;
  const oiUsd = daily.oiUsd.find(point => point.date === day)?.value ?? null;
  const lsAccounts = daily.lsAccounts.find(point => point.date === day)?.value ?? null;
  const lsTop = daily.lsTop.find(point => point.date === day)?.value ?? null;
  if (oiBtc == null && oiUsd == null && lsAccounts == null && lsTop == null) return null;
  return { oiBtc, oiUsd, lsAccounts, lsTop };
}

function monthsBeforeCurrent(now: Date, lookbackDays: number): string[] {
  const end = now.toISOString().slice(0, 10);
  const start = new Date(now.getTime() - lookbackDays * 86_400_000).toISOString().slice(0, 10);
  const out: string[] = [];
  let year = Number(start.slice(0, 4));
  let month = Number(start.slice(5, 7));
  const endYear = Number(end.slice(0, 4));
  const endMonth = Number(end.slice(5, 7));
  while (year < endYear || (year === endYear && month < endMonth)) {
    out.push(`${year}-${String(month).padStart(2, "0")}`);
    month += 1;
    if (month === 13) {
      month = 1;
      year += 1;
    }
  }
  return out;
}

function currentMonthDays(now: Date): string[] {
  const today = now.toISOString().slice(0, 10);
  const monthStart = `${today.slice(0, 7)}-01`;
  const out: string[] = [];
  for (let date = monthStart; date < today; date = new Date(Date.parse(`${date}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)) {
    out.push(date);
  }
  return out;
}

interface FetchStat {
  bytes: number;
  files: number;
  errors: number;
}

const loggedStatus = new Set<string>();

function logStatus(host: string, status: number, stat: FetchStat): void {
  if (status !== 451 && status < 500 && status !== 0) return;
  stat.errors += 1;
  const key = `${host} ${status}`;
  if (loggedStatus.has(key)) return;
  loggedStatus.add(key);
  console.error(`[btc-positioning] ${host} HTTP ${status}`);
}

async function loadFapiFunding(fetchImpl: typeof fetch, now: Date, stat: FetchStat): Promise<{ http: number; prints: FundingPrint[] } | { http: number; failed: string }> {
  const start = now.getTime() - BTC_POSITIONING_PARAMS.fundingLookbackDays * 86_400_000;
  const prints: FundingPrint[] = [];
  let cursor = start;
  let http = 0;
  for (let page = 0; page < 8; page++) {
    const url = `${FAPI}/fapi/v1/fundingRate?symbol=BTCUSDT&limit=1000&startTime=${cursor}`;
    const response = await getBuffer(fetchImpl, url);
    stat.files += 1;
    stat.bytes += response.body.length;
    logStatus("fapi.binance.com", response.status, stat);
    http = response.status;
    if (response.status !== 200) return { http, failed: httpReason(response.status, response.error, "fapi.binance.com") };
    let batch: FundingPrint[];
    try {
      batch = parseFapiFunding(JSON.parse(response.body.toString("utf8")));
    } catch {
      return { http, failed: "fapi.binance.com: Funding ist kein JSON" };
    }
    if (batch.length === 0) break;
    prints.push(...batch);
    const last = batch[batch.length - 1]!.timeMs;
    if (batch.length < 1000 || last <= cursor) break;
    cursor = last + 1;
  }
  return { http, prints };
}

async function readMetricDay(fetchImpl: typeof fetch, day: string, stat: FetchStat): Promise<{ day: string; value: MetricDay | null; kind: "ok" | "gap" | "error" }> {
  const url = `${VISION}/daily/metrics/BTCUSDT/BTCUSDT-metrics-${day}.zip`;
  const response = await getBuffer(fetchImpl, url);
  stat.files += 1;
  stat.bytes += response.body.length;
  logStatus("data.binance.vision", response.status, stat);
  if (response.status === 404) return { day, value: null, kind: "gap" };
  if (response.status !== 200) return { day, value: null, kind: "error" };
  try {
    return { day, value: metricDayFromCsv(unzipFirst(response.body).toString("utf8"), day), kind: "ok" };
  } catch {
    return { day, value: null, kind: "gap" };
  }
}

async function readFundingDays(fetchImpl: typeof fetch, url: string, stat: FetchStat): Promise<{ values: DatedNumber[]; failure: string | null; missing: boolean; kind: "ok" | "gap" | "error" }> {
  const response = await getBuffer(fetchImpl, url);
  stat.files += 1;
  stat.bytes += response.body.length;
  logStatus("data.binance.vision", response.status, stat);
  if (response.status === 404) return { values: [], failure: null, missing: true, kind: "gap" };
  if (response.status !== 200) return { values: [], failure: httpReason(response.status, response.error, "data.binance.vision"), missing: false, kind: "error" };
  try {
    return { values: fundingAnnualized(parseFundingCsv(unzipFirst(response.body).toString("utf8"))), failure: null, missing: false, kind: "ok" };
  } catch (err: unknown) {
    return { values: [], failure: err instanceof Error ? err.message : "ZIP", missing: false, kind: "gap" };
  }
}

function storeFunding(target: Map<string, number | null>, values: readonly DatedNumber[]): void {
  for (const point of values) {
    if (!target.has(point.date)) target.set(point.date, point.value);
  }
}

function seriesFromMap(source: string, rows: ReadonlyMap<string, number | null>, error: string | null, errorDates: ReadonlySet<string>): SeriesInput {
  const points: DatedNumber[] = [];
  const gaps: string[] = [];
  for (const date of Array.from(rows.keys()).sort()) {
    const value = rows.get(date);
    if (value == null) gaps.push(date);
    else points.push({ date, value });
  }
  return { points, gaps, source, error, basisDays: points.length > 0 ? points.length : null, errorDates: Array.from(errorDates) };
}

function metricSeries(archive: Archive, pick: (day: MetricDay) => number | null, source: string): SeriesInput {
  const rows = new Map<string, number | null>();
  for (const date of Array.from(archive.metrics.keys())) {
    const day = archive.metrics.get(date);
    rows.set(date, day == null ? null : pick(day));
  }
  return seriesFromMap(source, rows, archive.error, archive.metricErrorDays);
}

async function fillMetrics(fetchImpl: typeof fetch, days: readonly string[], target: Map<string, MetricDay | null>, errorDays: Set<string>, stat: FetchStat): Promise<string | null> {
  const rows = await mapPool(days, BTC_POSITIONING_PARAMS.fetchConcurrency, day => readMetricDay(fetchImpl, day, stat));
  for (const row of rows) {
    if (row.kind === "error") {
      errorDays.add(row.day);
      target.delete(row.day);
      continue;
    }
    errorDays.delete(row.day);
    target.set(row.day, row.value);
  }
  return errorDays.size > 0 ? "data.binance.vision HTTP 5xx oder 451" : null;
}

async function fillVisionFunding(fetchImpl: typeof fetch, now: Date, target: Map<string, number | null>, monthsDone: Set<string>, errorDays: Set<string>, stat: FetchStat): Promise<string | null> {
  const months = monthsBeforeCurrent(now, BTC_POSITIONING_PARAMS.fundingLookbackDays).filter(month => !monthsDone.has(month));
  const dailies = currentMonthDays(now).filter(day => !target.has(day));
  const failures: string[] = [];
  const monthRows = await mapPool(months, BTC_POSITIONING_PARAMS.fetchConcurrency, async month => {
    const url = `${VISION}/monthly/fundingRate/BTCUSDT/BTCUSDT-fundingRate-${month}.zip`;
    const read = await readFundingDays(fetchImpl, url, stat);
    return { month, read };
  });
  for (const row of monthRows) {
    if (row.read.kind === "error") {
      if (row.read.failure) failures.push(row.read.failure);
      for (const day of closedUtcDays(now, BTC_POSITIONING_PARAMS.fundingLookbackDays)) {
        if (day.startsWith(row.month)) errorDays.add(day);
      }
      continue;
    }
    monthsDone.add(row.month);
    if (row.read.failure) failures.push(row.read.failure);
    storeFunding(target, row.read.values);
    if (row.read.missing) {
      for (const day of closedUtcDays(now, BTC_POSITIONING_PARAMS.fundingLookbackDays)) {
        if (day.startsWith(row.month) && !target.has(day)) target.set(day, null);
      }
    }
  }
  const dayRows = await mapPool(dailies, BTC_POSITIONING_PARAMS.fetchConcurrency, async day => {
    const url = `${VISION}/daily/fundingRate/BTCUSDT/BTCUSDT-fundingRate-${day}.zip`;
    const read = await readFundingDays(fetchImpl, url, stat);
    return { day, read };
  });
  for (const row of dayRows) {
    if (row.read.kind === "error") {
      if (row.read.failure) failures.push(row.read.failure);
      errorDays.add(row.day);
      target.delete(row.day);
      continue;
    }
    errorDays.delete(row.day);
    if (row.read.values.length > 0) storeFunding(target, row.read.values);
    else target.set(row.day, null);
  }
  return failures[0] ?? null;
}

function hasMetric(archive: Archive): boolean {
  for (const day of Array.from(archive.metrics.values())) {
    if (day && (day.oiBtc != null || day.lsAccounts != null || day.lsTop != null)) return true;
  }
  return false;
}

function hasFunding(archive: Archive): boolean {
  for (const value of Array.from(archive.funding.values())) {
    if (value != null) return true;
  }
  return false;
}

function fatalArchive(message: string, now: Date): Archive {
  return {
    metrics: new Map(),
    funding: new Map(),
    fundingMonths: new Set(),
    fundingVia: "vision",
    bytes: 0,
    files: 0,
    durationMs: 0,
    error: message,
    fatal: true,
    fapiHttp: null,
    transport: "vision",
    finishedAt: now.getTime(),
    metricErrorDays: new Set(),
    fundingErrorDays: new Set(),
    fetchErrors: 0,
  };
}

async function runBackfill(fetchImpl: typeof fetch, now: Date, transport: "fapi" | "vision", gen: number, fail: boolean): Promise<void> {
  if (fail) throw new Error("Backfill-Testfehler");
  const started = Date.now();
  const stat: FetchStat = { bytes: 0, files: 0, errors: 0 };
  const metrics = new Map<string, MetricDay | null>();
  const funding = new Map<string, number | null>();
  const fundingMonths = new Set<string>();
  const metricErrorDays = new Set<string>();
  const fundingErrorDays = new Set<string>();
  const days = closedUtcDays(now, metricsLookbackDays());
  const metricFailure = await fillMetrics(fetchImpl, days, metrics, metricErrorDays, stat);
  let fapiHttp: number | null = null;
  let fapiFailed: string | null = null;
  let fundingVia: "fapi" | "vision" = "vision";
  if (transport === "fapi") {
    const fapi = await loadFapiFunding(fetchImpl, now, stat);
    fapiHttp = fapi.http;
    if (!("failed" in fapi) && fapi.prints.length > 0) {
      storeFunding(funding, fundingAnnualized(fapi.prints));
      fundingVia = "fapi";
    } else {
      fapiFailed = "failed" in fapi ? fapi.failed : "fapi.binance.com lieferte kein Funding";
    }
  }
  let fundingFailure: string | null = null;
  if (fundingVia === "vision") {
    fundingFailure = await fillVisionFunding(fetchImpl, now, funding, fundingMonths, fundingErrorDays, stat);
  }
  if (gen !== generation) return;
  const metricError = hasMetric({ metrics } as Archive) ? null : (metricFailure ?? "data.binance.vision lieferte keine Metrics");
  const fundingError = hasFunding({ funding } as Archive)
    ? null
    : [fapiFailed, fundingFailure ?? "data.binance.vision lieferte kein Funding"].filter(Boolean).join(". ");
  archive = {
    metrics,
    funding,
    fundingMonths,
    fundingVia,
    bytes: stat.bytes,
    files: stat.files,
    durationMs: Date.now() - started,
    error: metricError,
    fatal: false,
    fapiHttp,
    transport: fundingVia === "fapi" ? "fapi" : "vision",
    finishedAt: now.getTime(),
    metricErrorDays,
    fundingErrorDays,
    fetchErrors: stat.errors,
  };
  archiveFundingError = fundingError;
}

let archiveFundingError: string | null = null;

async function extendArchive(fetchImpl: typeof fetch, now: Date): Promise<void> {
  if (!archive || archive.error) return;
  const stat: FetchStat = { bytes: 0, files: 0, errors: 0 };
  const wanted = closedUtcDays(now, metricsLookbackDays());
  const missing = wanted.filter(day => !archive!.metrics.has(day) && !archive!.metricErrorDays.has(day));
  if (missing.length > 0 && missing.length <= BTC_POSITIONING_PARAMS.incrementalAwaitDays) {
    await fillMetrics(fetchImpl, missing, archive.metrics, archive.metricErrorDays, stat);
  } else if (missing.length > BTC_POSITIONING_PARAMS.incrementalAwaitDays && !job) {
    const gen = generation;
    const pending = fillMetrics(fetchImpl, missing, archive.metrics, archive.metricErrorDays, stat).then(() => {
      if (gen === generation && archive) {
        archive.bytes += stat.bytes;
        archive.files += stat.files;
        archive.fetchErrors += stat.errors;
      }
    });
    job = pending.finally(() => {
      if (job === pending) job = null;
    });
    return;
  }
  for (const day of Array.from(archive.metrics.keys())) {
    if (!wanted.includes(day)) archive.metrics.delete(day);
  }
  if (archive.fundingVia === "vision") {
    await fillVisionFunding(fetchImpl, now, archive.funding, archive.fundingMonths, archive.fundingErrorDays, stat);
    const fundingWindow = new Set(closedUtcDays(now, BTC_POSITIONING_PARAMS.fundingLookbackDays));
    for (const day of Array.from(archive.funding.keys())) {
      if (!fundingWindow.has(day)) archive.funding.delete(day);
    }
  }
  archive.bytes += stat.bytes;
  archive.files += stat.files;
  archive.fetchErrors += stat.errors;
}

function archiveResponse(now: Date, metaBase: Omit<BtcPositioningMeta, "backfill" | "fapiHttp" | "binanceTransport" | "fetchErrorCount">, cot: CotCache, basis: BasisCache): BtcPositioningResponse {
  if (!archive) return backfillingBtcPositioning({ ...metaBase, fapiHttp: null, binanceTransport: "vision", backfill: { durationMs: null, bytes: null, files: null }, fetchErrorCount: 0 }, now.toISOString());
  const backfill = { durationMs: archive.durationMs, bytes: archive.bytes, files: archive.files };
  const meta: BtcPositioningMeta = {
    ...metaBase,
    binanceTransport: archive.transport,
    fapiHttp: archive.fapiHttp,
    backfill,
    fetchErrorCount: archive.fetchErrors,
  };
  if (archive.fatal) return emptyBtcPositioning(archive.error ?? "Backfill fehlgeschlagen", meta, now.toISOString());
  const fundingError = hasFunding(archive) ? null : archiveFundingError;
  return assembleBtcPositioning({
    now,
    fetchedAt: now.toISOString(),
    meta,
    oiBtc: metricSeries(archive, day => day.oiBtc, BTC_POSITIONING_SOURCES.visionMetrics),
    oiUsd: metricSeries(archive, day => day.oiUsd, BTC_POSITIONING_SOURCES.visionMetrics),
    lsAccounts: metricSeries(archive, day => day.lsAccounts, BTC_POSITIONING_SOURCES.visionMetrics),
    lsTop: metricSeries(archive, day => day.lsTop, BTC_POSITIONING_SOURCES.visionMetrics),
    funding: seriesFromMap(
      archive.fundingVia === "fapi" ? BTC_POSITIONING_SOURCES.fapiFunding : BTC_POSITIONING_SOURCES.visionFunding,
      archive.funding,
      fundingError,
      archive.fundingErrorDays,
    ),
    futures: basis.futures,
    futuresError: basis.error,
    spot: basis.spot,
    cotRows: cot.rows,
    cotError: cot.error,
  });
}

async function loadCot(fetchImpl: typeof fetch, nowMs: number): Promise<CotCache> {
  const hit = fresh(cotCache, BTC_POSITIONING_CACHE_MS.cot, nowMs);
  if (hit) return hit;
  const response = await getBuffer(fetchImpl, CFTC);
  let data: CotCache;
  if (response.status !== 200) data = { rows: null, error: httpReason(response.status, response.error, "publicreporting.cftc.gov") };
  else {
    try {
      data = { rows: parseCftcRows(JSON.parse(response.body.toString("utf8"))), error: null };
    } catch {
      data = { rows: null, error: "CFTC-Antwort ist kein JSON" };
    }
  }
  if (data.error == null) cotCache = { at: nowMs, data };
  return data;
}

function yahooUrl(symbol: string, now: Date): string {
  const period2 = Math.floor(now.getTime() / 1000) + 86_400;
  const period1 = period2 - (BTC_POSITIONING_PARAMS.fundingLookbackDays + 5) * 86_400;
  return `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?period1=${period1}&period2=${period2}&interval=1d`;
}

async function loadBasis(fetchImpl: typeof fetch, now: Date): Promise<BasisCache> {
  const hit = fresh(basisCache, BTC_POSITIONING_CACHE_MS.basis, now.getTime());
  if (hit) return hit;
  const [futures, spot] = await Promise.all([
    getBuffer(fetchImpl, yahooUrl("BTC=F", now)),
    getBuffer(fetchImpl, yahooUrl("BTC-USD", now)),
  ]);
  let data: BasisCache;
  if (futures.status !== 200) data = { futures: [], spot: [], error: httpReason(futures.status, futures.error, "query1.finance.yahoo.com BTC=F") };
  else if (spot.status !== 200) data = { futures: [], spot: [], error: httpReason(spot.status, spot.error, "query1.finance.yahoo.com BTC-USD") };
  else {
    try {
      const futureBars = parseYahooChart(JSON.parse(futures.body.toString("utf8")));
      const spotBars = parseYahooChart(JSON.parse(spot.body.toString("utf8")));
      if (futureBars.error && futureBars.bars.length === 0) data = { futures: [], spot: [], error: futureBars.error };
      else if (spotBars.error && spotBars.bars.length === 0) data = { futures: [], spot: [], error: spotBars.error };
      else data = {
        futures: futureBars.bars.map(bar => ({ date: bar.date, value: bar.close })),
        spot: spotBars.bars.map(bar => ({ date: bar.date, value: bar.close })),
        error: null,
      };
    } catch {
      data = { futures: [], spot: [], error: "Yahoo-Antwort ist kein JSON" };
    }
  }
  if (data.error == null) basisCache = { at: now.getTime(), data };
  return data;
}

export async function buildBtcPositioningResponse(options: BuildBtcPositioningOptions = {}): Promise<BtcPositioningResponse> {
  const now = options.now ?? new Date();
  const fetchImpl = options.fetchImpl ?? fetch;
  const region = resolveRegion(options);
  const decision = binanceTransportForRegion(region.region);
  const metaBase = {
    renderRegion: region.region,
    renderRegionSource: region.source,
    binanceReason: decision.reason,
  };
  if (!archive) {
    if (!job) {
      const gen = generation;
      const pending = runBackfill(fetchImpl, now, decision.transport, gen, options.failBackfill === true).catch((err: unknown) => {
        if (gen !== generation) return;
        const message = err instanceof Error ? err.message : "Backfill fehlgeschlagen";
        console.error("[btc-positioning] Backfill", message.slice(0, 200));
        archive = fatalArchive(message, now);
      }).finally(() => {
        if (job === pending) job = null;
      });
      job = pending;
    }
    return backfillingBtcPositioning({
      ...metaBase,
      binanceTransport: decision.transport,
      fapiHttp: null,
      backfill: { durationMs: null, bytes: null, files: null },
      fetchErrorCount: 0,
    }, now.toISOString());
  }
  if (archive.error && now.getTime() - archive.finishedAt >= BTC_POSITIONING_CACHE_MS.perp) {
    archive = null;
    return buildBtcPositioningResponse(options);
  }
  await extendArchive(fetchImpl, now);
  const cot = await loadCot(fetchImpl, now.getTime());
  const basis = await loadBasis(fetchImpl, now);
  return archiveResponse(now, metaBase, cot, basis);
}
