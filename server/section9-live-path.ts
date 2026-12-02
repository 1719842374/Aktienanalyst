/**
 * Der Abschnitt aus /api/analyze, der Segmente, Subjekt-Cap, Peer-Set
 * inklusive Overrides, section9TamAnalysis und withIndustryKiEstimate liefert.
 * Handler und Kalibrier-Script rufen diese Funktion auf.
 * Die kuratierte Aufteilung steht nur hier.
 */
import { parseNumber } from "./analyze-helpers";
import {
  dedupeSegmentsByName,
  fmpPeers,
  geographicOnlyMessage,
  promoteNonGeoRowsToBusiness,
  reportedAmount,
  reportedGrowthPct,
} from "./fmp";
import { diskResearcherGet, diskResearcherSet } from "./disk-cache";
import { fetchPeerComparison, fetchPeerComparisonFromTickers } from "./news-peers";
import { loadFmpPeerProfile, resolveAdaptivePeerTickers } from "./peer-adaptive";
import { applyPeerOverrides } from "./peer-cache-key";
import { fetchSecBusinessSegments } from "./sec-segments";
import { section9TamAnalysis } from "./sector-data";
import { withIndustryKiEstimate, type PeerRevenueDeps } from "./tam-fmp-estimate";
import type { RevenueSegment } from "../shared/schema";

export function statementRevenue(
  incomeLatest: { revenue?: unknown; totalRevenue?: unknown },
  incomeY1: { revenue?: unknown; totalRevenue?: unknown },
  statementFxMissing: boolean,
): { revenue: number; revenueY1: number; revenueGrowth: number } {
  const revenue = parseNumber(String(incomeLatest.revenue ?? incomeLatest.totalRevenue ?? 0));
  const revenueY1 = parseNumber(String(incomeY1.revenue ?? incomeY1.totalRevenue ?? 0));
  const revenueGrowth = statementFxMissing
    ? (reportedGrowthPct(incomeLatest, incomeY1, "revenue") ?? 0)
    : (revenueY1 > 0 ? ((revenue - revenueY1) / revenueY1) * 100 : 0);
  return { revenue, revenueY1, revenueGrowth };
}

/** price · shares, sonst die Profil-Cap. Dieselbe Rechnung wie bisher in analyze-route.ts. */
export function subjectMarketCapFromQuote(price: number, profile: any, quote: any): { sharesOutstanding: number; marketCap: number } {
  let sharesOutstanding = parseNumber(String(profile?.sharesOutstanding ?? quote?.sharesOutstanding ?? 0));
  const profileMktCap = parseNumber(String(profile?.mktCap ?? profile?.marketCap ?? quote?.marketCap ?? 0));
  if (!(sharesOutstanding > 0) && profileMktCap > 0 && price > 0) {
    sharesOutstanding = Math.round(profileMktCap / price);
  }
  const marketCap = price > 0 && sharesOutstanding > 0 ? price * sharesOutstanding : profileMktCap;
  return { sharesOutstanding, marketCap };
}

const productFallback: Record<string, Array<{ name: string; pct: number }>> = {
  // Novo Nordisk FY2024 (annual report): Diabetes & obesity care 91.7%
  // (GLP-1 Diabetes 43.6%, Obesity care 22.4%, Insulin 8.6%, Other D&O 17.1%),
  // Rare disease 5.4%, Other 2.9%. Simplified into the 4 major buckets.
  NVO: [
    { name: "GLP-1 Diabetes (Ozempic/Rybelsus)", pct: 43.6 },
    { name: "Obesity Care (Wegovy/Saxenda)", pct: 22.4 },
    { name: "Insulin & Other Diabetes", pct: 25.7 },
    { name: "Rare Disease", pct: 5.4 },
    { name: "Other", pct: 2.9 },
  ],
  // ASML FY2024: EUV 40%, ArFi 26%, ArF Dry 4%, KrF 8%, Metrology & Inspection 3%,
  // Installed Base Mgmt (Service) 19%.
  ASML: [
    { name: "EUV Lithography", pct: 40 },
    { name: "ArFi Immersion", pct: 26 },
    { name: "Installed Base Mgmt (Service)", pct: 19 },
    { name: "KrF Lithography", pct: 8 },
    { name: "ArF Dry", pct: 4 },
    { name: "Metrology & Inspection", pct: 3 },
  ],
  // TSMC FY2024: HPC 51%, Smartphone 35%, IoT 6%, Automotive 5%, DCE 1%, Other 2%.
  TSM: [
    { name: "HPC (AI & Data Center)", pct: 51 },
    { name: "Smartphone", pct: 35 },
    { name: "IoT", pct: 6 },
    { name: "Automotive", pct: 5 },
    { name: "Digital Consumer Electronics", pct: 1 },
    { name: "Other", pct: 2 },
  ],
  // Nestle FY2024: Powdered & Liquid Beverages 26%, PetCare 21%, Nutrition & Health Science 17%,
  // Prepared Dishes & Cooking 12%, Milk & Ice cream 10%, Confectionery 8%, Water 4%, Other 2%.
  NSRGY: [
    { name: "Powdered & Liquid Beverages", pct: 26 },
    { name: "PetCare", pct: 21 },
    { name: "Nutrition & Health Science", pct: 17 },
    { name: "Prepared Dishes & Cooking", pct: 12 },
    { name: "Milk Products & Ice Cream", pct: 10 },
    { name: "Confectionery", pct: 8 },
    { name: "Water", pct: 4 },
    { name: "Other", pct: 2 },
  ],
  // SAP FY2024: Cloud 45%, Software licenses & support 40%, Services 15%.
  SAP: [
    { name: "Cloud", pct: 45 },
    { name: "Software Licenses & Support", pct: 40 },
    { name: "Services", pct: 15 },
  ],
  // LVMH FY2024: Fashion & Leather Goods 48%, Wines & Spirits 8%, Perfumes & Cosmetics 10%,
  // Watches & Jewelry 13%, Selective Retailing 21%.
  LVMUY: [
    { name: "Fashion & Leather Goods", pct: 48 },
    { name: "Selective Retailing", pct: 21 },
    { name: "Watches & Jewelry", pct: 13 },
    { name: "Perfumes & Cosmetics", pct: 10 },
    { name: "Wines & Spirits", pct: 8 },
  ],
  // Toyota FY2024 (Mar 2025 fiscal): Automotive 90%, Financial Services 7%, Other 3%.
  TM: [
    { name: "Automotive", pct: 90 },
    { name: "Financial Services", pct: 7 },
    { name: "Other", pct: 3 },
  ],
};

export interface Section9LiveInput {
  upperTicker: string;
  fmpSymbol: string;
  companyName: string;
  adrInfo: unknown;
  sector: string;
  industry: string;
  description: string;
  revenue: number;
  revenueGrowth: number;
  segments: unknown;
  geoSegments: unknown;
  rawPeers: unknown;
  marketCap: number;
  peerAddList: string[];
  peerRemoveList: string[];
  hasPeerOverrides: boolean;
  cacheKey: string;
  statementFxMissing: boolean;
  pe: number;
  peg: number | null;
  epsGrowth5Y: number;
  pbRatio: number;
  incomeLatest: any;
  financialsIncome: any[];
}

export interface Section9LiveDeps {
  diskResearcherGet?: typeof diskResearcherGet;
  diskResearcherSet?: typeof diskResearcherSet;
  fetchSecBusinessSegments?: typeof fetchSecBusinessSegments;
  resolveAdaptivePeerTickers?: typeof resolveAdaptivePeerTickers;
  fmpPeers?: typeof fmpPeers;
  loadProfile?: typeof loadFmpPeerProfile;
  fetchPeerComparisonFromTickers?: typeof fetchPeerComparisonFromTickers;
  fetchPeerComparison?: typeof fetchPeerComparison;
  peerRevenue?: PeerRevenueDeps;
}

export interface Section9LiveStart {
  revenueSegments: RevenueSegment[];
  revenueSegmentsSource: "fmp" | "sec" | "curated" | "none";
  revenueSegmentsMessage: string | undefined;
  secFiscalYearLabel: string | undefined;
  tamAnalysis: ReturnType<typeof section9TamAnalysis>;
  peerTickers: string[];
  peerProfiles: Awaited<ReturnType<typeof resolveAdaptivePeerTickers>>["profiles"];
  loadPeerComparison(): Promise<any>;
  attachKiEstimate(peerComparison: any): ReturnType<typeof withIndustryKiEstimate>;
}

function prettifyProduct(raw: string): string {
  return raw
    .replace(/^Microsoft Three Six Five/, "Microsoft 365")
    .replace(/\s+And\s+/g, " & ")
    .replace(/\s+Products?\s+&\s+Cloud\s+Services$/i, "")
    .replace(/\s+Products?\s+And\s+Cloud\s+Services$/i, "")
    .replace(/\s+Products?\s+&\s+Services$/i, "")
    .replace(/\s+Products?\s+And\s+Services$/i, "")
    .replace(/\s+Corporation$/, "")
    .replace(/\s+Inc\.?$/, "")
    .trim();
}

export async function section9LivePath(input: Section9LiveInput, deps: Section9LiveDeps = {}): Promise<Section9LiveStart> {
  const readCache = deps.diskResearcherGet ?? diskResearcherGet;
  const writeCache = deps.diskResearcherSet ?? diskResearcherSet;
  const fetchSec = deps.fetchSecBusinessSegments ?? fetchSecBusinessSegments;
  const resolvePeers = deps.resolveAdaptivePeerTickers ?? resolveAdaptivePeerTickers;
  const peersOf = deps.fmpPeers ?? fmpPeers;
  const loadProfile = deps.loadProfile ?? loadFmpPeerProfile;
  const compareFromTickers = deps.fetchPeerComparisonFromTickers ?? fetchPeerComparisonFromTickers;
  const compareFallback = deps.fetchPeerComparison ?? fetchPeerComparison;
  const {
    upperTicker, fmpSymbol, companyName, adrInfo, sector, industry, description,
    revenue, revenueGrowth, segments, geoSegments, rawPeers, marketCap,
    peerAddList, peerRemoveList, hasPeerOverrides, cacheKey, statementFxMissing,
    pe, peg, epsGrowth5Y, pbRatio, incomeLatest, financialsIncome,
  } = input;

  let revenueSegments: RevenueSegment[] = Array.isArray(segments)
    ? segments
        .filter((s: any) => s && typeof s === "object" && typeof s.name === "string" && Number(s.revenue) > 0)
        .map((s: any) => ({
          name: prettifyProduct(String(s.name)),
          revenue: Number(s.revenue),
          percentage: typeof s.percentage === "number" ? s.percentage : 0,
          // Echte YoY-Segment-Wachstumsrate aus fmpSegments() durchreichen.
          // null bleibt null (keine Vorjahreszahl) — kein 0-Default.
          growth: typeof s.growth === "number" && isFinite(s.growth) ? s.growth : null,
          ...(typeof s.prevRevenue === "number" ? { prevRevenue: s.prevRevenue } : {}),
          // prevPercentage aus fmpSegments()/normaliseSegmentRows() durchreichen.
          ...(typeof s.prevPercentage === "number" ? { prevPercentage: s.prevPercentage } : {}),
          // fiscalYear nur aus einem echten Datum, nie erfunden.
          ...(typeof s.date === "string" && /^\d{4}/.test(s.date)
            ? { fiscalYear: s.date.slice(0, 4) }
            : {}),
        }))
        .slice(0, 8)
    : [];

  if (revenueSegments.length === 0 && revenue > 0) {
    const fb = productFallback[upperTicker] ?? (adrInfo ? productFallback[fmpSymbol] : undefined);
    if (fb) {
      revenueSegments = fb.map(row => ({
        name: row.name,
        revenue: Math.round(revenue * row.pct / 100),
        percentage: row.pct,
      }));
      console.log(`[SEGMENTS] Using curated fallback for ${upperTicker} (FMP had no product data)`);
    }
  }

  let revenueSegmentsSource: "fmp" | "sec" | "curated" | "none" = "none";
  let revenueSegmentsMessage: string | undefined;
  let secFiscalYearLabel: string | undefined;

  if (revenueSegments.length > 0) {
    revenueSegmentsSource = Array.isArray(segments) && segments.length > 0 ? "fmp" : "curated";
    const needsGrowthEnrichment = revenueSegmentsSource === "curated" && revenueSegments.every(s => s.growth == null);
    if (needsGrowthEnrichment) {
      try {
        const enrichCacheKey = `segments_growth__${upperTicker}`;
        let enrichResult = readCache(enrichCacheKey) as { segments: RevenueSegment[]; _empty?: boolean } | null;
        if (!enrichResult) {
          const fetched = await fetchSec(fmpSymbol, companyName);
          enrichResult = fetched && fetched.segments.length > 0
            ? { segments: fetched.segments.map(s => ({ name: s.name, revenue: s.revenue, percentage: s.percentage, ...(typeof s.prevRevenue === "number" && s.prevRevenue > 0 && !s.noPriorYearMatch ? { prevRevenue: s.prevRevenue } : {}) })) }
            : { segments: [], _empty: true };
          writeCache(enrichCacheKey, enrichResult);
        }
        if (enrichResult.segments.length > 0) {
          const norm = (n: string) => n.toLowerCase().replace(/[^a-z0-9]/g, "");
          let matchedCount = 0;
          revenueSegments = revenueSegments.map(curatedSeg => {
            const curatedNorm = norm(curatedSeg.name);
            const secMatch = enrichResult!.segments.find(secSeg => {
              const secNorm = norm(secSeg.name);
              return curatedNorm.includes(secNorm) || secNorm.includes(curatedNorm) || curatedNorm.slice(0, 6) === secNorm.slice(0, 6);
            });
            if (secMatch && typeof secMatch.prevRevenue === "number" && secMatch.prevRevenue > 0) {
              matchedCount++;
              const impliedPrevRevenue = curatedSeg.revenue / (secMatch.revenue / secMatch.prevRevenue);
              const growth = ((curatedSeg.revenue / impliedPrevRevenue) - 1) * 100;
              return { ...curatedSeg, growth, prevRevenue: Math.round(impliedPrevRevenue) };
            }
            return curatedSeg;
          });
          if (matchedCount > 0) {
            console.log(`[SEGMENTS] Growth-Anreicherung fuer ${upperTicker}: ${matchedCount}/${revenueSegments.length} curated Segmente mit SEC-YoY angereichert`);
          }
        }
      } catch (enrichErr) {
        console.warn(`[SEGMENTS] Growth-Anreicherung fehlgeschlagen fuer ${upperTicker}:`, enrichErr);
      }
    }
  } else {
    const secCacheKey = `segments__${upperTicker}`;
    let secResult = readCache(secCacheKey) as
      | { segments: RevenueSegment[]; fiscalYear?: string; formType?: string; filingUrl?: string; _empty?: boolean }
      | null;

    if (!secResult) {
      const fetched = await fetchSec(fmpSymbol, companyName);
      if (fetched && fetched.segments.length > 0) {
        const total = fetched.segments.reduce((sum, s) => sum + s.revenue, 0);
        secResult = {
          segments: fetched.segments.map(s => {
            const priorYearRevenue: number | undefined = (typeof s.prevRevenue === "number" && isFinite(s.prevRevenue) && s.prevRevenue > 0 && !s.noPriorYearMatch) ? s.prevRevenue : undefined;
            const growth = priorYearRevenue != null ? ((s.revenue / priorYearRevenue) - 1) * 100 : null;
            return {
              name: s.name,
              revenue: s.revenue,
              percentage: total > 0 ? Math.round((s.revenue / total) * 1000) / 10 : s.percentage,
              source: "sec" as const,
              fiscalYear: fetched.fiscalYear,
              growth,
              ...(priorYearRevenue != null ? { prevRevenue: priorYearRevenue } : {}),
            };
          }),
          fiscalYear: fetched.fiscalYear,
          formType: fetched.formType,
          filingUrl: fetched.filingUrl,
        };
      } else {
        secResult = { segments: [], _empty: true };
      }
      writeCache(secCacheKey, secResult);
    }
    const secResultFinal = secResult!;

    if (secResultFinal.segments.length > 0) {
      revenueSegments = secResultFinal.segments;
      revenueSegmentsSource = "sec";
      secFiscalYearLabel = secResultFinal.fiscalYear;
      console.log(`[SEGMENTS] SEC EDGAR fallback succeeded for ${upperTicker}: ${secResultFinal.formType ?? "10-K/20-F"} (${secResultFinal.fiscalYear ?? "unknown FY"}), ${secResultFinal.segments.length} segments`);
    } else {
      const promoted = promoteNonGeoRowsToBusiness(revenueSegments, geoSegments as any);
      if (promoted.length > 0) {
        revenueSegments = promoted;
        revenueSegmentsSource = "fmp";
        console.log(`[SEGMENTS] Promoted ${promoted.length} non-geo geographic rows into business segments for ${upperTicker}`);
      } else {
        revenueSegmentsSource = "none";
        const onlyGeo = geographicOnlyMessage(0, geoSegments as any);
        revenueSegmentsMessage = onlyGeo
          ?? "Segmentreporting nicht in den letzten 10-K/20-F enthalten.";
        console.log(`[SEGMENTS] No business-segment data found for ${upperTicker} via FMP, curated map, or SEC EDGAR`);
      }
    }
  }

  const mergedNonGeo = promoteNonGeoRowsToBusiness(revenueSegments, geoSegments as any);
  if (mergedNonGeo.length > revenueSegments.length) {
    const added = mergedNonGeo.length - revenueSegments.length;
    revenueSegments = mergedNonGeo;
    if (revenueSegmentsSource === "none") revenueSegmentsSource = "fmp";
    revenueSegmentsMessage = undefined;
    console.log(`[SEGMENTS] Merged ${added} missing non-geo geographic rows into business segments for ${upperTicker}`);
  }

  revenueSegments = dedupeSegmentsByName(revenueSegments);
  const tamAnalysis = section9TamAnalysis(sector, industry, description, revenue, revenueGrowth, revenueSegments);

  const rawPeerTickers: string[] = Array.isArray(rawPeers) ? rawPeers.map((p: any) => String(p.symbol ?? p ?? "")).filter(Boolean) : [];
  let peerTickers: string[] = rawPeerTickers.slice(0, 5);
  let peerProfiles: Awaited<ReturnType<typeof resolveAdaptivePeerTickers>>["profiles"];
  try {
    const resolved = await resolvePeers({
      subject: upperTicker,
      subjectSector: sector,
      subjectIndustry: industry,
      subjectMarketCap: marketCap,
      subjectDescription: description,
      subjectSegmentNames: revenueSegments.map(segment => segment.name).filter(Boolean),
      seeds: rawPeerTickers,
      fmpPeers: peersOf,
      loadProfile,
    });
    peerTickers = resolved.tickers;
    peerProfiles = resolved.profiles;
    console.log(`[PEERS-2HOP] ticker=${upperTicker} hopCalls=${resolved.hopCalls} F=[${peerTickers.join(",")}]`);
  } catch (peerFilterErr: any) {
    console.warn(`[ANALYZE] Peer-Filter fehlgeschlagen fuer ${upperTicker}, verwende ungefilterte FMP-Peers: ${peerFilterErr?.message?.substring(0, 100)}`);
  }

  if (hasPeerOverrides) {
    peerTickers = applyPeerOverrides(peerTickers, upperTicker, peerAddList, peerRemoveList, 8);
    console.log(`[PEERS] ticker=${upperTicker} incoming overrides=[${[...peerAddList.map(t => `+${t}`), ...peerRemoveList.map(t => `-${t}`)].join(",")}] effective=[${peerTickers.join(",")}] cacheKey=${cacheKey}`);
  }

  return {
    revenueSegments,
    revenueSegmentsSource,
    revenueSegmentsMessage,
    secFiscalYearLabel,
    tamAnalysis,
    peerTickers,
    peerProfiles,
    async loadPeerComparison() {
      const subjectPB = pbRatio > 0 ? pbRatio : null;
      const _rawEpsFY = parseNumber(String(incomeLatest.epsDiluted ?? incomeLatest.eps ?? 0));
      const priorRow = financialsIncome[1];
      const _priorFyEps = statementFxMissing
        ? (reportedAmount(priorRow, "epsDiluted") ?? reportedAmount(priorRow, "eps") ?? 0)
        : parseNumber(String(priorRow?.epsDiluted ?? priorRow?.eps ?? 0));
      const _epsNowForGrowth = statementFxMissing
        ? (reportedAmount(incomeLatest, "epsDiluted") ?? reportedAmount(incomeLatest, "eps") ?? 0)
        : _rawEpsFY;
      const subjectEpsGrowth1Y = _priorFyEps > 0 && _epsNowForGrowth > 0
        ? +(((_epsNowForGrowth / _priorFyEps) - 1) * 100).toFixed(1)
        : null;
      let peerComparison: any = null;
      if (peerTickers.length > 0) {
        try {
          peerComparison = await compareFromTickers(
            upperTicker, peerTickers, pe, peg ?? 0, revenue, marketCap, revenueGrowth, epsGrowth5Y,
            { pb: subjectPB, epsGrowth1Y: subjectEpsGrowth1Y },
            peerProfiles,
          );
        } catch (peerErr: any) {
          console.warn(`[ANALYZE] Peer comparison failed: ${peerErr?.message?.substring(0, 80)}`);
        }
      }
      if (!peerComparison) {
        try {
          peerComparison = await compareFallback(
            upperTicker, companyName, pe, peg ?? 0, revenue, marketCap, revenueGrowth, epsGrowth5Y, peerTickers
          );
        } catch {}
      }
      return peerComparison;
    },
    attachKiEstimate(peerComparison) {
      const peerRows = Array.isArray(peerComparison?.peers) ? peerComparison.peers as Array<{ ticker?: string }> : [];
      const segmentRevenueUsd = Array.isArray(revenueSegments)
        ? revenueSegments.map((seg) => Number(seg?.revenue)).filter((n) => Number.isFinite(n) && n > 0)
        : [];
      const companyRevenueUsd = statementFxMissing || !(revenue > 0) ? null : revenue;
      return withIndustryKiEstimate(tamAnalysis, {
        companyRevenueUsd,
        segmentRevenueUsd,
        peers: peerRows.map((peer) => ({
          ticker: typeof peer?.ticker === "string" ? peer.ticker : null,
        })),
      }, deps.peerRevenue);
    },
  };
}
