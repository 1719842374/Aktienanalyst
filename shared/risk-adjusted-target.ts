/**
 * Risk-Adjusted Target wie Karte 10 (Section8): Analyst-PT × (1 − Summe expectedDamage / 100).
 * Die Anzeige rundet den Betrag auf zwei Stellen und die Prozente auf eine Stelle.
 */
export const CARD_CURRENCIES = ["USD", "EUR", "GBP", "GBp", "GBX", "JPY", "CHF"] as const;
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
  if (typeof analystPt !== "number" || !Number.isFinite(analystPt) || analystPt <= 0) return null;
  if (typeof price !== "number" || !Number.isFinite(price) || price <= 0) return null;
  if (!allowedCurrency(currency)) return null;
  return { analystPt, price, totalDamagePct, currency };
}
