/**
 * Live-Lauf S18 für SPY, VGK, ASHR. Keine Keys in der Ausgabe.
 * Run: npx tsx --tsconfig script/tsconfig.jsx.json script/probe-recession-growth-s18.ts
 */
import { GROWTH_INDEXES, type GrowthIndex } from "../shared/recession-growth";
import { loadRecessionGrowth } from "../server/recession-growth";

function num(v: number | null | undefined, digits = 2): string {
  return v == null || !Number.isFinite(v) ? "n/a" : v.toFixed(digits);
}

function line(label: string, value: string): void {
  console.log(`${label.padEnd(16)} ${value}`);
}

async function one(index: GrowthIndex): Promise<void> {
  const body = await loadRecessionGrowth(index);
  console.log(`\n=== ${index} ${body.label} ===`);
  line("realizedError", body.realizedError ?? "—");
  line("realizedSource", body.realizedSource);
  line("frequency", body.realizedFrequency ?? "n/a");
  line("prints", String(body.realized.length));
  if (body.stats.available) {
    line("EPS-YoY", `${num(body.stats.realizedPct, 1)} %  Stand ${body.stats.asOf}`);
    line("Median 10J", `${num(body.stats.median10y, 1)} %`);
    line("±2σ", `${num(body.stats.coneLow, 1)} … ${num(body.stats.coneHigh, 1)}  σ ${num(body.stats.std10y, 2)}  n ${body.stats.prints}`);
  } else {
    line("stats", body.stats.reason);
  }
  if (body.forward.available) {
    line("Forward", `${num(body.forward.gFwdPct, 1)} %`);
    line("Forward-Formel", body.forward.formula);
    line("Forward-Quelle", body.forward.source);
  } else {
    line("Forward", body.forward.reason);
  }
  line("Growth Gap", body.growthGap.available ? `${num(body.growthGap.gapPp, 1)} Pp  z ${num(body.growthGap.z, 2)}` : body.growthGap.reason);
  line("g*", body.gStar.available ? `${num(body.gStar.gStarPct, 1)} %` : body.gStar.reason);
  line("Implied Gap", body.impliedGap.available ? `${num(body.impliedGap.gapPp, 1)} Pp` : body.impliedGap.reason);
  const trace = body.consensusTrace.replace(/\s+/g, " ");
  console.log(`trace ${trace.slice(0, 900)}`);
}

const asked = process.argv.slice(2).map(s => s.toUpperCase());
const indexes = asked.length
  ? asked.filter((s): s is GrowthIndex => (GROWTH_INDEXES as readonly string[]).includes(s))
  : [...GROWTH_INDEXES];

for (const index of indexes) {
  await one(index);
}
