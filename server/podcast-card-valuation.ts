/**
 * Risikosatz der offenen Karte 10. Der Podcast liest denselben Analyse-Cache
 * wie das Dashboard, ohne einen zweiten KI-Risikolauf zu verwenden.
 */
import { buildAnalyzeCacheKey } from "./peer-cache-key";
import { diskCacheGet } from "./disk-cache";
import { podcastCardValuation, type PodcastCardValuation } from "../shared/podcast-facts";

export function readCardValuation(
  ticker: string,
  get: (key: string) => unknown = diskCacheGet,
): PodcastCardValuation | null {
  const upper = ticker.trim().toUpperCase();
  if (!upper) return null;
  for (const useLlm of [true, false]) {
    const key = buildAnalyzeCacheKey(upper, useLlm, [], []);
    let row: unknown = null;
    try {
      row = get(key);
    } catch {
      return null;
    }
    const card = podcastCardValuation(row);
    if (card) return card;
  }
  return null;
}
