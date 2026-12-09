import type { PorterForce } from "./schema";

/**
 * K4 übernimmt den Porter-Avg.-Score aus Sektion 13.
 *
 * Feld: `moatAssessment.porterForces[].score` (shared/schema.ts, PorterForce).
 * Dieselbe Zahl zeigt MoatPorterSection als „Porter Avg. Score“:
 * arithmetisches Mittel der Kräfte, Anzeige eine Nachkommastelle.
 *
 * Skala der Quelle (shared/porter-score.ts): Bedrohung 1–5.
 * 1 = geringste Bedrohung, 5 = höchste. In S13 heißt ein Mittel ≤ 2,5
 * „Starke Position“, darüber „Moderate Position“, ab > 3,5 „Vulnerable“.
 * Ein starker Porter-Score ist hier die starke Position, also ein
 * niedriger Bedrohungswert, nicht eine hohe Zahl.
 *
 * Komponente: 0–100, höher = fragiler. Eine starke Position ist wenig fragil.
 * Die Bedrohung zeigt schon in dieselbe Richtung wie die Fragilität
 * (hoch = verletzlich). Die Abbildung dreht die Zahl deshalb nicht noch
 * einmal um, sie streckt nur die Skala:
 *
 *   Fragilität = (Mittel − PORTER_THREAT_MIN) / (PORTER_THREAT_MAX − PORTER_THREAT_MIN) × 100
 *
 *   Bedrohung 1 → 0, Bedrohung 3 → 50, Bedrohung 5 → 100.
 *
 * Kein Sektorvergleich, keine DSO/DPO-Proxys, keine Neuberechnung der Kräfte.
 * Fehlt ein endlicher Score auf der Skala 1–5, ist K4 n/a.
 */

export const PORTER_THREAT_MIN = 1;
export const PORTER_THREAT_MAX = 5;
export const FRAGILITY_COMPONENT_SCALE = 100;

const PORTER_SPAN = PORTER_THREAT_MAX - PORTER_THREAT_MIN;

export function porterThreatOnScale(score: unknown): number | null {
  if (typeof score !== "number" || !Number.isFinite(score)) return null;
  if (score < PORTER_THREAT_MIN || score > PORTER_THREAT_MAX) return null;
  return score;
}

/** Mittel der gültigen Kräfte, ungerundet. Das ist der Wert vor toFixed(1) in S13. */
export function porterAverageThreat(forces: readonly PorterForce[] | null | undefined): number | null {
  if (!forces || forces.length === 0) return null;
  const scores: number[] = [];
  for (const force of forces) {
    const score = porterThreatOnScale(force?.score);
    if (score == null) continue;
    scores.push(score);
  }
  if (scores.length === 0) return null;
  return scores.reduce((sum, score) => sum + score, 0) / scores.length;
}

/** 0–100, höher = fragiler. Eingabe muss auf der Bedrohungsskala 1–5 liegen. */
export function porterThreatToFragility(avgThreat: number): number | null {
  const threat = porterThreatOnScale(avgThreat);
  if (threat == null) return null;
  return ((threat - PORTER_THREAT_MIN) / PORTER_SPAN) * FRAGILITY_COMPONENT_SCALE;
}

/** Rückrechnung nur für die Anzeige „Porter-Avg. x,x / 5“. */
export function fragilityToPorterThreat(fragility: number): number | null {
  if (typeof fragility !== "number" || !Number.isFinite(fragility)) return null;
  if (fragility < 0 || fragility > FRAGILITY_COMPONENT_SCALE) return null;
  return PORTER_THREAT_MIN + (fragility / FRAGILITY_COMPONENT_SCALE) * PORTER_SPAN;
}

export interface PorterFragility {
  averageThreat: number;
  fragility: number;
  forceCount: number;
}

export function porterFragilityFromForces(forces: readonly PorterForce[] | null | undefined): PorterFragility | null {
  if (!forces || forces.length === 0) return null;
  let count = 0;
  for (const force of forces) {
    if (porterThreatOnScale(force?.score) != null) count += 1;
  }
  const averageThreat = porterAverageThreat(forces);
  if (averageThreat == null) return null;
  const fragility = porterThreatToFragility(averageThreat);
  if (fragility == null) return null;
  return { averageThreat, fragility, forceCount: count };
}
