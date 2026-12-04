/**
 * Risk-Adjusted Target wie Karte 10 (Section8): Analyst-PT × (1 − Summe expectedDamage / 100).
 * Betrag und Prozente werden mit derselben Formatierung gesprochen, die die Karte zeigt.
 */
import { formatCurrency } from "./currency-format";

export const CARD_CURRENCIES = ["USD", "EUR", "GBP", "GBp", "GBX", "JPY", "CHF"] as const;
/** Kurs und Analyst-PT bleiben in diesem Rahmen. Darüber bricht die Sprechform. */
export const CARD_AMOUNT_MAX = 1e9;
/** Wie lange der Podcast auf refresh-risks und die KI-Erklärung derselben Karte wartet. */
export const CARD_REFRESH_WAIT_MS = 15_000;
export type CardCurrency = (typeof CARD_CURRENCIES)[number];

const CURRENCY_SPEECH: Record<CardCurrency, { de: string; en: string; enOne: string }> = {
  USD: { de: "Dollar", en: "dollars", enOne: "dollar" },
  EUR: { de: "Euro", en: "euros", enOne: "euro" },
  GBP: { de: "Pfund", en: "pounds", enOne: "pound" },
  GBp: { de: "Pence", en: "pence", enOne: "pence" },
  GBX: { de: "Pence", en: "pence", enOne: "pence" },
  JPY: { de: "Yen", en: "yen", enOne: "yen" },
  CHF: { de: "Franken", en: "francs", enOne: "franc" },
};

export function cardCurrencySpeech(currency: string, language: "de" | "en", one: boolean): string | null {
  const words = CURRENCY_SPEECH[currency as CardCurrency];
  if (!words) return null;
  if (language === "de") return words.de;
  return one ? words.enOne : words.en;
}

export interface RiskAdjustedTarget {
  /** Ungefiltertes Produkt, wie Section8 es an formatCurrency übergibt. */
  target: number;
  /** 1 − Schaden/100, wie die Karte mit toFixed(4) zeigt. */
  factor: number;
  vsPricePct: number;
  vsPtPct: number;
  ptVsPricePct: number;
}

export function riskAdjustedTarget(analystPt: number, totalDamagePct: number, price: number): RiskAdjustedTarget {
  const factor = 1 - totalDamagePct / 100;
  const target = analystPt * factor;
  return {
    target,
    factor,
    vsPricePct: (target / price - 1) * 100,
    vsPtPct: analystPt > 0 ? (target / analystPt - 1) * 100 : 0,
    ptVsPricePct: (analystPt / price - 1) * 100,
  };
}

export interface PodcastCardValuation {
  analystPt: number;
  price: number;
  totalDamagePct: number;
  currency: CardCurrency;
}

function damageInRange(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100;
}

function amountInRange(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 && value <= CARD_AMOUNT_MAX;
}

/**
 * Dieselbe Zeichenkette wie formatCurrency(..., 2) auf Karte 10.
 * Nicht endliche Beträge bleiben `$0.00`: safeNum auf main 0f9335e8 hat NaN und Infinity so gezeigt, nicht als NaN.
 */
export function cardMoneyLabel(value: number, currency?: string | null): string {
  return formatCurrency(value, 2, currency);
}

/**
 * Eine Nachkommastelle wie Number#toFixed(1) auf main.
 * NaN hat toFixed dort als Text „NaN“ gezeigt; die Karte sagt dafür n/a.
 * Infinity bleibt „Infinity“, wie toFixed es auf main geliefert hat.
 */
export function cardPercentLabel(value: number): string {
  if (Number.isNaN(value)) return "n/a";
  return value.toFixed(1);
}

/** Fertige Prozentzeile der Karte, inklusive Vorzeichen und Prozentzeichen. NaN ist n/a ohne Zeichen. */
export function cardPercentLine(value: number, signed: boolean): string {
  const label = cardPercentLabel(value);
  if (label === "n/a") return "n/a";
  const body = signed && value >= 0 ? `+${label}` : label;
  return `${body}%`;
}

/** Ziffern von cardMoneyLabel, ohne Währungssymbol und ohne Tausenderzeichen. */
export function cardMoneyParts(value: number): { negative: boolean; int: number; cents: number } | null {
  if (!Number.isFinite(value)) return null;
  const label = Math.abs(value).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
    useGrouping: false,
  });
  const [whole, frac] = label.split(".");
  const int = Number(whole);
  const cents = Number(frac);
  if (!Number.isInteger(int) || !Number.isInteger(cents) || cents < 0 || cents > 99) return null;
  return { negative: value < 0, int, cents };
}

/** Ziffern von cardPercentLabel. */
export function cardPercentParts(value: number): { negative: boolean; whole: number; tenth: number } | null {
  if (!Number.isFinite(value)) return null;
  const label = value.toFixed(1);
  const negative = label.startsWith("-");
  const [whole, frac] = label.slice(negative ? 1 : 0).split(".");
  const int = Number(whole);
  const tenth = Number(frac);
  if (!Number.isInteger(int) || !Number.isInteger(tenth) || tenth < 0 || tenth > 9) return null;
  return { negative, whole: int, tenth };
}

function allowedCurrency(value: unknown): value is CardCurrency {
  return typeof value === "string" && (CARD_CURRENCIES as readonly string[]).includes(value.trim());
}

/** Inputs, die Section8 gerade rendert. Ungültig → null, kein erfundener Satz. */
export function parsePodcastCard(data: unknown): PodcastCardValuation | null {
  if (!data || typeof data !== "object") return null;
  const row = data as {
    analystPt?: unknown;
    price?: unknown;
    totalDamagePct?: unknown;
    currency?: unknown;
    risks?: unknown;
    analystPT?: { median?: unknown };
    currentPrice?: unknown;
  };
  let totalDamagePct = row.totalDamagePct;
  if (totalDamagePct == null && Array.isArray(row.risks)) {
    if (row.risks.length === 0) return null;
    let sum = 0;
    for (const risk of row.risks) {
      const damage = risk && typeof risk === "object" ? (risk as { expectedDamage?: unknown }).expectedDamage : null;
      if (!damageInRange(damage)) return null;
      sum += damage;
    }
    totalDamagePct = sum;
  }
  const analystPt = row.analystPt ?? row.analystPT?.median;
  const price = row.price ?? row.currentPrice;
  const currency = typeof row.currency === "string" ? row.currency.trim() : row.currency;
  if (!damageInRange(totalDamagePct)) return null;
  if (!amountInRange(analystPt) || !amountInRange(price)) return null;
  if (!allowedCurrency(currency)) return null;
  return { analystPt, price, totalDamagePct, currency };
}

/**
 * Sichtbare Karte 10, sobald ein Analyst-PT vorliegt (median > 0).
 * totalDamagePct ist die Summe der Karte (`reduce` mit `+`): ein nicht endlicher
 * Einzelposten macht die Summe NaN, genau wie Section8. Ohne PT: null.
 * currency ist targetCcy der Karte (bei PT die Listing-Währung).
 */
export interface ShownCardTarget {
  analystPt: number;
  totalDamagePct: number;
  price: number;
  currency: string | null | undefined;
}

export function shownCardTarget(
  analystPt: number | null | undefined,
  totalDamagePct: number,
  price: number,
  currency: string | null | undefined,
): ShownCardTarget | null {
  const pt = typeof analystPt === "number" ? analystPt : 0;
  if (!(pt > 0)) return null;
  return { analystPt: pt, totalDamagePct, price, currency };
}

export function shownCardTargetFromAnalysis(data: {
  analystPT?: { median?: number | null } | null;
  risks?: ReadonlyArray<{ expectedDamage: number }> | null;
  currentPrice: number;
  currency?: string | null;
}): ShownCardTarget | null {
  const totalDamagePct = (data.risks ?? []).reduce((sum, risk) => sum + risk.expectedDamage, 0);
  return shownCardTarget(data.analystPT?.median, totalDamagePct, data.currentPrice, data.currency);
}
