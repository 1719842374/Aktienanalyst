/**
 * Nachladen, solange GET /api/analyze-btc/positioning nicht ready ist.
 * Dasselbe Muster wie die Gold-Analyse: unfertige Daten sind sofort veraltet
 * und werden im Abstand von GOLD_FALLBACK_REFETCH_MS neu geholt.
 * Eine ready-Antwort beendet das Intervall.
 */

export const BTC_POSITIONING_POLL_MS = 15_000;

/** Fertige Antwort. Dieselbe Frist wie bisher im Hook, nur für status ready. */
export const BTC_POSITIONING_READY_STALE_MS = 15 * 60 * 1000;

/**
 * Obergrenze der Nicht-ready-Antworten.
 * Der erste Vision-Backfill auf der Preview brauchte etwa 50 s, jeder weitere
 * Abruf danach etwa 4 s. Acht Antworten im 15-s-Takt decken das ab.
 * Danach zeigt das Pane den bestehenden Fehler statt des Skeletons.
 */
export const BTC_POSITIONING_MAX_POLLS = 8;

const POLL_CAP_NAME = "BtcPositioningPollCap";

export type PositioningPollStatus = "ready" | "backfilling" | "error";

export interface PositioningPollCursor {
  nonReadyCount: number;
}

export interface PositioningPollStep<T> {
  data: T | null;
  error: Error | null;
}

export function btcPositioningPollCapError(status: string): Error {
  const error = new Error(
    `Nach ${BTC_POSITIONING_MAX_POLLS} Abrufen kein fertiger Stand (${status}). Die Karte wartet nicht weiter.`,
  );
  error.name = POLL_CAP_NAME;
  return error;
}

export function isBtcPositioningPollCap(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if (error.name === POLL_CAP_NAME) return true;
  return error.message.startsWith(`Nach ${BTC_POSITIONING_MAX_POLLS} Abrufen kein fertiger Stand`);
}

export function btcPositioningStaleTime(data: { status?: string } | null | undefined): number {
  return data?.status === "ready" ? BTC_POSITIONING_READY_STALE_MS : 0;
}

/** Ready und die Obergrenze beenden das Intervall. Sonst nur, wenn schon eine Nicht-ready-Antwort da ist. */
export function btcPositioningRefetchInterval(
  data: { status?: string } | null | undefined,
  error: unknown,
): number | false {
  if (data?.status === "ready") return false;
  if (isBtcPositioningPollCap(error)) return false;
  if (data && data.status !== "ready") return BTC_POSITIONING_POLL_MS;
  return false;
}

export function applyPositioningResponse<T extends { status: PositioningPollStatus }>(
  cursor: PositioningPollCursor,
  body: T,
): PositioningPollStep<T> {
  if (body.status === "ready") {
    cursor.nonReadyCount = 0;
    return { data: body, error: null };
  }
  cursor.nonReadyCount += 1;
  if (cursor.nonReadyCount >= BTC_POSITIONING_MAX_POLLS) {
    cursor.nonReadyCount = 0;
    return { data: null, error: btcPositioningPollCapError(body.status) };
  }
  return { data: body, error: null };
}
