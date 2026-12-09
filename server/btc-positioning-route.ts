/**
 * GET /api/analyze-btc/positioning
 * Eigene Route neben registerBTCRoutes. Ein Ausfall schreibt keine 500 in die
 * übrige BTC-Analyse: die Antwort bleibt JSON mit values null und einem Grund.
 */
import type { Express, Request, Response } from "express";
import { emptyBtcPositioning, type BtcPositioningResponse } from "../shared/btc-positioning";
import { buildBtcPositioningResponse } from "./btc-positioning";

export async function handleBtcPositioning(
  res: Pick<Response, "json" | "headersSent">,
  build: () => Promise<BtcPositioningResponse> = buildBtcPositioningResponse,
): Promise<void> {
  try {
    res.json(await build());
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Positionierung nicht verfügbar";
    console.error("[GET /api/analyze-btc/positioning]", message.slice(0, 200));
    if (!res.headersSent) res.json(emptyBtcPositioning(message));
  }
}

export function registerBtcPositioningRoute(app: Express): void {
  app.get("/api/analyze-btc/positioning", async (_req: Request, res: Response) => {
    await handleBtcPositioning(res);
  });
}
