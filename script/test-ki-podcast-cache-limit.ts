/**
 * Cache und Tageslimit des Aktien-Podcasts, plus die Isolierung vom Analyze-UI-Cache.
 * Kein Netz, kein OpenRouter, kein FMP.
 *   env -u FMP_API_KEY -u FRED_API_KEY -u RENDER_API_KEY -u OPENROUTER_API_KEY npx tsx --tsconfig script/tsconfig.jsx.json script/test-ki-podcast-cache-limit.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DCF_CALIBRATION } from "../shared/dcf-calibration";
import { CARD_CURRENCIES } from "../shared/risk-adjusted-target";
import { PODCAST_DAILY_MAX } from "../shared/podcast-types";
import { analyzeRequestSchema } from "../shared/schema";
import { requestSkipsAnalyzeUiCache, PODCAST_ANALYZE_ISOLATE } from "../server/analyze-route";
import { resetPodcastPackCache, runFullAiAnalysis } from "../server/stock-podcast-full-ai";
import {
  madridDayKey,
  podcastDailyCount,
  podcastDailyRefund,
  podcastDailyTake,
  resetPodcastDailyLimit,
} from "../server/stock-podcast-limit";
import { handleStockPodcastScript, resetStockPodcastRouteState, stockPodcastRequestSchema } from "../server/stock-podcast-route";

let n = 0;
const ok = (name: string) => { n++; console.log(`  ✅ ${name}`); };

const noonMadridWinter = new Date("2026-11-26T12:00:00.000Z");
const nextMadridDay = new Date("2026-11-27T12:00:00.000Z");

function analysisBody() {
  return {
    ticker: "NVDA",
    companyName: "NVIDIA",
    sector: "Technology",
    industry: "Semiconductors",
    description: "GPUs",
    currency: "USD",
    currentPrice: 149.3,
    financialStatements: { incomeStatement: { revenue: 130_000_000_000, revenueGrowth: 114, operatingMargin: 60 } },
    catalysts: [{ name: "Rechenzentren", context: "Nachfrage", pos: 70, gb: 4 }],
    policyContext: { usa: "Exportregeln", europa: "liegt vor", asien: "liegt vor", moatImpact: "Burggraben" },
    _podcastInternals: { revenueY1: 60_000_000_000, fiscalYear: "2026", fxRateToUsd: 1, reportedCurrency: "USD" },
  };
}

async function main() {
  assert.equal(DCF_CALIBRATION.enabled, false);
  ok("DCF_CALIBRATION.enabled bleibt false");

  const parsed = analyzeRequestSchema.parse({ ticker: "nvda" });
  assert.equal(parsed.useLLM, false);
  assert.equal(parsed.force, false);
  assert.equal("podcastIsolate" in parsed, false);
  ok("/api/analyze-Default bleibt useLLM false, ohne Podcast-Feld");

  const marked = { [PODCAST_ANALYZE_ISOLATE]: true };
  assert.equal(requestSkipsAnalyzeUiCache(marked), true);
  assert.equal(requestSkipsAnalyzeUiCache({ body: { podcastIsolate: true } }), false);
  ok("Nur das interne Symbol überspringt den Analyze-UI-Cache");

  const analyzeSrc = readFileSync(new URL("../server/analyze-route.ts", import.meta.url), "utf8");
  assert.match(analyzeSrc, /const \{ ticker, useLLM = false, force: forceRefresh = false, peerOverrides \} = parsed\.data;/);
  assert.match(analyzeSrc, /if \(forceRefresh && !isolateFromUiCache\)/);
  assert.match(analyzeSrc, /if \(!requestSkipsAnalyzeUiCache\(req\)\) \{\s*analysisCache\.set/);
  assert.match(analyzeSrc, /if \(!requestSkipsAnalyzeUiCache\(req\)\) diskCacheSet\(cacheKey, analysis\)/);
  assert.match(analyzeSrc, /if \(!requestSkipsAnalyzeUiCache\(req\)\) persistScoringSnapshot/);
  assert.match(analyzeSrc, /_podcastInternals/);
  const market = readFileSync(new URL("../server/podcast-route.ts", import.meta.url), "utf8");
  assert.equal(market.includes("/api/podcast/script"), false);
  assert.match(market, /\/api\/podcast\/brief/);
  const register = readFileSync(new URL("../server/routes-register.ts", import.meta.url), "utf8");
  const briefAt = register.indexOf("registerPodcastRoute(app)");
  const stockAt = register.indexOf("registerStockPodcastRoute(app)");
  assert.ok(briefAt > 0 && stockAt > briefAt);
  ok("Markt-Route bleibt, Aktien-Route steht direkt dahinter, UI-Cache wird im Isolationspfad nicht geschrieben");

  resetPodcastDailyLimit();
  assert.equal(madridDayKey(noonMadridWinter), "2026-11-26");
  assert.equal(madridDayKey(new Date("2026-11-26T23:30:00.000Z")), "2026-11-27");
  assert.equal(podcastDailyTake("nvda", noonMadridWinter), true);
  assert.equal(podcastDailyTake("NVDA", noonMadridWinter), true);
  assert.equal(podcastDailyCount("NVDA", noonMadridWinter), PODCAST_DAILY_MAX);
  assert.equal(podcastDailyTake("NVDA", noonMadridWinter), false);
  assert.equal(podcastDailyTake("MSFT", noonMadridWinter), true);
  podcastDailyRefund("NVDA", noonMadridWinter);
  assert.equal(podcastDailyTake("NVDA", noonMadridWinter), true);
  assert.equal(podcastDailyTake("NVDA", nextMadridDay), true);
  ok("Tageslimit je Ticker bis Mitternacht Europe/Madrid, anderer Ticker und nächster Tag zählen neu");

  resetStockPodcastRouteState();
  let analyzeCalls = 0;
  let llmCalls = 0;
  const deps = {
    now: () => noonMadridWinter,
    llmAvailable: () => true,
    llm: async () => {
      llmCalls += 1;
      return { data: { chapters: [] }, modelUsed: "test" };
    },
    fullAi: (ticker: string, opts?: { regenerate?: boolean; now?: Date }) => runFullAiAnalysis(ticker, {
      ...opts,
      now: noonMadridWinter,
      deps: {
        llmAvailable: () => true,
        now: () => noonMadridWinter,
        analyze: async () => {
          analyzeCalls += 1;
          return { status: 200, body: analysisBody() };
        },
        pestel: async () => [{ dimension: "Politisch", impact: "neutral", score: 0, summary: "Text", keyFactors: [] }],
        management: async () => ({ breakdown: { score1to10: 6 } }),
        interpret: async () => ({ data: { fazit: "Einordnung" }, modelUsed: "test" }),
        earnings: async () => ({
          symbol: "NVDA", status: "n/a" as const, reason: "n/a — Test", year: null, quarter: null,
          date: null, summary: null, excerpt: null, excerptTruncated: false, source: null,
        }),
        regulatory: async () => ({ ticker: "NVDA", exposures: [] }),
        thesis: () => ({ score: 0.5, flags: ["Merkmal fehlt: Test"] }),
      },
    }),
  };

  const first = await handleStockPodcastScript({ ticker: "nvda", source: "pdf" }, deps);
  assert.equal(first.http, 200);
  assert.equal(first.body.ok, true);
  if (first.body.ok) {
    assert.equal(first.body.packCached, false);
    assert.equal(first.body.cached, false);
    assert.equal(first.body.source, "pdf");
    assert.equal(first.body.voice, "de-DE-Mia:MAI-Voice-2.1");
    assert.equal(first.body.chapters.some(c => /liegt nicht vor/.test(c.spoken)), false);
    assert.ok(first.body.chapters.some(c => c.spoken.includes("Dies ist keine Anlageberatung.")));
    assert.ok(first.body.chapters.some(c => /Geschäftsjahr/.test(c.spoken)));
    assert.equal(first.body.chapters.some(c => /YTD|seit Jahresbeginn/.test(c.spoken)), false);
  }
  assert.equal(analyzeCalls, 1);
  assert.equal(llmCalls, 1);

  const second = await handleStockPodcastScript({ ticker: "NVDA", source: "pdf" }, deps);
  assert.equal(second.http, 200);
  if (second.body.ok) assert.equal(second.body.cached, true);
  assert.equal(analyzeCalls, 1);
  assert.equal(llmCalls, 1);
  assert.equal(podcastDailyCount("NVDA", noonMadridWinter), 1);
  ok("Dieselbe Quelle am selben Tag ist Skript-Cache und zählt nicht");

  const other = await handleStockPodcastScript({ ticker: "NVDA", source: "ki" }, deps);
  assert.equal(other.http, 200);
  if (other.body.ok) {
    assert.equal(other.body.packCached, true);
    assert.equal(other.body.cached, false);
    assert.equal(other.body.chapters.some(c => /liegt nicht vor/.test(c.spoken)), false);
    assert.ok(other.body.chapters.some(c => c.id === "s17"));
  }
  assert.equal(analyzeCalls, 1);
  assert.equal(llmCalls, 2);
  assert.equal(podcastDailyCount("NVDA", noonMadridWinter), 2);
  ok("Zweite Quelle nutzt denselben Pack und ein eigenes Skript");

  const limited = await handleStockPodcastScript({ ticker: "NVDA", source: "pdf", regenerate: true }, deps);
  assert.equal(limited.http, 429);
  assert.equal(limited.body.ok, false);
  if (!limited.body.ok) assert.equal(limited.body.errorCode, "RATE_LIMITED");
  assert.equal(analyzeCalls, 1);
  assert.equal(llmCalls, 2);
  ok("Weitere Neu-Erzeugung am selben Tag ist 429, ohne weiteren Lauf");

  resetPodcastPackCache();
  resetPodcastDailyLimit();
  const noKey = await handleStockPodcastScript({ ticker: "NVDA", source: "pdf" }, { ...deps, llmAvailable: () => false });
  assert.equal(noKey.http, 503);
  if (!noKey.body.ok) assert.equal(noKey.body.errorCode, "NO_API_KEY");
  assert.equal(analyzeCalls, 1);
  ok("Ohne OpenRouter-Key kein Analyze-Lauf");

  const off = await handleStockPodcastScript({ ticker: "NVDA", source: "pdf", fullAi: false }, deps);
  assert.equal(off.http, 409);
  if (!off.body.ok) assert.equal(off.body.errorCode, "KI_MODE_OFF");
  ok("fullAi false liefert KI_MODE_OFF und startet nichts");

  const failed = await handleStockPodcastScript({ ticker: "AAPL", source: "pdf" }, {
    ...deps,
    fullAi: () => runFullAiAnalysis("AAPL", {
      now: noonMadridWinter,
      deps: {
        llmAvailable: () => true,
        analyze: async () => {
          analyzeCalls += 1;
          return { status: 503, body: { error: "down" } };
        },
      },
    }),
  });
  assert.equal(failed.http, 503);
  if (!failed.body.ok) assert.equal(failed.body.errorCode, "LLM_UNAVAILABLE");
  assert.equal(podcastDailyCount("AAPL", noonMadridWinter), 0);
  ok("Fehlgeschlagener Lauf verbraucht das Tageslimit nicht");

  let tries = 0;
  const retry = await handleStockPodcastScript({ ticker: "IBM", source: "pdf" }, {
    now: () => noonMadridWinter,
    llmAvailable: () => true,
    llm: async () => {
      tries += 1;
      if (tries === 1) return { data: null, modelUsed: null, reason: "http" as const };
      return { data: { chapters: [] }, modelUsed: "test" };
    },
    fullAi: (ticker: string) => runFullAiAnalysis(ticker, {
      now: noonMadridWinter,
      deps: {
        llmAvailable: () => true,
        now: () => noonMadridWinter,
        analyze: async () => ({ status: 200, body: { ...analysisBody(), ticker: "IBM", companyName: "International Business Machines" } }),
        pestel: async () => null,
        management: async () => null,
        interpret: async () => null,
        earnings: async () => ({ symbol: "IBM", status: "n/a" as const, reason: "n/a", year: null, quarter: null, date: null, summary: null, excerpt: null, excerptTruncated: false, source: null }),
        regulatory: async () => null,
        thesis: () => null,
      },
    }),
  });
  assert.equal(retry.http, 200);
  assert.equal(tries, 2);
  assert.equal(podcastDailyCount("IBM", noonMadridWinter), 1);
  ok("Ein kurzer Fehlversuch wird einmal wiederholt und zählt das Tageslimit nur einmal");

  let limitedTries = 0;
  const noRetry = await handleStockPodcastScript({ ticker: "ORCL", source: "pdf" }, {
    now: () => noonMadridWinter,
    llmAvailable: () => true,
    llm: async () => {
      limitedTries += 1;
      return { data: null, modelUsed: null, reason: "rate_limit" as const };
    },
    fullAi: (ticker: string) => runFullAiAnalysis(ticker, {
      now: noonMadridWinter,
      deps: {
        llmAvailable: () => true,
        now: () => noonMadridWinter,
        analyze: async () => ({ status: 200, body: { ...analysisBody(), ticker: "ORCL", companyName: "Oracle" } }),
        pestel: async () => null,
        management: async () => null,
        interpret: async () => null,
        earnings: async () => ({ symbol: "ORCL", status: "n/a" as const, reason: "n/a", year: null, quarter: null, date: null, summary: null, excerpt: null, excerptTruncated: false, source: null }),
        regulatory: async () => null,
        thesis: () => null,
      },
    }),
  });
  assert.equal(noRetry.http, 503);
  assert.equal(limitedTries, 1);
  assert.equal(podcastDailyCount("ORCL", noonMadridWinter), 0);
  ok("Ein Rate-Limit wird nicht erneut versucht");

  for (const analystPt of [1.7e308, 1e300, 1e9 + 1, Number.NaN]) {
    const out = await handleStockPodcastScript({
      ticker: "HUGE",
      source: "pdf",
      card: { analystPt, price: 10, totalDamagePct: 1, currency: "USD" },
    }, deps);
    assert.equal(out.http, 400, String(analystPt));
    assert.equal(out.body.ok, false);
    if (!out.body.ok) assert.equal(out.body.errorCode, "BAD_REQUEST");
    assert.equal(podcastDailyCount("HUGE", noonMadridWinter), 0);
  }
  ok("1.7e308, 1e300, 1e9+1 und NaN sind 400 und verbrauchen kein Tageslimit");

  for (const currency of CARD_CURRENCIES) {
    const accepted = stockPodcastRequestSchema.safeParse({
      ticker: "NVDA",
      source: "pdf",
      card: { analystPt: 10, price: 10, totalDamagePct: 1, currency },
    });
    assert.equal(accepted.success, true, currency);
  }
  let currencyCalls = 0;
  const unknownCurrency = await handleStockPodcastScript({
    ticker: "WHR",
    source: "pdf",
    card: { analystPt: 10, price: 10, totalDamagePct: 1, currency: "XYZ" },
  }, {
    ...deps,
    fullAi: () => {
      currencyCalls += 1;
      throw new Error("fullAi");
    },
  });
  assert.equal(unknownCurrency.http, 400);
  assert.equal(unknownCurrency.body.ok, false);
  if (!unknownCurrency.body.ok) assert.equal(unknownCurrency.body.errorCode, "BAD_REQUEST");
  assert.equal(podcastDailyCount("WHR", noonMadridWinter), 0);
  assert.equal(currencyCalls, 0);
  const routeSrc = readFileSync(new URL("../server/stock-podcast-route.ts", import.meta.url), "utf8");
  assert.match(routeSrc, /currency: z\.enum\(CARD_CURRENCIES\)/);
  ok("Währung XYZ ist 400 ohne Lauf, die sieben Kartenwährungen bleiben gültig");

  const logged: string[] = [];
  const previousError = console.error;
  console.error = (...args: unknown[]) => {
    logged.push(args.map(item => String(item)).join(" "));
  };
  let boom: Awaited<ReturnType<typeof handleStockPodcastScript>>;
  try {
    boom = await handleStockPodcastScript({ ticker: "BOOM", source: "pdf" }, {
      ...deps,
      llm: async () => {
        throw new Error("assemble");
      },
    });
  } finally {
    console.error = previousError;
  }
  assert.equal(boom.http, 503);
  assert.equal(boom.body.ok, false);
  if (!boom.body.ok) {
    assert.equal(boom.body.errorCode, "LLM_UNAVAILABLE");
    assert.equal(boom.body.ok, false);
  }
  assert.equal(podcastDailyCount("BOOM", noonMadridWinter), 0);
  const line = logged.join("\n");
  assert.match(line, /ticker=BOOM/);
  assert.match(line, /code=LLM_UNAVAILABLE/);
  assert.match(line, /class=Error/);
  assert.match(line, /message=assemble/);
  assert.equal(/api[_-]?key|bearer|authorization|request.body/i.test(line), false);
  ok("Ein Wurf beim Assemblieren gibt den Limit-Slot frei, loggt Ticker und Klasse und ist kein ok");

  console.log(`ki-podcast cache/limit: ${n} checks ok`);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
