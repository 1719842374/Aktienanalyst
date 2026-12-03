/**
 * Der Abschnitt aus /api/analyze, der Segmente, Subjekt-Cap, Peer-Set
 * inklusive Overrides, section9TamAnalysis und withIndustryKiEstimate liefert.
 * Handler und Kalibrier-Script rufen diese Funktion auf.
 * Die kuratierte Aufteilung kommt aus chooseProductSegments.
 */
import { parseNumber } from "./analyze-helpers";
import { chooseProductSegments } from "./curated-product-segments";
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
  // FMP normalises product names to Title Case; some come out awkwardly
  // long. Trim common prefixes/suffixes so the bar-chart labels fit.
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
          // Ohne dieses Feld sah generateTAMAnalysis() nur `undefined` und
          // die Spalte "Wachstum" der Segment-TAM-Analyse zeigte 0.0 %.
          // null bleibt null (keine Vorjahreszahl) — kein 0-Default.
          growth: typeof s.growth === "number" && isFinite(s.growth) ? s.growth : null,
          ...(typeof s.prevRevenue === "number" ? { prevRevenue: s.prevRevenue } : {}),
          // Management-Score-Fix (05.08.2026): prevPercentage aus
          // fmpSegments()/normaliseSegmentRows() durchreichen — vorher
          // wurde dieses Feld an dieser Stelle verworfen, obwohl es
          // bereits berechnet wurde. Noetig fuer ΔSegment-Anteil.
          ...(typeof s.prevPercentage === "number" ? { prevPercentage: s.prevPercentage } : {}),
          // Auftrag 06.08.2026 ("Segment-FY durchreichen"): derselbe
          // Fehlertyp wie beim prevPercentage-Bug — normaliseSegmentRows()
          // in fmp.ts setzt bereits s.date (das reale Berichtsdatum der
          // Segmentzeile, z.B. "2025-06-30"), aber dieses Mapping hat es
          // nie nach RevenueSegment.fiscalYear uebernommen. Jahr wird
          // NUR aus einem echten Datum extrahiert -- nie erfunden.
          ...(typeof s.date === "string" && /^\d{4}/.test(s.date)
            ? { fiscalYear: s.date.slice(0, 4) }
            : {}),
        }))
        .slice(0, 8)
    : [];

  // Liegt für den Ticker eine Filing-Liste vor, hat sie Vorrang vor den
  // FMP-Produktzeilen. FMP bleibt der Fallback, wenn keine Liste da ist.
  // revenue bleibt Konzernumsatz × Anteil. filingRevenue trägt den Betrag
  // aus dem Bericht. Bei revenue <= 0 wird die Liste nicht eingesetzt,
  // damit keine $0-Zeilen entstehen.
  const productChoice = chooseProductSegments({
    ticker: upperTicker,
    alternateTicker: adrInfo ? fmpSymbol : undefined,
    fmpRows: revenueSegments,
    revenue,
  });
  if (productChoice.source === "curated") {
    revenueSegments = productChoice.rows;
    console.log(`[SEGMENTS] Filing-Liste vor FMP-Produktzeilen für ${upperTicker} (${productChoice.sourceLabel}, FMP-Zeilen ${Array.isArray(segments) ? segments.length : 0})`);
  }

  // ── 7b. SEC EDGAR fallback for business segments (Segment-Fallback-Pipeline, 2026-08) ──
  // ROOT CAUSE this fixes: FMP's /revenue-product-segmentation returns []
  // for a meaningful number of tickers (verified live for IREN: FMP HAS
  // geographic data — Australia/Canada — but NO business-segment split).
  // Until now the ONLY fallback was the curated hardcoded map above, which
  // only covers a handful of well-known ADRs (NVO, ASML, TSM, ...) — every
  // other ticker with empty FMP segments (e.g. IREN) silently showed only
  // the geographic block, which looked like "the feature is broken" rather
  // than "this data source doesn't have it".
  //
  // Fallback order (ticker-agnostic, no IREN special-case):
  //   (a) Filing-Liste, wenn für den Ticker eine vorliegt — schon oben
  //   (b) FMP fmpSegments() — nur ohne Filing-Liste
  //   (c) THIS BLOCK: SEC EDGAR full-text 10-K/20-F extraction via LLM —
  //       ticker-agnostic, works for any SEC-registered filer (US listing
  //       OR foreign private issuer filing 20-F)
  //   (d) if all three fail: revenueSegmentsSource = "none" +
  //       revenueSegmentsMessage set below — NEVER a generic/fake fallback.
  //
  // Cached per ticker (disk-cache.ts researcher_cache table, 24h TTL) since
  // SEC filings only change ~once per quarter — avoids re-fetching/re-LLM'ing
  // a multi-MB filing on every analysis request for the same ticker.
  let revenueSegmentsSource: "fmp" | "sec" | "curated" | "none" = "none";
  let revenueSegmentsMessage: string | undefined;
  let secFiscalYearLabel: string | undefined;

  if (revenueSegments.length > 0) {
    // Quelle aus der Auswahl. Nicht aus der Rohzahl der FMP-Zeilen,
    // sonst bliebe das Badge „Quelle: FMP“, obwohl die Zeilen aus dem Bericht kommen.
    revenueSegmentsSource = productChoice.source === "curated" ? "curated" : "fmp";

    // Die kuratierte Zeile trägt growth und prevPercentage aus dem Bericht.
    // Die SEC-Anreicherung läuft nur, wenn jede Zeile noch ohne Wachstum ist.
    // Sie überschreibt die Berichtsanteile nicht.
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
              // WICHTIG: growth wird auf Basis des CURATED revenue (nicht des
              // SEC-revenue, das evtl. anders skaliert ist) mit dem SEC-
              // prevRevenue berechnet -- vermeidet Skalen-Inkonsistenzen
              // zwischen der prozentual abgeleiteten curated Revenue und der
              // absoluten SEC-Revenue.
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
        // Fehler hier ist NIE fatal -- curated Segmente ohne growth sind
        // weiterhin besser als kein Ergebnis; die UI zeigt dann weiterhin n/a.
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
            // Auftrag 09.08.2026 ("Segment-Wachstum aus SEC-Berichten"):
            // growth wird HIER aus prevRevenue berechnet -- niemals vom LLM
            // selbst geschaetzt. Nur wenn eine plausible Vorjahreszahl
            // vorliegt (prevRevenue > 0, kein noPriorYearMatch); sonst
            // bleibt growth null (NIEMALS 0 als Platzhalter, analog zur
            // bestehenden FMP-Pipeline weiter oben in dieser Datei).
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
        // Cache the "nothing found" result too — otherwise every request
        // for a ticker with no segment reporting re-triggers a full SEC
        // filing fetch + LLM call for nothing.
        secResult = { segments: [], _empty: true };
      }
      writeCache(secCacheKey, secResult);
    }
    // secResult ist nach dem obigen Block garantiert gesetzt (entweder aus
    // dem Disk-Cache oder frisch befuellt) -- non-null Assertion statt einer
    // strukturellen Aenderung an der bestehenden if(!secResult)-Neubefuellung.
    const secResultFinal = secResult!;

    if (secResultFinal.segments.length > 0) {
      revenueSegments = secResultFinal.segments;
      revenueSegmentsSource = "sec";
      secFiscalYearLabel = secResultFinal.fiscalYear;
      console.log(`[SEGMENTS] SEC EDGAR fallback succeeded for ${upperTicker}: ${secResultFinal.formType ?? "10-K/20-F"} (${secResultFinal.fiscalYear ?? "unknown FY"}), ${secResultFinal.segments.length} segments`);
    } else {
      // (d) Nothing found in FMP product segmentation, the curated map, or SEC.
      // A non-geo name sitting in the geographic feed is still business data:
      // promote it and do not say the company reports only geographically.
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

  // ── 8. TAM analysis ──
  const tamAnalysis = section9TamAnalysis(sector, industry, description, revenue, revenueGrowth, revenueSegments);

  // ── 9. Peers ──
  // Offen_WORK_PEER_ADAPTIVE.md: Seeds = fmpPeers aus dem Analyze-Bundle.
  // Die ersten 5 Seeds werden höchstens alle 7 Tage gehopt (peers2hop:{TICKER}).
  // D: gleiche Industry oder gleicher Sector, Cap-Band 5 %–20×, bestehende
  // Luxury-vs-Auto-Regel. Rang: exakte Industry, dann |log Cap|, dann
  // Token-Überlapp aus Beschreibung und Segmentnamen. Take 5.
  // CURATED_PEER_FALLBACK nur wenn F leer ist, die Map wächst nicht.
  // +/- Overrides bleiben danach, Deckel 8.
  const rawPeerTickers: string[] = Array.isArray(rawPeers) ? rawPeers.map((p: any) => String(p.symbol ?? p ?? "")).filter(Boolean) : [];
  let peerTickers: string[] = rawPeerTickers.slice(0, 5);
  let peerProfiles: Awaited<ReturnType<typeof resolveAdaptivePeerTickers>>["profiles"]; // PR B: nur Anzeige/Filter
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

  // Auftrag 09.08.2026 ("Peer-Liste nachziehbar"): User-Override NACH der
  // Auto-Auswahl/Filterung anwenden -- remove zuerst (falls ein User einen
  // Auto-Peer aktiv ausschliessen will), dann add (z.B. LLY bei NVO, das
  // FMPs Kursbewegungs-Aehnlichkeits-Heuristik nicht automatisch findet).
  // Max. 8 Peers gesamt, damit Sektor-Median/Peer-Tabelle stabil bleiben
  // (Ticket-Vorgabe "Max. Anzahl Peers begrenzen").
  if (hasPeerOverrides) {
    peerTickers = applyPeerOverrides(peerTickers, upperTicker, peerAddList, peerRemoveList, 8);
    // Ticket-Pflichtformat (10.08.2026, "Peer-Add/Remove zuverlaessig"):
    // [PEERS] ticker=... incoming overrides=[...] effective=[...] cacheKey=... cacheHit=...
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
      // ── 17. Peer comparison ──
      // Fills every column of the Rel. Bewertung section: pe, peg, ps, pb,
      // epsGrowth1Y, epsGrowth5Y for BOTH subject and each peer, plus a peer
      // average and a sector median. Values missing from FMP's /ratios /quote
      // endpoints are computed on the fly (5Y EPS CAGR, revenue YoY per share).
      //
      // Subject-side pb + epsGrowth1Y are computed here because
      // fetchPeerComparisonFromTickers only has the peers' /ratios rows in
      // scope; the subject's TTM figures live on the /api/analyze call chain.
      const subjectPB = pbRatio > 0 ? pbRatio : null;
      const _rawEpsFY = parseNumber(String(incomeLatest.epsDiluted ?? incomeLatest.eps ?? 0));
      // 1Y EPS YoY: rawEpsFY vs the prior-FY EPS from the income-statement
      // history (income is sorted newest-first). Fallback null if no prior FY.
      // NOTE: use _rawEpsFY (declared in step 6) — the alias `rawEpsFY` is
      // defined later in the flow, referencing it here would trip the TDZ.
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
