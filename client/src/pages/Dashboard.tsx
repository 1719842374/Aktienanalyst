import { useState, useRef, useCallback, useEffect, useMemo } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { CrossModuleRefreshButton } from "@/components/CrossModuleRefresh";
import { forceAnalyzeOnce, invalidateCrossModuleQueries, registerAnalyzeRefresh, useCrossModuleHandler } from "@/lib/crossModuleRefresh";
import {
  analyzePostBody,
  hasPeerOverrideLists,
  normalizeStoredOverrides,
  readLastTicker,
  readOverrides,
  safeLocalStorage,
  shouldRestoreLastTicker,
  writeLastTicker,
  writeOverrides,
  type PeerOverrideLists,
} from "@shared/peer-override-persist";
import { peerCallSamples, peerLoadingLabel, peerTimeoutMs, recordPeerCallMs } from "@shared/peer-latency";
import {
  PEER_OVERRIDES_REJECTED,
  clampPeerOverrides,
  discardRejectedOverrides,
  isPeerOverrideRejection,
  peerResetNoticeAfterSuccess,
  peerResetNoticeFor,
  type PeerResetNotice,
  sameOverrides,
} from "@/lib/peerOverrideLimits";
import type { StockAnalysis } from "../../../shared/schema";
import { gbmMonteCarlo, calculateGBMParams, type GBMMonteCarloResult } from "@/lib/calculations";
import { TickerSearch } from "@/components/TickerSearch";
import { formatCurrency } from "@/lib/formatters";
import { useTheme } from "@/components/ThemeProvider";
import { SectionErrorBoundary } from "@/components/SectionErrorBoundary";
import { ExecSummaryCard } from "@/components/ExecSummaryCard";
import type { PodcastCardValuation } from "@shared/risk-adjusted-target";
import { YahooNoValuationCard } from "@/components/YahooNoValuationCard";
import { isYahooOnly } from "@shared/data-source";
import { isEtfOrFund } from "@shared/conflict-matrix";
import { Section1 } from "@/components/sections/Section1";
import { Section2, YahooSection3 } from "@/components/sections/Section2";
import { FinancialStatements } from "@/components/sections/FinancialStatements";
import { Section3 } from "@/components/sections/Section3";
import { Section4 } from "@/components/sections/Section4";
import { Section5 } from "@/components/sections/Section5";
import { Section6 } from "@/components/sections/Section6";
import { Section7 } from "@/components/sections/Section7";
import { Section8 } from "@/components/sections/Section8";
import { Section9 } from "@/components/sections/Section9";
import { ReverseDCFSection } from "@/components/sections/ReverseDCFSection";
import { CatalystsSection } from "@/components/sections/CatalystsSection";
import { MonteCarloSection } from "@/components/sections/MonteCarloSection";
import { SummarySection } from "@/components/sections/SummarySection";
import { ManagementScoreSection } from "@/components/sections/ManagementScoreSection";
import { TechnicalChart } from "@/components/sections/TechnicalChart";
import { MoatPorterSection } from "@/components/sections/MoatPorterSection";
import { PestelSection } from "@/components/sections/PestelSection";
import { MacroCorrelationsSection } from "@/components/sections/MacroCorrelationsSection";
import { ChatWidget } from "@/components/chat/ChatWidget";
import { PodcastTranscript } from "@/components/podcast/PodcastTranscript";
import { visibleTopOf } from "@/lib/activeSection";
import { deliverPdfOnGesture, needsGestureHandoff } from "@/lib/pdfDelivery";
import { buildStockChatContext, enrichChatContext, withEarningsBriefFacts } from "@shared/chat-context";
import { withFazitEntryChatFacts } from "@shared/fazit-entry";
import { useChatSectionData } from "@/lib/chatSectionData";
import { useEarningsBrief } from "@/hooks/useEarningsBrief";
import { PODCAST_MARKET_SYMBOL } from "@shared/podcast-transcript";
import {
  Sun, Moon, BarChart3, TrendingUp, Shield, Calculator,
  LineChart, Target, Scale, AlertTriangle, Activity,
  RotateCcw, Zap, Dice6, Table2, Menu, X, ChevronRight, Landmark, Globe, Bitcoin, Search, Star, Sparkles, Briefcase, UserCheck, Network,
} from "lucide-react";
import { useLocation } from "wouter";
import { useLocale } from "@/lib/locale";

const SECTIONS = [
  { id: 1, label: "Executive Summary", icon: Sparkles },
  { id: 2, label: "Datenaktualität", icon: BarChart3 },
  { id: 3, label: "Investmentthese", icon: TrendingUp },
  { id: 4, label: "Financial Statements", icon: Shield },
  { id: 5, label: "Zyklusanalyse", icon: Activity },
  { id: 6, label: "Bewertung", icon: Calculator },
  { id: 7, label: "DCF-Modell", icon: LineChart },
  { id: 8, label: "CRV", icon: Target },
  { id: 9, label: "Rel. Bewertung", icon: Scale },
  { id: 10, label: "Risikoinversion", icon: AlertTriangle },
  { id: 11, label: "RSL-Momentum", icon: Activity },
  { id: 12, label: "Tech. Analyse", icon: LineChart },
  { id: 13, label: "Moat / Porter", icon: Landmark },
  { id: 14, label: "PESTEL", icon: Globe },
  { id: 15, label: "Makro-Korr.", icon: BarChart3 },
  { id: 16, label: "Reverse DCF", icon: RotateCcw },
  { id: 17, label: "Katalysatoren", icon: Zap },
  { id: 18, label: "Monte Carlo", icon: Dice6 },
  { id: 19, label: "Management-Score", icon: UserCheck },
  { id: 20, label: "Zusammenfassung", icon: Table2 },
];

export function podcastGateProps(
  dataTicker: string,
  published: { ticker: string; card: PodcastCardValuation | null; refreshPending: boolean; epoch: number } | null,
): { card: PodcastCardValuation | null; refreshPending: boolean; epoch: number } {
  if (!published || published.ticker !== dataTicker) {
    return { card: null, refreshPending: false, epoch: 0 };
  }
  return { card: published.card, refreshPending: published.refreshPending, epoch: published.epoch };
}

export default function Dashboard() {
  const { theme, toggleTheme } = useTheme();
  const { locale, section } = useLocale();
  const [data, setData] = useState<StockAnalysis | null>(null);
  // Canonical Monte Carlo run — computed once and shared by Monte Carlo (18)
  // and the Fazit so both show identical figures instead of two independent runs.
  // Management-Score (19) steht vor der Zusammenfassung (20), damit der Score
  // in die Ampel einfließen kann (WORK_BIAS_FIXES §13).
  const sharedMonteCarlo = useMemo<GBMMonteCarloResult | null>(() => {
    if (!data || !data.historicalPrices?.length) return null;
    const prices = data.historicalPrices.map(p => p.close);
    const params = calculateGBMParams(prices);
    return gbmMonteCarlo({
      currentPrice: data.currentPrice,
      mu: params.mu,
      sigma: params.sigma,
      iterations: 10000,
      tradingDays: 252,
    }, data.analystPT.median);
  }, [data]);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [useLLM, setUseLLM] = useState(false);
  const [podcastCard, setPodcastCard] = useState<{ ticker: string; card: PodcastCardValuation | null; refreshPending: boolean; epoch: number } | null>(null);
  const publishPodcastCard = useCallback((ticker: string, card: PodcastCardValuation | null, refreshPending = false) => {
    setPodcastCard((prev) => ({
      ticker,
      card,
      refreshPending,
      epoch: (prev?.ticker === ticker ? prev.epoch : 0) + 1,
    }));
  }, []);
  const [currentTicker, setCurrentTicker] = useState('');
  const [, navigate] = useLocation();
  const mainRef = useRef<HTMLDivElement>(null);
  const sectionRefs = useRef<Record<number, HTMLDivElement | null>>({});
  // PDF-Export läuft ~30–60 s (Sektionsaufnahme + Server-Render): sichtbarer Zustand statt scheinbar nichts.
  const [pdfBusy, setPdfBusy] = useState(false);
  // iOS: fertiges PDF wartet auf eine frische Geste („PDF öffnen/teilen“), weil die Klick-Activation nach ~1 min abgelaufen ist.
  const [pdfReady, setPdfReady] = useState<{ blob: Blob; filename: string; download: (b: Blob, f: string) => void } | null>(null);

  const [retryInfo, setRetryInfo] = useState<{ attempt: number; maxRetries: number; isPending?: boolean } | null>(null);
  // #258: Hinweis nach automatischem Verwerfen abgelehnter Peer-Overrides (400).
  const [peerResetNotice, setPeerResetNotice] = useState<PeerResetNotice>(null);
  const [peerAppendPending, setPeerAppendPending] = useState(false);
  const [peerAddNotice, setPeerAddNotice] = useState<string | null>(null);
  const [peerAddError, setPeerAddError] = useState<string | null>(null);
  const [, setPeerLatencies] = useState<number[]>([]);
  const [serverReady, setServerReady] = useState<boolean | null>(null); // null=checking, true=ready, false=down

  const [financeQuotaOk, setFinanceQuotaOk] = useState<boolean | null>(null);

  // Lightweight server readiness probe.
  // FMP is the sole data provider now — no external-tool token refresh needed.
  // Cold-start UI was removed with the migration; a normal network retry is enough.
  useEffect(() => {
    let cancelled = false;

    const ping = async (attempt = 1) => {
      try {
        const res = await apiRequest("GET", "/api/health", undefined, 15000);
        if (!cancelled && (res.ok || res.status === 503)) {
          setServerReady(true);
          setFinanceQuotaOk(true);
        }
      } catch {
        if (!cancelled && attempt < 3) {
          const delays = [2000, 4000];
          setTimeout(() => ping(attempt + 1), delays[attempt - 1] ?? 4000);
        } else if (!cancelled) {
          setServerReady(false);
        }
      }
    };

    ping();
    return () => { cancelled = true; };
  }, []);

  // Stale-response guard: every mutate() bumps requestIdRef. onSuccess only
  // applies the result if its captured request id matches the current one,
  // so a fast user (rapid ticker clicks, KI-toggle while in-flight) never
  // sees an out-of-order older response overwrite a newer one.
  const requestIdRef = useRef(0);
  // Mirror of `data` to avoid stale closures inside onSuccess (scroll-suppress
  // logic was previously reading captured-at-render state).
  const dataRef = useRef<StockAnalysis | null>(null);
  useEffect(() => { dataRef.current = data; }, [data]);

  // Refs for values used inside callbacks to avoid stale closures
  // (currentTicker and useLLM can change between renders, callbacks capture old values)
  const currentTickerRef = useRef(currentTicker);
  useEffect(() => { currentTickerRef.current = currentTicker; }, [currentTicker]);
  const useLLMRef = useRef(useLLM);
  useEffect(() => { useLLMRef.current = useLLM; }, [useLLM]);

  // Tagged mutate: assigns a fresh reqId on every kick-off so onSuccess can
  // reject stale responses. Use this everywhere instead of mutation.mutate().
  const startAnalyze = useCallback((args: { ticker: string; llm: boolean; force?: boolean; peerOverrides?: { add: string[]; remove: string[] }; peerResetRecovery?: boolean }) => {
    setPeerAddNotice(null);
    setPeerAddError(null);
    const storage = safeLocalStorage();
    const explicit = args.peerOverrides;
    const loaded: PeerOverrideLists = explicit
      ? normalizeStoredOverrides(explicit)
      : (storage ? readOverrides(storage, args.ticker) : { add: [], remove: [] });
    // #258 FAIL 5: harter Deckel 8 je Liste (Server-zod .max(8)), auch für Altbestände aus localStorage.
    const resolved: PeerOverrideLists = clampPeerOverrides(loaded);
    if (storage) {
      if (explicit || !sameOverrides(loaded, resolved)) writeOverrides(storage, args.ticker, resolved);
      writeLastTicker(storage, args.ticker);
    }
    // Befund B (dod-258): der analysierte Ticker ist der aktuelle -- auch beim Deep-Link
    // (?ticker=) und beim Wiederherstellen nach Reload, die nicht über onSearch laufen.
    // Ohne das blieb currentTickerRef leer, und Peer-Add/-Remove/Reset (Section7) sowie
    // Refresh/KI-Toggle lösten keinen Request aus. Ref sofort, State für Renderpfade.
    currentTickerRef.current = args.ticker;
    setCurrentTicker(args.ticker);
    requestIdRef.current += 1;
    const reqId = requestIdRef.current;
    return analyzeMutationRef.current.mutateAsync({ ticker: args.ticker, llm: args.llm, force: args.force, peerOverrides: resolved, reqId, peerResetRecovery: args.peerResetRecovery });
  }, []);
  // Forward-decl ref so startAnalyze can reference the mutation before it's declared
  const analyzeMutationRef = useRef<any>(null);

  const analyzeMutation = useMutation({
    mutationFn: async ({ ticker, llm, force, peerOverrides }: { ticker: string; llm: boolean; force?: boolean; reqId?: number; peerOverrides?: { add: string[]; remove: string[] }; peerResetRecovery?: boolean }) => {
      const maxRetries = 5;
      let lastError: Error | null = null;

      for (let attempt = 1; attempt <= maxRetries; attempt++) {
        try {
          setRetryInfo({ attempt, maxRetries });
          // On last attempt: always use force=false to hit cache if available
          // This prevents blank screen when server is warming up but cache has data
          const useForce = attempt < maxRetries ? (force === true) : false;
          const res = await apiRequest("POST", "/api/analyze", analyzePostBody({ ticker, useLLM: llm, force: useForce, peerOverrides }));
          if (!res.ok) {
            const errJson = await res.json().catch(() => ({}));
            const errMsg = errJson?.error || errJson?.message || `HTTP ${res.status}`;
            // #258 FAIL 5: 400 auf Overrides (z.B. zod "Array must contain at most 8 element(s)")
            // ist nicht transient -- keine Retries; onError verwirft die Overrides und lädt neu.
            if (isPeerOverrideRejection(res.status, peerOverrides)) {
              setRetryInfo(null);
              throw Object.assign(new Error(errMsg), { errorCode: PEER_OVERRIDES_REJECTED, details: errJson?.details });
            }
            // 429 / RATE_LIMITED: surface immediately, no retries
            if (res.status === 429 || errJson?.errorCode === 'RATE_LIMITED') {
              console.warn(`[Analyze] Rate-limit erkannt — keine Retries`);
              setRetryInfo(null);
              setData(null);
              setFinanceQuotaOk(false);
              throw Object.assign(new Error(errMsg), { errorCode: 'RATE_LIMITED' });
            }
            throw new Error(errMsg);
          }
          const json = await res.json();
          // Proxy-safe async pattern: server responded with _pending:true
          // (analysis is running in background > 22s). Wait 20s and poll with force=false.
          if (json?._pending === true) {
            // Background analysis running — poll every 30s, up to 3 times (90s max)
            // After 3 attempts, abort and show clear error message
            for (let poll = 1; poll <= 3; poll++) {
              console.log(`[Analyze] _pending — warte 30s dann poll ${poll}/3`);
              setRetryInfo({ attempt: poll, maxRetries: 3, isPending: true });
              await new Promise(r => setTimeout(r, 30000));
              const pollRes = await apiRequest("POST", "/api/analyze", analyzePostBody({ ticker, useLLM: llm, force: false, peerOverrides }));
              if (!pollRes.ok) {
                console.log(`[Analyze] Poll ${poll}/3: HTTP ${pollRes.status}`);
                continue;
              }
              const pollJson = await pollRes.json();
              if (pollJson?._pending) {
                console.log(`[Analyze] Poll ${poll}/3: noch pending`);
                continue;
              }
              if ((pollJson?.companyName || pollJson?.currentPrice) && (pollJson?.historicalPrices?.length ?? 0) > 0) {
                setRetryInfo(null);
                return pollJson as StockAnalysis;
              }
              if (pollJson?.companyName || pollJson?.currentPrice) {
                // Partial data — accept it
                setRetryInfo(null);
                return pollJson as StockAnalysis;
              }
            }
            // After 3 polls, give up cleanly
            throw Object.assign(
              new Error(`Analyse für ${ticker} nicht verfügbar — Datenquellen aktuell ausgelastet. Bitte morgen früh versuchen oder bekannten Ticker wählen (AAPL, MSFT, NVDA).`),
              { errorCode: 'DATA_UNAVAILABLE' }
            );
          }
          // Surface RATE_LIMITED from a 200 response body too
          if (json?.errorCode === 'RATE_LIMITED') {
            setRetryInfo(null);
            setData(null);
            setFinanceQuotaOk(false);
            throw Object.assign(new Error(json.error || 'RATE_LIMITED'), { errorCode: 'RATE_LIMITED' });
          }
          // Guard: if JSON has errorCode despite HTTP 200, handle it
          if (json?.errorCode) {
            const ec = json.errorCode;
            if (ec === 'RATE_LIMITED') {
              setRetryInfo(null);
              setData(null);
              setFinanceQuotaOk(false);
              throw Object.assign(new Error(json.error || 'RATE_LIMITED'), { errorCode: 'RATE_LIMITED' });
            }
            // Other error codes (BINARY_MISSING, TIMEOUT etc.): treat as transient, retry
            throw new Error(json.error || `API error: ${ec}`);
          }
          // Guard: result must have currentPrice to be a valid analysis
          if (!json?.currentPrice && !json?.companyName) {
            throw new Error('Ungültige Antwort vom Server — erneut versuchen');
          }
          const result = json as StockAnalysis;
          setRetryInfo(null);
          return result;
        } catch (err: any) {
          lastError = err;
          const msg = err?.message || "";
          // RATE_LIMITED already handled above — re-throw immediately
          if (err?.errorCode === 'RATE_LIMITED' || msg.includes("RATE_LIMITED") || msg.includes("Tagesquota")) {
            throw err;
          }
          if (err?.errorCode === PEER_OVERRIDES_REJECTED) throw err;
          console.warn(`[Analyze] Versuch ${attempt}/${maxRetries} fehlgeschlagen: ${msg.substring(0, 100)}`);
          if (attempt < maxRetries) {
            // Network retry backoff (short) — no cold-start warmup needed anymore.
            const backoffs = [1000, 2000, 4000, 8000];
            await new Promise(r => setTimeout(r, backoffs[attempt - 1] ?? 4000));
          }
        }
      }
      setRetryInfo(null);
      throw lastError || new Error('Analyse fehlgeschlagen nach 5 Versuchen');
    },
    onSuccess: (result, variables: any) => {
      // Stale guard: if the user kicked off another request after this one,
      // ignore this older response. Without this, a fast click sequence
      // (HCC -> AAPL -> NVDA) could let HCC's response arrive last and
      // overwrite the NVDA view. Same applies to KI-toggle races.
      if (variables?.reqId !== undefined && variables.reqId !== requestIdRef.current) {
        console.log(`[Analyze] Ignoring stale response (reqId ${variables.reqId} ≠ current ${requestIdRef.current})`);
        return;
      }
      setData(result);
      // #258: Reset-Hinweis überlebt nur den Neu-Lauf nach dem Verwerfen, die nächste Analyse räumt ihn ab.
      setPeerResetNotice((cur) => peerResetNoticeAfterSuccess(cur, variables));
      setFinanceQuotaOk(true); // Clear any quota warning on success
      const prev = dataRef.current;
      if (!result.llmMode || !prev || prev.companyName !== result.companyName) {
        mainRef.current?.scrollTo({ top: 0, behavior: "smooth" });
      }
    },
    onError: (err: any, variables: any) => {
      // Stale-guard: ignore errors from superseded requests
      if (variables?.reqId !== undefined && variables.reqId !== requestIdRef.current) {
        console.log(`[Analyze] Ignoring stale error (reqId ${variables.reqId} ≠ current ${requestIdRef.current})`);
        return;
      }
      // If we already have data from a previous analysis, keep showing it.
      // Only clear data for RATE_LIMITED (needs explicit empty state for quota warning UI).
      // For all other errors: old data > blank screen.
      const ec = (err as any)?.errorCode;
      // #258 FAIL 5: Overrides vom Server abgelehnt → gespeicherte Overrides verwerfen und
      // die Analyse ohne Overrides neu laden. Kein Loop: ohne Overrides greift isPeerOverrideRejection nicht.
      if (ec === PEER_OVERRIDES_REJECTED && variables?.ticker) {
        console.warn(`[Analyze] Peer-Overrides für ${variables.ticker} vom Server abgelehnt (400) — verworfen, lade ohne Overrides neu`);
        const cleared = discardRejectedOverrides(safeLocalStorage(), variables.ticker);
        setPeerResetNotice({ ticker: variables.ticker });
        startAnalyze({ ticker: variables.ticker, llm: !!variables.llm, force: false, peerOverrides: cleared, peerResetRecovery: true });
        return;
      }
      if (ec !== 'RATE_LIMITED' && dataRef.current) {
        console.log('[Analyze] Error but keeping previous data visible');
        setRetryInfo(null);
      }
    },
  });

  // Wire the mutation to its ref so startAnalyze() can call it.
  analyzeMutationRef.current = analyzeMutation;

  const notePeerCall = (started: number) => {
    recordPeerCallMs("peer-append", Date.now() - started);
    setPeerLatencies(peerCallSamples("peer-append").slice());
  };

  // Nur der neue Peer. Duplikat/Hauptticker bleiben im Kind und lösen das hier nicht aus.
  const appendPeer = useCallback(async (addTicker: string, peerOverrides: PeerOverrideLists) => {
    const ticker = currentTickerRef.current;
    if (!ticker) return;
    const started = Date.now();
    setPeerAppendPending(true);
    setPeerAddError(null);
    setPeerAddNotice(null);
    const storage = safeLocalStorage();
    try {
      const res = await apiRequest("POST", `/api/analyze/${encodeURIComponent(ticker)}/peer-append`, {
        add: addTicker,
        useLLM: useLLMRef.current,
        peerOverrides,
      }, peerTimeoutMs("peer-append"));
      const json = await res.json().catch(() => null) as { ok?: boolean; error?: string; notice?: string | null; reason?: string | null; adopted?: boolean; analysis?: StockAnalysis } | null;
      notePeerCall(started);
      if (!res.ok || !json || json.ok === false || !json.analysis) {
        setPeerAddError(json?.error || "Peer konnte nicht geladen werden.");
        return;
      }
      if (json.notice) setPeerAddNotice(json.notice);
      if (json.adopted === false && json.reason) setPeerAddError(json.reason);
      setData(json.analysis);
      if (storage) {
        writeOverrides(storage, ticker, normalizeStoredOverrides(json.analysis.activePeerOverrides));
        writeLastTicker(storage, ticker);
      }
    } catch (err: unknown) {
      notePeerCall(started);
      const msg = err instanceof Error ? err.message : "";
      setPeerAddError(msg || "Peer konnte nicht geladen werden.");
    } finally {
      setPeerAppendPending(false);
    }
  }, []);

  // FW-05: gemeinsamer Refresh. Der Handler nutzt denselben force-Analyze
  // wie der bisherige Section-1-Knopf; invalidateQueries stößt zusätzlich
  // Researcher und Portfolio an.
  useCrossModuleHandler("analyze", async () => {
    const ticker = currentTickerRef.current;
    if (!ticker) return;
    await forceAnalyzeOnce(ticker, "analyze", () => startAnalyze({ ticker, llm: useLLMRef.current, force: true }));
  });
  useEffect(() => registerAnalyzeRefresh({
    ticker: () => currentTickerRef.current,
    run: (ticker) => startAnalyze({ ticker, llm: useLLMRef.current, force: true }),
  }), [startAnalyze]);

  // Auftrag 10.08.2026 ("Portfolio UX", Teil A): Deep-Link von der Portfolio-
  // Seite (/#/?ticker=XXX) zur Aktienanalyse dieses Tickers. NEUER, isolierter
  // Effect -- laeuft nur einmal beim Mount, ruft ausschliesslich die
  // bestehende startAnalyze() auf (keine Aenderung an TickerSearch,
  // useLLMRef oder dem Section-Ref-System). force=false, damit ein
  // vorhandener Analyse-Cache fuer den Ziel-Ticker normal genutzt wird statt
  // einen Voll-Refresh zu erzwingen (Ticket-Vorgabe: "ohne Voll-Refresh wenn
  // TTL ok").
  const deepLinkHandledRef = useRef(false);
  useEffect(() => {
    if (deepLinkHandledRef.current) return;
    deepLinkHandledRef.current = true;
    // Hash-basiertes Routing (useHashLocation, siehe App.tsx) -- der Query-
    // String liegt IM Hash-Fragment (#/?ticker=XXX), nicht in
    // window.location.search. Beide Formen werden vorsorglich unterstuetzt.
    const hashQueryIdx = window.location.hash.indexOf("?");
    const hashParams = hashQueryIdx >= 0 ? new URLSearchParams(window.location.hash.slice(hashQueryIdx + 1)) : null;
    const searchParams = new URLSearchParams(window.location.search);
    const deepLinkTicker = (hashParams?.get("ticker") ?? searchParams.get("ticker"))?.trim().toUpperCase();
    const storage = safeLocalStorage();
    const tickerToOpen = shouldRestoreLastTicker({
      urlTicker: deepLinkTicker,
      lastTicker: storage ? readLastTicker(storage) : null,
    });
    if (tickerToOpen) {
      startAnalyze({ ticker: tickerToOpen, llm: useLLMRef.current, force: false });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const scrollToSection = useCallback((id: number) => {
    const el = sectionRefs.current[id];
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
    }
    setSidebarOpen(false);
  }, []);

  const setSectionRef = useCallback((id: number) => (el: HTMLDivElement | null) => {
    sectionRefs.current[id] = el;
  }, []);

  // KI-Chatbot (WORK_DASHBOARD_FEATURES §4): Kontext-Provider der Aktien-Analyse. Nur Lesen, kein Score-Einfluss.
  // PR 3: angezeigte Client-Werte (DCF/CRV/RSL/Monte Carlo) + Auffälligkeiten je Sektion.
  const chatLive = useChatSectionData("stock");
  const earningsBrief = useEarningsBrief(data && !isEtfOrFund(data) ? data.ticker : null);
  const chatContext = useMemo(() => (data && !isEtfOrFund(data) ? enrichChatContext(withEarningsBriefFacts(withFazitEntryChatFacts(buildStockChatContext(data), data), earningsBrief), chatLive, { gatesSectionId: 20 }) : null), [data, chatLive, earningsBrief]);
  const chatSections = useMemo(() => SECTIONS.map(({ id }) => ({ id, label: section(id) })), [locale, section]);
  // Sektionsbindung: oberste im Hauptbereich sichtbare Sektion.
  const getActiveSectionId = useCallback((): number | null => {
    const top = visibleTopOf(mainRef.current); // sichtbare Oberkante: Main- ODER Window-Scroll
    let best: number | null = null;
    for (const { id } of SECTIONS) {
      const el = sectionRefs.current[id];
      if (!el) continue;
      const r = el.getBoundingClientRect();
      if (r.bottom > top + 40) { best = id; break; }
    }
    return best;
  }, []);

  return (
    <div className="h-screen flex flex-col bg-background text-foreground overflow-hidden">
      {/* Header */}
      <header className="flex-shrink-0 h-[5.5rem] sm:h-12 border-b border-border bg-card flex flex-wrap sm:flex-nowrap content-center items-center px-3 sm:px-4 z-20 gap-x-2 gap-y-2">
        <div className="flex items-center gap-3 shrink-0">
          <button
            className="lg:hidden p-1.5 rounded-md hover:bg-muted/50"
            onClick={() => setSidebarOpen(!sidebarOpen)}
            data-testid="button-sidebar-toggle"
          >
            {sidebarOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
          </button>
          {/* Logo */}
          <div className="flex items-center gap-2">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-label="Stock Analyst Pro logo">
              <rect x="2" y="2" width="20" height="20" rx="4" stroke="currentColor" strokeWidth="1.5" className="text-primary" />
              <path d="M6 16L10 10L14 13L18 7" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-primary" />
              <circle cx="18" cy="7" r="1.5" fill="currentColor" className="text-primary" />
            </svg>
            <span className="text-sm font-semibold tracking-tight hidden sm:block">Stock Analyst Pro</span>
          </div>
        </div>

        {/* Search has its own slot: inside the overflow-x strip below it was clipped behind the logo.
            Below sm it wraps to a full-width second row so the pill strip keeps the first row. */}
        <div className="relative z-10 order-last basis-full sm:order-none sm:basis-auto shrink-0" data-testid="header-search-slot">
          <TickerSearch
            onSearch={(ticker) => { setCurrentTicker(ticker); startAnalyze({ ticker, llm: useLLMRef.current }); }}
            isLoading={analyzeMutation.isPending}
          />
        </div>

        {data && (
          <div className="hidden xl:flex items-center gap-2 text-xs min-w-0 max-w-[16rem] shrink" data-testid="header-ticker-info">
            <span className="font-mono tabular-nums font-bold text-primary shrink-0">{data.ticker}</span>
            <span className="text-muted-foreground truncate">{data.companyName}</span>
            <span className="text-muted-foreground shrink-0">•</span>
            <span className="font-mono tabular-nums font-semibold shrink-0" data-testid="header-price">{formatCurrency(data.currentPrice, 2, data.currency)}</span>
          </div>
        )}

        {/* justify-end on an overflow container clips the start unreachably; w-max + ml-auto keeps it scrollable. */}
        <div className="flex-1 min-w-0 overflow-x-auto scrollbar-hide" data-testid="header-nav-strip">
          <div className="flex w-max ml-auto items-center gap-2 sm:gap-3">
          <CrossModuleRefreshButton className="h-8 px-2 text-[11px] font-medium rounded-md text-foreground/70 border border-border/50 hover:bg-muted/50 transition-colors flex items-center gap-1 shrink-0" label="Refresh" />
          {/* PDF Export — not for ETFs/funds (not part of the stock dashboard) */}
          {data && !isEtfOrFund(data) && (
            <button
              onClick={async () => {
                if (pdfBusy) return;
                setPdfBusy(true);
                setPdfReady(null);
                try {
                  const { exportAnalysisPdf, triggerDownload } = await import('../lib/exportPdf');
                  // iOS: Die Klick-Activation ist nach dem 54–75-s-Export abgelaufen, deshalb kein Auto-Download, sondern Übergabe an den
                  // Knopf „PDF öffnen/teilen“ (frische Geste). Desktop/Android: triggerDownload wie bisher.
                  const deliver = (blob: Blob, filename: string) => needsGestureHandoff(navigator as any) ? setPdfReady({ blob, filename, download: triggerDownload }) : triggerDownload(blob, filename);
                  // Alle gerenderten Sektionen (inkl. S3) als Bild ins PDF; Fehler meldet exportAnalysisPdf sichtbar.
                  await exportAnalysisPdf(data, Object.entries(sectionRefs.current).map(([id, el]) => ({ id: Number(id), el })), deliver);
                } catch (err: any) {
                  alert(`PDF-Export fehlgeschlagen: ${err?.message || err}`);
                } finally {
                  setPdfBusy(false);
                }
              }}
              disabled={pdfBusy}
              aria-busy={pdfBusy}
              className="h-8 px-2 text-[11px] font-medium rounded-md text-foreground/40 border border-border/50 hover:bg-muted/50 hover:text-foreground/60 transition-all flex items-center gap-1"
              title="Analyse als PDF exportieren"
              data-testid="button-pdf-export"
            >
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
              <span className="hidden sm:inline">{pdfBusy ? 'PDF wird erstellt…' : 'PDF'}</span>
            </button>
          )}
          {/* KI-Katalysatoren Toggle */}
          <button
            onClick={() => {
              const next = !useLLM;
              setUseLLM(next);
              if (next && currentTicker) {
                startAnalyze({ ticker: currentTickerRef.current, llm: true });
              } else if (!next && currentTickerRef.current && data?.llmMode) {
                startAnalyze({ ticker: currentTickerRef.current, llm: false });
              }
            }}
            className={`h-8 px-2 text-[11px] font-medium rounded-md transition-all flex items-center gap-1 border shrink-0 ${
              useLLM
                ? 'bg-violet-500/15 text-violet-400 border-violet-500/30 hover:bg-violet-500/25'
                : 'text-foreground/40 border-border/50 hover:bg-muted/50 hover:text-foreground/60'
            }`}
            title={useLLM
              ? 'KI-Modus aktiv — Claude 3.5 Haiku via OpenRouter (7-Tage-Cache, geringe Kosten pro Analyse)'
              : 'KI aktivieren — erzeugt unternehmensspezifische Katalysatoren + News-Sentiment via Claude 3.5 Haiku. Cache-Hits sind gratis.'}
            data-testid="button-llm-toggle"
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 2a4 4 0 0 1 4 4c0 1.5-.8 2.8-2 3.5v1h-4v-1c-1.2-.7-2-2-2-3.5a4 4 0 0 1 4-4z"/>
              <path d="M10 10.5v2.5h4v-2.5"/>
              <path d="M10 15h4"/>
              <path d="M11 15v2"/>
              <path d="M13 15v2"/>
            </svg>
            <span className="hidden sm:inline">KI</span>
            {useLLM && <span className="w-1.5 h-1.5 rounded-full bg-violet-400 animate-pulse" />}
          </button>
          <NavToBTC />
          <button
            onClick={() => navigate("/gold")}
            className="h-8 px-2.5 text-[11px] font-medium text-amber-500 hover:bg-amber-500/10 rounded-md transition-colors flex items-center gap-1.5 border border-amber-500/20 shrink-0"
          >
            <Scale className="w-3 h-3" />
            <span className="hidden sm:inline">Gold</span>
          </button>
          <button
            onClick={() => navigate("/recession")}
            className="h-8 px-2.5 text-[11px] font-medium text-orange-500 hover:bg-orange-500/10 rounded-md transition-colors flex items-center gap-1.5 border border-orange-500/20 shrink-0"
            title="Rezessions-Dashboard"
          >
            <AlertTriangle className="w-3 h-3" />
            <span className="hidden sm:inline">Rezession</span>
          </button>
          <button
            onClick={() => navigate("/screener")}
            className="h-8 px-2.5 text-[11px] font-medium text-cyan-500 hover:bg-cyan-500/10 rounded-md transition-colors flex items-center gap-1.5 border border-cyan-500/20 shrink-0"
          >
            <Search className="w-3 h-3" />
            <span className="hidden sm:inline">Screener</span>
          </button>
          <button
            onClick={() => navigate("/researcher")}
            className="h-8 px-2.5 text-[11px] font-medium text-violet-400 hover:bg-violet-500/10 rounded-md transition-colors flex items-center gap-1.5 border border-violet-400/30 shrink-0"
            title="Researcher — autonomous macro & sector discovery"
            data-testid="button-researcher"
          >
            <Sparkles className="w-3 h-3" />
            <span className="hidden sm:inline">Researcher</span>
          </button>
          <button
            onClick={() => navigate("/portfolio")}
            className="h-8 px-2.5 text-[11px] font-medium text-emerald-500 hover:bg-emerald-500/10 rounded-md transition-colors flex items-center gap-1.5 border border-emerald-500/20 shrink-0"
            title="Virtuelles Portfolio — Sharpe, Kelly, CAPM-Basket"
          >
            <Briefcase className="w-3 h-3" />
            <span className="hidden sm:inline">Portfolio</span>
          </button>
          <button
            onClick={() => navigate("/valuechain")}
            className="h-8 px-2.5 text-[11px] font-medium text-indigo-400 hover:bg-indigo-500/10 rounded-md transition-colors flex items-center gap-1.5 border border-indigo-400/30 shrink-0"
            title="Wertschöpfungskette — Branchen-Value-Chain (Upstream/Midstream/Downstream)"
            data-testid="button-valuechain"
          >
            <Network className="w-3 h-3" />
            <span className="hidden sm:inline">Value Chain</span>
          </button>
          <button
            onClick={() => navigate("/compare")}
            className="h-8 px-2.5 text-[11px] font-medium text-foreground/40 hover:bg-muted/50 hover:text-foreground/60 rounded-md transition-colors flex items-center gap-1 border border-border/50 shrink-0"
            title="Ticker-Vergleich"
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></svg>
            <span className="hidden sm:inline">VGL</span>
          </button>
          </div>
        </div>
        <button
          onClick={toggleTheme}
          className="p-1.5 rounded-md hover:bg-muted/50 transition-colors shrink-0"
          data-testid="button-theme-toggle"
        >
          {theme === "dark" ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
        </button>
      </header>

      <div className="flex flex-1 overflow-hidden">
        {/* Sidebar */}
        <aside
          className={`
            fixed lg:relative inset-y-0 left-0 top-[5.5rem] sm:top-12 lg:top-0 z-30 lg:z-0
            w-52 bg-card border-r border-border
            transition-transform duration-200 ease-in-out
            ${sidebarOpen ? "translate-x-0" : "-translate-x-full lg:translate-x-0"}
            overflow-y-auto overscroll-contain custom-scrollbar
          `}
        >
          <nav className="py-2 px-2 space-y-0.5" data-testid="nav-sidebar">
            {SECTIONS.map((s) => (
              <button
                key={s.id}
                onClick={() => scrollToSection(s.id)}
                disabled={!data || isEtfOrFund(data)}
                className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-md text-xs text-sidebar-foreground enabled:hover:bg-muted/50 disabled:opacity-[0.55] disabled:cursor-not-allowed transition-colors text-left group"
                data-testid={`nav-section-${s.id}`}
              >
                <s.icon className="w-3.5 h-3.5 text-sidebar-foreground flex-shrink-0 group-enabled:group-hover:text-primary transition-colors" />
                <span className="flex-1 truncate">{section(s.id)}</span>
                <span className="text-[10px] font-mono tabular-nums text-sidebar-foreground">{s.id}</span>
              </button>
            ))}
          </nav>

          <div className="px-3 py-3 border-t border-border mt-2">
          </div>
        </aside>

        {/* Sidebar overlay on mobile */}
        {sidebarOpen && (
          <div
            className="fixed inset-0 bg-black/40 z-20 lg:hidden top-[5.5rem] sm:top-12"
            onClick={() => setSidebarOpen(false)}
          />
        )}

        {/* Main Content */}
        <main
          ref={mainRef}
          className="flex-1 min-w-0 overflow-y-auto overscroll-contain custom-scrollbar pb-16 sm:pb-0"
          data-testid="main-content"
        >
          {analyzeMutation.isError && !data && !analyzeMutation.isPending &&
           (analyzeMutation.error as any)?.errorCode !== 'RATE_LIMITED' ? (
            <ErrorScreen error={analyzeMutation.error} />
          ) : !data && !analyzeMutation.isPending &&
            (!analyzeMutation.isError || (analyzeMutation.error as any)?.errorCode === 'RATE_LIMITED') ? (
            <WelcomeScreen
              onSearch={(ticker) => { setCurrentTicker(ticker); startAnalyze({ ticker, llm: useLLMRef.current }); }}
              serverReady={serverReady}
              financeQuotaOk={financeQuotaOk}
              onAnalyzeDone={(isRateLimited) => { if (isRateLimited) setFinanceQuotaOk(false); }}
            />
          ) : !data && analyzeMutation.isPending ? (
            // No previous data — show full loading screen
            <LoadingScreen ticker={analyzeMutation.variables?.ticker || currentTickerRef.current || ""} retryInfo={retryInfo} />
          ) : data && isEtfOrFund(data) ? (
            // ETF / Index / Fonds (FMP isEtf/isFund): no stock analysis here — no score, DCF, matrix, sections.
            <div className="max-w-5xl mx-auto p-3 sm:p-4">
              <div className="rounded-lg border border-border/60 bg-muted/20 p-4 text-sm break-words" data-testid="etf-not-supported">
                <div className="font-semibold">{data.ticker}: ETF/Index – nicht im Aktien-Dashboard</div>
              </div>
            </div>
          ) : data ? (
            // data exists — show sections even while re-analyzing (optimistic: keep old content visible)
            <div className="relative p-3 sm:p-4 space-y-3" data-testid="analysis-column">
              {/* Loading overlay when re-analyzing with existing data */}
              {analyzeMutation.isPending && (
                <div className="sticky top-0 z-30 -mx-3 sm:-mx-4 px-4 py-2 bg-background/90 backdrop-blur border-b border-border/50 flex items-center gap-2 text-xs text-muted-foreground">
                  <div className="w-3 h-3 rounded-full border-2 border-primary border-t-transparent animate-spin" />
                  Analysiere {analyzeMutation.variables?.ticker || currentTickerRef.current}…
                  {retryInfo && <span className="text-amber-400">Versuch {retryInfo.attempt}/{retryInfo.maxRetries}</span>}
                </div>
              )}
              {/* Each section is wrapped in a per-section error boundary so a
                  single component crash (e.g. .slice on undefined) can no longer
                  unmount the entire dashboard and leave the user with a black
                  screen. Without this, one bad field → whole app unmounts. */}
              <div ref={setSectionRef(1)}>{isYahooOnly(data) ? <YahooNoValuationCard number={1} title="Executive Summary" data={data} /> : <ExecSummaryCard data={data} sharedMonteCarlo={sharedMonteCarlo} podcastCard={podcastGateProps(data.ticker, podcastCard).card} cardRefreshPending={podcastGateProps(data.ticker, podcastCard).refreshPending} cardGateEpoch={podcastGateProps(data.ticker, podcastCard).epoch} />}</div>
              <div ref={setSectionRef(2)}><SectionErrorBoundary sectionId={2} sectionLabel="Datenaktualität"><Section1 data={data} onRefresh={() => { void invalidateCrossModuleQueries(queryClient); }} onThesisScore={(score) => {
                setData(prev => prev && prev.thesisStrengthScore !== score ? { ...prev, thesisStrengthScore: score } : prev);
              }} /></SectionErrorBoundary></div>
              <div ref={setSectionRef(3)}><SectionErrorBoundary sectionId={3} sectionLabel="Investmentthese">{isYahooOnly(data) ? <YahooSection3 data={data} /> : <Section2 data={data} />}</SectionErrorBoundary></div>
              <div ref={setSectionRef(4)}><SectionErrorBoundary sectionId={4} sectionLabel="Financial Statements"><FinancialStatements data={data} /></SectionErrorBoundary></div>
              <div ref={setSectionRef(5)}><SectionErrorBoundary sectionId={5} sectionLabel="Zyklusanalyse"><Section3 data={data} /></SectionErrorBoundary></div>
              <div ref={setSectionRef(6)}><SectionErrorBoundary sectionId={6} sectionLabel="Bewertung">{isYahooOnly(data) ? <YahooNoValuationCard number={6} title="BEWERTUNGSKENNZAHLEN" data={data} /> : <Section4 data={data} />}</SectionErrorBoundary></div>
              <div ref={setSectionRef(7)}><SectionErrorBoundary sectionId={7} sectionLabel="DCF-Modell">{isYahooOnly(data) ? <YahooNoValuationCard number={7} title="DCF-MODELL (FCFF)" data={data} /> : <Section5 data={data} />}</SectionErrorBoundary></div>
              <div ref={setSectionRef(8)}><SectionErrorBoundary sectionId={8} sectionLabel="CRV">{isYahooOnly(data) ? <YahooNoValuationCard number={8} title="RISIKOADJUSTIERTES CRV" data={data} /> : <Section6 data={data} />}</SectionErrorBoundary></div>
              <div ref={setSectionRef(9)}><SectionErrorBoundary sectionId={9} sectionLabel="Rel. Bewertung"><Section7 data={data} peerResetNotice={peerResetNoticeFor(peerResetNotice, data.ticker)?.ticker ?? null} onDismissPeerResetNotice={() => setPeerResetNotice(null)} peerBusy={peerAppendPending || (analyzeMutation.isPending && hasPeerOverrideLists(analyzeMutation.variables?.peerOverrides))} peerAddNotice={peerAddNotice} peerAddError={peerAddError} peerLoadingHint={peerLoadingLabel("peer-append")} onPeerOverridesChange={(overrides) => {
                if (!currentTickerRef.current) return;
                const prev = dataRef.current?.activePeerOverrides ?? { add: [], remove: [] };
                const added = overrides.add.filter(ticker => !prev.add.includes(ticker));
                const removeSame = overrides.remove.length === prev.remove.length && overrides.remove.every(ticker => prev.remove.includes(ticker));
                const onlyAdd = added.length === 1 && removeSame && prev.add.every(ticker => overrides.add.includes(ticker));
                if (onlyAdd) { void appendPeer(added[0], overrides); return; }
                setPeerAddNotice(null);
                setPeerAddError(null);
                startAnalyze({ ticker: currentTickerRef.current, llm: useLLMRef.current, force: true, peerOverrides: overrides });
              }} /></SectionErrorBoundary></div>
              <div ref={setSectionRef(10)}><SectionErrorBoundary sectionId={10} sectionLabel="Risikoinversion">{isYahooOnly(data) ? <YahooNoValuationCard number={10} title="INVERSION – RISIKOEINPREISUNG" data={data} /> : <Section8 data={data} useLLM={useLLM} onCardValuation={publishPodcastCard} />}</SectionErrorBoundary></div>
              <div ref={setSectionRef(11)}><SectionErrorBoundary sectionId={11} sectionLabel="RSL-Momentum"><Section9 data={data} /></SectionErrorBoundary></div>
              {/* Ab lg dieselbe Main-Spalte wie die übrigen Sektionen. Sidebar ist w-52 (13rem); kein eigener Ausbruch. */}
              <div
                ref={setSectionRef(12)}
                data-testid="section-12-wide"
                className="min-w-0 max-w-full"
              ><SectionErrorBoundary sectionId={12} sectionLabel="Tech. Analyse"><TechnicalChart data={data} monteCarlo={sharedMonteCarlo ? { terminalPrices: sharedMonteCarlo.terminalPrices, horizonDays: sharedMonteCarlo.horizonDays } : null} /></SectionErrorBoundary></div>
              <div ref={setSectionRef(13)}><SectionErrorBoundary sectionId={13} sectionLabel="Moat / Porter"><MoatPorterSection data={data} /></SectionErrorBoundary></div>
              <div ref={setSectionRef(14)}><SectionErrorBoundary sectionId={14} sectionLabel="PESTEL"><PestelSection data={data} /></SectionErrorBoundary></div>
              <div ref={setSectionRef(15)}><SectionErrorBoundary sectionId={15} sectionLabel="Makro-Korr."><MacroCorrelationsSection data={data} /></SectionErrorBoundary></div>
              <div ref={setSectionRef(16)}><SectionErrorBoundary sectionId={16} sectionLabel="Reverse DCF">{isYahooOnly(data) ? <YahooNoValuationCard number={16} title="REVERSE DCF" data={data} /> : <ReverseDCFSection data={data} />}</SectionErrorBoundary></div>
              <div ref={setSectionRef(17)}><SectionErrorBoundary sectionId={17} sectionLabel="Katalysatoren">{isYahooOnly(data) ? <YahooNoValuationCard number={17} title="KURSANSTIEG-KATALYSATOREN (Anti-Bias)" data={data} /> : <CatalystsSection
                data={data}
                onCatalystsEnriched={(enriched, growthThesis, growthThesisGeneratedAt, execSummary) => {
                  // Auftrag 08.08.2026 ("These direkt nach KI-Enrich aktualisieren"):
                  // additive Uebernahme der sofort neu generierten These aus
                  // Section 17 -- nur wenn vorhanden (undefined bei aelteren
                  // Response-Formen oder wenn der Refresh serverseitig
                  // fehlschlug), sonst bleibt die vorherige These stehen.
                  // Bugfix (06.09.2026, Nutzer-Feedback): execSummary (S0-
                  // Karte) genauso additiv uebernehmen -- sonst bleiben
                  // Pro/Contra/PoS-Satz/Fazit dort auf den alten generischen
                  // Katalysatoren stehen, obwohl S15 hier schon firmen-
                  // spezifisch aktualisiert wird.
                  setData(prev => prev ? {
                    ...prev, catalysts: enriched,
                    llmMode: true,
                    catalystsSource: "llm",
                    ...(growthThesis ? { growthThesis, growthThesisGeneratedAt: growthThesisGeneratedAt ?? prev.growthThesisGeneratedAt } : {}),
                    ...(execSummary ? { execSummary } : {}),
                  } : prev);
                }}
                onUserEvent={(cat) => {
                  // S17 „Event hinzufügen“ (§4b Stufe 1): additiv an die bestehende Liste, nur Session-State.
                  setData(prev => prev ? { ...prev, catalysts: [...(prev.catalysts ?? []), cat] } : prev);
                }}
              />}</SectionErrorBoundary></div>
              <div ref={setSectionRef(18)}><SectionErrorBoundary sectionId={18} sectionLabel="Monte Carlo"><MonteCarloSection data={data} sharedResult={sharedMonteCarlo} /></SectionErrorBoundary></div>
              <div ref={setSectionRef(19)}><SectionErrorBoundary sectionId={19} sectionLabel="Management-Score">{isYahooOnly(data) ? <YahooNoValuationCard number={19} title="MANAGEMENT-EXECUTION-SCORE" data={data} /> : <ManagementScoreSection data={data} onScore={(score) => {
                setData(prev => prev && prev.managementScore !== score ? { ...prev, managementScore: score } : prev);
              }} />}</SectionErrorBoundary></div>
              <div ref={setSectionRef(20)}><SectionErrorBoundary sectionId={20} sectionLabel="Zusammenfassung">{isYahooOnly(data) ? <YahooNoValuationCard number={20} title="ZUSAMMENFASSUNGSTABELLE" data={data} /> : <SummarySection data={data} sharedMonteCarlo={sharedMonteCarlo} />}</SectionErrorBoundary></div>
              <PodcastTranscript symbol={PODCAST_MARKET_SYMBOL} />
              <div className="pb-8" />
            </div>
          ) : (
            <WelcomeScreen
              onSearch={(ticker) => { setCurrentTicker(ticker); startAnalyze({ ticker, llm: useLLMRef.current }); }}
              serverReady={serverReady}
              financeQuotaOk={financeQuotaOk}
              onAnalyzeDone={(isRateLimited) => { if (isRateLimited) setFinanceQuotaOk(false); }}
            />
          )}
        </main>
      </div>
      {/* < 640 px ist das Button-Label versteckt: eigener Status-Hinweis während des Exports (Desktop: Button-Text wie bisher). */}
      {pdfBusy && <PdfBusyBanner />}
      {pdfReady && (
        <div className="fixed bottom-20 left-3 right-3 sm:left-auto sm:right-4 sm:w-80 z-50 rounded-lg border border-primary/40 bg-card shadow-lg p-3 text-xs flex items-center gap-2" role="status" data-testid="pdf-ready-banner">
          <span className="flex-1 min-w-0 truncate">PDF fertig: {pdfReady.filename}</span>
          <button
            onClick={() => {
              // Synchron im Tap (keine awaits davor): frische User-Activation für navigator.share / Download.
              deliverPdfOnGesture(pdfReady.blob, pdfReady.filename, navigator as any, pdfReady.download);
              setPdfReady(null);
            }}
            className="h-8 px-3 rounded-md bg-primary text-primary-foreground font-medium shrink-0"
            data-testid="button-pdf-open-share"
          >
            PDF öffnen/teilen
          </button>
          <button onClick={() => setPdfReady(null)} className="p-1 text-muted-foreground shrink-0" aria-label="Schließen" data-testid="button-pdf-ready-close"><X className="w-4 h-4" /></button>
        </div>
      )}
      <ChatWidget
        dashboard="stock"
        context={chatContext}
        sections={chatSections}
        getActiveSectionId={getActiveSectionId}
        onJumpToSection={scrollToSection}
        suggestions={["Gib das Big Picture: Treiber, Wettbewerb, Makro, Fazit.", "Fasse die Analyse in 5 Punkten zusammen", "Welche Scoring-Gates sind aktiv und warum?", "Was passiert, wenn das Wachstum 5 Prozentpunkte niedriger ausfällt?", "Gliedere Catalysts, Assumptions und Risks."]}
        earningsBrief={data && !isEtfOrFund(data) ? earningsBrief : undefined}
      />
    </div>
  );
}

/** Status während des PDF-Exports, nur < 640 px (dort zeigt der Header-Button nur ein Icon). Sekundenzähler als Fortschritt. */
function PdfBusyBanner() {
  const [sec, setSec] = useState(0);
  useEffect(() => {
    const t0 = Date.now();
    const id = setInterval(() => setSec(Math.floor((Date.now() - t0) / 1000)), 1000);
    return () => clearInterval(id);
  }, []);
  return (
    <div className="sm:hidden fixed top-[5.75rem] left-3 right-3 z-50 rounded-lg border border-primary/40 bg-card/95 backdrop-blur shadow-lg px-3 py-2 text-xs flex items-center gap-2" role="status" aria-live="polite" data-testid="pdf-export-status-mobile">
      <div className="w-3 h-3 rounded-full border-2 border-primary border-t-transparent animate-spin shrink-0" />
      <span className="flex-1">PDF wird erstellt… {sec} s <span className="text-muted-foreground">(dauert ca. 1 Min.)</span></span>
    </div>
  );
}

function NavToBTC() {
  const [, setLocation] = useLocation();
  return (
    <button
      onClick={() => setLocation("/btc")}
      className="h-8 px-3 text-xs font-medium bg-amber-500/10 hover:bg-amber-500/20 text-amber-500 border border-amber-500/30 rounded-md transition-colors flex items-center gap-1.5"
    >
      <Bitcoin className="w-3 h-3" />
      <span className="hidden sm:inline">BTC</span>
    </button>
  );
}

function WelcomeScreen({ onSearch, serverReady, financeQuotaOk, onAnalyzeDone }: {
  onSearch: (ticker: string) => void;
  serverReady?: boolean | null;
  financeQuotaOk?: boolean | null;
  onAnalyzeDone?: (isRateLimited: boolean) => void;
}) {
  const [, setLocation] = useLocation();
  const tickers = ["AAPL", "MSFT", "NVDA", "GOOGL", "TSLA", "AMZN"];

  const watchlistQuery = useQuery({
    queryKey: ['/api/watchlist'],
    staleTime: 0,
  });
  const watchlist = (watchlistQuery.data as any)?.tickers || [];

  return (
    <div className="flex items-center justify-center min-h-full p-8">
      <div className="max-w-lg text-center space-y-6">
        {/* Server + Finance-API status indicators */}
        <div className="flex flex-col items-center gap-1">
          {serverReady === null && (
            <span className="flex items-center gap-1.5 text-[10px] text-muted-foreground/60">
              <span className="w-1.5 h-1.5 rounded-full bg-amber-400/70 animate-pulse" />
              Verbinde…
            </span>
          )}
          {serverReady === false && (
            <div className="text-[10px] text-amber-400/90 bg-amber-500/10 border border-amber-500/20 px-3 py-2 rounded-lg max-w-sm text-center">
              <div className="font-medium mb-0.5">Server nicht erreichbar</div>
              <div className="text-muted-foreground/70">
                Bitte Seite neu laden. Falls das Problem bestehen bleibt, ist der Backend-Service kurz nicht verfügbar.
              </div>
            </div>
          )}
          {serverReady === true && financeQuotaOk !== false && (
            <span className="flex items-center gap-1.5 text-[10px] text-emerald-500/70">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
              Bereit
            </span>
          )}
          {financeQuotaOk === false && (
            <div className="text-[10px] text-amber-500/90 bg-amber-500/10 border border-amber-500/20 px-3 py-2 rounded-lg max-w-sm text-center">
              <div className="font-medium mb-0.5">⏳ FMP-Tagesbudget aufgebraucht</div>
              <div className="text-muted-foreground/70">
                Neue Analysen sind bis Mitternacht pausiert. Bereits analysierte Ticker im Cache funktionieren weiterhin.
              </div>
            </div>
          )}
        </div>
        <div className="flex justify-center">
          <svg width="48" height="48" viewBox="0 0 24 24" fill="none" className="text-primary opacity-60">
            <rect x="2" y="2" width="20" height="20" rx="4" stroke="currentColor" strokeWidth="1.5" />
            <path d="M6 16L10 10L14 13L18 7" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            <circle cx="18" cy="7" r="1.5" fill="currentColor" />
          </svg>
        </div>
        <div>
          <h1 className="text-xl font-semibold">Stock Analyst Pro</h1>
          <p className="text-sm text-muted-foreground mt-2 leading-relaxed">
            Comprehensive stock analysis with DCF modeling, Monte Carlo simulations,
            risk assessment, and 13 detailed analysis sections.
          </p>
        </div>

        {watchlist.length > 0 && (
          <div>
            <p className="text-xs text-muted-foreground mb-2 flex items-center justify-center gap-1">
              <Star className="w-3 h-3 text-amber-400" /> Zuletzt analysiert:
            </p>
            <div className="flex flex-wrap justify-center gap-1.5">
              {watchlist.slice(0, 8).map((w: any) => (
                <button
                  key={w.ticker}
                  onClick={() => onSearch(w.ticker)}
                  className="group px-2.5 py-1.5 rounded-md bg-primary/5 hover:bg-primary/15 border border-primary/20 hover:border-primary/40 text-xs font-mono transition-all"
                >
                  <span className="font-bold text-primary">{w.ticker}</span>
                  {w.lastPrice ? <span className="text-foreground/40 ml-1.5">${w.lastPrice.toFixed(0)}</span> : null}
                </button>
              ))}
            </div>
          </div>
        )}

        <div>
          <p className="text-xs text-muted-foreground mb-3">Try a ticker:</p>
          <div className="flex flex-wrap justify-center gap-2">
            {tickers.map((t) => (
              <button
                key={t}
                onClick={() => onSearch(t)}
                className="px-3 py-1.5 rounded-md bg-muted/50 hover:bg-primary/10 hover:text-primary border border-border text-xs font-mono tabular-nums font-medium transition-colors"
                data-testid={`button-quick-${t}`}
              >
                {t}
              </button>
            ))}
          </div>
        </div>
        <div className="pt-2 border-t border-border">
          <p className="text-xs text-muted-foreground mb-2">Weitere Dashboards:</p>
          <div className="flex flex-wrap justify-center gap-2">
            <button
              onClick={() => setLocation("/btc")}
              className="px-3 py-1.5 rounded-md bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/30 text-xs font-medium text-amber-500 transition-colors flex items-center gap-1.5"
            >
              <Bitcoin className="w-3 h-3" />
              BTC-Analyse
            </button>
            <button
              onClick={() => setLocation("/recession")}
              className="px-3 py-1.5 rounded-md bg-orange-500/10 hover:bg-orange-500/20 border border-orange-500/30 text-xs font-medium text-orange-600 dark:text-orange-400 transition-colors flex items-center gap-1.5"
            >
              <AlertTriangle className="w-3 h-3" />
              Rezessions-Dashboard
            </button>
            <button
              onClick={() => setLocation("/portfolio")}
              className="px-3 py-1.5 rounded-md bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/30 text-xs font-medium text-emerald-600 dark:text-emerald-400 transition-colors flex items-center gap-1.5"
            >
              <Briefcase className="w-3 h-3" />
              Virtuelles Portfolio
            </button>
            <button
              onClick={() => setLocation("/valuechain")}
              className="px-3 py-1.5 rounded-md bg-indigo-500/10 hover:bg-indigo-500/20 border border-indigo-500/30 text-xs font-medium text-indigo-500 dark:text-indigo-400 transition-colors flex items-center gap-1.5"
            >
              <Network className="w-3 h-3" />
              Wertschöpfungskette
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2 justify-center text-[10px] text-muted-foreground/50">
          <ChevronRight className="w-3 h-3" />
          Enter any ticker symbol in the search bar above
        </div>
      </div>
    </div>
  );
}

function LoadingScreen({ ticker, retryInfo }: { ticker: string; retryInfo?: { attempt: number; maxRetries: number; isPending?: boolean } | null }) {
  const isPendingPoll = retryInfo?.isPending === true;
  const isRetrying = retryInfo && retryInfo.attempt > 1 && !isPendingPoll;
  return (
    <div className="flex items-center justify-center min-h-full p-8">
      <div className="text-center space-y-4">
        <div className={`w-8 h-8 border-2 ${isRetrying ? 'border-amber-400' : 'border-primary'} border-t-transparent rounded-full animate-spin mx-auto`} />
        <div>
          <div className="text-sm font-medium">
            {isPendingPoll
              ? `Analysiere ${ticker}… (${retryInfo!.attempt * 20}s)`
              : isRetrying ? `Retry ${retryInfo!.attempt}/${retryInfo!.maxRetries}` : `Analysiere ${ticker}…`}
          </div>
          <div className="text-xs text-muted-foreground mt-1">
            {isPendingPoll
              ? `Erste Analyse im Hintergrund — gleich fertig`
              : isRetrying
              ? `Verbindung fehlgeschlagen — neuer Versuch läuft...`
              : 'Umfassende Analyse wird erstellt'
            }
          </div>
          {retryInfo && (
            <div className="flex items-center justify-center gap-1.5 mt-3">
              {Array.from({ length: retryInfo.maxRetries }).map((_, i) => (
                <div
                  key={i}
                  className={`w-2 h-2 rounded-full transition-colors ${
                    isPendingPoll
                      ? (i < retryInfo!.attempt ? 'bg-primary/60' : 'bg-foreground/15')
                      : i < retryInfo.attempt - 1 ? 'bg-red-400/60' : i === retryInfo.attempt - 1 ? 'bg-amber-400 animate-pulse' : 'bg-foreground/15'
                  }`}
                />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function ErrorScreen({ error }: { error: Error }) {
  const isRateLimited = error.message.includes('RATE_LIMITED') || error.message.includes('Tagesquota') || error.message.includes('Tagesbudget') || error.message.includes('429');
  const is404 = !isRateLimited && (error.message.includes('404') || error.message.includes('Not Found') || error.message.includes('Failed to fetch') || error.message.includes('NetworkError'));
  const isTimeout = !isRateLimited && !is404 && (error.message.includes('timeout') || error.message.includes('Timeout'));

  const resetTime = (() => {
    const now = new Date();
    const nextMidnight = new Date(now);
    nextMidnight.setHours(24, 0, 0, 0);
    const diffH = Math.ceil((nextMidnight.getTime() - now.getTime()) / 3600000);
    return diffH <= 1 ? 'in ca. 1 Stunde' : `in ca. ${diffH} Stunden`;
  })();

  return (
    <div className="flex items-center justify-center min-h-[60vh] p-8">
      <div className="text-center space-y-5 max-w-lg">
        <div className="text-4xl">{isRateLimited ? '⏳' : is404 ? '🔌' : isTimeout ? '⌛' : '⚠️'}</div>

        <div className="space-y-1">
          <div className="text-base font-semibold text-foreground">
            {isRateLimited ? 'FMP-Tagesbudget aufgebraucht' :
             is404 ? 'Server nicht erreichbar' :
             isTimeout ? 'Verbindungs-Timeout' :
             'Analyse fehlgeschlagen'}
          </div>
          {isRateLimited && (
            <div className="text-xs text-amber-500 font-medium">Reset {resetTime}</div>
          )}
        </div>

        <div className="text-xs text-muted-foreground leading-relaxed bg-muted/20 rounded-lg p-4 text-left space-y-2">
          {isRateLimited ? (
            <>
              <p>Das FMP-Tagesbudget (750 Calls / Tag im Pro-Plan) ist für heute aufgebraucht.</p>
              <p><span className="text-foreground/80 font-medium">Lösung 1:</span> Bereits analysierte Ticker im Cache funktionieren sofort — die Sidebar zeigt die Watchlist.</p>
              <p><span className="text-foreground/80 font-medium">Lösung 2:</span> Reset {resetTime}. Danach neue Analysen wieder möglich.</p>
            </>
          ) : is404 ? (
            <>
              <p>Der Backend-Service antwortet nicht. Bitte Seite neu laden. Falls das Problem länger besteht, ist der Dienst kurz nicht verfügbar.</p>
            </>
          ) : isTimeout ? (
            <p>Die Analyse hat zu lange gedauert. Bitte erneut versuchen.</p>
          ) : (
            <p className="font-mono text-[10px] break-all opacity-70">{error.message.substring(0, 300)}</p>
          )}
        </div>

        <div className="flex gap-2 justify-center">
          <button
            onClick={() => window.location.reload()}
            className="px-4 py-2 rounded-lg bg-primary/10 text-primary hover:bg-primary/20 text-xs font-medium transition-colors"
          >
            Seite neu laden
          </button>
        </div>
      </div>
    </div>
  );
}
