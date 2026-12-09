/**
 * Marktphasen-Logik, synthetisch und deterministisch.
 * Crypto-Defaults: Philip 09.12.2026, −50 % / +50 %, ohne Mindestbär und ohne V-Erholung.
 * Ausführen: npx tsx --tsconfig script/tsconfig.jsx.json script/test-market-phases.ts
 */
import { readFileSync } from "node:fs";
import {
  CRYPTO_BEAR_DRAWDOWN_THRESHOLD,
  CRYPTO_BULL_RALLY_THRESHOLD,
  CRYPTO_MIN_BEAR_DAYS,
  CRYPTO_V_RECOVERY_MERGE_DAYS,
  MARKET_PHASE_PARAMS,
  MIN_HISTORY_DAYS,
  STOCK_THRESHOLD_MAX,
  STOCK_THRESHOLD_MIN,
  annualVolatility,
  marketPhaseView,
  resolveMarketPhaseParams,
  type MarketPhase,
  type PricePoint,
} from "../shared/market-phases";

let failed = 0;
const check = (name: string, ok: boolean, info?: unknown) => {
  console.log(`  ${ok ? "OK" : "FAIL"} ${name}${ok || info === undefined ? "" : ` → ${JSON.stringify(info)}`}`);
  if (!ok) failed++;
};

const day = (i: number) => new Date(Date.UTC(2010, 0, 1) + i * 86400000).toISOString().slice(0, 10);

function path(waypoints: [number, number][]): PricePoint[] {
  const out: PricePoint[] = [];
  for (let k = 0; k + 1 < waypoints.length; k++) {
    const [d0, p0] = waypoints[k];
    const [d1, p1] = waypoints[k + 1];
    const last = k + 2 === waypoints.length;
    for (let d = d0; d < (last ? d1 + 1 : d1); d++) {
      out.push({ date: day(d), price: p0 * Math.pow(p1 / p0, (d - d0) / (d1 - d0)) });
    }
  }
  return out;
}

/** Synth-Parameter, identisch mit den crypto-Defaults. Die Fälle übergeben sie explizit. */
const P = {
  bearDrawdown: 0.5,
  bullRally: 0.5,
  minBearDays: 0,
  vRecoveryMergeDays: 0,
  minHistoryDays: 1460,
};

function closePct(change: number, expectedPct: number): boolean {
  return Math.abs(change * 100 - expectedPct) < 0.05;
}

function phaseLine(phase: MarketPhase): string {
  return `${phase.kind} ${phase.start}→${phase.end} ${(phase.change * 100).toFixed(1)}% ${phase.days}d${phase.open ? " open" : ""}${phase.leftCensored ? " left" : ""}`;
}

const src = readFileSync("shared/market-phases.ts", "utf8");
check("kein Import aus client/ oder react", !/from\s+["'][^"']*react/.test(src) && !src.includes("client/"));
check(
  "crypto-Konstanten sind benannt",
  src.includes("CRYPTO_BEAR_DRAWDOWN_THRESHOLD")
  && src.includes("CRYPTO_BULL_RALLY_THRESHOLD")
  && src.includes("CRYPTO_MIN_BEAR_DAYS")
  && src.includes("CRYPTO_V_RECOVERY_MERGE_DAYS")
  && src.includes("MIN_HISTORY_DAYS"),
);

check("crypto −50/+50, keine Filter, 1460 Tage",
  CRYPTO_BEAR_DRAWDOWN_THRESHOLD === 0.5
  && CRYPTO_BULL_RALLY_THRESHOLD === 0.5
  && CRYPTO_MIN_BEAR_DAYS === 0
  && CRYPTO_V_RECOVERY_MERGE_DAYS === 0
  && MIN_HISTORY_DAYS === 1460
  && MARKET_PHASE_PARAMS.crypto.bearDrawdown === 0.5
  && MARKET_PHASE_PARAMS.crypto.bullRally === 0.5
  && MARKET_PHASE_PARAMS.crypto.minBearDays === 0
  && MARKET_PHASE_PARAMS.crypto.vRecoveryMergeDays === 0
  && MARKET_PHASE_PARAMS.crypto.minHistoryDays === 1460);

const s1 = path([[0, 100], [700, 400], [1100, 150], [1800, 800], [1900, 700]]);
const frozen = s1.map(point => Object.freeze({ ...point }));
Object.freeze(frozen);
const t1 = marketPhaseView(frozen, "crypto", P);
check("T1 genau 3 Phasen", t1.phases.length === 3, t1.phases.map(phaseLine));
const [t1a, t1b, t1c] = t1.phases;
check("T1 Bulle 2010-01-01→2011-12-02 +300 % 700 d",
  !!t1a && t1a.kind === "bull" && t1a.start === "2010-01-01" && t1a.end === "2011-12-02"
  && closePct(t1a.change, 300) && t1a.days === 700 && t1a.open === false);
check("T1 Bär 2011-12-02→2013-01-05 −62,5 % 400 d",
  !!t1b && t1b.kind === "bear" && t1b.start === "2011-12-02" && t1b.end === "2013-01-05"
  && closePct(t1b.change, -62.5) && t1b.days === 400 && t1b.open === false);
check("T1 Bulle offen bis 2015-03-16 +433,3 % endPrice 800",
  !!t1c && t1c.kind === "bull" && t1c.start === "2013-01-05" && t1c.end === "2015-03-16"
  && closePct(t1c.change, 433.333) && t1c.days === 800 && t1c.open === true
  && Math.round(t1c.endPrice) === 800);
check("T1 Phasen wechseln und stoßen aneinander",
  t1.phases.every((phase, i) => i === 0 || (phase.kind !== t1.phases[i - 1].kind && phase.start === t1.phases[i - 1].end)));
check("T1 Eingabe bleibt eingefroren",
  frozen.length === s1.length && frozen[0].price === s1[0].price && frozen[frozen.length - 1].date === s1[s1.length - 1].date);

const s2 = path([[0, 100], [300, 500], [305, 200], [320, 520], [700, 900], [1100, 300], [1800, 1200], [1900, 1100]]);
const t2 = marketPhaseView(s2, "crypto", P);
const flash = t2.phases.find(phase => phase.kind === "bear" && phase.start === "2010-10-28");
check("T2 minBear 0 enthält den 5-Tage-Bär −60 %",
  !!flash && flash.end === "2010-11-02" && flash.days === 5 && closePct(flash.change, -60),
  t2.phases.map(phaseLine));
const t2long = marketPhaseView(s2, "crypto", { ...P, minBearDays: 60 });
const merged = t2long.phases[0];
check("T2 minBear 60: 5-Tage-Bär entfällt, Bulle bis 2011-12-02 +800 %",
  !t2long.phases.some(phase => phase.start === "2010-10-28" && phase.kind === "bear" && phase.days === 5)
  && merged?.kind === "bull" && merged.start === "2010-01-01" && merged.end === "2011-12-02"
  && closePct(merged.change, 800));
check("T2 minBear 60 lässt 3 Phasen", t2long.phases.length === 3, t2long.phases.map(phaseLine));

const s3 = path([[0, 100], [500, 1000], [700, 380], [800, 1100], [1500, 1500], [1900, 1400]]);
const t3 = marketPhaseView(s3, "crypto", P);
const t3bear = t3.phases.find(phase => phase.kind === "bear");
check("T3 vMerge 0: Bär 2011-05-16→2011-12-02 −62 %",
  !!t3bear && t3bear.start === "2011-05-16" && t3bear.end === "2011-12-02" && closePct(t3bear.change, -62),
  t3.phases.map(phaseLine));
const t3merge = marketPhaseView(s3, "crypto", { ...P, vRecoveryMergeDays: 365 });
check("T3 vMerge 365: kein Bär, ein offener Bulle +1.400 %",
  t3merge.phases.length === 1
  && t3merge.phases[0].kind === "bull"
  && t3merge.phases[0].open === true
  && closePct(t3merge.phases[0].change, 1400)
  && !t3merge.phases.some(phase => phase.kind === "bear"),
  t3merge.phases.map(phaseLine));

const t4 = marketPhaseView(path([[0, 100], [400, 300], [700, 100]]), "crypto", P);
check("T4 Historie zu kurz",
  t4.phases.length === 0 && (t4.unavailableReason?.startsWith("n/a — Historie zu kurz für Marktphasen") ?? false),
  t4.unavailableReason);
const twoYears = marketPhaseView(path([[0, 100], [730, 400]]), "crypto", P);
check("T4 Copy nennt 2 statt mindestens 4 Jahre",
  twoYears.unavailableReason === "n/a — Historie zu kurz für Marktphasen (2 statt mindestens 4 Jahre)",
  twoYears.unavailableReason);

const t5 = marketPhaseView(path([[0, 100], [2000, 110]]), "crypto", P);
check("T5 keine Bewegung −50 % / +50 %",
  t5.phases.length === 0 && t5.unavailableReason === "n/a — keine Bewegung über den Schwellen (\u221250 % / +50 %)",
  t5.unavailableReason);
const t5default = marketPhaseView(path([[0, 100], [2000, 110]]), "crypto");
check("T5 ohne Override nutzt die crypto-Schwellen", t5default.unavailableReason === t5.unavailableReason, t5default.unavailableReason);

const s6 = path([[0, 100], [700, 400], [1100, 150], [1500, 160]]);
const t6 = marketPhaseView(s6, "crypto", P);
const t6last = t6.phases[t6.phases.length - 1];
const t6bull = t6.phases[t6.phases.length - 2];
check("T6 letzter Bär offen, Ende letzter Tag, endPrice 150",
  t6last?.kind === "bear" && t6last.open === true && t6last.end === day(1500)
  && Math.round(t6last.endPrice) === 150 && t6bull?.kind === "bull" && t6bull.open === false,
  t6.phases.map(phaseLine));

const dirty: PricePoint[] = [
  ...s1.map(point => ({ date: point.date, price: (point.price ?? 0) * 9 })),
  { date: s1[10].date, price: null },
  { date: "not-a-date", price: 10 },
  ...[...s1].reverse(),
];
const t7clean = marketPhaseView(s1, "crypto", P);
const t7dirty = marketPhaseView(dirty, "crypto", P);
check("T7 unsortiert, null und Duplikate wie die saubere Reihe",
  JSON.stringify(t7dirty.phases) === JSON.stringify(t7clean.phases),
  t7dirty.phases.map(phaseLine));

check("T8 crypto/index/gold sind die Tabelle",
  resolveMarketPhaseParams([], "crypto").bearDrawdown === 0.5
  && resolveMarketPhaseParams([], "crypto").bullRally === 0.5
  && resolveMarketPhaseParams([], "crypto").minBearDays === 0
  && resolveMarketPhaseParams([], "crypto").vRecoveryMergeDays === 0
  && resolveMarketPhaseParams([], "index").bearDrawdown === 0.2
  && resolveMarketPhaseParams([], "index").bullRally === 0.2
  && resolveMarketPhaseParams([], "index").minBearDays === 0
  && resolveMarketPhaseParams([], "gold").bearDrawdown === 0.2
  && resolveMarketPhaseParams([], "gold").minBearDays === 60
  && resolveMarketPhaseParams([], "gold").vRecoveryMergeDays === 0);

function volRows(sigma: number, n = 600): { price: number }[] {
  const rows = [{ price: 100 }];
  const step = sigma / Math.sqrt(252);
  for (let i = 1; i < n; i++) {
    const sign = i % 2 === 0 ? 1 : -1;
    rows.push({ price: rows[i - 1].price * Math.exp(sign * step) });
  }
  return rows;
}

const volCases: [number, number][] = [
  [0.1, 0.35],
  [0.2, 0.35],
  [0.33, 0.35],
  [0.4, 0.4],
  [0.45, 0.45],
  [0.9, 0.6],
];
for (const [sigma, expected] of volCases) {
  const rows = volRows(sigma);
  const params = resolveMarketPhaseParams(rows, "stock");
  check(`T8 σ ${sigma} → ${expected}`,
    params.bearDrawdown === expected && params.bullRally === expected,
    { vol: annualVolatility(rows), bear: params.bearDrawdown });
}
check("T8 unter 250 Zeilen Fallback 0,35",
  resolveMarketPhaseParams(volRows(0.9, 200), "stock").bearDrawdown === STOCK_THRESHOLD_MIN
  && STOCK_THRESHOLD_MIN === 0.35
  && STOCK_THRESHOLD_MAX === 0.6);

const dailyFixture = ["script/fixtures/btc-daily-2010-2026.json"];
const foundFixture = dailyFixture.some(file => {
  try {
    readFileSync(file, "utf8");
    return true;
  } catch {
    return false;
  }
});
if (!foundFixture) {
  console.log("  SKIP T9 kein BTC-Tagesfixture 2010–2026 im Repo (4-Tage-Raster in script/fixtures/btc-liquidity zählt nicht). Echte Reihe separat geprüft.");
} else {
  check("T9 Fixture vorhanden", false, "Unerwartetes Fixture, Erwartung hier nicht verdrahtet");
}

console.log(failed === 0 ? "\nAlle Marktphasen-Checks grün." : `\n${failed} Check(s) fehlgeschlagen.`);
process.exit(failed === 0 ? 0 : 1);
