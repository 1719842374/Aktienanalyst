/**
 * Thin attach helper — maps StockAnalysis-like object → buildExecSummary.
 * Keeps analyze-route surgical (import + one call before res.json).
 * Spec: WORK_EXEC_SUMMARY.md
 */
import { buildBiasDecision } from "../shared/bias-fixes";
import { safeCompanyDcfWaccPct } from "../shared/valuation-signal";
import { isMinorUnitListingTicker } from "../shared/listing-units";
import { buildExecSummary, type ExecSummary, type ExecSummaryInput } from "./exec-summary";

function finite(n: unknown): n is number {
  return typeof n === "number" && Number.isFinite(n);
}

/**
 * JOB D: Statement-Währung wie client/src/lib/formatters.ts statementCurrency (JOB 23): Der Server rechnet
 * Statements nach USD um; nur Minor-Unit-Listings (.L/.JO/.TA) mit konvertierter Listing-Währung (GBP …) bleiben
 * in Listing-Währung. Gleiche Regel, damit der Fazit-Text dieselbe Währung zeigt wie Sektion 17.
 */
const UNCONVERTED_MINOR_UNITS = new Set(["GBp", "GBX", "ZAc", "ILA"]);
export function statementCurrencyForExec(a: { ticker?: unknown; currency?: unknown }): string {
  const c = typeof a?.currency === "string" ? a.currency.trim() : "";
  return isMinorUnitListingTicker(a?.ticker) && c && !UNCONVERTED_MINOR_UNITS.has(c) ? c : "USD";
}

/** CRV 3:1 max entry: P = (FV + 2·WC) / 3 (Section6). */
function maxEntryCrv3(fv: number, wc: number): number {
  return (fv + 2 * wc) / 3;
}

export function buildExecSummaryInputFromAnalysis(a: any): ExecSummaryInput {
  const price = Number(a?.currentPrice ?? a?.price ?? 0) || 0;
  const status = a?.technicalIndicators?.currentStatus ?? {};
  const scoring = a?.scoring ?? {};
  const pestelFactors = Array.isArray(a?.pestelAnalysis?.factors)
    ? a.pestelAnalysis.factors.map((f: any) => ({
        key: String(f?.category ?? f?.key ?? "?"),
        exposure: String(f?.severity ?? f?.exposure ?? "n/v"),
        kurstreiber: Number(f?.kurstreiber ?? 0) || 0,
        kursrisiko: Number(f?.kursrisiko ?? 0) || 0,
      }))
    : [];

  // Bugfix (06.09.2026, Nutzer-Feedback): keiner der drei bisherigen
  // Feldnamen (conservativeDcfPerShare, dcfConservative,
  // scoring.dcfConservative) existiert tatsaechlich in der StockAnalysis-
  // Response -- das echte Feld heisst dcfFairValue. Dadurch war fv fuer
  // JEDEN Ticker immer null, der DCF-Vergleichssatz im Fazit fehlte komplett
  // (live an AAPL verifiziert: dcfFairValue=120.21 vorhanden, aber keiner
  // der alten Feldnamen). dcfFairValue zuerst pruefen, alte Namen als
  // Fallback fuer etwaige andere Aufrufer/Altdaten belassen.
  const bias = a?.biasFix;
  // JOB D3: Bias-Entscheidungswert immer nutzen, wenn vorhanden (auch nicht-switched = konservativer DCF des
  // Bias-Fix, derselbe Wert wie im Client-Fazit), statt auf den Server-Einfach-DCF dcfFairValue zu fallen.
  // > 0: emptyPayload (bias-fixes.ts) liefert decisionPerShare 0 → dann bestehender Fallback.
  const decisionFv = finite(bias?.decisionPerShare) && bias.decisionPerShare > 0 ? bias.decisionPerShare : null;
  const fv =
    decisionFv != null ? decisionFv
    : finite(a?.dcfFairValue) ? a.dcfFairValue
    : finite(a?.conservativeDcfPerShare) ? a.conservativeDcfPerShare
    : finite(a?.dcfConservative) ? a.dcfConservative
    : finite(scoring?.dcfConservative) ? scoring.dcfConservative
    : null;
  const wc =
    finite(a?.worstCasePrice) ? a.worstCasePrice
    : finite(a?.worstCase) ? a.worstCase
    : null;
  // Prefer explicit fields; else derive from FV/WC when both present
  let entry = finite(a?.maxEntryCrv3) ? a.maxEntryCrv3 : null;
  if (entry == null && finite(fv) && finite(wc)) entry = maxEntryCrv3(fv, wc);

  const crvBase = finite(a?.crvBase) ? a.crvBase : finite(a?.crv) ? a.crv : null;
  const crvRA = finite(a?.crvRiskAdj) ? a.crvRiskAdj : null;

  const highForces: string[] = [];
  const forces = a?.moatAssessment?.porterForces ?? a?.porterForces;
  if (forces && typeof forces === "object") {
    for (const [k, v] of Object.entries(forces)) {
      if (typeof v === "string" && /hoch|high/i.test(v)) highForces.push(k);
      if (typeof v === "number" && v >= 4) highForces.push(k);
    }
  }

  return {
    ticker: String(a?.ticker ?? ""),
    companyName: String(a?.companyName ?? a?.ticker ?? ""),
    price,
    marketCap: finite(a?.marketCap) ? a.marketCap : undefined,
    revenueGrowthPct: finite(a?.financialStatements?.incomeStatement?.revenueGrowth)
      ? a.financialStatements.incomeStatement.revenueGrowth
      : finite(a?.revenueGrowthPct) ? a.revenueGrowthPct : null,
    waccPct: finite(a?.waccPct) ? a.waccPct : finite(scoring?.waccPct) ? scoring.waccPct
      : safeCompanyDcfWaccPct(a),
    gStarPct: finite(a?.impliedGStar) ? a.impliedGStar : finite(a?.gStarPct) ? a.gStarPct : null,
    g1Pct: finite(a?.g1Pct) ? a.g1Pct : finite(scoring?.g1Pct) ? scoring.g1Pct : null,
    pe: finite(a?.peRatio) ? a.peRatio : null,
    forwardPe: finite(a?.forwardPE) ? a.forwardPE : null,
    peg: finite(a?.pegRatio) ? a.pegRatio : finite(a?.peg) ? a.peg : null,
    dcfConservative: fv,
    analystPtMedian: finite(a?.analystPT?.median) ? a.analystPT.median : null,
    currency: typeof a?.currency === "string" && a.currency.trim() ? a.currency.trim() : null,
    statementCurrency: typeof a?.currency === "string" && a.currency.trim() ? statementCurrencyForExec(a) : null,
    riskAdjTarget: finite(a?.riskAdjTarget) ? a.riskAdjTarget : null,
    invertedDcf: finite(a?.invertedDcf) ? a.invertedDcf : null,
    crvBase,
    crvRiskAdj: crvRA,
    maxEntryCrv3: entry,
    scoreCapped: finite(scoring?.scoreCapped) ? scoring.scoreCapped : finite(a?.scoreCapped) ? a.scoreCapped : null,
    scoreGate: scoring?.gate ?? a?.scoreGate ?? null,
    s17Verdict: s17VerdictFromAnalysis(a),
    nextEarningsDate: a?.nextEarningsDate ?? null,
    lastReportedQuarter: a?.lastReportedQuarter ?? null,
    ma50AboveMA200: typeof status.ma50AboveMA200 === "boolean" ? status.ma50AboveMA200 : null,
    priceAboveMA200: typeof status.priceAboveMA200 === "boolean" ? status.priceAboveMA200 : null,
    catalysts: Array.isArray(a?.catalysts)
      ? a.catalysts.map((c: any) => ({
          name: String(c?.name ?? "Katalysator"),
          pos: finite(c?.pos) ? c.pos : finite(c?.probabilityOfSuccess) ? c.probabilityOfSuccess : undefined,
          einpreisungsgrad: finite(c?.einpreisungsgrad) ? c.einpreisungsgrad : undefined,
          gb: finite(c?.gb) ? c.gb : undefined,
          nettoUpside: finite(c?.nettoUpside) ? c.nettoUpside : finite(c?.netUpside) ? c.netUpside : undefined,
          generic: typeof c?.generic === "boolean" ? c.generic : undefined,
          direction: typeof c?.direction === "string" ? c.direction : undefined,
          flag: typeof c?.flag === "string" ? c.flag : undefined,
          newsSentiment: typeof c?.newsSentiment === "string" ? c.newsSentiment : undefined,
          bruttoUpside: finite(c?.bruttoUpside) ? c.bruttoUpside : undefined,
        }))
      : [],
    risks: Array.isArray(a?.risks)
      ? a.risks.map((r: any) => ({
          name: String(r?.name ?? "Risiko"),
          expectedDamagePct: finite(r?.expectedDamagePct)
            ? r.expectedDamagePct
            : finite(r?.expectedDamage) ? r.expectedDamage : undefined,
          underestimated: Boolean(r?.underestimated ?? r?.explanation?.unterschaetzt),
        }))
      : [],
    growthThesis: typeof a?.growthThesis === "string" ? a.growthThesis : null,
    moat: bias?.moatRating ?? a?.moatRating ?? a?.moatAssessment?.overallRating ?? a?.moatAssessment?.rating ?? null,
    catalystsSource: a?.catalystsSource === "llm" || a?.llmMode ? "llm" : "generic",
    catalystsTimestamp: a?.growthThesisGeneratedAt ?? a?.dataTimestamp ?? null,
    valuationBaseLabel: bias?.valuationBaseLabel ?? null,
    biasSwitched: Boolean(bias?.switched),
    biasNarrative: Array.isArray(bias?.narrative) ? bias.narrative : undefined,
    redFlags: Array.isArray(bias?.redFlags) ? bias.redFlags : undefined,
    porterHighForces: highForces,
    pestel: pestelFactors,
  };
}

/**
 * Dieselbe Rechnung wie das linke Badge in SummarySection: buildBiasDecision(data).overallRating.
 * Das gespeicherte biasFix.overallRating bleibt der Stand vom Analyze-Lauf. Management- und
 * These-Score kommen danach in dasselbe Objekt (Dashboard setData) und können die Stufe wechseln.
 * emptyPayload (NEUTRAL bei fehlender Historie oder fehlendem FX) ist kein Gesamtrating.
 */
function badgeGesamtrating(a: any): string | null {
  if (a?.dcfNaReason === "FX-Kurs nicht verfügbar") return null;
  if (!a?.sectorProfile?.growthAssumptions || !Array.isArray(a?.historicalPrices)) return null;
  try {
    const rating = buildBiasDecision(a).overallRating;
    if (typeof rating === "string" && rating.trim()) return rating.trim();
  } catch {
    return null;
  }
  return null;
}

/**
 * Lage-Satz und Podcast-Ampel lesen beide dieses Feld.
 * Quelle ist das linke Badge. Fehlt eine echte Rechnung, gilt das gespeicherte
 * biasFix.overallRating, danach ein gesetztes s17Verdict, sonst n/a.
 */
export function s17VerdictFromAnalysis(a: any): string {
  const live = badgeGesamtrating(a);
  if (live) return live;
  const stored = a?.biasFix?.overallRating;
  if (typeof stored === "string" && stored.trim()) return stored.trim();
  const scoring = a?.scoring;
  const explicit = a?.s17Verdict ?? scoring?.verdict ?? scoring?.s17Verdict ?? null;
  if (typeof explicit === "string" && explicit.trim()) return explicit.trim();
  return "n/a";
}

/** Mutates analysis with execSummary field; returns same object for res.json. */
export function attachExecSummary<T extends Record<string, any>>(analysis: T): T & { execSummary: ExecSummary } {
  const execSummary = buildExecSummary(buildExecSummaryInputFromAnalysis(analysis));
  (analysis as any).execSummary = execSummary;
  return analysis as T & { execSummary: ExecSummary };
}
