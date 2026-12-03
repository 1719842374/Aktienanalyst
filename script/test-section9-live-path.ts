/**
 * Fixture für den Live-Pfad. Kein Netz, kein POST /api/analyze.
 * AAPL-artig: mindestens zwei Segmente, Katalog null, Schätzung mit n<5.
 *
 * Ausführen: npx tsx script/test-section9-live-path.ts
 */
import { buildPeerSetF, resolveAdaptivePeerTickers, type AdaptivePeerProfile } from "../server/peer-adaptive";
import { section9LivePath, subjectMarketCapFromQuote, type Section9LiveInput } from "../server/section9-live-path";
import { TAM_ESTIMATE_CAGR_YEARS } from "../shared/tam-fmp-estimate";

let failed = 0;
function check(name: string, cond: boolean, detail?: string) {
  if (cond) console.log(`  ✅ ${name}`);
  else {
    failed += 1;
    console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

function statementRows(endUsd: number, cagrPct: number): Array<Record<string, unknown>> {
  const growth = 1 + cagrPct / 100;
  const rows = [];
  for (let age = 0; age <= TAM_ESTIMATE_CAGR_YEARS; age += 1) {
    const year = 2024 - age;
    rows.push({
      date: `${year}-12-31`,
      fiscalYear: year,
      revenue: endUsd / Math.pow(growth, age),
      reportedCurrency: "USD",
    });
  }
  return rows;
}

function baseInput(overrides: Partial<Section9LiveInput> = {}): Section9LiveInput {
  const cap = subjectMarketCapFromQuote(200, { sharesOutstanding: 1e9, mktCap: 999 }, { marketCap: 999, price: 200 });
  return {
    upperTicker: "AAPL",
    fmpSymbol: "AAPL",
    companyName: "Apple",
    adrInfo: null,
    sector: "Technology",
    industry: "Consumer Electronics",
    description: "Designs smartphones, computers and services.",
    revenue: 400e9,
    revenueGrowth: 6,
    segments: [
      { name: "Northwind Devices", revenue: 240e9, percentage: 60, date: "2024-09-28" },
      { name: "Southwind Devices", revenue: 160e9, percentage: 40, date: "2024-09-28" },
    ],
    geoSegments: [],
    rawPeers: ["P1", "P2", "P3"],
    marketCap: cap.marketCap,
    peerAddList: [],
    peerRemoveList: [],
    hasPeerOverrides: false,
    cacheKey: "fixture",
    statementFxMissing: false,
    pe: 30,
    peg: 2,
    epsGrowth5Y: 8,
    pbRatio: 40,
    incomeLatest: { revenue: 400e9, eps: 6 },
    financialsIncome: [{ revenue: 400e9 }, { revenue: 380e9 }],
    ...overrides,
  };
}

console.log("\nAAPL-artig, zwei Segmente, Katalog null");
{
  const cap = subjectMarketCapFromQuote(200, { sharesOutstanding: 1e9, mktCap: 999 }, { marketCap: 999 });
  check("Cap ist price mal shares, nicht die Quote-Cap", cap.marketCap === 200e9 && cap.sharesOutstanding === 1e9, String(cap.marketCap));
  let seenCap = 0;
  let compared: string[] = [];
  const income = new Map<string, Array<Record<string, unknown>>>([
    ["P1", statementRows(80e9, 4)],
    ["P2", statementRows(50e9, 10)],
    ["P3", statementRows(30e9, 16)],
  ]);
  const live = await section9LivePath(baseInput(), {
    resolveAdaptivePeerTickers: async (opts) => {
      seenCap = opts.subjectMarketCap;
      return { tickers: ["P1", "P2", "P3"], hopCalls: 0, profiles: new Map() };
    },
    fetchPeerComparisonFromTickers: async (_ticker, tickers) => {
      compared = [...tickers];
      return { subject: { ticker: "AAPL" }, peers: tickers.map((ticker) => ({ ticker })), peerAvg: {} };
    },
    peerRevenue: {
      income: async (symbol) => income.get(symbol) ?? [],
      convert: async (rows) => rows,
    },
  });
  const peerComparison = await live.loadPeerComparison();
  const estimated = await live.attachKiEstimate(peerComparison);
  check("mindestens zwei Segmente", live.revenueSegments.length >= 2, String(live.revenueSegments.length));
  check("Katalog ist null", live.tamAnalysis.tamCAGR == null, String(live.tamAnalysis.tamCAGR));
  check("Schätzung ist eine Zahl", typeof estimated.kiEstimate?.tamCagrPct === "number", String(estimated.kiEstimate?.tamCagrPct));
  check("n unter 5 trägt Basis: 3 Peers", estimated.kiEstimate?.cagrCount === 3 && estimated.kiEstimate?.sampleNote === "Basis: 3 Peers", `${estimated.kiEstimate?.cagrCount} ${estimated.kiEstimate?.sampleNote}`);
  check("Peer-Cap ist die Subjekt-Cap", seenCap === 200e9, String(seenCap));
  check("Vergleich bekommt das Peer-Set", compared.join(",") === "P1,P2,P3", compared.join(","));
  check("tamCAGR bleibt null", live.tamAnalysis.tamCAGR == null);
}

console.log("\nPeer-Override und ADR-Symbol");
{
  let compared: string[] = [];
  const live = await section9LivePath(baseInput({
    hasPeerOverrides: true,
    peerAddList: ["EXTRA"],
    peerRemoveList: [],
  }), {
    resolveAdaptivePeerTickers: async () => ({ tickers: ["P1", "P2", "P3"], hopCalls: 0, profiles: new Map() }),
    fetchPeerComparisonFromTickers: async (_ticker, tickers) => {
      compared = [...tickers];
      return { subject: {}, peers: tickers.map((ticker) => ({ ticker })), peerAvg: {} };
    },
    peerRevenue: {
      income: async () => statementRows(10e9, 5),
      convert: async (rows) => rows,
    },
  });
  await live.loadPeerComparison();
  check("Override hängt EXTRA an das Peer-Set", compared.includes("EXTRA") && compared.slice(0, 3).join(",") === "P1,P2,P3", compared.join(","));

  const adr = await section9LivePath(baseInput({
    upperTicker: "LOCAL",
    fmpSymbol: "NVO",
    adrInfo: { symbol: "NVO" },
    segments: [],
    revenue: 100e9,
  }), {
    diskResearcherGet: () => null,
    diskResearcherSet: () => undefined,
    fetchSecBusinessSegments: async () => null,
    resolveAdaptivePeerTickers: async () => ({ tickers: [], hopCalls: 0, profiles: new Map() }),
  });
  check("ADR-Symbol trifft die NVO-Aufteilung", adr.revenueSegments.some((segment) => segment.name.includes("Obesity Care")), adr.revenueSegments.map((segment) => segment.name).join("|"));
  check("Quelle ist curated, nicht eine zweite Kopie", adr.revenueSegmentsSource === "curated");
}

console.log("\nPeer mit marketCap null");
{
  const good: AdaptivePeerProfile = {
    symbol: "GOOD",
    sector: "Technology",
    industry: "Consumer Electronics",
    marketCap: 180e9,
    description: "devices",
  };
  const nocap: AdaptivePeerProfile = {
    symbol: "NOCAP",
    sector: "Technology",
    industry: "Consumer Electronics",
    marketCap: null,
    description: "devices",
  };
  const fromSet = buildPeerSetF({
    subject: "ZZTEST",
    subjectSector: "Technology",
    subjectIndustry: "Consumer Electronics",
    subjectMarketCap: 200e9,
    subjectDescription: "devices",
    subjectSegmentNames: [],
    candidates: [good, nocap],
    curatedFallback: [],
  });
  check("buildPeerSetF behält den Peer im Band", fromSet.includes("GOOD"), fromSet.join(","));
  check("buildPeerSetF wirft marketCap null raus", !fromSet.includes("NOCAP"), fromSet.join(","));
  const resolved = await resolveAdaptivePeerTickers({
    subject: "ZZTEST",
    subjectSector: "Technology",
    subjectIndustry: "Consumer Electronics",
    subjectMarketCap: 200e9,
    subjectDescription: "devices",
    subjectSegmentNames: [],
    seeds: ["GOOD", "NOCAP"],
    fmpPeers: async () => [],
    loadProfile: async (symbol) => (symbol === "GOOD" ? good : symbol === "NOCAP" ? nocap : null),
    curatedFallback: [],
    cacheGet: () => null,
    cacheSet: () => {},
  });
  check("resolveAdaptivePeerTickers behält den Peer im Band", resolved.tickers.includes("GOOD"), resolved.tickers.join(","));
  check("resolveAdaptivePeerTickers wirft marketCap null raus", !resolved.tickers.includes("NOCAP"), resolved.tickers.join(","));
}

console.log(`\n${failed === 0 ? "PASS" : "FAIL"} (${failed} fehlgeschlagen)`);
process.exit(failed === 0 ? 0 : 1);
