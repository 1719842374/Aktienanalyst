/**
 * Bullen- und Bärenphasen aus Schlusskursen.
 * Zickzack mit Rückschlag-Schwellen (Lunde & Timmermann 2004).
 * Reine Funktion: kein React, kein Recharts, kein Netzwerk.
 *
 * BTC-Schwellen: Philip 09.12.2026 19:16/19:17 Europe/Madrid,
 * jede Korrektur ab −50 %. Nicht an die Zählung anpassen.
 */

export type MarketAssetClass = "crypto" | "index" | "stock" | "gold";

export interface MarketPhaseParams {
  /** Rückgang vom laufenden Hoch (Anteil), ab dem eine Bärenphase beginnt. 0,50 = −50 %. */
  bearDrawdown: number;
  /** Anstieg vom laufenden Tief (Anteil), ab dem eine Bullenphase beginnt. 0,50 = +50 %. */
  bullRally: number;
  /** Bären kürzer als so viele Kalendertage (Hoch bis Tief) werden in den Bullen eingerechnet. 0 = aus. */
  minBearDays: number;
  /** Geschlossener Bär, dessen altes Hoch binnen so vieler Tage nach dem Tief zurückerobert wird, entfällt. 0 = aus. */
  vRecoveryMergeDays: number;
  /** Unter so vielen Kalendertagen Historie: n/a. */
  minHistoryDays: number;
}

/** BTC: jede Korrektur ab −50 %, ohne Mindestlänge und ohne V-Erholung. */
export const CRYPTO_BEAR_DRAWDOWN_THRESHOLD = 0.5;
export const CRYPTO_BULL_RALLY_THRESHOLD = 0.5;
export const CRYPTO_MIN_BEAR_DAYS = 0;
export const CRYPTO_V_RECOVERY_MERGE_DAYS = 0;

export const INDEX_BEAR_DRAWDOWN_THRESHOLD = 0.2;
export const INDEX_BULL_RALLY_THRESHOLD = 0.2;
export const INDEX_MIN_BEAR_DAYS = 0;
export const INDEX_V_RECOVERY_MERGE_DAYS = 0;

export const GOLD_BEAR_DRAWDOWN_THRESHOLD = 0.2;
export const GOLD_BULL_RALLY_THRESHOLD = 0.2;
export const GOLD_MIN_BEAR_DAYS = 60;
export const GOLD_V_RECOVERY_MERGE_DAYS = 0;

/** Fallback, solange die Jahresvolatilität nicht schätzbar ist. */
export const STOCK_BEAR_DRAWDOWN_THRESHOLD = 0.35;
export const STOCK_BULL_RALLY_THRESHOLD = 0.35;
export const STOCK_MIN_BEAR_DAYS = 60;
export const STOCK_V_RECOVERY_MERGE_DAYS = 0;

/** Unter so vielen Kalendertagen Spanne: n/a. Vier Jahre. */
export const MIN_HISTORY_DAYS = 1460;

/** Anfangsstück ab Datenbeginn unter so vielen Tagen wird nicht gezeichnet. */
export const MIN_LEFT_CENSORED_DAYS = 30;

/** Einzelaktien: Schwelle = Jahresvolatilität, auf 5 % gerundet, in diesem Band. */
export const STOCK_THRESHOLD_MIN = 0.35;
export const STOCK_THRESHOLD_MAX = 0.6;
const STOCK_VOL_ROUND_STEP = 0.05;
const MIN_VOLATILITY_ROWS = 250;
const TRADING_DAYS_PER_YEAR = 252;

const DAY_MS = 86400000;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export const MARKET_PHASE_PARAMS: Record<MarketAssetClass, MarketPhaseParams> = {
  crypto: {
    bearDrawdown: CRYPTO_BEAR_DRAWDOWN_THRESHOLD,
    bullRally: CRYPTO_BULL_RALLY_THRESHOLD,
    minBearDays: CRYPTO_MIN_BEAR_DAYS,
    vRecoveryMergeDays: CRYPTO_V_RECOVERY_MERGE_DAYS,
    minHistoryDays: MIN_HISTORY_DAYS,
  },
  index: {
    bearDrawdown: INDEX_BEAR_DRAWDOWN_THRESHOLD,
    bullRally: INDEX_BULL_RALLY_THRESHOLD,
    minBearDays: INDEX_MIN_BEAR_DAYS,
    vRecoveryMergeDays: INDEX_V_RECOVERY_MERGE_DAYS,
    minHistoryDays: MIN_HISTORY_DAYS,
  },
  stock: {
    bearDrawdown: STOCK_BEAR_DRAWDOWN_THRESHOLD,
    bullRally: STOCK_BULL_RALLY_THRESHOLD,
    minBearDays: STOCK_MIN_BEAR_DAYS,
    vRecoveryMergeDays: STOCK_V_RECOVERY_MERGE_DAYS,
    minHistoryDays: MIN_HISTORY_DAYS,
  },
  gold: {
    bearDrawdown: GOLD_BEAR_DRAWDOWN_THRESHOLD,
    bullRally: GOLD_BULL_RALLY_THRESHOLD,
    minBearDays: GOLD_MIN_BEAR_DAYS,
    vRecoveryMergeDays: GOLD_V_RECOVERY_MERGE_DAYS,
    minHistoryDays: MIN_HISTORY_DAYS,
  },
};

export type PhaseKind = "bull" | "bear";

export interface MarketPhase {
  kind: PhaseKind;
  start: string;
  end: string;
  startPrice: number;
  endPrice: number;
  /** Veränderung Start→Ende als Anteil (−0,625 = −62,5 %). */
  change: number;
  days: number;
  /** Laufende Phase: Ende = letzter Kurstag, endPrice = bisheriges Extrem. */
  open: boolean;
  /** Start liegt am Beginn der Historie, nicht an einem bestätigten Pivot. */
  leftCensored: boolean;
}

export interface MarketPhaseView {
  phases: MarketPhase[];
  params: MarketPhaseParams;
  assetClass: MarketAssetClass;
  unavailableReason: string | null;
  asOf: string | null;
  /** Letzter Kurs gegen das laufende Extrem: ≤ 0 im Anstieg, ≥ 0 im Rückgang. */
  sinceExtreme: number | null;
}

export interface PricePoint {
  date: string;
  price: number | null;
}

interface Row {
  date: string;
  price: number;
}

interface Pivot {
  date: string;
  price: number;
  kind: "peak" | "trough";
  confirmed: boolean;
}

type ZigZagState = "none" | "up" | "down";

export function annualVolatility(rows: readonly { price: number }[]): number | null {
  if (rows.length < MIN_VOLATILITY_ROWS) return null;
  const returns: number[] = [];
  for (let i = 1; i < rows.length; i++) {
    const prev = rows[i - 1].price;
    const next = rows[i].price;
    if (!(prev > 0) || !(next > 0)) return null;
    returns.push(Math.log(next / prev));
  }
  if (returns.length < 2) return null;
  const mean = returns.reduce((sum, value) => sum + value, 0) / returns.length;
  const variance = returns.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (returns.length - 1);
  if (!(variance >= 0)) return null;
  return Math.sqrt(variance * TRADING_DAYS_PER_YEAR);
}

export function resolveMarketPhaseParams(
  rows: readonly { price: number }[],
  assetClass: MarketAssetClass,
): MarketPhaseParams {
  switch (assetClass) {
    case "crypto":
    case "index":
    case "gold":
      return MARKET_PHASE_PARAMS[assetClass];
    case "stock": {
      const vol = annualVolatility(rows);
      if (vol === null) return MARKET_PHASE_PARAMS.stock;
      const stepped = Math.round(vol / STOCK_VOL_ROUND_STEP) * STOCK_VOL_ROUND_STEP;
      const clamped = Math.min(STOCK_THRESHOLD_MAX, Math.max(STOCK_THRESHOLD_MIN, stepped));
      const rounded = Math.round(clamped * 100) / 100;
      return { ...MARKET_PHASE_PARAMS.stock, bearDrawdown: rounded, bullRally: rounded };
    }
    default: {
      const exhaustive: never = assetClass;
      throw new Error(`Unbekannte Asset-Klasse: ${String(exhaustive)}`);
    }
  }
}

function isRealDate(date: string): boolean {
  if (!ISO_DATE.test(date)) return false;
  const parsed = Date.parse(`${date}T00:00:00Z`);
  if (!Number.isFinite(parsed)) return false;
  return new Date(parsed).toISOString().slice(0, 10) === date;
}

export function daysBetween(start: string, end: string): number {
  return Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / DAY_MS);
}

function yearsLabel(days: number): number {
  return Math.max(0, Math.round(days / 365.25));
}

function cleanRows(points: readonly PricePoint[]): Row[] {
  const byDate = new Map<string, Row>();
  for (const point of points) {
    if (!point || !isRealDate(point.date)) continue;
    if (typeof point.price !== "number" || !Number.isFinite(point.price) || !(point.price > 0)) continue;
    byDate.set(point.date, { date: point.date, price: point.price });
  }
  return Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
}

function emptyView(assetClass: MarketAssetClass, params: MarketPhaseParams): MarketPhaseView {
  return {
    phases: [],
    params,
    assetClass,
    unavailableReason: null,
    asOf: null,
    sinceExtreme: null,
  };
}

function thresholdReason(params: MarketPhaseParams): string {
  const bear = Math.round(params.bearDrawdown * 100);
  const bull = Math.round(params.bullRally * 100);
  return `n/a — keine Bewegung über den Schwellen (\u2212${bear} % / +${bull} %)`;
}

function makePhase(
  kind: PhaseKind,
  start: Row | Pivot,
  end: Row | Pivot,
  open: boolean,
  leftCensored: boolean,
): MarketPhase {
  return {
    kind,
    start: start.date,
    end: end.date,
    startPrice: start.price,
    endPrice: end.price,
    change: end.price / start.price - 1,
    days: daysBetween(start.date, end.date),
    open,
    leftCensored,
  };
}

function zigZag(rows: readonly Row[], params: MarketPhaseParams): { pivots: Pivot[]; state: ZigZagState; peak: Row; trough: Row } | null {
  const pivots: Pivot[] = [];
  let state: ZigZagState = "none";
  let peak = rows[0];
  let trough = rows[0];
  const bearLine = (high: number) => high * (1 - params.bearDrawdown);
  const bullLine = (low: number) => low * (1 + params.bullRally);

  for (const row of rows) {
    switch (state) {
      case "none":
        if (row.price > peak.price) peak = row;
        if (row.price < trough.price) trough = row;
        if (row.price <= bearLine(peak.price)) {
          pivots.push({ ...peak, kind: "peak", confirmed: true });
          state = "down";
          trough = row;
        } else if (row.price >= bullLine(trough.price)) {
          pivots.push({ ...trough, kind: "trough", confirmed: true });
          state = "up";
          peak = row;
        }
        break;
      case "up":
        if (row.price > peak.price) peak = row;
        else if (row.price <= bearLine(peak.price)) {
          pivots.push({ ...peak, kind: "peak", confirmed: true });
          state = "down";
          trough = row;
        }
        break;
      case "down":
        if (row.price < trough.price) trough = row;
        else if (row.price >= bullLine(trough.price)) {
          pivots.push({ ...trough, kind: "trough", confirmed: true });
          state = "up";
          peak = row;
        }
        break;
      default: {
        const exhaustive: never = state;
        throw new Error(`Unbekannter Zickzack-Zustand: ${String(exhaustive)}`);
      }
    }
  }
  if (state === "none") return null;
  return { pivots, state, peak, trough };
}

function regainDays(rows: readonly Row[], indexByDate: Map<string, number>, phase: MarketPhase): number | null {
  const from = indexByDate.get(phase.end);
  if (from === undefined) return null;
  for (let i = from + 1; i < rows.length; i++) {
    if (rows[i].price >= phase.startPrice) return daysBetween(phase.end, rows[i].date);
  }
  return null;
}

function shouldDrop(
  phase: MarketPhase,
  params: MarketPhaseParams,
  rows: readonly Row[],
  indexByDate: Map<string, number>,
): boolean {
  if (phase.leftCensored) return phase.days < MIN_LEFT_CENSORED_DAYS;
  if (phase.kind !== "bear") return false;
  if (phase.days < params.minBearDays) return true;
  if (!phase.open && params.vRecoveryMergeDays > 0) {
    const regained = regainDays(rows, indexByDate, phase);
    if (regained !== null && regained < params.vRecoveryMergeDays) return true;
  }
  return false;
}

function extremeInRange(rows: readonly Row[], from: number, to: number, pickLow: boolean): number {
  let best = from;
  const end = Math.min(to, rows.length - 1);
  for (let i = from; i <= end; i++) {
    if (pickLow ? rows[i].price < rows[best].price : rows[i].price > rows[best].price) best = i;
  }
  return best;
}

export function marketPhaseView(
  points: readonly PricePoint[],
  assetClass: MarketAssetClass,
  paramsOverride?: Partial<MarketPhaseParams>,
): MarketPhaseView {
  const rows = cleanRows(points);
  const resolved = resolveMarketPhaseParams(rows, assetClass);
  const params: MarketPhaseParams = { ...resolved, ...definedOverride(paramsOverride) };
  const base = emptyView(assetClass, params);
  if (rows.length === 0) return { ...base, unavailableReason: "n/a — keine Kursdaten" };

  const span = daysBetween(rows[0].date, rows[rows.length - 1].date);
  base.asOf = rows[rows.length - 1].date;
  if (span < params.minHistoryDays) {
    const have = yearsLabel(span);
    const need = yearsLabel(params.minHistoryDays);
    return {
      ...base,
      unavailableReason: `n/a — Historie zu kurz für Marktphasen (${have} statt mindestens ${need} Jahre)`,
    };
  }

  const zig = zigZag(rows, params);
  if (!zig) return { ...base, unavailableReason: thresholdReason(params) };

  const last = rows[rows.length - 1];
  const openPivot: Pivot = zig.state === "up"
    ? { ...zig.peak, kind: "peak", confirmed: false }
    : { ...zig.trough, kind: "trough", confirmed: false };
  base.sinceExtreme = zig.state === "up"
    ? last.price / zig.peak.price - 1
    : last.price / zig.trough.price - 1;

  const sequence: Pivot[] = [...zig.pivots, openPivot];
  const phases: MarketPhase[] = [];
  const first = sequence[0];
  if (first.date > rows[0].date) {
    phases.push(makePhase(first.kind === "peak" ? "bull" : "bear", rows[0], first, false, true));
  }
  for (let i = 0; i + 1 < sequence.length; i++) {
    const start = sequence[i];
    const end = sequence[i + 1];
    phases.push(makePhase(start.kind === "trough" ? "bull" : "bear", start, end, !end.confirmed, false));
  }
  const tail = phases[phases.length - 1];
  if (tail) {
    tail.end = last.date;
    tail.days = daysBetween(tail.start, last.date);
  }

  const indexByDate = new Map(rows.map((row, index) => [row.date, index]));
  const kept: MarketPhase[] = [];
  for (const phase of phases) {
    const prev = kept[kept.length - 1];
    if (shouldDrop(phase, params, rows, indexByDate)) {
      if (prev && prev.kind === "bull" && phase.open) {
        prev.open = true;
        prev.end = phase.end;
      }
      continue;
    }
    if (prev && prev.kind === phase.kind) {
      prev.end = phase.end;
      prev.open = phase.open;
    } else {
      kept.push({ ...phase });
    }
  }

  for (const phase of kept) {
    const from = indexByDate.get(phase.start);
    const to = indexByDate.get(phase.end);
    if (from === undefined || to === undefined || to < from) continue;
    const best = extremeInRange(rows, from, to, phase.kind === "bear");
    phase.endPrice = rows[best].price;
    if (!phase.open) phase.end = rows[best].date;
    phase.days = daysBetween(phase.start, phase.end);
    phase.change = phase.endPrice / phase.startPrice - 1;
  }

  // Grenze auf das echte Extrem zwischen Phasenstart und Ende der Folgephase.
  // Das Zickzack bestätigt ein Tief erst nach der Rallye; ein tieferer Retest gehört zum Tief.
  for (let i = 0; i + 1 < kept.length; i++) {
    const current = kept[i];
    const next = kept[i + 1];
    const from = indexByDate.get(current.start);
    const to = indexByDate.get(next.end);
    if (from === undefined || to === undefined || to < from) continue;
    const best = extremeInRange(rows, from, to, current.kind === "bear");
    const boundary = rows[best];
    if (boundary.date === current.end) continue;
    if (boundary.date < current.start || boundary.date > next.end) continue;
    current.end = boundary.date;
    current.endPrice = boundary.price;
    next.start = boundary.date;
    next.startPrice = boundary.price;
  }
  for (const phase of kept) {
    phase.days = daysBetween(phase.start, phase.end);
    phase.change = phase.startPrice > 0 ? phase.endPrice / phase.startPrice - 1 : 0;
  }

  return { ...base, phases: kept };
}

function definedOverride(override?: Partial<MarketPhaseParams>): Partial<MarketPhaseParams> {
  if (!override) return {};
  const out: Partial<MarketPhaseParams> = {};
  const keys: (keyof MarketPhaseParams)[] = [
    "bearDrawdown",
    "bullRally",
    "minBearDays",
    "vRecoveryMergeDays",
    "minHistoryDays",
  ];
  for (const key of keys) {
    const value = override[key];
    if (typeof value === "number" && Number.isFinite(value)) out[key] = value;
  }
  return out;
}
