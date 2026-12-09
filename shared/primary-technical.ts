/**
 * Indikatoren der Primärreihe (Score, Bias, Exec-Summary, PDF, Chat, Konfliktmatrix).
 * technicalIndicators ist die Chart-Reihe und kann bei einer dünnen OTC-Historie
 * die Heimatbörse sein. Fehlt das Extra-Feld, sind beide Reihen dieselbe.
 */
export function primaryTechnicalIndicators<T extends { currentStatus?: object | null }>(data: {
  technicalIndicators?: T | null;
  primaryTechnicalIndicators?: T | null;
} | null | undefined): T | null {
  if (!data) return null;
  return data.primaryTechnicalIndicators ?? data.technicalIndicators ?? null;
}
