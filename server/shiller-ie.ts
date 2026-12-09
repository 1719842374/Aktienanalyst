/**
 * Robert Shiller, ie_data.xls (Yale), Blatt Data, Spalte E.
 * Nominale S&P-Composite-Earnings, Dezemberwerte.
 * Der Auszug gehört zur Datei mit dem genannten SHA-256 (Download 09.12.2026, letzter Dezember 2022).
 * Weicht die geladene Datei ab, wird sie nicht still als diese Reihe verwendet.
 * http://www.econ.yale.edu/~shiller/data/ie_data.xls
 */
import { createHash } from "node:crypto";
import { GROWTH_GAP_PARAMS, type GrowthPrint } from "../shared/recession-growth";

export const SHILLER_IE_URL = "http://www.econ.yale.edu/~shiller/data/ie_data.xls";
export const SHILLER_XLS_SHA256 = "0df9392b7dacf91f756e92c8db508ad903c4588b43f3253680eec3dd8b40db68";
export const SHILLER_EPS_SOURCE =
  "Shiller ie_data.xls Spalte E (nominales S&P-Composite-EPS), Dezember/Dezember, Auszug bis 2022-12";
export const SHILLER_EPS_FORMULA = "g_t = E_Dez,t / E_Dez,t−1 − 1";

/** Dezember-EPS ab 1990. Werte aus der Datei mit SHILLER_XLS_SHA256. */
export const SHILLER_DECEMBER_EPS: { year: number; eps: number }[] = [
  { year: 1990, eps: 21.34 }, { year: 1991, eps: 15.97 }, { year: 1992, eps: 19.09 },
  { year: 1993, eps: 21.89 }, { year: 1994, eps: 30.6 }, { year: 1995, eps: 33.96 },
  { year: 1996, eps: 38.73 }, { year: 1997, eps: 39.72 }, { year: 1998, eps: 37.71 },
  { year: 1999, eps: 48.17 }, { year: 2000, eps: 50 }, { year: 2001, eps: 24.69 },
  { year: 2002, eps: 27.59 }, { year: 2003, eps: 48.74 }, { year: 2004, eps: 58.55 },
  { year: 2005, eps: 69.83 }, { year: 2006, eps: 81.51 }, { year: 2007, eps: 66.18 },
  { year: 2008, eps: 14.88 }, { year: 2009, eps: 50.97 }, { year: 2010, eps: 77.35 },
  { year: 2011, eps: 86.95 }, { year: 2012, eps: 86.51 }, { year: 2013, eps: 100.2 },
  { year: 2014, eps: 102.31 }, { year: 2015, eps: 86.53 }, { year: 2016, eps: 94.55 },
  { year: 2017, eps: 109.88 }, { year: 2018, eps: 132.39 }, { year: 2019, eps: 139.47 },
  { year: 2020, eps: 94.13 }, { year: 2021, eps: 197.87 }, { year: 2022, eps: 172.75 },
];

export function shillerDecemberYoy(rows: { year: number; eps: number }[]): GrowthPrint[] {
  const ordered = rows.slice().sort((a, b) => a.year - b.year);
  const out: GrowthPrint[] = [];
  for (let i = 1; i < ordered.length; i++) {
    const prev = ordered[i - 1];
    const cur = ordered[i];
    if (cur.year !== prev.year + 1) continue;
    if (!(prev.eps > 0) || !(cur.eps > 0)) continue;
    out.push({
      date: `${cur.year}-12-31`,
      yoyPct: (cur.eps / prev.eps - 1) * GROWTH_GAP_PARAMS.percentScale,
    });
  }
  return out;
}

let cache: { at: number; hash: string } | null = null;
const CACHE_MS = 24 * 60 * 60 * 1000;

export async function fetchShillerSha256(fetchImpl: typeof fetch = fetch): Promise<string> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.hash;
  const resp = await fetchImpl(SHILLER_IE_URL, {
    signal: AbortSignal.timeout(20000),
    headers: { "User-Agent": "Aktienanalyst/1.0", Accept: "application/vnd.ms-excel,*/*" },
  });
  if (!resp.ok) throw new Error(`Shiller HTTP ${resp.status}`);
  const buf = Buffer.from(await resp.arrayBuffer());
  const hash = createHash("sha256").update(buf).digest("hex");
  cache = { at: Date.now(), hash };
  return hash;
}

export function resetShillerCacheForTests(): void {
  cache = null;
}
