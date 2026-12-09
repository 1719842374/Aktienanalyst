/**
 * Lädt Kurs, FMP-YoY, Holdings-Schätzung, optional Shiller-Referenz, Forward und VIX.
 * FMP-Abschluss des ETF zuerst. Reicht der nicht, ist die umbasierte Top-Holdings-Schätzung g_t.
 * Shiller (S&P 500) bleibt daneben und bildet den Growth Gap nicht.
 * Multpl nur für SPY, wenn weder der ETF noch die Holdings eine Reihe liefern.
 * Nur Anzeige. Fehlende Quelle → n/a mit Grund, kein Ersatzwert.
 */
import { isFmpAvailable, fmpIncomeStatement, fmpObserved } from "./fmp";
import { adrCandidatesFor } from "./fmp-adr-map";
import { fetchYahooQuoteHtml } from "./yahoo-fundamental-fallback";
import { fetchFredVolSeries } from "./recession-markets";
import { loadEtfBars } from "./recession-ta-route";
import { fetchYahooQuoteSummaryResult, type YahooCallDiag } from "./yahoo-fetcher";
import { ttmEpsFromRatiosTtmRow, epsPrintFromRow } from "../shared/recession-market-charts";
import {
  SHILLER_EPS_FORMULA,
  SHILLER_EPS_SOURCE,
  SHILLER_IE_URL,
  decemberEarningsFromXls,
  shillerDecemberYoy,
  shillerSeriesValid,
} from "./shiller-ie";
import {
  FMP_LEGACY_NOTE,
  FORWARD_FORMULA_YAHOO_GROWTH,
  FORWARD_FORMULA_YAHOO_HTML,
  GROWTH_BOOKS,
  GROWTH_GAP_PARAMS,
  GROWTH_HOLDINGS_PARAMS,
  buildGrowthBody,
  describeAnalystEstimates,
  describeEarningsRows,
  forwardFromEps,
  epsPairFromYahooHtml,
  forwardFromYahooQuoteSummary,
  holdingsFromYahooHtml,
  indexReferenceReading,
  multplGrowthPrints,
  nextConsensusEps,
  weightsFromHoldingsPayload,
  weightedHoldingsForward,
  weightedHoldingsRealized,
  yoyFromAnnualEps,
  yoyFromAnnualEpsHoldings,
  type ForwardReading,
  type GrowthBuildInput,
  type GrowthFrequency,
  type GrowthIndex,
  type GrowthPrint,
  type HoldingGrowthRow,
  type HoldingRealizedRow,
  type IndexReference,
  type RecessionGrowthBody,
} from "../shared/recession-growth";

export const MULTPL_GROWTH_URL = "https://www.multpl.com/s-p-500-earnings-growth/table/by-quarter";
export const MULTPL_GROWTH_SOURCE = "Multpl S&P 500 Earnings Growth (current dollars, quarterly)";

export interface FmpProbeResult {
  status: number;
  json: unknown | null;
  detail: string;
}

export interface GrowthDeps {
  loadBars: (symbol: string) => Promise<{ bars: { date: string; close: number }[]; source: "fmp" | "yahoo" | null; error: string | null }>;
  fetchMultpl: () => Promise<string | null>;
  probeFmp: (path: string, params: Record<string, string>) => Promise<FmpProbeResult>;
  loadIncome: (symbol: string) => Promise<unknown>;
  loadYahooSummary: (symbol: string, modules: readonly string[], sink?: YahooCallDiag[]) => Promise<unknown | null>;
  loadYahooHtml: (symbol: string) => Promise<{ status: number | null; html: string | null; error: string | null }>;
  loadVix: (cosd: string) => Promise<{ date: string; value: number }[]>;
  /** Nur gesetzt, wenn die S&P-Datei geladen werden soll. Tests ohne dieses Feld bleiben offline. */
  fetchShiller?: () => Promise<Buffer>;
  fmpAvailable: boolean;
  today: string;
}

function clip(err: unknown): string {
  return String((err as Error)?.message ?? err).slice(0, 140);
}

function quoteHtmlShape(page: { status: number | null; html: string | null; error: string | null }): string {
  const html = page.html ?? "";
  const head = html.slice(0, 1500).toLowerCase();
  const title = (html.match(/<title[^>]*>([^<]{0,60})/i)?.[1] ?? "").replace(/\s+/g, " ").trim();
  const bits = [
    `HTTP ${page.status ?? "n/a"}`,
    `${html.length} Bytes`,
    html.includes("holdingPercent") ? "holdingPercent" : "ohne holdingPercent",
    html.charCodeAt(0) === 0x1f ? "gzip-magic" : "",
    title ? `Titel ${title}` : "",
    /consent|guce/.test(head) ? "consent" : "",
    /captcha|just a moment|cf-browser|enable javascript/.test(head) ? "challenge" : "",
    page.error ? clip(page.error) : "",
  ].filter(part => part.length > 0);
  return bits.join(", ");
}

function yearsAgo(iso: string, years: number): string {
  return `${String(Number(iso.slice(0, 4)) - years).padStart(4, "0")}${iso.slice(4)}`;
}

async function defaultFetchMultpl(): Promise<string | null> {
  try {
    const resp = await fetch(MULTPL_GROWTH_URL, {
      signal: AbortSignal.timeout(20000),
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        Accept: "text/html",
      },
    });
    if (!resp.ok) throw new Error(`Multpl HTTP ${resp.status}`);
    return resp.text();
  } catch (err) {
    const cause = (err as { cause?: { code?: string; message?: string } })?.cause;
    const extra = [cause?.code, cause?.message].filter((part): part is string => !!part).join(" ").slice(0, 80);
    const message = clip(err);
    throw new Error(extra && !message.includes(extra) ? `${message} (${extra})` : message);
  }
}

const SHILLER_FILE_TTL_MS = 24 * 60 * 60 * 1000;
let shillerFileCache: { at: number; buf: Buffer } | null = null;

export function resetShillerFileCache(): void {
  shillerFileCache = null;
}

/**
 * Tages-Cache der Shiller-Datei im Arbeitsspeicher, gleiches Muster wie der 6h-Körper-Cache
 * der Route: Treffer nach Alter, Fehlschlag wird nicht behalten. Kein Platten-Cache.
 */
export async function loadCachedShillerFile(load: () => Promise<Buffer>, now = Date.now()): Promise<Buffer> {
  if (shillerFileCache && now - shillerFileCache.at < SHILLER_FILE_TTL_MS) return shillerFileCache.buf;
  const buf = await load();
  shillerFileCache = { at: now, buf };
  return buf;
}

async function downloadShillerFile(): Promise<Buffer> {
  const resp = await fetch(SHILLER_IE_URL, { signal: AbortSignal.timeout(20000) });
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  return Buffer.from(await resp.arrayBuffer());
}

async function defaultFetchShiller(): Promise<Buffer> {
  return loadCachedShillerFile(downloadShillerFile);
}

let yahooHtmlEnabled = true;

/** Der Stub-HTTP-Lauf bleibt offline. Die Preview lässt den Loader an. */
export function setYahooHtmlEnabledForTests(on: boolean): void {
  yahooHtmlEnabled = on;
}

export function defaultGrowthDeps(today = new Date().toISOString().slice(0, 10)): GrowthDeps {
  return {
    loadBars: loadEtfBars,
    fetchMultpl: defaultFetchMultpl,
    probeFmp: (path, params) => fmpObserved(path, params),
    loadIncome: symbol => fmpIncomeStatement(symbol, 40),
    loadYahooSummary: (symbol, modules, sink) => fetchYahooQuoteSummaryResult(symbol, modules, sink),
    loadYahooHtml: async (symbol) => {
      if (!yahooHtmlEnabled) return { status: null, html: null, error: "im Test aus" };
      return fetchYahooQuoteHtml(symbol);
    },
    loadVix: cosd => fetchFredVolSeries("VIXCLS", cosd),
    fetchShiller: defaultFetchShiller,
    fmpAvailable: isFmpAvailable(),
    today,
  };
}

function epsLevels(raw: unknown): { date: string; eps: number }[] {
  if (!Array.isArray(raw)) return [];
  return raw.map(epsPrintFromRow).filter((p): p is { date: string; eps: number } => p != null);
}

interface RealizedLoad {
  prints: GrowthPrint[];
  source: string;
  error: string | null;
  frequency: GrowthFrequency | null;
  trace: string;
  estimateLabel: string | null;
}

const NOT_CONFIGURED = "n/a — keine Multpl-Reihe für diesen Index und FMP nicht konfiguriert";

/** Börsen-Suffixe der Yahoo-Holdings. Kein Share-Class-Punkt (BRK.B bleibt ein Symbol). */
const HOLDING_EXCHANGE_SUFFIXES = [".AS", ".SW", ".PA", ".DE", ".L", ".SS", ".SZ", ".HK", ".T", ".KS", ".TW", ".TO", ".MI", ".MC", ".ST", ".OL", ".HE", ".CO", ".IR", ".BR"] as const;

function fmpSymbolCandidates(symbol: string): string[] {
  const out: string[] = [symbol];
  for (const candidate of adrCandidatesFor(symbol)) {
    if (!out.includes(candidate.symbol)) out.push(candidate.symbol);
  }
  const upper = symbol.toUpperCase();
  const suffix = HOLDING_EXCHANGE_SUFFIXES.find(item => upper.endsWith(item));
  if (suffix) {
    const root = upper.slice(0, -suffix.length);
    if (root && !out.includes(root)) out.push(root);
  }
  return out;
}

async function fmpRealized(
  symbols: readonly string[],
  deps: GrowthDeps,
): Promise<RealizedLoad> {
  if (!deps.fmpAvailable) {
    return { prints: [], source: "FMP", error: NOT_CONFIGURED, frequency: null, trace: "", estimateLabel: null };
  }
  const notes: string[] = [];
  let best: GrowthPrint[] = [];
  let bestCall = "";
  for (const symbol of symbols) {
    const call = `GET /stable/income-statement?symbol=${symbol}`;
    try {
      const prints = yoyFromAnnualEps(epsLevels(await deps.loadIncome(symbol)));
      if (prints.length > best.length) {
        best = prints;
        bestCall = call;
      }
      notes.push(prints.length ? `${call} ${prints.length} YoY-Paare` : `${call} ohne YoY-Paar`);
    } catch (err) {
      notes.push(`${call} fehlgeschlagen (${clip(err)})`);
    }
  }
  if (best.length) {
    return {
      prints: best,
      source: `FMP ${bestCall} · ${REALIZED_DIRECT}`,
      error: null,
      frequency: "annual",
      trace: notes.join("; "),
      estimateLabel: null,
    };
  }
  return { prints: [], source: "FMP", error: `n/a — ${notes.join("; ")}`, frequency: null, trace: notes.join("; "), estimateLabel: null };
}

const CN_A_SHARE = /^(\d+)\.(SS|SZ)$/i;

function firmKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/\b(ltd|limited|inc|incorporated|corp|corporation|co|company|group|holdings|holding|plc|sa|ag|nv|se)\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

interface CnSearchRow { symbol: string; name: string; exchange: string }

function cnSearchRows(json: unknown): CnSearchRow[] {
  if (!Array.isArray(json)) return [];
  const out: CnSearchRow[] = [];
  for (const row of json) {
    if (!row || typeof row !== "object") continue;
    const rec = row as Record<string, unknown>;
    const symbol = typeof rec.symbol === "string" ? rec.symbol.trim().toUpperCase() : "";
    const name = typeof rec.name === "string" && rec.name.trim()
      ? rec.name.trim()
      : typeof rec.companyName === "string" ? rec.companyName.trim() : "";
    const exchange = typeof rec.exchangeShortName === "string" && rec.exchangeShortName.trim()
      ? rec.exchangeShortName.trim()
      : typeof rec.exchange === "string" ? rec.exchange.trim()
        : typeof rec.stockExchange === "string" ? rec.stockExchange.trim() : "";
    if (symbol) out.push({ symbol, name, exchange });
  }
  return out;
}

function isFmpSecondListing(row: CnSearchRow): boolean {
  const sym = row.symbol.toUpperCase();
  const ex = row.exchange.toUpperCase();
  if (sym.endsWith(".SS") || sym.endsWith(".SZ")) return false;
  if (sym.endsWith(".HK") || ex.includes("HK") || ex.includes("HONG")) return true;
  if (/(NYSE|NASDAQ|AMEX|OTC|PNK)/.test(ex)) return true;
  return !sym.includes(".") && /^[A-Z]{1,5}$/.test(sym);
}

/** Zweitnotierung nur, wenn FMP search-symbol denselben Firmennamen für das Ausgangssymbol liefert. */
export function cnSecondListings(origin: string, json: unknown): { symbol: string; note: string }[] {
  const rows = cnSearchRows(json);
  const own = rows.find(row => row.symbol === origin.toUpperCase());
  const key = own ? firmKey(own.name) : "";
  if (!own || key.length < 6) return [];
  const hk: { symbol: string; note: string }[] = [];
  const us: { symbol: string; note: string }[] = [];
  for (const row of rows) {
    if (row.symbol === own.symbol || firmKey(row.name) !== key || !isFmpSecondListing(row)) continue;
    const note = `FMP search-symbol, Name „${row.name}“, Börse ${row.exchange || "n/a"}`;
    const bucket = row.symbol.endsWith(".HK") || row.exchange.toUpperCase().includes("HK") || row.exchange.toUpperCase().includes("HONG") ? hk : us;
    if (!bucket.some(item => item.symbol === row.symbol)) bucket.push({ symbol: row.symbol, note });
  }
  return [...hk, ...us];
}

async function noteCnGate(symbol: string, code: string, deps: GrowthDeps, notes: string[]): Promise<unknown> {
  const calls: { path: string; params: Record<string, string> }[] = [
    { path: "/income-statement", params: { symbol, period: "quarter", limit: "8" } },
    { path: "/financial-growth", params: { symbol, period: "annual", limit: "5" } },
    { path: "/key-metrics", params: { symbol, period: "annual", limit: "5" } },
    { path: "/ratios", params: { symbol, period: "annual", limit: "5" } },
    { path: "/earnings", params: { symbol, limit: "5" } },
    { path: "/profile", params: { symbol } },
    { path: "/search-symbol", params: { query: code, limit: "10" } },
  ];
  let searchJson: unknown = null;
  for (const call of calls) {
    let res: FmpProbeResult;
    try {
      res = await deps.probeFmp(call.path, call.params);
    } catch (err) {
      notes.push(`${callLabel(call.path, call.params)} fehlgeschlagen (${clip(err)})`);
      continue;
    }
    const rows = Array.isArray(res.json) ? res.json.length : 0;
    const tail = res.status === 200 ? `, ${rows} Zeilen` : `: ${clip(res.detail || "leer")}`;
    notes.push(`${callLabel(call.path, call.params)} HTTP ${res.status || "n/a"}${tail}`);
    if (call.path === "/search-symbol" && res.status === 200) searchJson = res.json;
  }
  return searchJson;
}

function noteSearchRows(label: string, json: unknown, notes: string[]): void {
  const rows = cnSearchRows(json);
  const body = rows.length
    ? rows.map(row => `${row.symbol} „${row.name || "ohne Name"}“ ${row.exchange || "ohne Börse"}`).join(" | ")
    : "leer";
  notes.push(`${label}: ${body}`);
}

async function yoyFromCnSecondListing(
  symbol: string,
  deps: GrowthDeps,
  notes: string[],
  gate: { noted: boolean },
): Promise<GrowthPrint[]> {
  const match = CN_A_SHARE.exec(symbol);
  if (!match) return [];
  const code = match[1];
  let searchJson: unknown = null;
  if (!gate.noted) {
    gate.noted = true;
    searchJson = await noteCnGate(symbol, code, deps, notes);
  }
  if (searchJson == null) {
    const params = { query: code, limit: "10" };
    const label = callLabel("/search-symbol", params);
    let res: FmpProbeResult;
    try {
      res = await deps.probeFmp("/search-symbol", params);
    } catch (err) {
      notes.push(`${label} fehlgeschlagen (${clip(err)})`);
      return [];
    }
    notes.push(res.status === 200
      ? `${label} HTTP 200, ${Array.isArray(res.json) ? res.json.length : 0} Zeilen`
      : `${label} HTTP ${res.status || "n/a"}: ${clip(res.detail || "leer")}`);
    if (res.status !== 200) return [];
    searchJson = res.json;
  }
  noteSearchRows(`search-symbol ${code}`, searchJson, notes);
  let listings = cnSecondListings(symbol, searchJson);
  const own = cnSearchRows(searchJson).find(row => row.symbol === symbol.toUpperCase());
  if (!listings.length && own && firmKey(own.name).length >= 6) {
    const params = { query: own.name, limit: "10" };
    const label = callLabel("/search-name", params);
    let res: FmpProbeResult;
    try {
      res = await deps.probeFmp("/search-name", params);
    } catch (err) {
      notes.push(`${label} fehlgeschlagen (${clip(err)})`);
      res = { status: 0, json: null, detail: "" };
    }
    if (res.status === 200) {
      notes.push(`${label} HTTP 200, ${Array.isArray(res.json) ? res.json.length : 0} Zeilen`);
      noteSearchRows(`search-name ${own.name}`, res.json, notes);
      listings = cnSecondListings(symbol, [own, ...(Array.isArray(res.json) ? res.json : [])]);
    } else if (res.status) {
      notes.push(`${label} HTTP ${res.status}: ${clip(res.detail || "leer")}`);
    }
  }
  if (!listings.length) {
    notes.push(`${symbol}: FMP search nennt keine Zweitnotierung mit demselben Firmennamen`);
    return [];
  }
  for (const listing of listings) {
    const params = { symbol: listing.symbol, period: "annual", limit: "20" };
    const label = callLabel("/income-statement", params);
    let res: FmpProbeResult;
    try {
      res = await deps.probeFmp("/income-statement", params);
    } catch (err) {
      notes.push(`${label} fehlgeschlagen (${clip(err)})`);
      continue;
    }
    if (res.status !== 200 || !Array.isArray(res.json)) {
      notes.push(`${label} statt ${symbol} (${listing.note}) HTTP ${res.status || "n/a"}: ${clip(res.detail || "leer")}`);
      continue;
    }
    const prints = yoyFromAnnualEpsHoldings(epsLevels(res.json));
    notes.push(`Zweitnotierung ${symbol} → ${listing.symbol} (${listing.note}) · ${label} HTTP 200, ${res.json.length} Zeilen, ${prints.length} YoY`);
    if (prints.length) return prints;
  }
  return [];
}

async function yoyForHolding(symbol: string, deps: GrowthDeps, notes: string[], gate: { noted: boolean }): Promise<GrowthPrint[]> {
  const candidates = fmpSymbolCandidates(symbol);
  for (let i = 0; i < candidates.length; i++) {
    const candidate = candidates[i];
    const params = { symbol: candidate, period: "annual", limit: "20" };
    const label = callLabel("/income-statement", params);
    let res: FmpProbeResult;
    try {
      res = await deps.probeFmp("/income-statement", params);
    } catch (err) {
      notes.push(`${label} fehlgeschlagen (${clip(err)})`);
      return [];
    }
    if (res.status !== 200 || !Array.isArray(res.json)) {
      const detail = clip(res.detail || "leer");
      const via = candidate === symbol ? label : `${label} (statt ${symbol})`;
      notes.push(`${via} HTTP ${res.status || "n/a"}: ${detail}`);
      if (res.status === 401 || res.status === 403) return [];
      if (i < candidates.length - 1 && (res.status === 402 || res.status === 404 || res.status === 400)) continue;
      return yoyFromCnSecondListing(symbol, deps, notes, gate);
    }
    const prints = yoyFromAnnualEpsHoldings(epsLevels(res.json));
    const via = candidate === symbol ? label : `${label} statt ${symbol}`;
    notes.push(`${via} HTTP 200, ${res.json.length} Zeilen, ${prints.length} YoY`);
    if (prints.length) return prints;
    if (i < candidates.length - 1) continue;
    return yoyFromCnSecondListing(symbol, deps, notes, gate);
  }
  return yoyFromCnSecondListing(symbol, deps, notes, gate);
}

async function holdingsRealized(index: GrowthIndex, deps: GrowthDeps): Promise<RealizedLoad> {
  if (!deps.fmpAvailable) {
    return { prints: [], source: "FMP Holdings", error: NOT_CONFIGURED, frequency: null, trace: "", estimateLabel: null };
  }
  const book = await weightsFor(index, deps);
  const trace = book.notes.join("; ");
  if (!book.weights.length) {
    return {
      prints: [],
      source: "FMP Holdings",
      error: `n/a — keine Holdings-Gewichte. ${trace}`.trim(),
      frequency: null,
      trace,
      estimateLabel: null,
    };
  }
  const incomeNotes: string[] = [];
  const rows: HoldingRealizedRow[] = [];
  const gate = { noted: false };
  for (const row of book.weights) {
    if (incomeNotes.some(line => /HTTP 401|HTTP 403/.test(line))) break;
    const prints = await yoyForHolding(row.symbol, deps, incomeNotes, gate);
    rows.push({ symbol: row.symbol, weight: row.weight, prints });
  }
  const weighted = weightedHoldingsRealized(rows, deps.today);
  const incomeTrace = incomeNotes.join("; ");
  if (!weighted.available) {
    return { prints: [], source: "FMP Holdings", error: `${weighted.reason}. ${incomeTrace}`.trim(), frequency: null, trace: incomeTrace, estimateLabel: null };
  }
  let source = `${weighted.note} · Gewichte ${book.origin} · ${weighted.used.join(", ")}`;
  const mapped = incomeNotes.filter(line => line.startsWith("Zweitnotierung "));
  if (mapped.length) {
    const used = rows.filter(r => Number.isFinite(r.weight) && r.weight > 0 && r.prints.length > 0);
    const included = used.reduce((sum, r) => sum + r.weight, 0);
    const largest = used.reduce((max, r) => Math.max(max, r.weight), 0);
    const rule = included > largest ? "erfüllt" : "nicht erfüllt";
    source += ` · ${mapped.join(" · ")} · Regel belegtes Gewicht > größte Position: ${rule} (belegt ${included}, größte ${largest})`;
  }
  return {
    prints: weighted.prints,
    source,
    error: null,
    frequency: "annual",
    trace: [trace, incomeTrace].filter(part => part.length > 0).join(" || "),
    estimateLabel: weighted.label,
  };
}

async function multplRealized(deps: GrowthDeps, prior: string): Promise<RealizedLoad> {
  try {
    const html = await deps.fetchMultpl();
    const prints = multplGrowthPrints(html ?? "");
    if (prints.length) {
      return {
        prints,
        source: `${MULTPL_GROWTH_SOURCE} · Fallback (${prior})`,
        error: null,
        frequency: "quarterly",
        trace: prior,
        estimateLabel: null,
      };
    }
    return { prints: [], source: MULTPL_GROWTH_SOURCE, error: "Multpl S&P-500-Gewinnwachstum leer", frequency: null, trace: prior, estimateLabel: null };
  } catch (err) {
    return {
      prints: [],
      source: MULTPL_GROWTH_SOURCE,
      error: `Multpl nicht erreichbar (${clip(err)})`,
      frequency: null,
      trace: prior,
      estimateLabel: null,
    };
  }
}

function preferRealized(candidates: RealizedLoad[]): RealizedLoad {
  const ranked = candidates
    .filter(item => item.prints.length > 0)
    .sort((a, b) => b.prints.length - a.prints.length);
  if (ranked.length) return ranked[0];
  const reasons = candidates.map(item => item.error).filter((item): item is string => !!item);
  return {
    prints: [],
    source: candidates[0]?.source || "FMP",
    error: reasons.length ? reasons.join(" ") : "n/a — kein Gewinnwachstums-Druck",
    frequency: null,
    trace: candidates.map(item => item.trace).filter(Boolean).join(" || "),
    estimateLabel: null,
  };
}

async function loadRealized(index: GrowthIndex, deps: GrowthDeps): Promise<RealizedLoad> {
  const book = GROWTH_BOOKS[index];
  const direct = await fmpRealized(book.fmpSymbols, deps);
  if (direct.prints.length >= GROWTH_GAP_PARAMS.minPrints) return direct;
  const holdings = await holdingsRealized(index, deps);
  if (holdings.prints.length >= GROWTH_GAP_PARAMS.minPrints) return holdings;
  const prior = `FMP direkt ${direct.prints.length} und Holdings ${holdings.prints.length} Drucke, weniger als ${GROWTH_GAP_PARAMS.minPrints}`;
  if (index === "SPY") {
    const multpl = await multplRealized(deps, prior);
    if (multpl.prints.length >= GROWTH_GAP_PARAMS.minPrints) return multpl;
    const best = preferRealized([holdings, direct, multpl]);
    if (!best.error && multpl.error) {
      return { ...best, trace: [best.trace, multpl.error].filter(part => part.length > 0).join(" || ") };
    }
    return best;
  }
  return preferRealized([holdings, direct]);
}

const REALIZED_DIRECT = "Formel g_t = EPS_t / EPS_{t−1} − 1";

function callLabel(path: string, params: Record<string, string>): string {
  const q = new URLSearchParams(params).toString();
  return `GET /stable${path}${q ? `?${q}` : ""}`;
}

function memoProbe(probe: GrowthDeps["probeFmp"]): GrowthDeps["probeFmp"] {
  const cache = new Map<string, Promise<FmpProbeResult>>();
  return (path, params) => {
    const key = `${path}?${new URLSearchParams(params).toString()}`;
    const hit = cache.get(key);
    if (hit) return hit;
    const pending = probe(path, params);
    cache.set(key, pending);
    return pending;
  };
}

interface WeightBook {
  weights: { symbol: string; weight: number }[];
  origin: string;
  notes: string[];
}

const weightMemo = new WeakMap<GrowthDeps, Map<GrowthIndex, Promise<WeightBook>>>();

async function fetchWeightBook(index: GrowthIndex, deps: GrowthDeps): Promise<WeightBook> {
  const notes: string[] = [];
  const book = GROWTH_BOOKS[index];
  const holdLabel = callLabel("/etf/holdings", { symbol: book.etf });
  try {
    const held = await deps.probeFmp("/etf/holdings", { symbol: book.etf });
    const parsed = weightsFromHoldingsPayload(held.json).slice(0, GROWTH_HOLDINGS_PARAMS.maxNames);
    if (held.status === 200 && parsed.length) {
      notes.push(`${holdLabel} HTTP 200, ${parsed.length} Gewichte`);
      return { weights: parsed, origin: "FMP /stable/etf/holdings", notes };
    }
    notes.push(`${holdLabel} HTTP ${held.status || "n/a"}: ${held.detail || "keine Gewichte"}`);
  } catch (err) {
    notes.push(`${holdLabel} fehlgeschlagen (${clip(err)})`);
  }
  try {
    const sink: YahooCallDiag[] = [];
    const yahoo = await deps.loadYahooSummary(book.etf, ["topHoldings"], sink);
    const parsed = weightsFromHoldingsPayload(yahoo).slice(0, GROWTH_HOLDINGS_PARAMS.maxNames);
    if (parsed.length) {
      notes.push(`Yahoo topHoldings ${book.etf}: ${parsed.length} Gewichte`);
      return { weights: parsed, origin: "Yahoo quoteSummary topHoldings", notes };
    }
    notes.push(sink.length ? yahooMiss(book.etf, sink) : `Yahoo topHoldings ${book.etf}: keine Gewichte`);
  } catch (err) {
    notes.push(`Yahoo topHoldings ${book.etf} fehlgeschlagen (${clip(err)})`);
  }
  if (deps.loadYahooHtml) {
    try {
      const first = await deps.loadYahooHtml(book.etf);
      let parsed = holdingsFromYahooHtml(first.html ?? "").slice(0, GROWTH_HOLDINGS_PARAMS.maxNames);
      let page = first;
      if (!parsed.length) {
        page = await deps.loadYahooHtml(book.etf);
        parsed = holdingsFromYahooHtml(page.html ?? "").slice(0, GROWTH_HOLDINGS_PARAMS.maxNames);
      }
      if (parsed.length) {
        notes.push(`Yahoo Quote-HTML ${book.etf}: ${parsed.length} Gewichte`);
        return { weights: parsed, origin: "Yahoo Quote-HTML topHoldings (keyless, HTTP/2)", notes };
      }
      notes.push(`Yahoo Quote-HTML ${book.etf}: ${quoteHtmlShape(first)}; zweiter Versuch ${quoteHtmlShape(page)}`);
    } catch (err) {
      notes.push(`Yahoo Quote-HTML ${book.etf} fehlgeschlagen (${clip(err)})`);
    }
  }
  return { weights: [], origin: "", notes };
}

function weightsFor(index: GrowthIndex, deps: GrowthDeps): Promise<WeightBook> {
  let bucket = weightMemo.get(deps);
  if (!bucket) {
    bucket = new Map();
    weightMemo.set(deps, bucket);
  }
  const hit = bucket.get(index);
  if (hit) return hit;
  const pending = fetchWeightBook(index, deps);
  bucket.set(index, pending);
  return pending;
}

/** Stabiler Konsens. Bei HTTP 402 zusätzlich ohne limit und ohne period, damit das Symbol vom Parameter zu trennen ist. */
async function probeConsensus(symbol: string, deps: GrowthDeps, notes: string[]): Promise<unknown | null> {
  const variants: Record<string, string>[] = [
    { symbol, period: "annual", limit: "8" },
    { symbol, period: "annual" },
    { symbol, limit: "8" },
    { symbol },
  ];
  let saw402 = false;
  for (let i = 0; i < variants.length; i++) {
    if (i > 0 && !saw402) break;
    const params = variants[i];
    const label = callLabel("/analyst-estimates", params);
    try {
      const res = await deps.probeFmp("/analyst-estimates", params);
      const shape = res.status === 200 ? describeAnalystEstimates(res.json, deps.today) : res.detail;
      const line = i === 0 || res.status !== 402
        ? `${label} HTTP ${res.status || "n/a"}${shape ? `: ${shape}` : ""}`
        : `${label} HTTP 402 (Parameter geändert, gleicher Gate)`;
      notes.push(line);
      if (res.status === 402) saw402 = true;
      else saw402 = false;
      if (res.status === 200 && nextConsensusEps(res.json, deps.today)) return res.json;
      if (res.status !== 402) break;
    } catch (err) {
      notes.push(`${label} fehlgeschlagen (${clip(err)})`);
      break;
    }
  }
  const fin = { symbol, period: "annual", limit: "8" };
  const finLabel = callLabel("/financial-estimates", fin);
  try {
    const res = await deps.probeFmp("/financial-estimates", fin);
    const shape = res.status === 200 ? describeAnalystEstimates(res.json, deps.today) : res.detail;
    notes.push(`${finLabel} HTTP ${res.status || "n/a"}${shape ? `: ${shape}` : ""}`);
    if (res.status === 200 && nextConsensusEps(res.json, deps.today)) return res.json;
  } catch (err) {
    notes.push(`${finLabel} fehlgeschlagen (${clip(err)})`);
  }
  return null;
}

async function ttmOf(symbol: string, deps: GrowthDeps, notes: string[]): Promise<number | null> {
  const label = callLabel("/ratios-ttm", { symbol });
  try {
    const res = await deps.probeFmp("/ratios-ttm", { symbol });
    const ttm = ttmEpsFromRatiosTtmRow(res.json);
    if (res.status !== 200 || ttm == null) {
      notes.push(`${label} HTTP ${res.status || "n/a"}: ${res.status === 200 ? "kein netIncomePerShareTTM" : res.detail}`);
    }
    return ttm;
  } catch (err) {
    notes.push(`${label} fehlgeschlagen (${clip(err)})`);
    return null;
  }
}

function yahooMiss(symbol: string, sink: YahooCallDiag[]): string {
  const detail = sink.map(d => `${d.stage} ${d.status ?? "-"} ${d.detail}`).join("; ");
  return detail
    ? `n/a — Yahoo quoteSummary ${symbol}: ${detail}`
    : `n/a — Yahoo quoteSummary ${symbol} leer`;
}

async function yahooForward(symbol: string, deps: GrowthDeps): Promise<ForwardReading> {
  const source = `Yahoo quoteSummary earningsTrend + defaultKeyStatistics.trailingEps ${symbol} (keyless)`;
  const sink: YahooCallDiag[] = [];
  try {
    const raw = await deps.loadYahooSummary(symbol, ["earningsTrend", "defaultKeyStatistics"], sink);
    if (!raw) return { available: false, reason: yahooMiss(symbol, sink) };
    return forwardFromYahooQuoteSummary(raw, deps.today, source);
  } catch (err) {
    return { available: false, reason: `n/a — Yahoo earningsTrend ${symbol} fehlgeschlagen (${clip(err)})` };
  }
}

async function growthForHolding(
  symbol: string,
  deps: GrowthDeps,
  notes: string[],
): Promise<{ gFwdPct: number | null; via: string }> {
  const raw = await probeConsensus(symbol, deps, notes);
  const consensus = raw ? nextConsensusEps(raw, deps.today) : null;
  let yahooHit: ForwardReading | null = null;
  const yahooOnce = async () => {
    if (!yahooHit) yahooHit = await yahooForward(symbol, deps);
    return yahooHit;
  };
  if (consensus) {
    const ttm = await ttmOf(symbol, deps, notes);
    if (ttm != null) {
      const forward = forwardFromEps(consensus.eps, ttm, consensus.date, "FMP");
      if (forward.available) return { gFwdPct: forward.gFwdPct, via: "FMP" };
      notes.push(`${symbol}: ${forward.reason}`);
    } else {
      const yahooTtm = await yahooOnce();
      if (yahooTtm.available && yahooTtm.epsTtm != null) {
        const forward = forwardFromEps(consensus.eps, yahooTtm.epsTtm, consensus.date, "FMP epsAvg + Yahoo trailingEps");
        if (forward.available) return { gFwdPct: forward.gFwdPct, via: "FMP epsAvg + Yahoo trailingEps" };
      }
    }
  }
  const yahoo = await yahooOnce();
  if (!yahoo.available && deps.loadYahooHtml) {
    try {
      const page = await deps.loadYahooHtml(symbol);
      const pair = epsPairFromYahooHtml(page.html ?? "");
      const htmlFwd = forwardFromEps(
        pair.forward,
        pair.trailing,
        deps.today,
        `Yahoo Quote-HTML ${symbol} (keyless, HTTP/2)`,
        FORWARD_FORMULA_YAHOO_HTML,
      );
      if (htmlFwd.available) return { gFwdPct: htmlFwd.gFwdPct, via: "Yahoo Quote-HTML" };
      notes.push(`${symbol}: ${page.error ?? htmlFwd.reason}`);
    } catch (err) {
      notes.push(`${symbol}: Yahoo Quote-HTML fehlgeschlagen (${clip(err)})`);
    }
  }
  if (yahoo.available) {
    const via = yahoo.formula === FORWARD_FORMULA_YAHOO_GROWTH ? "Yahoo earningsTrend growth" : "Yahoo earningsTrend";
    return { gFwdPct: yahoo.gFwdPct, via };
  }
  notes.push(`${symbol}: ${yahoo.reason}`);
  return { gFwdPct: null, via: "" };
}

async function loadForward(index: GrowthIndex, deps: GrowthDeps): Promise<{ forward: ForwardReading; trace: string }> {
  const notes: string[] = [FMP_LEGACY_NOTE];
  const book = GROWTH_BOOKS[index];
  if (!deps.fmpAvailable) {
    notes.push("FMP nicht konfiguriert");
  } else {
    for (const symbol of book.fmpSymbols) {
      const raw = await probeConsensus(symbol, deps, notes);
      const consensus = raw ? nextConsensusEps(raw, deps.today) : null;
      if (!consensus) continue;
      const ttm = await ttmOf(symbol, deps, notes);
      const forward = forwardFromEps(
        consensus.eps,
        ttm,
        consensus.date,
        `FMP ${callLabel("/analyst-estimates", { symbol, period: "annual", limit: "8" })} + ${callLabel("/ratios-ttm", { symbol })}`,
      );
      if (forward.available) return { forward, trace: notes.join("; ") };
      notes.push(`${symbol}: ${forward.reason}`);
    }
    const earnLabel = callLabel("/earnings", { symbol: book.etf });
    try {
      const earned = await deps.probeFmp("/earnings", { symbol: book.etf });
      const shape = earned.status === 200 ? describeEarningsRows(earned.json, deps.today) : earned.detail;
      notes.push(`${earnLabel} HTTP ${earned.status || "n/a"}${shape ? `: ${shape}` : ""}`);
    } catch (err) {
      notes.push(`${earnLabel} fehlgeschlagen (${clip(err)})`);
    }
    const bookWeights = await weightsFor(index, deps);
    notes.push(...bookWeights.notes);
    const weights = bookWeights.weights;
    const weightOrigin = bookWeights.origin;
    if (weights.length) {
      const rows: HoldingGrowthRow[] = [];
      const vias = new Set<string>();
      for (const row of weights) {
        const grown = await growthForHolding(row.symbol, deps, notes);
        if (grown.via) vias.add(grown.via);
        rows.push({ symbol: row.symbol, weight: row.weight, gFwdPct: grown.gFwdPct });
      }
      const weighted = weightedHoldingsForward(rows);
      if (weighted.available) {
        const via = Array.from(vias).join(" + ") || "FMP";
        return {
          forward: {
            available: true,
            gFwdPct: weighted.gFwdPct,
            epsConsensus: null,
            epsTtm: null,
            asOf: deps.today,
            source: `${via} · Gewichte ${weightOrigin} · ${weighted.note} · ${weighted.used.join(", ")}`,
            formula: weighted.formula,
          },
          trace: notes.join("; "),
        };
      }
      notes.push(weighted.reason);
    }
  }
  for (const symbol of book.fmpSymbols) {
    const yahoo = await yahooForward(symbol, deps);
    if (yahoo.available) return { forward: yahoo, trace: notes.join("; ") };
    notes.push(`${symbol}: ${yahoo.reason}`);
  }
  const reason = shortForwardReason(notes);
  return { forward: { available: false, reason }, trace: notes.join("; ") };
}

function shortForwardReason(notes: string[]): string {
  const pick = (re: RegExp) => notes.find(n => re.test(n));
  const chosen = [
    pick(/analyst-estimates\?symbol=SPY/),
    pick(/analyst-estimates\?symbol=(%5E|\^)GSPC[^;]*limit=8/),
    pick(/etf\/holdings/),
    pick(/Quote-HTML|crumb|earningsTrend fehlt|topHoldings|FMP nicht konfiguriert/),
  ].filter((line): line is string => !!line).map(line => line.slice(0, 220));
  const body = (chosen.length ? chosen : notes.slice(0, 2)).join("; ");
  return `n/a — Forward-Konsens: ${body}`;
}

function latestPrintDate(prints: GrowthPrint[]): string | null {
  let latest: string | null = null;
  for (const print of prints) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(print.date)) continue;
    if (!latest || print.date > latest) latest = print.date;
  }
  return latest;
}

async function loadIndexReference(index: GrowthIndex, deps: GrowthDeps, estimateAsOf: string | null): Promise<IndexReference | null> {
  if (index !== "SPY" || !deps.fetchShiller) return null;
  try {
    const rows = decemberEarningsFromXls(await deps.fetchShiller());
    const yoy = shillerSeriesValid(rows) ? shillerDecemberYoy(rows) : [];
    return indexReferenceReading(
      yoy.length ? yoy[yoy.length - 1] : null,
      shillerSeriesValid(rows),
      estimateAsOf,
      deps.today,
      SHILLER_EPS_SOURCE,
      SHILLER_EPS_FORMULA,
    );
  } catch (err) {
    return { available: false, reason: `n/a — Shiller-Datei: ${clip(err)}` };
  }
}

export async function loadRecessionGrowth(index: GrowthIndex, deps: GrowthDeps = defaultGrowthDeps()): Promise<RecessionGrowthBody> {
  const book = GROWTH_BOOKS[index];
  const shared: GrowthDeps = { ...deps, probeFmp: memoProbe(deps.probeFmp) };
  const [bars, realized, forward, vix] = await Promise.all([
    shared.loadBars(book.etf).catch(err => ({ bars: [] as { date: string; close: number }[], source: null, error: `n/a — Kurs: ${clip(err)}` })),
    loadRealized(index, shared),
    loadForward(index, shared),
    index === "SPY"
      ? deps.loadVix(yearsAgo(deps.today, GROWTH_GAP_PARAMS.medianWindowYears + 1)).then(
          points => ({ points, error: null as string | null }),
          err => ({ points: [] as { date: string; value: number }[], error: `n/a — VIX: ${clip(err)}` }),
        )
      : Promise.resolve({
          points: [] as { date: string; value: number }[],
          error: `n/a — VIX-Spike nur über FRED VIXCLS am S&P 500, nicht an ${book.etf}`,
        }),
  ]);
  const input: GrowthBuildInput = {
    index,
    price: bars.bars.map(b => ({ date: b.date, close: b.close })),
    priceSource: bars.source,
    priceError: bars.bars.length ? null : (bars.error ?? "n/a — kein Kurs"),
    realized: realized.prints,
    realizedSource: realized.source,
    realizedError: realized.error,
    realizedFrequency: realized.frequency,
    forward: forward.forward,
    consensusTrace: [forward.trace, realized.trace].filter(part => part.length > 0).join(" || "),
    vixPoints: vix.points,
    vixSource: "FRED VIXCLS",
    vixError: vix.error,
    estimateLabel: realized.estimateLabel,
    indexReference: await loadIndexReference(index, deps, latestPrintDate(realized.prints)),
  };
  return buildGrowthBody(input);
}
