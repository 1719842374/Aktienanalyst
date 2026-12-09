/**
 * Peer-Add: Duplikat ohne Request, neuer Peer genau ein POST /api/analyze.
 * peer-append ist entfernt: kein Cache mit altem Score und neuer Peer-Zeile.
 * Lauf: npx tsx script/test-peer-add-guard.ts
 */
import { classifyPeerAdd, PEER_ADD_ALREADY, PEER_ADD_SUBJECT } from "../shared/peer-identity";
import { readFileSync } from "fs";
import { PEER_AVG_ROIC_ABS_CAP, peerAvgFromPeers } from "../shared/peer-metrics";
import type { PeerCompany } from "../shared/schema";

let failed = 0;
function check(name: string, cond: boolean, detail?: string) {
  if (cond) console.log(`  ✅ ${name}`);
  else { failed++; console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ""}`); }
}

function company(ticker: string, extra: Partial<PeerCompany> = {}): PeerCompany {
  return {
    ticker,
    name: ticker,
    pe: 20,
    peg: 1.1,
    ps: 5,
    pb: 4,
    epsGrowth1Y: 10,
    epsGrowth5Y: 8,
    marketCap: 100e9,
    revenueGrowth: 10,
    roic: 15,
    roic5Y: 14,
    ...extra,
  };
}

console.log("\n=== Duplikat und Hauptticker, kein Request ===");
{
  const peers = ["NVO", "TM"];
  const nvo = classifyPeerAdd({ raw: " nvo ", subject: "AAPL", peers, activeAdd: [] });
  check("NVO ist bereits Peer von AAPL", nvo.kind === "already" && nvo.notice === PEER_ADD_ALREADY && nvo.request === false, JSON.stringify(nvo));
  const suffixed = classifyPeerAdd({ raw: "nvo.us", subject: "AAPL", peers, activeAdd: [] });
  check("Suffix NVO.US ist derselbe Peer", suffixed.kind === "already" && suffixed.request === false, JSON.stringify(suffixed));
  const subject = classifyPeerAdd({ raw: "aapl", subject: "AAPL", peers, activeAdd: [] });
  check("AAPL ist der Hauptticker", subject.kind === "subject" && subject.notice === PEER_ADD_SUBJECT && subject.request === false, JSON.stringify(subject));
  const fresh = classifyPeerAdd({ raw: "asml", subject: "AAPL", peers, activeAdd: [] });
  check("ASML ist neu und darf einen Request auslösen", fresh.kind === "new" && fresh.request === true && fresh.ticker === "ASML", JSON.stringify(fresh));
  const tm = classifyPeerAdd({ raw: "TM", subject: "AAPL", peers, activeAdd: [] });
  check("TM ist bereits Peer", tm.kind === "already" && tm.request === false, JSON.stringify(tm));
}

console.log("\n=== Neuer Peer: ein POST /api/analyze, kein gemischter Cache ===");
{
  const dash = readFileSync(new URL("../client/src/pages/Dashboard.tsx", import.meta.url), "utf8");
  const section7 = readFileSync(new URL("../client/src/components/sections/Section7.tsx", import.meta.url), "utf8");
  const comparison = readFileSync(new URL("../client/src/components/sections/PeerComparison.tsx", import.meta.url), "utf8");
  const route = readFileSync(new URL("../server/analyze-route.ts", import.meta.url), "utf8");
  const scoring = readFileSync(new URL("../server/scoring-integration.ts", import.meta.url), "utf8");
  check("Dashboard kennt kein peer-append", !dash.includes("peer-append") && !dash.includes("appendPeer"));
  check("neuer Peer geht über startAnalyze mit force und Overrides", dash.includes("startAnalyze({ ticker: currentTickerRef.current, llm: useLLMRef.current, force: true, peerOverrides: overrides })"));
  check("Section7 reicht Overrides nur durch", !section7.includes("peer-append") && section7.includes("onOverridesChange={onPeerOverridesChange}"));
  check("Duplikat bricht vor onOverridesChange ab", comparison.includes("if (!decision.request)") && comparison.includes("bereits Peer") === false && comparison.includes("decision.notice"));
  check("Hinweis „bereits Peer“ kommt aus classifyPeerAdd", comparison.includes("classifyPeerAdd") && comparison.includes('data-testid="peer-add-notice"'));
  check("analyze-route hat keine peer-append-Route", !route.includes("peer-append") && !route.includes("appendPeerFromCachedAnalysis"));
  check("Score-Pipeline kennt peer-append nicht", !scoring.includes("peer-append") && !scoring.includes("appendPeer"));
  const cacheWrites = route.split("analysisCache.set").length - 1;
  const diskWrites = route.split("diskCacheSet(").length - 1;
  check("Cache-Schreiber sind die der vollen Analyse, nicht ein Teil-Peer", cacheWrites === 3 && diskWrites === 4, `memory ${cacheWrites} disk ${diskWrites}`);
}

console.log("\n=== AAPL: Ø-Formel bytegleich zur Inline-Fassung, ROIC-Deckel 100 ===");
{
  check("ROIC-Deckel ist 100", PEER_AVG_ROIC_ABS_CAP === 100);
  const rows = [
    company("NVO", { pe: 40, roic: 150, pb: -1, revenueGrowth: 11 }),
    company("ASML", { pe: 35, roic: 20, revenueGrowth: 15 }),
    company("TM", { pe: 10, roic: 12, revenueGrowth: 6 }),
    company("XXXX", { pe: null, ps: null, pb: null }),
  ];
  const got = peerAvgFromPeers(rows);
  const kept = rows.filter(p => p.pe !== null || p.ps !== null || p.pb !== null);
  const legacyAvg = (values: Array<number | null>, lo = -1000, hi = 1000): number | null => {
    const valid = values.filter((v): v is number => v !== null && !isNaN(v) && isFinite(v) && v > lo && v < hi);
    return valid.length > 0 ? +(valid.reduce((a, b) => a + b, 0) / valid.length).toFixed(2) : null;
  };
  const sanitize = (pct: number | null) => (pct == null || !isFinite(pct) || Math.abs(pct) > 100 ? null : pct);
  const legacy = {
    pe: legacyAvg(kept.map(p => p.pe), 0, 500),
    peg: legacyAvg(kept.map(p => p.peg), 0, 20),
    ps: legacyAvg(kept.map(p => p.ps), 0, 100),
    pb: legacyAvg(kept.map(p => (p.pb && p.pb > 0 ? p.pb : null)), 0, 200),
    epsGrowth1Y: legacyAvg(kept.map(p => p.epsGrowth1Y), -100, 300),
    epsGrowth5Y: legacyAvg(kept.map(p => p.epsGrowth5Y), -100, 300),
    roic: legacyAvg(kept.map(p => sanitize(p.roic))),
    roic5Y: legacyAvg(kept.map(p => sanitize(p.roic5Y))),
  };
  check(
    "Ø für NVO, ASML und TM entspricht der Inline-Rechnung auf main",
    got.pe === legacy.pe && got.peg === legacy.peg && got.ps === legacy.ps && got.pb === legacy.pb
      && got.epsGrowth1Y === legacy.epsGrowth1Y && got.epsGrowth5Y === legacy.epsGrowth5Y
      && got.roic === legacy.roic && got.roic5Y === legacy.roic5Y
      && got.pe === 28.33 && got.roic === 16,
    JSON.stringify({ got, legacy }),
  );
}

console.log(failed === 0 ? "\n✅ peer-add-guard Tests bestanden" : `\n❌ ${failed} Test(s) fehlgeschlagen`);
process.exit(failed === 0 ? 0 : 1);
