/**
 * LLM-based PDF Export: Server-side HTML generation + Playwright PDF rendering
 * 
 * Flow: Analysis data → Claude generates structured HTML → Playwright renders to PDF
 */
import { chromium } from 'playwright-core';
import { buildBiasDecision, sumUpsideGb } from '../shared/bias-fixes';
import { DCF_CALIBRATION, calibrationLineText, calibrationSumText, tvExtrapolationHint } from '../shared/dcf-calibration';
import { conflictMatrixHtmlForAnalysis } from './pdf-conflict-matrix';
import { reverseDcfFromAnalysis, isEtfOrFund } from '../shared/conflict-matrix';
import { companyDcfWaccPct, safeCompanyDcfWaccPct, waccSuffix } from '../shared/valuation-signal';
import { isYahooOnly, YAHOO_NO_VALUATION_NOTICE } from '../shared/data-source';
import { fazitEntryForExport, type FazitEntryExport } from '../shared/fazit-entry';
import { currencySymbol, statementCurrency, formatCurrency } from '../shared/currency-format';
// Gleiche Basis-Auswahl wie die UI (CatalystsSection/Section2/Section6/SummarySection via Re-Export in client/src/lib/calculations.ts).
import { selectCatalystBase } from '../shared/catalyst-base';
import { primaryTechnicalIndicators } from '../shared/primary-technical';
import type { TechnicalIndicators } from '../shared/schema';

/** " (WACC x.xx%)" next to g* — omitted when beta5Y/marketCap/totalDebt are missing so the PDF never prints "WACC NaN%". */
export function pdfWaccSuffix(d: any): string {
  return waccSuffix(safeCompanyDcfWaccPct(d), 2);
}

// ===== Formatting helpers =====
function f(v: number | null | undefined, d = 1): string { return v != null && isFinite(v) ? v.toFixed(d) : "—"; }
function fB(v: number | null | undefined, sym = "$"): string {
  if (v == null || isNaN(v)) return "—";
  if (Math.abs(v) >= 1e12) return `${sym}${(v/1e12).toFixed(1)}T`;
  if (Math.abs(v) >= 1e9) return `${sym}${(v/1e9).toFixed(1)}B`;
  if (Math.abs(v) >= 1e6) return `${sym}${(v/1e6).toFixed(0)}M`;
  return `${sym}${v.toFixed(0)}`;
}
function pct(v: number | null | undefined, d = 1): string { return v != null && isFinite(v) ? `${v > 0 ? "+" : ""}${v.toFixed(d)}%` : "—"; }
function esc(s: string): string { return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
/** JOB 12: sichtbares n/a statt einer Sektion, die nur aus der Ueberschrift besteht. */
export function sectionNa(section: number, what: string): string {
  return `<div class="para" data-testid="pdf-s${section}-na" style="color:#7a8296">n/a — ${esc(what)}</div>`;
}

// ===== DCF calculator =====
function dcfCalc(data: any, wacc: number, gr: number): number {
  const fcf = data.fcfTTM || 0;
  const shares = data.sharesOutstanding || 1;
  const nd = (data.totalDebt || 0) - (data.cashEquivalents || 0);
  const tg = 2.5;
  let pv = 0, last = fcf;
  for (let yr = 1; yr <= 5; yr++) { last *= (1 + gr / 100); pv += last / Math.pow(1 + wacc / 100, yr); }
  pv += (last * (1 + tg / 100) / (wacc / 100 - tg / 100)) / Math.pow(1 + wacc / 100, 5);
  return (pv - nd) / shares;
}

// ===== Build Fazit signals (same logic as Section13.tsx) =====
function buildFazit(data: any, s6: FazitEntryExport | null) {
  const sp = data.sectorProfile;
  const wS = sp?.waccScenarios;
  const g = data.epsGrowth5Y || 5;
  const konsDCF = wS ? dcfCalc(data, wS.kons, g * 0.7) : 0;
  const stressDCF = wS ? dcfCalc(data, wS.kons * 1.2, g * 0.3) : 0;
  const konsUpside = data.currentPrice ? (konsDCF / data.currentPrice - 1) * 100 : 0;
  const stressDown = data.currentPrice ? (stressDCF / data.currentPrice - 1) * 100 : 0;
  const totalGB = sumUpsideGb(data.catalysts) || 0;
  const totalExpDmg = data.risks?.reduce((s: number, r: any) => s + (r.expectedDamage || 0), 0) || 0;
  const price = data.currentPrice || 0;
  // S6 (Worst Case, Fair Value, CRV, Max-Entry) kommt aus dem S17-Fazit (shared/fazit-entry.ts), keine PDF-eigene Formel.
  // Nicht berechenbar → null (n/a), die CRV-/Max-Entry-Faktoren entfallen dann statt Ersatzwerten.
  const worstCase = s6 ? s6.worstCase : null;
  const fairValue = s6 ? s6.fairValue : null;
  const crvCons = s6 ? s6.crvBase : null;
  const raCrvCons = s6 ? s6.crvRiskAdj : null;
  const dcfBeiCRV3 = s6 ? s6.maxEntry : null;
  const rsl = data.rsl?.value || 0;
  const t = data.technicals || {};
  const allBuy = t.priceAboveMA200 && t.ma50AboveMA200 && t.macdAboveZero && t.macdRising;
  const ptUp = data.analystPT?.median && price ? ((data.analystPT.median - price) / price * 100) : 0;

  const pos: string[] = [], neg: string[] = [], neut: string[] = [];

  // S1: P/E
  if (data.peRatio > 0 && data.sectorAvgPE > 0) {
    const prem = ((data.peRatio / data.sectorAvgPE) - 1) * 100;
    if (prem < -20) pos.push(`P/E ${f(data.peRatio)} vs Sektor ${f(data.sectorAvgPE)} — ${f(Math.abs(prem),0)}% Discount`);
    else if (prem > 30) neg.push(`P/E ${f(data.peRatio)} vs Sektor ${f(data.sectorAvgPE)} — ${f(prem,0)}% Premium`);
  }
  if (totalGB > 10) pos.push(`Katalysatoren-Upside +${f(totalGB,1)}% (${data.catalysts?.length||0} Treiber)`);
  if (data.cycleClassification) neut.push(`Zyklusklassifikation: ${data.cycleClassification}`);
  if (data.pegRatio && data.pegRatio < 1) pos.push(`PEG ${f(data.pegRatio,2)} < 1 — unterbewertet`);
  else if (data.pegRatio && data.pegRatio > 2) neg.push(`PEG ${f(data.pegRatio,2)} > 2 — teuer`);
  if (konsUpside > 30) pos.push(`Kons. DCF +${f(konsUpside,0)}% Upside`);
  else if (konsUpside < -10) neg.push(`Kons. DCF zeigt ${f(konsUpside,0)}% Downside — Überbewertung`);
  if (crvCons != null && crvCons >= 2.5) pos.push(`CRV Base ${f(crvCons,1)}:1 — attraktiv`);
  else if (crvCons != null && crvCons < 2.0) neg.push(`CRV Base nur ${f(crvCons,1)}:1 — unzureichend`);
  if (raCrvCons != null && raCrvCons < 1.5) neg.push(`CRV Risikoadj. nur ${f(raCrvCons,1)}:1 — Risiken nicht eingepreist`);
  if (s6 && dcfBeiCRV3 != null && price) {
    const cL = currencySymbol(data.currency);
    if (price <= dcfBeiCRV3) pos.push(`Kurs UNTER Max-Entry (${s6.label})`);
    else neg.push(`Kurs (${cL}${price.toFixed(2)}) ÜBER Max-Entry (${s6.label}) bei CRV 3:1`);
  }
  if (totalExpDmg > 15) neg.push(`Expected Damage ${f(totalExpDmg,1)}% — erhebliche Risiko-Exposition`);
  else if (totalExpDmg < 8) pos.push(`Expected Damage nur ${f(totalExpDmg,1)}%`);
  if (rsl > 110) pos.push(`RSL ${f(rsl,0)} — starkes Momentum`);
  else if (rsl > 0 && rsl < 105) neg.push(`RSL ${f(rsl,0)} — schwaches Momentum`);
  if (allBuy) pos.push(`Technisch: BUY-Signal`);
  else {
    const bears: string[] = [];
    if (!t.priceAboveMA200) bears.push('Kurs < MA200');
    if (!t.ma50AboveMA200) bears.push('Death Cross');
    if (bears.length >= 2) neg.push(`Technisch: KEIN Buy-Signal (${bears.join(', ')})`);
  }
  if (data.moatAssessment?.overallRating === 'Wide') pos.push(`Breiter Moat — Wettbewerbsvorteil`);
  if (data.fcfMargin && data.fcfMargin > 20) pos.push(`Starke FCF-Marge ${f(data.fcfMargin,1)}%`);
  if (ptUp > 20) pos.push(`Analysten sehen ${f(ptUp,0)}% Upside`);
  if (data.macroCorrelations?.overallMacroSensitivity === 'Hoch') neg.push(`Hohe Makro-Sensitivität`);
  if (data.governmentExposure > 20) neg.push(`Staatsabhängigkeit ${data.governmentExposure}% — FCF-Haircut`);
  if (stressDown < -30) neg.push(`Macro-Stress: ${f(stressDown,0)}% Downside`);

  const score = pos.length - neg.length;
  let verdict = score >= 4 ? "ATTRAKTIV" : score >= 2 ? "LEICHT ATTRAKTIV" : score >= -1 ? "NEUTRAL" : score >= -3 ? "UNATTRAKTIV" : "STARK UNATTRAKTIV";

  return { pos, neg, neut, score, verdict, konsDCF, worstCase, fairValue, crvCons, raCrvCons, dcfBeiCRV3, totalGB, totalExpDmg, allBuy, ptUp };
}

/** S6-Zeilen Worst Case / Fair Value / CRV aus dem S17-Fazit; ohne Wert sichtbares n/a. */
export function pdfS6Rows(fe: FazitEntryExport | null, listingCurrency: string | null | undefined): string {
  const na = 'n/a — Fazit-Wert nicht berechenbar';
  const row = (id: string, label: string, val: string) => `<div class="row" data-testid="pdf-s6-${id}"><span class="row-label">${label}</span><span class="row-val">${val}</span></div>`;
  const ok = (n: number | undefined) => typeof n === 'number' && Number.isFinite(n);
  return [
    row('wc', 'Worst Case = min(M1,M2,M3)', fe && ok(fe.worstCase) ? esc(formatCurrency(fe.worstCase, 2, listingCurrency)) : na),
    row('fv', 'Fair Value (Entscheidungsbasis Fazit)', fe && ok(fe.fairValue) ? esc(formatCurrency(fe.fairValue, 2, fe.currency)) : na),
    row('crv', 'CRV Base', fe && ok(fe.crvBase) ? `${f(fe.crvBase,1)}:1` : na),
    row('racrv', 'CRV Risikoadjustiert', fe && ok(fe.crvRiskAdj) ? `${f(fe.crvRiskAdj,1)}:1` : na),
  ].join('\n');
}

/** S6-Zeile „Max-Entry (CRV 3:1)“: Fazit-Wert, sonst sichtbares n/a (kein Ersatzwert). */
export function pdfMaxEntryRow(fe: FazitEntryExport | null): string {
  return fe
    ? `<div class="row" data-testid="pdf-max-entry"><span class="row-label">Max-Entry (CRV 3:1)</span><span class="row-val">${esc(fe.label)}</span></div>
<div class="para" style="font-size:7px;color:#7a8296">Gleicher Wert wie das Fazit (S17): (Entscheidungsbasis + 2 × Worst Case) / 3.</div>`
    : `<div class="row" data-testid="pdf-max-entry"><span class="row-label">Max-Entry (CRV 3:1)</span><span class="row-val">n/a — Fazit-Wert nicht berechenbar</span></div>`;
}

/** S5: negativer DCF-Szenariowert → n/a mit Grund. Grund wie API/UI: data.dcfNaReason (#326), sonst UI-Bedingung fcfTTM < 0 („Negativer FCF“, Section5). */
export function pdfDcfNa(data: any, v: number): string | null {
  if (!(typeof v === 'number' && Number.isFinite(v) && v < 0)) return null;
  const reason = data?.dcfNaReason || (Number(data?.fcfTTM) < 0 ? 'negativer FCF' : 'negativer DCF-Wert');
  return `n/a — ${reason}`;
}

/**
 * S5 „Katalysatoren-adj. Zielwert“ wie S17 in der UI (CatalystsSection.tsx): Entscheidungsbasis des Fazits
 * (fazitEntryForExport.fairValue = bias.decisionPerShare bzw. konservatives FCFF-DCF) → selectCatalystBase → × (1 + Σ GB).
 * Währung wie UI: DCF-Basis → Statement-Währung, Fallback Analyst-PT/Kurs → Listing-Währung. null → n/a.
 */
export function pdfCatalystTarget(data: any, fe: FazitEntryExport | null, totalGB: number): { target: number; base: number; baseLabel: string; label: string } | null {
  if (!fe || !Number.isFinite(fe.fairValue) || !Number.isFinite(data?.currentPrice)) return null;
  const info = selectCatalystBase(fe.fairValue, totalGB, data.currentPrice, data.analystPT?.median || 0);
  const ccy = info.source === 'dcf' ? fe.currency : data.currency;
  const target = info.base * (1 + totalGB / 100);
  if (!Number.isFinite(target)) return null;
  const baseLabel = info.source === 'dcf' ? 'Fazit-Entscheidungsbasis' : info.source === 'analyst-pt' ? 'Analyst PT' : 'Kurs';
  return { target, base: info.base, baseLabel, label: formatCurrency(target, 2, ccy) + ` (${baseLabel} ${formatCurrency(info.base, 2, ccy)} × (1 + ${f(totalGB,2)}%))` };
}

/** S5-Zeile der Bilanz-Kalibrierung. Leer, solange das Flag aus ist oder die Analyse keine Basis hat. */
export function pdfCalibrationRows(data: any): string {
  if (!DCF_CALIBRATION.enabled) return "";
  try {
    const view = buildBiasDecision(data).calibration;
    if (!view) return "";
    const hint = tvExtrapolationHint(view.tvSharePct);
    return `<div class="row" data-testid="pdf-s5-calibration"><span class="row-label">Bilanz-Kalibrierung</span><span class="row-val">${esc(calibrationLineText(view))}</span></div>`
      + `<div class="para">${esc(calibrationSumText(view))}</div>`
      + (hint ? `<div class="para" data-testid="pdf-s5-tv-warn">${esc(hint)}</div>` : "");
  } catch {
    return "";
  }
}

// ===== Normalize data (fill computed fields the frontend calculates) =====
function normalizeData(data: any): any {
  const d = { ...data };

  // Map technicalIndicators.currentStatus → technicals
  if (!d.technicals || Object.keys(d.technicals).length === 0) {
    const cs = primaryTechnicalIndicators<TechnicalIndicators>(d)?.currentStatus;
    d.technicals = {
      priceAboveMA200: cs?.priceAboveMA200 || false,
      ma50AboveMA200: cs?.ma50AboveMA200 || false,
      macdAboveZero: cs?.macdAboveZero || false,
      macdRising: cs?.macdRising || false,
      buySignal: cs?.buySignal || false,
      ma200: cs?.ma200Value || null,
      ma50: cs?.ma50Value || null,
      macdValue: cs?.macdValue || null,
      macdSignal: cs?.signalValue || null,
    };
  }

  // Compute RSL from historicalPrices if missing
  if (!d.rsl && d.historicalPrices?.length > 130) {
    const prices = d.historicalPrices;
    const recent = prices[prices.length - 1]?.close || d.currentPrice;
    const slice130 = prices.slice(-130).map((p: any) => p.close).filter((c: number) => c > 0);
    if (slice130.length > 0) {
      const avg26w = slice130.reduce((a: number, b: number) => a + b, 0) / slice130.length;
      d.rsl = { value: +(recent / avg26w * 100).toFixed(2), avg26w: +avg26w.toFixed(2) };
    }
  }

  // Reverse DCF: no PDF-only approximation any more; section 14 uses reverseDcfFromAnalysis (UI formula).

  // Compute Monte Carlo (simplified GBM) if missing
  if (!d.monteCarloResults && d.historicalPrices?.length > 252) {
    const prices = d.historicalPrices;
    const closes = prices.map((p: any) => p.close).filter((c: number) => c > 0);
    if (closes.length > 252) {
      const returns: number[] = [];
      for (let i = 1; i < closes.length; i++) returns.push(Math.log(closes[i] / closes[i-1]));
      const mu = returns.reduce((a, b) => a + b, 0) / returns.length * 252;
      const sigma = Math.sqrt(returns.map(r => r ** 2).reduce((a, b) => a + b, 0) / returns.length * 252 - mu ** 2 / 252);
      const S0 = d.currentPrice;
      const dt = 1 / 252;
      const N = 10000;
      const T = 252;
      const finals: number[] = [];
      // Simple seed-based pseudo-random for reproducibility
      let seed = 42;
      const rand = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
      const normRand = () => { const u1 = rand(); const u2 = rand(); return Math.sqrt(-2*Math.log(u1||0.001))*Math.cos(2*Math.PI*u2); };
      for (let sim = 0; sim < N; sim++) {
        let S = S0;
        for (let t = 0; t < T; t++) S *= Math.exp((mu - sigma**2/2)*dt + sigma*Math.sqrt(dt)*normRand());
        finals.push(S);
      }
      finals.sort((a, b) => a - b);
      const mean = finals.reduce((a, b) => a + b, 0) / N;
      const losses = finals.filter(s => s < S0).length;
      const loss10 = finals.filter(s => s < S0 * 0.9).length;
      const loss20 = finals.filter(s => s < S0 * 0.8).length;
      d.monteCarloResults = {
        mean: +mean.toFixed(2), median: +finals[Math.floor(N*0.5)].toFixed(2),
        p10: +finals[Math.floor(N*0.1)].toFixed(2), p90: +finals[Math.floor(N*0.9)].toFixed(2),
        p5: +finals[Math.floor(N*0.05)].toFixed(2), p95: +finals[Math.floor(N*0.95)].toFixed(2),
        probLoss: +(losses/N*100).toFixed(1), probLoss10: +(loss10/N*100).toFixed(1), probLoss20: +(loss20/N*100).toFixed(1),
      };
    }
  }

  return d;
}

// ===== Generate Executive Summary via Claude LLM =====
export const NARRATIVE_NA_NOTE = 'KI-Zusammenfassung n/a — kein ANTHROPIC_API_KEY konfiguriert; alle Zahlen unten sind regelbasiert.';
/** Prompt der KI-Zusammenfassung (rein, ohne LLM-Aufruf; testbar). */
export function buildNarrativePrompt(data: any, fazit: any): string {
  const catalystSummary = (data.catalysts || []).map((c: any, i: number) => 
    `K${i+1}: ${c.name} (PoS ${c.pos}%, GB ${c.gb?.toFixed(2)}%)${c.context ? ' — ' + c.context.substring(0, 150) : ''}`
  ).join('\n');

  // Währung wie #295 (Max-Entry/DCF = Statement-Währung, Kurs/Kursziel/Worst Case = Listing-Währung), SHEL.L → £.
  const cL = currencySymbol(data.currency);
  const cS = currencySymbol(statementCurrency(data));
  const prompt = `Du bist ein professioneller Aktienanalyst. Erstelle eine kurze, aber substanzielle Analyse-Zusammenfassung auf Deutsch für die Aktie ${data.ticker} (${data.companyName}).

KERNDATEN:
- Kurs: ${cL}${data.currentPrice?.toFixed(2)} | Market Cap: ${data.marketCap ? cL + (data.marketCap/1e12).toFixed(2) + 'T' : '?'}
- P/E: ${data.peRatio?.toFixed(1) ?? 'n/a'} | PEG: ${data.pegRatio?.toFixed(2)} | EV/EBITDA: ${data.evEbitda?.toFixed(1)}
- FCF-Marge: ${data.fcfMargin?.toFixed(1)}% | FCF: ${cS}${data.fcfTTM ? (data.fcfTTM/1e9).toFixed(1) + 'B' : '?'}
- Revenue: ${cS}${data.revenue ? (data.revenue/1e9).toFixed(1) + 'B' : '?'} | Gross Margin: ${data.financialStatements?.incomeStatement?.grossMargin?.toFixed(1)}%
- Moat: ${data.moatRating} | Beta: ${data.betaLive == null ? "n/a" : data.betaLive.toFixed(2)} (1J vs. SPY) | Gov. Exposure: ${data.governmentExposure}%
- Sektor: ${data.sector} / ${data.industry}
- Analysten PT: Median ${cL}${data.analystPT?.median} (${fazit.ptUp > 0 ? '+' : ''}${fazit.ptUp?.toFixed(0)}% Upside)

DCF-BEWERTUNG:
- Konservativ DCF: ${cS}${fazit.konsDCF?.toFixed(2)} (${((fazit.konsDCF/data.currentPrice-1)*100).toFixed(0)}% vs. Kurs)
- CRV Base: ${fazit.crvCons != null ? fazit.crvCons.toFixed(1) + ':1' : 'n/a'} | CRV Risikoadj.: ${fazit.raCrvCons != null ? fazit.raCrvCons.toFixed(1) + ':1' : 'n/a'}
- Max-Entry (CRV 3:1): ${fazit.dcfBeiCRV3 != null ? cS + fazit.dcfBeiCRV3.toFixed(2) : 'n/a'}
- Total Expected Damage: ${fazit.totalExpDmg?.toFixed(1)}%
- Worst Case: ${fazit.worstCase != null ? cL + fazit.worstCase.toFixed(2) : 'n/a'}

KATALYSATOREN (Total GB: +${fazit.totalGB?.toFixed(1)}%):
${catalystSummary}

TECHNISCH:
- Kaufsignal: ${fazit.allBuy ? 'JA' : 'NEIN'} | RSL: ${data.rsl?.value || '?'}
- MACD: ${data.technicals?.macdAboveZero ? '> 0' : '< 0'} | MA200: ${cL}${data.technicals?.ma200?.toFixed(2) || '?'}

MONTE CARLO: ${data.monteCarloResults ? 'Mean ' + cL + data.monteCarloResults.mean + ', P(Verlust) ' + data.monteCarloResults.probLoss + '%' : 'N/A'}

FAZIT: ${fazit.verdict} (${fazit.pos.length} positiv, ${fazit.neg.length} negativ)

Schreibe ZWEI Abschnitte im JSON-Format:
{
"execSummary": "2-3 Sätze Executive Summary: Was ist das Unternehmen, was zeigt die Analyse, was ist das Kernfazit. Nenne konkrete Zahlen.",
"recommendation": "2-3 Sätze Handlungsempfehlung: Kaufen/Verkaufen/Abwarten + konkreter Entry-Level (${cS}xxx) + Begründung. Anti-Bias: Nenne sowohl das Upside-Szenario als auch das Downside-Risiko."
}

Nur JSON, keine Erklärung. Professioneller Ton, keine Floskeln.`;
  return prompt;
}

async function generateNarrativeSummary(data: any, fazit: any): Promise<{ execSummary: string; recommendation: string; unavailable?: string }> {
  // Without a key the SDK would only throw; skip the call and say so in the PDF instead.
  if (!process.env.ANTHROPIC_API_KEY) {
    console.log(`[PDF] LLM narrative skipped for ${data?.ticker}: ANTHROPIC_API_KEY not set`);
    return { execSummary: '', recommendation: '', unavailable: NARRATIVE_NA_NOTE };
  }
  try {
    const Anthropic = (await import('@anthropic-ai/sdk')).default;
    const client = new Anthropic();

    const prompt = buildNarrativePrompt(data, fazit);

    const message = await client.messages.create({
      model: 'claude-3-5-sonnet-20241022',
      max_tokens: 800,
      messages: [{ role: 'user', content: prompt }],
    });

    const text = ((message.content[0] as any)?.text || '').trim();
    let jsonStr = text;
    if (jsonStr.startsWith('```')) jsonStr = jsonStr.replace(/^```(?:json)?\n?/, '').replace(/\n?```$/, '');
    const result = JSON.parse(jsonStr);
    console.log(`[PDF] LLM narrative generated for ${data.ticker} (${result.execSummary?.length || 0} + ${result.recommendation?.length || 0} chars)`);
    return { execSummary: result.execSummary || '', recommendation: result.recommendation || '' };
  } catch (err: any) {
    console.log(`[PDF] LLM narrative failed: ${err?.message?.substring(0, 100)}`);
    return { execSummary: '', recommendation: '', unavailable: 'KI-Zusammenfassung n/a — LLM nicht erreichbar; alle Zahlen unten sind regelbasiert.' };
  }
}

// ===== #252-Rest: Yahoo-Fallback (FMP 402) — kein Fazit/DCF/CRV/Score aus 0-Statements =====
/** PDF für Analysen mit dataSource "yahoo": nur Kurs, Market Cap, KGV, EPS (Listing-Währung) und Hinweis; Bewertung n/a. Kein LLM-Narrativ. */
export function generateYahooOnlyHTML(data: any): string {
  const ccy = String(data.currency || 'USD');
  const num = (v: any, d = 2) => typeof v === 'number' && isFinite(v) && v !== 0 ? v.toFixed(d) : 'n/a';
  const big = (v: any) => typeof v === 'number' && isFinite(v) && v > 0 ? (v >= 1e12 ? `${(v/1e12).toFixed(2)}T` : v >= 1e9 ? `${(v/1e9).toFixed(2)}B` : `${(v/1e6).toFixed(0)}M`) + ` ${esc(ccy)}` : 'n/a';
  const notice = esc(String(data.valuationNotice || YAHOO_NO_VALUATION_NOTICE));
  const na = ['Forward P/E', 'PEG', 'EV/EBITDA', 'FCF TTM', 'FCF Margin', 'Financial Statements', 'DCF / Fair Value', 'Reverse DCF (g*)', 'CRV', 'Score / Rating', 'Management-Score', 'Fazit'];
  const betaTxt = typeof data.betaLive === "number" && Number.isFinite(data.betaLive) ? data.betaLive.toFixed(2) : "n/a";
  return `<!DOCTYPE html>
<html lang="de">
<head>
<meta charset="UTF-8">
<style>
  @page { size: A4; margin: 12mm 10mm; }
  body { font-family: 'Segoe UI', system-ui, -apple-system, sans-serif; font-size: 9px; line-height: 1.4; color: #c8cdd5; background: #0c1223; margin: 0; }
  h1 { font-size: 18px; color: #50a0f0; margin: 0 0 2px; }
  .subtitle { font-size: 9px; color: #646e82; margin-bottom: 10px; }
  .warn { background: #2a1a10; border: 1px solid #c89630; border-radius: 4px; padding: 6px 8px; margin: 6px 0; font-size: 9px; color: #c89630; }
  table { width: 100%; border-collapse: collapse; margin: 6px 0; font-size: 8.5px; }
  td { padding: 2.5px 5px; border-bottom: 1px solid #1a2540; color: #b0b5c5; }
  .row-label { color: #7880a0; } .row-val { color: #d0d5e0; font-weight: 600; text-align: right; }
  .footer { border-top: 1px solid #2a3550; margin-top: 10px; padding-top: 4px; font-size: 7px; color: #505868; font-style: italic; }
</style>
</head>
<body>
<h1>Stock Analyst Pro</h1>
<div class="subtitle">${esc(String(data.ticker || ''))} — ${esc(String(data.companyName || ''))} &nbsp;&nbsp; ${new Date().toLocaleDateString('de-DE')} | Alle Werte in ${esc(ccy)} | Quelle: Yahoo</div>
<div class="warn" data-testid="pdf-yahoo-na"><strong>${notice}</strong> — FMP-Plan deckt dieses Symbol nicht ab (HTTP 402). Kurs, Market Cap, KGV, EPS und Historie kommen von Yahoo; ohne Finanzberichte bleiben DCF, Inverse-DCF, CRV/Upside, Score und Rating n/a.</div>
<table>
<tr><td class="row-label">Kurs</td><td class="row-val">${num(data.currentPrice)} ${esc(ccy)}</td></tr>
<tr><td class="row-label">Market Cap</td><td class="row-val">${big(data.marketCap)}</td></tr>
<tr><td class="row-label">P/E (TTM)</td><td class="row-val">${num(data.peRatio, 1)}</td></tr>
<tr><td class="row-label">EPS TTM</td><td class="row-val">${num(data.epsTTM)}${num(data.epsTTM) === 'n/a' ? '' : ' ' + esc(ccy)}</td></tr>
<tr><td class="row-label">Beta</td><td class="row-val">${betaTxt} · 1J vs. SPY</td></tr>
${na.map(l => `<tr><td class="row-label">${esc(l)}</td><td class="row-val">n/a</td></tr>`).join('\n')}
</table>
<div class="footer"><div>Stock Analyst Pro — ${notice}</div><div style="float:right">Generiert: ${new Date().toLocaleString('de-DE')}</div></div>
</body></html>`;
}

// ===== Sektionen als Bild (Client-Aufnahme der Dashboard-Sektionen, html2canvas) =====
export type PdfSectionImage = { id: number; label: string; dataUrl: string };
export const PDF_MAX_SECTION_IMAGES = 25;
const PDF_MAX_IMAGE_CHARS = 3_000_000;
/** Summe aller dataUrls; passt mit den Analysedaten unter express.json 10 MB (Client begrenzt auf 7 Mio.). */
export const PDF_MAX_TOTAL_IMAGE_CHARS = 7_500_000;
export function sectionImagesChars(raw: unknown): number {
  return Array.isArray(raw) ? raw.reduce((n: number, x: any) => n + (typeof x?.dataUrl === 'string' ? x.dataUrl.length : 0), 0) : 0;
}
/** Nur data:image/jpeg|png;base64, höchstens 25 Bilder à ≤3 MB, sortiert nach Sektions-id. Alles andere wird verworfen. */
export function sanitizeSectionImages(raw: unknown): PdfSectionImage[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((x: any) => x && typeof x.dataUrl === 'string' && x.dataUrl.length <= PDF_MAX_IMAGE_CHARS
      && /^data:image\/(jpeg|png);base64,[A-Za-z0-9+/=]+$/.test(x.dataUrl) && Number.isFinite(Number(x.id)))
    .map((x: any) => ({ id: Number(x.id), label: String(x.label ?? `Sektion ${x.id}`).slice(0, 120), dataUrl: x.dataUrl as string }))
    .sort((a, b) => a.id - b.id)
    .slice(0, PDF_MAX_SECTION_IMAGES);
}
/** Anhang „Dashboard-Sektionen als Bild“; leer ohne Bilder (PDF dann bytegleich zum Text-Template). */
export function sectionImagesHtml(imgs: PdfSectionImage[]): string {
  if (!imgs.length) return '';
  return `<div style="page-break-before:always"></div>
<div class="sec-header" data-testid="pdf-section-images"><span>ANHANG &nbsp; DASHBOARD-SEKTIONEN ALS BILD (${imgs.length})</span></div>
${imgs.map(im => `<div class="sub" style="break-after:avoid">${esc(im.label)}</div>
<img data-testid="pdf-section-img-${im.id}" src="${im.dataUrl}" style="width:100%;height:auto;display:block;margin:2px 0 8px;border:1px solid #1e2a42;border-radius:4px">`).join('\n')}`;
}

// ===== Generate HTML =====
export async function generateAnalysisHTML(rawData: any, sectionImages: PdfSectionImage[] = []): Promise<string> {
  if (isYahooOnly(rawData)) return generateYahooOnlyHTML(rawData).replace('</body></html>', `${sectionImagesHtml(sectionImages)}</body></html>`);
  const data = normalizeData(rawData);
  // Dieselbe Quelle wie der PDF-Kopf (data.currency) und Entry/DCF: Listing-Symbol cL, Statement-Symbol cS.
  const cL = currencySymbol(data.currency);
  const cS = currencySymbol(statementCurrency(data));
  const sp = data.sectorProfile;
  const wS = sp?.waccScenarios;
  const g = data.epsGrowth5Y || 5;
  const fs = data.financialStatements || {};
  const inc = fs.incomeStatement || {};
  const bal = fs.balanceSheet || {};
  const cf = fs.cashFlow || {};
  // S6 komplett aus dem S17-Fazit (shared/fazit-entry.ts); wirkt nur auf das PDF-Urteil, nicht auf data.scoring.
  const fazitEntry = fazitEntryForExport(rawData);
  const fazit = buildFazit(data, fazitEntry);
  // Reverse DCF: same formula as the UI and the Konfliktmatrix (one g* in the whole PDF)
  const rdcf = reverseDcfFromAnalysis(rawData);
  const nd = (data.totalDebt || 0) - (data.cashEquivalents || 0);
  const ptUp = data.analystPT?.median && data.currentPrice ? ((data.analystPT.median - data.currentPrice) / data.currentPrice * 100) : null;

  // Generate LLM narrative summary (parallel-safe, graceful fallback)
  const narrative = await generateNarrativeSummary(data, fazit);

  // DCF scenarios
  const konsFV = wS ? dcfCalc(data, wS.kons, g * 0.7) : 0;
  const baseFV = wS ? dcfCalc(data, wS.avg, g) : 0;
  const optFV = wS ? dcfCalc(data, wS.opt, g * 1.2) : 0;
  // S5 Kat.-Ziel aus derselben Quelle wie UI-S17 (Fazit-Entscheidungsbasis), nicht aus dem PDF-eigenen dcfCalc.
  const catTarget = pdfCatalystTarget(data, fazitEntry, fazit.totalGB);

  // CRITICAL: 'UNATTRAKTIV' and 'STARK UNATTRAKTIV' must be RED, not green
  const verdictColor = (fazit.verdict === 'ATTRAKTIV' || fazit.verdict === 'LEICHT ATTRAKTIV') ? '#22c55e' : fazit.verdict === 'NEUTRAL' ? '#eab308' : '#ef4444';

  return `<!DOCTYPE html>
<html lang="de">
<head>
<meta charset="UTF-8">
<style>
  @page { size: A4; margin: 12mm 10mm; }
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body { font-family: 'Segoe UI', system-ui, -apple-system, sans-serif; font-size: 9px; line-height: 1.4; color: #c8cdd5; background: #0c1223; }
  .page { page-break-after: always; }
  h1 { font-size: 18px; color: #50a0f0; margin-bottom: 2px; }
  .subtitle { font-size: 9px; color: #646e82; margin-bottom: 10px; }
  .sec-header { background: #141e32; padding: 4px 8px; margin: 10px 0 6px; border-left: 3px solid #50a0f0; break-after: avoid; page-break-after: avoid; }
  .sec-header span { font-size: 10px; font-weight: 700; color: #50a0f0; }
  .sub { font-size: 9px; font-weight: 700; color: #6490be; margin: 6px 0 3px; }
  .row { display: flex; justify-content: space-between; padding: 1.5px 0; border-bottom: 1px solid #1a2540; }
  .row-label { color: #7880a0; font-size: 8.5px; }
  .row-val { color: #d0d5e0; font-weight: 600; font-size: 8.5px; text-align: right; }
  .para { font-size: 8px; color: #9aa0b0; margin: 2px 0 4px 4px; line-height: 1.45; }
  table { width: 100%; border-collapse: collapse; margin: 3px 0; font-size: 8px; word-wrap: break-word; }
  th { background: #162034; color: #6495cc; font-weight: 600; padding: 3px 5px; text-align: left; border-bottom: 1px solid #243050; font-size: 7.5px; }
  td { padding: 2.5px 5px; border-bottom: 1px solid #1a2540; color: #b0b5c5; }
  tr:nth-child(even) td { background: #111b2c; }
  .pos { color: #22c55e; } .neg { color: #ef4444; } .neut { color: #94a3b8; }
  .verdict-box { border: 2px solid ${verdictColor}; background: ${verdictColor}10; border-radius: 8px; padding: 12px; text-align: center; margin: 10px 0; }
  .verdict-text { font-size: 16px; font-weight: 800; color: ${verdictColor}; }
  .verdict-sub { font-size: 9px; color: #a0a5b5; margin-top: 4px; }
  .warn { background: #2a1a10; border: 1px solid #c89630; border-radius: 4px; padding: 3px 6px; margin: 3px 0; font-size: 8px; color: #c89630; }
  .cat-name { font-weight: 700; color: #c8cde0; font-size: 8.5px; }
  .cat-meta { color: #50a0f0; font-size: 8px; float: right; }
  .cat-text { font-size: 7.5px; color: #8890a5; margin: 2px 0 6px 8px; line-height: 1.5; }
  .footer { border-top: 1px solid #2a3550; margin-top: 10px; padding-top: 4px; font-size: 7px; color: #505868; font-style: italic; }
  .chart-placeholder { background: #0f1628; border: 1px solid #1e2a42; border-radius: 4px; padding: 6px; margin: 4px 0; font-size: 8px; color: #6a7090; }
  .factor-list { margin: 2px 0 4px 8px; }
  .factor-list li { list-style: none; font-size: 8px; padding: 1px 0; }
</style>
</head>
<body>

<!-- HEADER -->
<h1>Stock Analyst Pro</h1>
<div class="subtitle">${esc(data.ticker)} — ${esc(data.companyName)} | ${esc(data.sector)} / ${esc(data.industry)} &nbsp;&nbsp; ${new Date().toLocaleDateString('de-DE')} | Alle Werte in ${data.currency || 'USD'}</div>

${data.consistencyWarnings?.length ? data.consistencyWarnings.map((w: any) => `<div class="warn">⚠ ${esc(w.title)}: ${esc(w.detail.substring(0,120))}</div>`).join('') : ''}

${narrative.execSummary ? `
<div style="background:#111b2e;border:1px solid #243050;border-radius:6px;padding:8px 10px;margin:6px 0;">
  <div style="font-size:9px;font-weight:700;color:#6495cc;margin-bottom:4px;">Executive Summary</div>
  <div style="font-size:8.5px;color:#c0c5d5;line-height:1.5;">${esc(narrative.execSummary)}</div>
</div>` : narrative.unavailable ? `<div class="para" data-testid="pdf-narrative-na" style="font-size:7.5px;color:#7a8296">${esc(narrative.unavailable)}</div>` : ''}

<!-- S1: DATENAKTUALITÄT -->
<div class="sec-header"><span>1 &nbsp; DATENAKTUALITÄT & PLAUSIBILITÄT</span></div>
<table>
<tr><td class="row-label">Kurs</td><td class="row-val">${cL}${data.currentPrice?.toFixed(2)||'—'}</td><td class="row-label">Market Cap</td><td class="row-val">${fB(data.marketCap, cL)}</td></tr>
<tr><td class="row-label">P/E (TTM)</td><td class="row-val">${f(data.peRatio)}</td><td class="row-label">Forward P/E</td><td class="row-val">${f(data.forwardPE)}</td></tr>
<tr><td class="row-label">PEG</td><td class="row-val">${f(data.pegRatio,2)}</td><td class="row-label">EV/EBITDA</td><td class="row-val">${f(data.evEbitda)}</td></tr>
<tr><td class="row-label">Beta</td><td class="row-val">${data.betaLive == null ? "n/a" : f(data.betaLive,2)}</td><td class="row-label">FCF TTM</td><td class="row-val">${fB(data.fcfTTM, cS)}</td></tr>
<tr><td class="row-label">FCF Margin</td><td class="row-val">${f(data.fcfMargin)}%</td><td class="row-label">EPS Growth 5Y</td><td class="row-val">${f(data.epsGrowth5Y)}%</td></tr>
</table>
<div class="row"><span class="row-label">Analysten-Konsens</span><span class="row-val">Median ${cL}${data.analystPT?.median?.toFixed(2)||'—'} | High ${cL}${data.analystPT?.high?.toFixed(2)||'—'} | Low ${cL}${data.analystPT?.low?.toFixed(2)||'—'} | Upside ${pct(ptUp)}</span></div>

<!-- S2: INVESTMENTTHESE -->
<div class="sec-header"><span>2 &nbsp; INVESTMENTTHESE & KATALYSATOREN</span></div>
${data.description ? `<div class="sub">Unternehmensbeschreibung</div><div class="para">${esc(data.description)}</div>` : ''}
<div class="sub">Investmentthese</div>
<div class="para">${esc(data.growthThesis || '')}</div>
<div class="row"><span class="row-label">Peter Lynch</span><span class="row-val">${data.catalystReasoning?.lynchClassification || '—'}</span></div>
<div class="row"><span class="row-label">Moat</span><span class="row-val">${data.moatRating || '—'}</span></div>
<div class="row"><span class="row-label">FCF Strength</span><span class="row-val">${f(data.fcfMargin)}% Margin · ${fB(data.fcfTTM, cS)} TTM</span></div>
<div class="row"><span class="row-label">Gov. Exposure</span><span class="row-val">${data.governmentExposure || 0}%</span></div>

${data.catalysts?.length ? `
<div class="sub">Katalysatoren-Übersicht</div>
<table>
<tr><th>#</th><th>Name</th><th>Timeline</th><th>PoS%</th><th>Brutto↑</th><th>Einpr%</th><th>Netto↑</th><th>GB%</th></tr>
${data.catalysts.map((c: any, i: number) => `<tr><td>K${i+1}</td><td>${esc(c.name)}</td><td>${c.timeline}</td><td>${c.pos}%</td><td>+${f(c.bruttoUpside)}%</td><td>${c.einpreisungsgrad}%</td><td>+${f(c.nettoUpside,2)}%</td><td>${f(c.gb,2)}%</td></tr>`).join('')}
</table>
<div class="row"><span class="row-label">Total Catalyst Upside (Σ GB)</span><span class="row-val pos">+${f(fazit.totalGB,2)}%</span></div>

<div class="sub">Katalysatoren-Details (KI-Analyse)</div>
${data.catalysts.map((c: any, i: number) => `
<div style="margin: 4px 0;">
  <span class="cat-name">K${i+1}: ${esc(c.name)}</span>
  ${c.context ? `<div class="cat-text">${esc(c.context)}</div>` : ''}
</div>`).join('')}
` : ''}

${data.newsItems?.length ? `
<div class="sub">Aktuelle Nachrichten (EN/DE)</div>
<table>
<tr><th>#</th><th>Nachricht</th><th>Quelle</th><th>Alter</th><th>Spr.</th></tr>
${data.newsItems.slice(0,10).map((n: any, i: number) => `<tr><td>${i+1}</td><td>${esc(n.title||'')}</td><td>${esc((n.source||'').substring(0,20))}</td><td>${n.relativeTime||''}</td><td>${(n.lang||'en').toUpperCase()}</td></tr>`).join('')}
</table>` : ''}

<!-- S3: ZYKLUSANALYSE -->
<div class="sec-header"><span>3 &nbsp; ZYKLUS- & STRUKTURANALYSE</span></div>
${data.cycleClassification || data.politicalCycle || data.structuralTrends?.length ? `
<div class="row"><span class="row-label">Zyklusklassifikation</span><span class="row-val">${data.cycleClassification ? esc(String(data.cycleClassification)) : 'n/a'}</span></div>
<div class="row"><span class="row-label">Politischer Zyklus</span><span class="row-val">${data.politicalCycle ? esc(String(data.politicalCycle)) : 'n/a'}</span></div>
${data.structuralTrends?.length ? `<div class="sub">Strukturelle Trends</div>${data.structuralTrends.map((t: any) => `<div class="para">· ${typeof t === 'string' ? esc(t) : esc(t.name || '')}</div>`).join('')}` : ''}` : sectionNa(3, 'keine Zyklus-/Strukturdaten in der Analyse (cycleClassification, politicalCycle, structuralTrends fehlen)')}

<!-- S4: BEWERTUNG -->
<div class="sec-header"><span>4 &nbsp; BEWERTUNGSKENNZAHLEN</span></div>
${wS ? `<table><tr><th>Szenario</th><th>WACC</th><th>Kommentar</th></tr>
<tr><td>Konservativ</td><td>${wS.kons}%</td><td>Risikopuffer für Downside</td></tr>
<tr><td>Base Case</td><td>${wS.avg}%</td><td>Marktkonsens-Niveau</td></tr>
<tr><td>Optimistisch</td><td>${wS.opt}%</td><td>Best-Case bei Zinssenkungen</td></tr></table>` : ''}
<div class="row"><span class="row-label">PEG Ratio</span><span class="row-val">${f(data.pegRatio,2)}</span></div>
<div class="row"><span class="row-label">P/E vs Sektor</span><span class="row-val">${f(data.peRatio)} vs ${f(data.sectorAvgPE)}</span></div>
<div class="row"><span class="row-label">EV/EBITDA vs Sektor</span><span class="row-val">${f(data.evEbitda)} vs ${f(data.sectorAvgEVEBITDA)}</span></div>

<!-- S5: DCF -->
<div class="sec-header"><span>5 &nbsp; DCF-MODELL (FCFF, WACC via CAPM, Gordon Growth)</span></div>
<table>
<tr><td class="row-label">Revenue</td><td class="row-val">${fB(data.revenue, cS)}</td><td class="row-label">Gross Margin</td><td class="row-val">${f(inc.grossMargin)}%</td></tr>
<tr><td class="row-label">EBIT</td><td class="row-val">${fB(data.operatingIncome, cS)}</td><td class="row-label">EBIT-Margin</td><td class="row-val">${f(inc.operatingMargin)}%</td></tr>
<tr><td class="row-label">EBITDA</td><td class="row-val">${fB(data.ebitda, cS)}</td><td class="row-label">Net Margin</td><td class="row-val">${f(inc.netMargin)}%</td></tr>
<tr><td class="row-label">FCF TTM</td><td class="row-val">${fB(data.fcfTTM, cS)}</td><td class="row-label">Net Debt</td><td class="row-val">${fB(nd, cS)}</td></tr>
</table>
${wS ? `<div class="sub">DCF-Szenarien (5Y → Gordon Growth Terminal Value)</div>
<table><tr><th>Szenario</th><th>WACC</th><th>Wachstum</th><th>Fair Value/Aktie</th><th>vs. Kurs</th></tr>
${([['Konservativ', wS.kons, g*0.7, konsFV], ['Base Case', wS.avg, g, baseFV], ['Optimistisch', wS.opt, g*1.2, optFV]] as Array<[string, number, number, number]>).map(([n, w, gr, fv]) => { const na = pdfDcfNa(data, fv); return `<tr data-testid="pdf-s5-scen"><td>${n}</td><td>${w}%</td><td>${f(gr)}%</td><td>${na ? esc(na) : `${cS}${f(fv,2)}`}</td><td>${na ? 'n/a' : pct(data.currentPrice ? (fv/data.currentPrice-1)*100 : null)}</td></tr>`; }).join('\n')}
</table>
<div class="row" data-testid="pdf-s5-cat-target"><span class="row-label">Katalysatoren-adj. Zielwert</span><span class="row-val">${catTarget ? esc(catTarget.label) : 'n/a — Fazit-Wert nicht berechenbar'}</span></div>${pdfCalibrationRows(data)}
<div class="row" data-testid="pdf-s5-dcf-vs-kurs"><span class="row-label">DCF vs Kurs</span><span class="row-val">${pdfDcfNa(data, konsFV) ? esc(pdfDcfNa(data, konsFV)!) : `${pct(data.currentPrice ? (konsFV/data.currentPrice-1)*100 : null)} ${data.currentPrice && konsFV < data.currentPrice * 0.9 ? '→ Überbewertet' : data.currentPrice && konsFV > data.currentPrice * 1.1 ? '→ Unterbewertet' : '→ Fair'}`}</span></div>` : ''}

<!-- S6: CRV -->
<div class="sec-header"><span>6 &nbsp; RISIKOADJUSTIERTES CRV</span></div>
<div class="row"><span class="row-label">Max Drawdown (hist.)</span><span class="row-val">${String(data.maxDrawdownHistory||'—').replace('%','')}% (${data.maxDrawdownYear||'?'})</span></div>
${pdfS6Rows(fazitEntry, data.currency)}
${pdfMaxEntryRow(fazitEntry)}

<!-- S7: RELATIVE BEWERTUNG -->
<div class="sec-header"><span>7 &nbsp; RELATIVE BEWERTUNG (Peer Comparison)</span></div>
${data.peerComparison?.peers?.length ? `<table>
<tr><th>Ticker</th><th>P/E</th><th>PEG</th><th>P/S</th><th>P/B</th><th>EPS 1Y</th><th>EPS 5Y</th></tr>
<tr style="font-weight:600"><td>${data.peerComparison.subject.ticker}</td><td>${f(data.peerComparison.subject.pe)}</td><td>${f(data.peerComparison.subject.peg,2)}</td><td>${f(data.peerComparison.subject.ps)}</td><td>${f(data.peerComparison.subject.pb)}</td><td>${data.peerComparison.subject.epsGrowth1Y!=null?f(data.peerComparison.subject.epsGrowth1Y)+'%':'—'}</td><td>${data.peerComparison.subject.epsGrowth5Y!=null?f(data.peerComparison.subject.epsGrowth5Y)+'%':'—'}</td></tr>
${data.peerComparison.peers.map((p: any) => `<tr><td>${p.ticker}</td><td>${f(p.pe)}</td><td>${f(p.peg,2)}</td><td>${f(p.ps)}</td><td>${f(p.pb)}</td><td>${p.epsGrowth1Y!=null?f(p.epsGrowth1Y)+'%':'—'}</td><td>${p.epsGrowth5Y!=null?f(p.epsGrowth5Y)+'%':'—'}</td></tr>`).join('')}
<tr style="font-weight:600;border-top:2px solid #243050"><td>Ø Peers (${data.peerComparison.peers.length})</td><td>${f(data.peerComparison.peerAvg.pe)}</td><td>${f(data.peerComparison.peerAvg.peg,2)}</td><td>${f(data.peerComparison.peerAvg.ps)}</td><td>${f(data.peerComparison.peerAvg.pb)}</td><td>${data.peerComparison.peerAvg.epsGrowth1Y!=null?f(data.peerComparison.peerAvg.epsGrowth1Y)+'%':'—'}</td><td>${data.peerComparison.peerAvg.epsGrowth5Y!=null?f(data.peerComparison.peerAvg.epsGrowth5Y)+'%':'—'}</td></tr>
</table>` : '<div class="para">Keine Peer-Daten verfügbar.</div>'}

<!-- S8: RISIKOINVERSION -->
<div class="sec-header"><span>8 &nbsp; INVERSION — RISIKOEINPREISUNG</span></div>
${data.risks?.length ? `<table>
<tr><th>Risiko</th><th>Kategorie</th><th>EW%</th><th>Impact%</th><th>Exp. Damage</th></tr>
${data.risks.map((r: any) => `<tr><td>${esc(r.name)}</td><td>${r.category}</td><td>${r.ew||r.probability}%</td><td>${r.impact}%</td><td>${f(r.expectedDamage,2)}%</td></tr>`).join('')}
</table>
<div class="row"><span class="row-label">Total Expected Damage</span><span class="row-val neg">${f(fazit.totalExpDmg,2)}%</span></div>` : sectionNa(8, 'keine Risiken in der Analyse')}

<!-- S9: RSL -->
<div class="sec-header"><span>9 &nbsp; RSL-MOMENTUM</span></div>
${data.rsl?.value ? `
<div class="row"><span class="row-label">RSL-Wert</span><span class="row-val">${f(data.rsl.value,2)}</span></div>
<div class="row"><span class="row-label">26-Wochen-Durchschnitt</span><span class="row-val">${cL}${data.rsl.avg26w?.toFixed(2)||'—'}</span></div>
<div class="row"><span class="row-label">Bewertung</span><span class="row-val">${data.rsl.value > 110 ? 'Strong' : data.rsl.value > 105 ? 'Neutral' : 'Weak — DCF Growth -5-10%'}</span></div>
` : '<div class="para">RSL-Daten nicht verfügbar.</div>'}

<!-- S10: TECHNISCHE ANALYSE -->
<div class="sec-header"><span>10 &nbsp; TECHNISCHE ANALYSE</span></div>
<table>
<tr><th>Bedingung</th><th>Status</th><th>Wert</th></tr>
<tr><td>Kurs > MA200</td><td>${data.technicals?.priceAboveMA200 ? '<span class="pos">JA ✓</span>' : '<span class="neg">NEIN ✗</span>'}</td><td>${data.technicals?.ma200 ? cL+f(data.technicals.ma200,2) : '—'}</td></tr>
<tr><td>MA50 > MA200</td><td>${data.technicals?.ma50AboveMA200 ? '<span class="pos">JA ✓</span>' : '<span class="neg">NEIN ✗</span>'}</td><td>${data.technicals?.ma50 ? cL+f(data.technicals.ma50,2) : '—'}</td></tr>
<tr><td>MACD > 0</td><td>${data.technicals?.macdAboveZero ? '<span class="pos">JA ✓</span>' : '<span class="neg">NEIN ✗</span>'}</td><td>${data.technicals?.macdValue != null ? f(data.technicals.macdValue,4) : '—'}</td></tr>
<tr><td>MACD steigend</td><td>${data.technicals?.macdRising ? '<span class="pos">JA ✓</span>' : '<span class="neg">NEIN ✗</span>'}</td><td>${data.technicals?.macdSignal != null ? f(data.technicals.macdSignal,4) : '—'}</td></tr>
</table>
<div class="row"><span class="row-label">Kaufsignal</span><span class="row-val">${fazit.allBuy ? '<span class="pos">JA — alle Bedingungen erfüllt ✓</span>' : '<span class="neg">NEIN — nicht alle Bedingungen erfüllt ✗</span>'}</span></div>

${(() => {
  // Generate 5-Year SVG Chart with MA200 + MA50
  const prices = data.historicalPrices || [];
  if (prices.length < 100) return '<div class="para">Chart nicht verf\u00fcgbar (zu wenig Preisdaten).</div>';
  const chartData = prices.slice(-1260); // 5Y
  const closes = chartData.map((p: any) => p.close).filter((c: number) => c > 0);
  if (closes.length < 50) return '';
  const svgW = 700, svgH = 180, padL = 45, padR = 10, padT = 15, padB = 25;
  const cW = svgW - padL - padR, cH = svgH - padT - padB;
  const cMin = Math.min(...closes) * 0.97, cMax = Math.max(...closes) * 1.03;
  const cRange = cMax - cMin || 1;
  const toX = (i: number) => padL + (i / (closes.length - 1)) * cW;
  const toY = (v: number) => padT + cH - ((v - cMin) / cRange) * cH;

  // Build price polyline
  const pricePts = closes.map((c: number, i: number) => `${toX(i).toFixed(1)},${toY(c).toFixed(1)}`).join(' ');

  // MA200
  let ma200Pts = '';
  if (closes.length > 200) {
    const pts: string[] = [];
    for (let i = 199; i < closes.length; i++) {
      const ma = closes.slice(i - 199, i + 1).reduce((a: number, b: number) => a + b, 0) / 200;
      pts.push(`${toX(i).toFixed(1)},${toY(ma).toFixed(1)}`);
    }
    ma200Pts = pts.join(' ');
  }

  // MA50
  let ma50Pts = '';
  if (closes.length > 50) {
    const pts: string[] = [];
    for (let i = 49; i < closes.length; i++) {
      const ma = closes.slice(i - 49, i + 1).reduce((a: number, b: number) => a + b, 0) / 50;
      pts.push(`${toX(i).toFixed(1)},${toY(ma).toFixed(1)}`);
    }
    ma50Pts = pts.join(' ');
  }

  // X-axis dates
  const dates = chartData.map((p: any) => p.date || '');
  const firstDate = dates[0]?.substring(0, 7) || '';
  const midDate = dates[Math.floor(dates.length / 2)]?.substring(0, 7) || '';
  const lastDate = dates[dates.length - 1]?.substring(0, 7) || '';

  return `
<div class="sub">5-Jahres-Chart (Kurs + MA200 + MA50)</div>
<svg viewBox="0 0 ${svgW} ${svgH}" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;background:#0f1628;border-radius:4px;margin:4px 0;">
  <!-- Grid lines -->
  <line x1="${padL}" y1="${padT}" x2="${padL}" y2="${padT+cH}" stroke="#1e2a42" stroke-width="0.5"/>
  <line x1="${padL}" y1="${padT+cH}" x2="${padL+cW}" y2="${padT+cH}" stroke="#1e2a42" stroke-width="0.5"/>
  ${[0,0.25,0.5,0.75,1].map(frac => `<line x1="${padL}" y1="${(padT + cH * (1-frac)).toFixed(1)}" x2="${padL+cW}" y2="${(padT + cH * (1-frac)).toFixed(1)}" stroke="#1a2540" stroke-width="0.3"/>`).join('')}
  <!-- Y-axis labels -->
  <text x="${padL-3}" y="${padT+5}" fill="#5a6580" font-size="7" text-anchor="end">${cL}${Math.round(cMax)}</text>
  <text x="${padL-3}" y="${padT+cH/2+3}" fill="#5a6580" font-size="7" text-anchor="end">${cL}${Math.round((cMax+cMin)/2)}</text>
  <text x="${padL-3}" y="${padT+cH}" fill="#5a6580" font-size="7" text-anchor="end">${cL}${Math.round(cMin)}</text>
  <!-- X-axis labels -->
  <text x="${padL}" y="${svgH-5}" fill="#5a6580" font-size="7">${firstDate}</text>
  <text x="${padL+cW/2}" y="${svgH-5}" fill="#5a6580" font-size="7" text-anchor="middle">${midDate}</text>
  <text x="${padL+cW}" y="${svgH-5}" fill="#5a6580" font-size="7" text-anchor="end">${lastDate}</text>
  <!-- Price line -->
  <polyline points="${pricePts}" fill="none" stroke="#3c82dc" stroke-width="1" stroke-linejoin="round"/>
  <!-- MA200 -->
  ${ma200Pts ? `<polyline points="${ma200Pts}" fill="none" stroke="#dca028" stroke-width="1.2" stroke-linejoin="round"/>` : ''}
  <!-- MA50 -->
  ${ma50Pts ? `<polyline points="${ma50Pts}" fill="none" stroke="#dc4646" stroke-width="1" stroke-linejoin="round"/>` : ''}
  <!-- Legend -->
  <line x1="${padL+10}" y1="${svgH-15}" x2="${padL+22}" y2="${svgH-15}" stroke="#3c82dc" stroke-width="1.5"/>
  <text x="${padL+25}" y="${svgH-12}" fill="#7888a8" font-size="6.5">Kurs</text>
  <line x1="${padL+55}" y1="${svgH-15}" x2="${padL+67}" y2="${svgH-15}" stroke="#dca028" stroke-width="1.5"/>
  <text x="${padL+70}" y="${svgH-12}" fill="#7888a8" font-size="6.5">MA200</text>
  <line x1="${padL+105}" y1="${svgH-15}" x2="${padL+117}" y2="${svgH-15}" stroke="#dc4646" stroke-width="1.5"/>
  <text x="${padL+120}" y="${svgH-12}" fill="#7888a8" font-size="6.5">MA50</text>
</svg>`;
})()}

<!-- S11: MOAT & PORTER -->
<div class="sec-header"><span>11 &nbsp; MOAT & PORTER'S FIVE FORCES</span></div>
<div class="row"><span class="row-label">Moat Rating</span><span class="row-val">${data.moatRating || '—'}</span></div>
${data.moatAssessment?.moatSources?.length ? `<div class="sub">Moat-Quellen</div>${data.moatAssessment.moatSources.slice(0,5).map((s: string) => `<div class="para">· ${esc(s)}</div>`).join('')}` : ''}
${data.moatAssessment?.porterForces?.length ? `<div class="sub">Porter's Five Forces</div><table><tr><th>Force</th><th>Bewertung</th><th>Score</th></tr>
${data.moatAssessment.porterForces.map((pf: any) => `<tr><td>${esc(pf.name||'')}</td><td>${pf.rating||'—'}</td><td>${pf.score||'—'}/5</td></tr>`).join('')}</table>` : ''}
${!data.moatRating && !data.moatAssessment?.moatSources?.length && !data.moatAssessment?.porterForces?.length ? sectionNa(11, 'keine Moat-/Porter-Daten') : ''}

<!-- S12: PESTEL -->
<div class="sec-header"><span>12 &nbsp; PESTEL-ANALYSE</span></div>
${data.pestelAnalysis ? `
<div class="row"><span class="row-label">Gesamt-Exposure</span><span class="row-val">${data.pestelAnalysis.overallExposure||'—'}</span></div>
<div class="row"><span class="row-label">Geopolitischer Score</span><span class="row-val">${data.pestelAnalysis.geopoliticalScore||'—'} / 10</span></div>
<div class="para">${esc(data.pestelAnalysis.macroSummary||'')}</div>
${data.pestelAnalysis.factors?.length ? `<div class="sub">PESTEL-Faktoren</div>
${data.pestelAnalysis.factors.slice(0,6).map((cat: any) => {
  if (!cat?.category) return '';
  const label = (cat.categoryDE || cat.category || '').replace(/[^\x20-\x7E\u00C0-\u024F\u00DF]/g, '').trim();
  return `<div style="margin:3px 0"><strong style="color:#6490be">[${label.charAt(0)}] ${label}</strong></div>
${(cat.factors||[]).slice(0,3).map((ff: any) => `<div class="para">${esc(ff.name||'')}: ${esc(ff.description||ff.stockCorrelationNote||'')} [Impact: ${ff.impact}, Severity: ${ff.severity}]</div>`).join('')}`;
}).join('')}` : ''}` : sectionNa(12, 'keine PESTEL-Analyse')}

<!-- S13: MAKRO-KORRELATIONEN -->
<div class="sec-header"><span>13 &nbsp; MAKRO-KORRELATIONEN</span></div>
${data.macroCorrelations ? `
<div class="row"><span class="row-label">Makro-Sensitivität</span><span class="row-val">${data.macroCorrelations.overallMacroSensitivity||'—'}</span></div>
<div class="para">${esc(data.macroCorrelations.keyInsight||'')}</div>
${data.macroCorrelations.correlations?.length ? `<table><tr><th>Indikator</th><th>Korrelation</th><th>Stärke</th></tr>
${data.macroCorrelations.correlations.slice(0,8).map((c: any) => `<tr><td>${esc(c.indicator||c.name||'')}</td><td>${c.correlation||c.direction||''}</td><td>${c.strength||''}</td></tr>`).join('')}</table>` : ''}` : sectionNa(13, 'keine Makro-Korrelationen')}

<!-- S14: REVERSE DCF -->
<div class="sec-header"><span>14 &nbsp; REVERSE DCF</span></div>
${rdcf && rdcf.rating !== 'n/a' ? `
<div class="row"><span class="row-label">Implied Growth Rate g*</span><span class="row-val">${f(rdcf.impliedGrowth,2)}%${pdfWaccSuffix(rawData)}</span></div>
<div class="row"><span class="row-label">Bewertung</span><span class="row-val">${esc(rdcf.rating)} (Ref: ${f(rdcf.referenceGrowth,1)}%)</span></div>
<div class="para" style="font-size:7px;color:#7a8296">Gleiche Formel wie die App (shared/valuation-signal.ts, WACC aus buildDefaultDCFParams).</div>
` : `<div class="row"><span class="row-label">Implied Growth Rate g*</span><span class="row-val">n/a${isEtfOrFund(rawData) ? ' (ETF/Fonds — Reverse DCF nicht anwendbar)' : ''}</span></div>`}

<!-- S15: DOWNSIDE-KATALYSATOREN (Anti-Bias) -->
<div class="sec-header"><span>15 &nbsp; DOWNSIDE-KATALYSATOREN (Anti-Bias)</span></div>
<div class="para">Anti-Bias-Protokoll: Kein selektiver Upside ohne symmetrischen Downside. Katalysatoren-Details (Upside) siehe Sektion 2.</div>
${data.risks?.length ? `<table>
<tr><th>ID</th><th>Risiko</th><th>EW%</th><th>Impact%</th><th>Exp. Damage</th></tr>
${data.risks.map((r: any, i: number) => `<tr><td>D${i+1}</td><td>${esc(r.name)}</td><td>${r.ew||r.probability}%</td><td>-${r.impact}%</td><td class="neg">${f(r.expectedDamage,2)}%</td></tr>`).join('')}
</table>` : sectionNa(15, 'keine Downside-Katalysatoren in der Analyse')}

<!-- S16: MONTE CARLO -->
<div class="sec-header"><span>16 &nbsp; MONTE CARLO SIMULATION (GBM)</span></div>
${data.monteCarloResults?.mean ? `<table>
<tr><td class="row-label">Mean</td><td class="row-val">${cL}${f(data.monteCarloResults.mean,2)}</td><td class="row-label">Median</td><td class="row-val">${cL}${f(data.monteCarloResults.median,2)}</td></tr>
<tr><td class="row-label">P10 (Bearish)</td><td class="row-val">${cL}${f(data.monteCarloResults.p10,2)}</td><td class="row-label">P90 (Bullish)</td><td class="row-val">${cL}${f(data.monteCarloResults.p90,2)}</td></tr>
<tr><td class="row-label">P(Verlust)</td><td class="row-val">${f(data.monteCarloResults.probLoss)}%</td><td class="row-label">P(≥20% Verlust)</td><td class="row-val">${f(data.monteCarloResults.probLoss20)}%</td></tr>
</table>` : '<div class="para">Monte Carlo Ergebnisse nicht verfügbar.</div>'}

<!-- S17: ZUSAMMENFASSUNG & FAZIT -->
<div class="sec-header"><span>17 &nbsp; ZUSAMMENFASSUNG & FAZIT</span></div>
<table>
<tr><td class="row-label">Kurs</td><td class="row-val">${cL}${data.currentPrice?.toFixed(2)||'—'}</td><td class="row-label">P/E</td><td class="row-val">${f(data.peRatio)}</td></tr>
<tr><td class="row-label">PEG</td><td class="row-val">${f(data.pegRatio,2)}</td><td class="row-label">EV/EBITDA</td><td class="row-val">${f(data.evEbitda)}</td></tr>
<tr><td class="row-label">FCF Margin</td><td class="row-val">${f(data.fcfMargin)}%</td><td class="row-label">Moat</td><td class="row-val">${data.moatRating||'—'}</td></tr>
<tr><td class="row-label">Kaufsignal</td><td class="row-val">${fazit.allBuy ? 'JA ✓' : 'NEIN ✗'}</td><td class="row-label">Kat. Upside</td><td class="row-val">+${f(fazit.totalGB,2)}%</td></tr>
</table>

${conflictMatrixHtmlForAnalysis(rawData)}
<!-- FAZIT BOX -->
<div class="verdict-box">
  <div class="verdict-text">FAZIT: ${fazit.verdict}</div>
  <div class="verdict-sub">${esc(data.companyName)} (${data.ticker}) — ${fazit.pos.length} positive, ${fazit.neg.length} negative, ${fazit.neut.length} neutrale Faktoren</div>
</div>

<div class="row"><span class="row-label">Signal-Score</span><span class="row-val">${fazit.pos.length} positiv / ${fazit.neg.length} negativ / ${fazit.neut.length} neutral = ${fazit.verdict}</span></div>

${narrative.recommendation ? `
<div style="background:#111b2e;border:1px solid #243050;border-radius:6px;padding:8px 10px;margin:6px 0;">
  <div style="font-size:9px;font-weight:700;color:#6495cc;margin-bottom:4px;">Handlungsempfehlung</div>
  <div style="font-size:8.5px;color:#c0c5d5;line-height:1.5;">${esc(narrative.recommendation)}</div>
</div>` : ''}

${fazit.pos.length ? `<div class="sub">Positive Faktoren (${fazit.pos.length})</div><ul class="factor-list">${fazit.pos.map(p => `<li class="pos">+ ${esc(p)}</li>`).join('')}</ul>` : ''}
${fazit.neg.length ? `<div class="sub">Negative Faktoren (${fazit.neg.length})</div><ul class="factor-list">${fazit.neg.map(n => `<li class="neg">− ${esc(n)}</li>`).join('')}</ul>` : ''}
${fazit.neut.length ? `<div class="sub">Neutral (${fazit.neut.length})</div><ul class="factor-list">${fazit.neut.map(n => `<li class="neut">● ${esc(n)}</li>`).join('')}</ul>` : ''}

${sectionImagesHtml(sectionImages)}
<!-- FOOTER -->
<div class="footer">
  <div>Stock Analyst Pro — Erstellt mit Perplexity Computer</div>
  <div>Quellen: Perplexity Finance API, Damodaran (NYU Stern), SEC EDGAR, Google News (EN/DE)</div>
  <div style="float:right">Generiert: ${new Date().toLocaleString('de-DE')}</div>
</div>

</body></html>`;
}

// ===== Chromium lookup =====
// Order: PDF_CHROMIUM_PATH → @sparticuz/chromium (bundled, Chromium 147 = playwright-core 1.59)
// → Playwright default (PLAYWRIGHT_BROWSERS_PATH, as the Dockerfile installs it).
const BASE_ARGS = ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'];
export async function resolvePdfChromium(): Promise<{ executablePath?: string; args: string[]; source: string }> {
  if (process.env.PDF_CHROMIUM_PATH) return { executablePath: process.env.PDF_CHROMIUM_PATH, args: BASE_ARGS, source: 'PDF_CHROMIUM_PATH' };
  try {
    const sparticuz: any = (await import('@sparticuz/chromium')).default;
    const executablePath = await sparticuz.executablePath();
    if (executablePath) return { executablePath, args: Array.from(new Set([...(sparticuz.args || []), ...BASE_ARGS])), source: '@sparticuz/chromium' };
  } catch (err: any) {
    console.log(`[PDF] @sparticuz/chromium unavailable: ${err?.message?.substring(0, 100)}`);
  }
  return { executablePath: undefined, args: BASE_ARGS, source: 'playwright-default' };
}

// ===== Render HTML to PDF with Playwright =====
export async function renderHTMLtoPDF(html: string): Promise<Buffer> {
  const { executablePath, args, source } = await resolvePdfChromium();
  const t0 = Date.now();
  const browser = await chromium.launch({ executablePath, headless: true, args });
  console.log(`[PDF] Chromium (${source}) started in ${Date.now() - t0}ms`);

  try {
    const page = await browser.newPage();
    await page.setContent(html, { waitUntil: 'networkidle' });
    const pdf = await page.pdf({
      format: 'A4',
      margin: { top: '10mm', bottom: '10mm', left: '8mm', right: '8mm' },
      printBackground: true,
    });
    return Buffer.from(pdf);
  } finally {
    await browser.close();
  }
}
