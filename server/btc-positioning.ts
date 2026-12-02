/**
 * GET /api/analyze-btc/positioning — Abruf.
 * Binance-fapi nur außerhalb der USA. HTTP 451 oder ein Ausfall fällt auf
 * data.binance.vision zurück. Bleibt die Quelle stumm, ist values null, nie 0.
 * Der Cache liegt im Prozess, wie bei den anderen BTC-Routen. Ein Fehler bleibt
 * in dieser Antwort und wirft nicht in die übrige Analyse.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { inflateRawSync } from "node:zlib";
import {
  BTC_POSITIONING_CACHE_MS,
  BTC_POSITIONING_PARAMS,
  BTC_POSITIONING_SOURCES,
  assembleBtcPositioning,
  binanceTransportForRegion,
  closedUtcDays,
  dailyLevelsFromSnapshots,
  fundingAnnualized,
  parseCftcRows,
  parseFapiFunding,
  parseFapiOi,
  parseFapiRatio,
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
}

interface CacheEntry<T> {
  at: number;
  data: T;
}

interface PerpCache {
  oiBtc: SeriesInput;
  oiUsd: SeriesInput;
  lsAccounts: SeriesInput;
  lsTop: SeriesInput;
  fapiHttp: number | null;
  transport: "fapi" | "vision";
}

interface FundingCache {
  funding: SeriesInput;
  fapiHttp: number | null;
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

const cache: {
  perp: CacheEntry<PerpCache> | null;
  funding: CacheEntry<FundingCache> | null;
  cot: CacheEntry<CotCache> | null;
  basis: CacheEntry<BasisCache> | null;
} = { perp: null, funding: null, cot: null, basis: null };

export function resetBtcPositioningCache(): void {
  cache.perp = null;
  cache.funding = null;
  cache.cot = null;
  cache.basis = null;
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
  const yaml = options.renderYaml !== undefined
    ? options.renderYaml
    : readRenderYaml();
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

async function mapPool<T, R>(items: readonly T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      out[index] = await fn(items[index]!, index);
    }
  });
  await Promise.all(workers);
  return out;
}

function blank(source: string, error: string, gaps: string[] = []): SeriesInput {
  return { points: [], gaps, source, error, shortBasis: false };
}

function httpReason(status: number, error: string | null, host: string): string {
  if (status === 451) return `HTTP 451 von ${host}`;
  if (status === 0) return `${host} nicht erreichbar${error ? ` (${error})` : ""}`;
  return `HTTP ${status} von ${host}`;
}

async function loadFapiPerp(fetchImpl: typeof fetch): Promise<{ http: number; oiBtc: DatedNumber[]; oiUsd: DatedNumber[]; ls: DatedNumber[]; top: DatedNumber[] } | { http: number; failed: string }> {
  const oiUrl = `${FAPI}/futures/data/openInterestHist?symbol=BTCUSDT&period=1d&limit=${BTC_POSITIONING_PARAMS.binanceLiveBasisDays}`;
  const lsUrl = `${FAPI}/futures/data/globalLongShortAccountRatio?symbol=BTCUSDT&period=1d&limit=${BTC_POSITIONING_PARAMS.binanceLiveBasisDays}`;
  const topUrl = `${FAPI}/futures/data/topLongShortPositionRatio?symbol=BTCUSDT&period=1d&limit=${BTC_POSITIONING_PARAMS.binanceLiveBasisDays}`;
  const [oi, ls, top] = await Promise.all([
    getBuffer(fetchImpl, oiUrl),
    getBuffer(fetchImpl, lsUrl),
    getBuffer(fetchImpl, topUrl),
  ]);
  const http = [oi.status, ls.status, top.status].find(status => status === 451) ?? oi.status;
  if (oi.status !== 200 || ls.status !== 200 || top.status !== 200) {
    return { http, failed: [oi, ls, top].map(item => httpReason(item.status, item.error, "fapi.binance.com")).join("; ") };
  }
  let parsedOi: ReturnType<typeof parseFapiOi>;
  let parsedLs: DatedNumber[];
  let parsedTop: DatedNumber[];
  try {
    parsedOi = parseFapiOi(JSON.parse(oi.body.toString("utf8")));
    parsedLs = parseFapiRatio(JSON.parse(ls.body.toString("utf8")));
    parsedTop = parseFapiRatio(JSON.parse(top.body.toString("utf8")));
  } catch {
    return { http: oi.status, failed: "fapi.binance.com: Antwort ist kein JSON" };
  }
  return { http, oiBtc: parsedOi.oiBtc, oiUsd: parsedOi.oiUsd, ls: parsedLs, top: parsedTop };
}

async function loadVisionMetrics(fetchImpl: typeof fetch, now: Date): Promise<{ points: ReturnType<typeof dailyLevelsFromSnapshots>; gaps: string[]; error: string | null }> {
  const days = closedUtcDays(now, BTC_POSITIONING_PARAMS.binanceLiveBasisDays);
  const rows = await mapPool(days, BTC_POSITIONING_PARAMS.fetchConcurrency, async day => {
    const url = `${VISION}/daily/metrics/BTCUSDT/BTCUSDT-metrics-${day}.zip`;
    const response = await getBuffer(fetchImpl, url);
    return { day, response };
  });
  const gaps: string[] = [];
  const snapshots = [];
  const failures: string[] = [];
  for (const row of rows) {
    if (row.response.status === 404) {
      gaps.push(row.day);
      continue;
    }
    if (row.response.status !== 200) {
      failures.push(`${row.day} ${httpReason(row.response.status, row.response.error, "data.binance.vision")}`);
      gaps.push(row.day);
      continue;
    }
    try {
      snapshots.push(...parseMetricSnapshots(unzipFirst(row.response.body).toString("utf8")));
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "ZIP";
      failures.push(`${row.day} ${message}`);
      gaps.push(row.day);
    }
  }
  const points = dailyLevelsFromSnapshots(snapshots);
  const any = points.oiBtc.length + points.lsAccounts.length + points.lsTop.length > 0;
  if (!any) {
    return { points, gaps, error: failures[0] ?? "data.binance.vision lieferte keine Metrics" };
  }
  return { points, gaps, error: null };
}

async function loadFapiFunding(fetchImpl: typeof fetch, now: Date): Promise<{ http: number; prints: FundingPrint[] } | { http: number; failed: string }> {
  const start = now.getTime() - BTC_POSITIONING_PARAMS.fundingLookbackDays * 86_400_000;
  const prints: FundingPrint[] = [];
  let cursor = start;
  let http = 0;
  for (let page = 0; page < 8; page++) {
    const url = `${FAPI}/fapi/v1/fundingRate?symbol=BTCUSDT&limit=1000&startTime=${cursor}`;
    const response = await getBuffer(fetchImpl, url);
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

async function loadVisionFunding(fetchImpl: typeof fetch, now: Date): Promise<{ prints: FundingPrint[]; gaps: string[]; error: string | null }> {
  const months = monthsBeforeCurrent(now, BTC_POSITIONING_PARAMS.fundingLookbackDays);
  const today = now.toISOString().slice(0, 10);
  const monthStart = `${today.slice(0, 7)}-01`;
  const dailies: string[] = [];
  for (let date = monthStart; date < today; date = new Date(Date.parse(`${date}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)) {
    dailies.push(date);
  }
  const monthRows = await mapPool(months, BTC_POSITIONING_PARAMS.fetchConcurrency, async month => {
    const url = `${VISION}/monthly/fundingRate/BTCUSDT/BTCUSDT-fundingRate-${month}.zip`;
    return { month, response: await getBuffer(fetchImpl, url) };
  });
  const dayRows = await mapPool(dailies, BTC_POSITIONING_PARAMS.fetchConcurrency, async day => {
    const url = `${VISION}/daily/fundingRate/BTCUSDT/BTCUSDT-fundingRate-${day}.zip`;
    return { day, response: await getBuffer(fetchImpl, url) };
  });
  const prints: FundingPrint[] = [];
  const gaps: string[] = [];
  const failures: string[] = [];
  for (const row of monthRows) {
    if (row.response.status === 404) {
      gaps.push(row.month);
      continue;
    }
    if (row.response.status !== 200) {
      failures.push(httpReason(row.response.status, row.response.error, "data.binance.vision"));
      gaps.push(row.month);
      continue;
    }
    try {
      prints.push(...parseFundingCsv(unzipFirst(row.response.body).toString("utf8")));
    } catch (err: unknown) {
      failures.push(err instanceof Error ? err.message : "ZIP");
      gaps.push(row.month);
    }
  }
  for (const row of dayRows) {
    if (row.response.status === 404) {
      gaps.push(row.day);
      continue;
    }
    if (row.response.status !== 200) {
      failures.push(httpReason(row.response.status, row.response.error, "data.binance.vision"));
      gaps.push(row.day);
      continue;
    }
    try {
      prints.push(...parseFundingCsv(unzipFirst(row.response.body).toString("utf8")));
    } catch (err: unknown) {
      failures.push(err instanceof Error ? err.message : "ZIP");
      gaps.push(row.day);
    }
  }
  if (prints.length === 0) return { prints, gaps, error: failures[0] ?? "data.binance.vision lieferte kein Funding" };
  return { prints, gaps, error: null };
}

async function loadPerp(fetchImpl: typeof fetch, now: Date, transport: "fapi" | "vision"): Promise<PerpCache> {
  let fapiHttp: number | null = null;
  let fapiFailed: string | null = null;
  if (transport === "fapi") {
    const fapi = await loadFapiPerp(fetchImpl);
    fapiHttp = fapi.http;
    if (!("failed" in fapi) && (fapi.oiBtc.length > 0 || fapi.ls.length > 0)) {
      return {
        fapiHttp,
        transport: "fapi",
        oiBtc: { points: fapi.oiBtc, gaps: [], source: BTC_POSITIONING_SOURCES.fapiOi, error: null, shortBasis: true },
        oiUsd: { points: fapi.oiUsd, gaps: [], source: BTC_POSITIONING_SOURCES.fapiOi, error: null, shortBasis: true },
        lsAccounts: { points: fapi.ls, gaps: [], source: BTC_POSITIONING_SOURCES.fapiLs, error: null, shortBasis: true },
        lsTop: { points: fapi.top, gaps: [], source: BTC_POSITIONING_SOURCES.fapiTop, error: null, shortBasis: true },
      };
    }
    fapiFailed = "failed" in fapi ? fapi.failed : "fapi.binance.com lieferte keine OI- oder Long/Short-Zeile";
  }
  const vision = await loadVisionMetrics(fetchImpl, now);
  const reason = [fapiFailed, vision.error].filter(Boolean).join(". ") || null;
  if (vision.error && vision.points.oiBtc.length === 0) {
    const error = reason ?? vision.error;
    return {
      fapiHttp,
      transport: "vision",
      oiBtc: blank(BTC_POSITIONING_SOURCES.visionMetrics, error, vision.gaps),
      oiUsd: blank(BTC_POSITIONING_SOURCES.visionMetrics, error, vision.gaps),
      lsAccounts: blank(BTC_POSITIONING_SOURCES.visionMetrics, error, vision.gaps),
      lsTop: blank(BTC_POSITIONING_SOURCES.visionMetrics, error, vision.gaps),
    };
  }
  return {
    fapiHttp,
    transport: "vision",
    oiBtc: { points: vision.points.oiBtc, gaps: vision.gaps, source: BTC_POSITIONING_SOURCES.visionMetrics, error: null, shortBasis: true },
    oiUsd: { points: vision.points.oiUsd, gaps: vision.gaps, source: BTC_POSITIONING_SOURCES.visionMetrics, error: null, shortBasis: true },
    lsAccounts: { points: vision.points.lsAccounts, gaps: vision.gaps, source: BTC_POSITIONING_SOURCES.visionMetrics, error: null, shortBasis: true },
    lsTop: { points: vision.points.lsTop, gaps: vision.gaps, source: BTC_POSITIONING_SOURCES.visionMetrics, error: null, shortBasis: true },
  };
}

async function loadFunding(fetchImpl: typeof fetch, now: Date, transport: "fapi" | "vision", fapiAlreadyFailed: boolean): Promise<FundingCache> {
  let fapiHttp: number | null = fapiAlreadyFailed ? 451 : null;
  let fapiFailed: string | null = fapiAlreadyFailed ? "HTTP 451 von fapi.binance.com" : null;
  if (transport === "fapi" && !fapiAlreadyFailed) {
    const fapi = await loadFapiFunding(fetchImpl, now);
    fapiHttp = fapi.http;
    if (!("failed" in fapi) && fapi.prints.length > 0) {
      return {
        fapiHttp,
        funding: {
          points: fundingAnnualized(fapi.prints),
          gaps: [],
          source: BTC_POSITIONING_SOURCES.fapiFunding,
          error: null,
          shortBasis: false,
        },
      };
    }
    fapiFailed = "failed" in fapi ? fapi.failed : "fapi.binance.com lieferte kein Funding";
  }
  const vision = await loadVisionFunding(fetchImpl, now);
  if (vision.error) {
    const error = [fapiFailed, vision.error].filter(Boolean).join(". ");
    return { fapiHttp, funding: blank(BTC_POSITIONING_SOURCES.visionFunding, error, vision.gaps) };
  }
  return {
    fapiHttp,
    funding: {
      points: fundingAnnualized(vision.prints),
      gaps: vision.gaps,
      source: BTC_POSITIONING_SOURCES.visionFunding,
      error: null,
      shortBasis: false,
    },
  };
}

async function loadCot(fetchImpl: typeof fetch): Promise<CotCache> {
  const response = await getBuffer(fetchImpl, CFTC);
  if (response.status !== 200) {
    return { rows: null, error: httpReason(response.status, response.error, "publicreporting.cftc.gov") };
  }
  try {
    const rows = parseCftcRows(JSON.parse(response.body.toString("utf8")));
    return { rows, error: null };
  } catch {
    return { rows: null, error: "CFTC-Antwort ist kein JSON" };
  }
}

function yahooUrl(symbol: string, now: Date): string {
  const period2 = Math.floor(now.getTime() / 1000) + 86_400;
  const period1 = period2 - (BTC_POSITIONING_PARAMS.fundingLookbackDays + 5) * 86_400;
  return `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?period1=${period1}&period2=${period2}&interval=1d`;
}

async function loadBasis(fetchImpl: typeof fetch, now: Date): Promise<BasisCache> {
  const [futures, spot] = await Promise.all([
    getBuffer(fetchImpl, yahooUrl("BTC=F", now)),
    getBuffer(fetchImpl, yahooUrl("BTC-USD", now)),
  ]);
  if (futures.status !== 200) {
    return { futures: [], spot: [], error: httpReason(futures.status, futures.error, "query1.finance.yahoo.com BTC=F") };
  }
  if (spot.status !== 200) {
    return { futures: [], spot: [], error: httpReason(spot.status, spot.error, "query1.finance.yahoo.com BTC-USD") };
  }
  let futureBars: ReturnType<typeof parseYahooChart>;
  let spotBars: ReturnType<typeof parseYahooChart>;
  try {
    futureBars = parseYahooChart(JSON.parse(futures.body.toString("utf8")));
    spotBars = parseYahooChart(JSON.parse(spot.body.toString("utf8")));
  } catch {
    return { futures: [], spot: [], error: "Yahoo-Antwort ist kein JSON" };
  }
  if (futureBars.error && futureBars.bars.length === 0) return { futures: [], spot: [], error: futureBars.error };
  if (spotBars.error && spotBars.bars.length === 0) return { futures: [], spot: [], error: spotBars.error };
  return {
    futures: futureBars.bars.map(bar => ({ date: bar.date, value: bar.close })),
    spot: spotBars.bars.map(bar => ({ date: bar.date, value: bar.close })),
    error: null,
  };
}

export async function buildBtcPositioningResponse(options: BuildBtcPositioningOptions = {}): Promise<BtcPositioningResponse> {
  const now = options.now ?? new Date();
  const clock = now.getTime();
  const fetchImpl = options.fetchImpl ?? fetch;
  const region = resolveRegion(options);
  const decision = binanceTransportForRegion(region.region);
  const perpHit = fresh(cache.perp, BTC_POSITIONING_CACHE_MS.perp, clock);
  const fundingHit = fresh(cache.funding, BTC_POSITIONING_CACHE_MS.funding, clock);
  const cotHit = fresh(cache.cot, BTC_POSITIONING_CACHE_MS.cot, clock);
  const basisHit = fresh(cache.basis, BTC_POSITIONING_CACHE_MS.basis, clock);

  const perp = perpHit ?? await loadPerp(fetchImpl, now, decision.transport);
  if (!perpHit && perp.oiBtc.error == null) cache.perp = { at: clock, data: perp };

  const funding = fundingHit ?? await loadFunding(fetchImpl, now, decision.transport, perp.fapiHttp === 451);
  if (!fundingHit && funding.funding.error == null) cache.funding = { at: clock, data: funding };

  const cot = cotHit ?? await loadCot(fetchImpl);
  if (!cotHit && cot.error == null) cache.cot = { at: clock, data: cot };

  const basis = basisHit ?? await loadBasis(fetchImpl, now);
  if (!basisHit && basis.error == null) cache.basis = { at: clock, data: basis };

  const fapiHttp = perp.fapiHttp ?? funding.fapiHttp;
  return assembleBtcPositioning({
    now,
    fetchedAt: now.toISOString(),
    meta: {
      renderRegion: region.region,
      renderRegionSource: region.source,
      binanceTransport: perp.transport,
      binanceReason: decision.reason,
      fapiHttp,
    },
    oiBtc: perp.oiBtc,
    oiUsd: perp.oiUsd,
    lsAccounts: perp.lsAccounts,
    lsTop: perp.lsTop,
    funding: funding.funding,
    futures: basis.futures,
    futuresError: basis.error,
    spot: basis.spot,
    cotRows: cot.rows,
    cotError: cot.error,
  });
}
