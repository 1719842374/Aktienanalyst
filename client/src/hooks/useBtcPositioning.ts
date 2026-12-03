import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import type { BtcPositioningResponse } from "@shared/btc-positioning";

/** Isoliert vom analyzeBTC-Lauf. Der Key ist kein URL-Pfad, der Fetch geht über apiRequest. */
export const BTC_POSITIONING_QUERY_KEY = ["btc-positioning"] as const;

const POSITIONING_TIMEOUT_MS = 20_000;

async function fetchBtcPositioning(): Promise<BtcPositioningResponse> {
  const res = await apiRequest("GET", "/api/analyze-btc/positioning", undefined, POSITIONING_TIMEOUT_MS);
  const text = await res.text();
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw new Error(res.ok ? "Antwort ist kein JSON" : `HTTP ${res.status}`);
  }
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  if (!body || typeof body !== "object" || !("status" in body) || !("index" in body)) {
    throw new Error("Antwort ohne Positionsdaten");
  }
  return body as BtcPositioningResponse;
}

export function useBtcPositioning(enabled: boolean) {
  return useQuery({
    queryKey: BTC_POSITIONING_QUERY_KEY,
    queryFn: fetchBtcPositioning,
    enabled,
    staleTime: 15 * 60 * 1000,
    retry: false,
    placeholderData: keepPreviousData,
  });
}
