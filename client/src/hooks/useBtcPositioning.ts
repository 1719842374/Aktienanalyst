import { useEffect, useRef } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import type { BtcPositioningResponse } from "@shared/btc-positioning";
import {
  applyPositioningResponse,
  btcPositioningRefetchInterval,
  btcPositioningStaleTime,
  type PositioningPollCursor,
} from "@/lib/btc/positioningPoll";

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
  const cursor = useRef<PositioningPollCursor>({ nonReadyCount: 0 });
  useEffect(() => {
    if (!enabled) cursor.current.nonReadyCount = 0;
  }, [enabled]);
  return useQuery({
    queryKey: BTC_POSITIONING_QUERY_KEY,
    queryFn: async () => {
      const body = await fetchBtcPositioning();
      const step = applyPositioningResponse(cursor.current, body);
      if (step.error) throw step.error;
      if (!step.data) throw new Error("Positionsdaten fehlen");
      return step.data;
    },
    enabled,
    staleTime: (query) => btcPositioningStaleTime(query.state.data),
    refetchInterval: (query) => btcPositioningRefetchInterval(query.state.data, query.state.error),
    retry: false,
    placeholderData: keepPreviousData,
  });
}
