/**
 * Risk-Adjusted Target der Karte 10 (Section8.tsx):
 * Analyst-PT × (1 − Σ expectedDamage / 100).
 *
 * Fazit (buildFazitSignal) und die Karte lesen diese Funktion.
 * Fehlt das Kursziel oder der Schaden, ist das Ziel n/a — kein Inverse-DCF,
 * kein decisionPerShare, kein Macro-Stress als Ersatz.
 */
import { formatCurrency } from "./currency-format";

export type Section10RiskTarget =
  | {
      status: "value";
      value: number;
      analystPt: number;
      damagePct: number;
      factor: number;
    }
  | {
      status: "na";
      reason: string;
    };

/** Summe wie Section8: leere Liste = 0. Ein nicht endlicher Posten macht die Summe unbrauchbar. */
export function sumExpectedDamage(
  risks: ReadonlyArray<{ expectedDamage?: number | null }> | null | undefined,
): number | null {
  if (!risks || risks.length === 0) return 0;
  let sum = 0;
  for (const risk of risks) {
    const damage = risk?.expectedDamage;
    if (typeof damage !== "number" || !Number.isFinite(damage)) return null;
    sum += damage;
  }
  return sum;
}

/**
 * Dieselbe Rechnung wie die Karte bei vorhandenem Analyst-PT (median > 0).
 * `analystPt` ist der Median, den Section8 als `data.analystPT?.median ?? 0` prüft.
 */
export function section10RiskAdjustedTarget(
  analystPt: number | null | undefined,
  damagePct: number | null | undefined,
): Section10RiskTarget {
  if (typeof analystPt !== "number" || !Number.isFinite(analystPt) || !(analystPt > 0)) {
    return { status: "na", reason: "kein Analysten-Kursziel" };
  }
  if (typeof damagePct !== "number" || !Number.isFinite(damagePct)) {
    return { status: "na", reason: "Expected Damage nicht verfügbar" };
  }
  const factor = 1 - damagePct / 100;
  const value = analystPt * factor;
  if (!Number.isFinite(value)) {
    return { status: "na", reason: "Risk-Adjusted Target nicht berechenbar" };
  }
  return { status: "value", value, analystPt, damagePct, factor };
}

export function section10TargetFromAnalysis(data: {
  analystPT?: { median?: number | null } | null;
  risks?: ReadonlyArray<{ expectedDamage?: number | null }> | null;
}): Section10RiskTarget {
  return section10RiskAdjustedTarget(data.analystPT?.median, sumExpectedDamage(data.risks));
}

/** Wortlaut der Entscheidungsbasis. Ziffern wie auf der Karte: formatCurrency(., 2) und toFixed. */
export function section10DecisionBasisSentence(
  target: Section10RiskTarget,
  currency?: string | null,
): string {
  switch (target.status) {
    case "value": {
      const money = (n: number) => formatCurrency(n, 2, currency);
      return `Entscheidungsbasis: Risk-Adjusted Target (${money(target.value)}) = Analyst PT (${money(target.analystPt)}) × (1 − ${target.damagePct.toFixed(1)}% Risikoabschlag) = ${money(target.analystPt)} × ${target.factor.toFixed(4)}.`;
    }
    case "na":
      return `Entscheidungsbasis: n/a — ${target.reason}.`;
    default: {
      const unreachable: never = target;
      return unreachable;
    }
  }
}
