/**
 * KI-Podcast: Sektion 10 vor dem Abwärtsanker, Sektion 17 mit China/Geopolitik,
 * Sektion 3 mit These und Umsatzregionen. Fehlende Werte bleiben ungesprochen.
 *
 *   env -u FMP_API_KEY -u FRED_API_KEY -u RENDER_API_KEY -u OPENROUTER_API_KEY -u XAI_API_KEY npx tsx --tsconfig script/tsconfig.jsx.json script/test-ki-podcast-s10-s17.ts
 */
import assert from "node:assert/strict";
import { buildPodcastFacts, hashPodcastFacts, podcastCardValuation } from "../shared/podcast-facts";
import { cardMoneyLabel, cardPercentLabel, cardPercentLine, parsePodcastCard, riskAdjustedTarget } from "../shared/risk-adjusted-target";
import { readFileSync } from "node:fs";
import { speakPercent, speakPercentShown, speakPriceShown, speakPriceUsd } from "../shared/podcast-speak";
import { invertedDcf } from "../shared/valuation-signal";
import {
  applyTitleMap,
  buildSpeechSheet,
  chaptersFromDrafts,
  fallbackParagraph,
  judgeHoldoutName,
  seedDrafts,
  verifyChapter,
} from "../shared/podcast-fluent";
import { assemblePodcastChapters, chaptersForSource } from "../shared/podcast-script";
import type { FullAiPack } from "../server/stock-podcast-full-ai";

const NOON = new Date("2026-11-26T12:00:00.000Z");
const COLLISION = "Mellanox InfiniBand Adoption Hyperscaler-Stagnation";

function pack(analysis: Record<string, unknown>): FullAiPack {
  return {
    ticker: "NVDA",
    day: "2026-11-26",
    generatedAt: "2026-11-26T12:00:00.000Z",
    analysis,
    pestelLlm: null,
    management: null,
    managementInterpret: null,
    earningsBrief: null,
    regulatory: null,
    thesisStrength: null,
    policyContext: null,
    timedOut: [],
    sections: {
      analyze: true, pestelLlm: false, policyContext: false, management: false,
      managementInterpret: false, earningsBrief: false, regulatory: false, thesisStrength: false,
    },
  } as FullAiPack;
}

const thesis = "NVIDIA bleibt der Spezialist für Rechenbeschleuniger und die Nachfrage trägt die Geschichte der Firma.";
const logic = "Die Katalysatoren tragen die Nachfrage und die These bleibt die Geschichte der Firma im Markt.";

function nvdaAnalysis(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    ticker: "NVDA",
    companyName: "NVIDIA",
    currency: "USD",
    currentPrice: 149.3,
    dataTimestamp: "2026-11-26T10:00:00.000Z",
    analystPT: { median: 235 },
    fcfTTM: 1_000_000_000,
    fcfHaircut: 0,
    totalDebt: 0,
    cashEquivalents: 0,
    sharesOutstanding: 2_000_000_000,
    sectorProfile: {
      waccScenarios: { kons: 10, avg: 9, opt: 8 },
      growthAssumptions: { g1: 12, g2: 8, terminal: 2.5 },
    },
    risks: [
      { name: "Exportregeln", category: "Binary", ew: 40, impact: 30, expectedDamage: 12 },
      { name: COLLISION, category: "Gradual", ew: 25, impact: 40, expectedDamage: 10 },
    ],
    catalysts: [
      { name: COLLISION, pos: 48, nettoUpside: 14, generic: false },
      {
        name: "Blackwell-Ausbau",
        pos: 55,
        nettoUpside: 8,
        generic: false,
        deepDive: { risiken: "Geopolitik und China-Exposure bleiben der Gegenwind für die Lieferkette." },
      },
    ],
    catalystsSource: "llm",
    llmMode: true,
    geoSegments: [
      { name: "USA", percentage: 69.3, source: "fmp" },
      { name: "Taiwan", percentage: 19.6, source: "fmp" },
      { name: "China", percentage: 9.1, source: "fmp" },
    ],
    growthThesis: thesis,
    catalystReasoning: { whyInteresting: logic, keyDrivers: [], timingRationale: "" },
    macroCorrelations: {
      overallMacroSensitivity: "Mittel",
      keyInsight: "China bleibt ein Absatzmarkt.",
      correlations: [{
        name: "Hang Seng / CSI 300",
        category: "Index",
        correlation: "Positiv",
        strength: "Moderat",
        mechanism: "China-Exposure über Absatzmärkte oder Lieferketten.",
      }],
    },
    _podcastInternals: { fxRateToUsd: 1, reportedCurrency: "USD" },
    ...extra,
  };
}

function sheetOf(analysis: Record<string, unknown>, language: "de" | "en") {
  const facts = buildPodcastFacts(pack(analysis), NOON, podcastCardValuation(analysis));
  return { facts, sheet: buildSpeechSheet(facts, language) };
}

function spoken(id: string, analysis: Record<string, unknown>, language: "de" | "en"): string {
  const { sheet } = sheetOf(analysis, language);
  return fallbackParagraph(id, sheet);
}

function main(): void {
  assert.ok(chaptersForSource("ki").some(chapter => chapter.id === "these"));

  const expectedInv = invertedDcf({
    fcfBase: 1_000_000_000,
    gBase: Math.max(12, 1),
    wacc: 10,
    terminalG: 2.5,
    sharesOutstanding: 2_000_000_000,
    netDebt: 0,
    sigmaGbDown: -22 / 100,
    mode: "growth",
    haircut: 0,
  });
  const gap = (expectedInv.perShare / 235 - 1) * 100;
  assert.ok(Math.abs(gap) > 50, `Fixture-Divergenz ${gap}`);
  assert.ok(expectedInv.perShare > 0);

  const { facts, sheet } = sheetOf(nvdaAnalysis(), "de");
  const valuation = facts.measures?.valuation ?? null;
  assert.ok(valuation, "Faktenblatt ohne Risk-Adjusted Target");
  assert.equal(valuation.analystPt, 235);
  assert.equal(valuation.totalDamagePct, 22);
  assert.equal(valuation.target, 235 * (1 - 22 / 100));
  assert.equal(valuation.invertedPerShare, null);
  assert.equal(valuation.gapNegative, false);
  assert.equal(valuation.upsideVsPricePct >= 0, true);
  assert.equal(valuation.target, riskAdjustedTarget(235, 22, 149.3).target);

  const inversion = fallbackParagraph("inversion", sheet);
  const upsideSpoken = sheet.facts.find(fact => fact.id === "ra_upside")?.spoken ?? "";
  const shown = speakPriceShown(valuation.target) ?? "";
  assert.ok(upsideSpoken && shown);
  assert.equal(sheet.facts.some(fact => fact.id === "inv_dcf" || fact.id === "inv_gap"), false);
  assert.equal(sheet.facts.find(fact => fact.id === "ra_target")?.spoken, shown);
  assert.notEqual(shown, speakPriceUsd(valuation.target, 3));
  assert.match(shown, /Komma drei null/);
  assert.ok(inversion.includes(upsideSpoken), inversion);
  assert.match(inversion, /wahrscheinlichste Wert/);
  assert.match(inversion, /über dem aktuellen Kurs/);
  assert.equal(/unterbewertet|faire Wert|Abwärtsanker|invertierte[rn]? DCF/.test(inversion), false, inversion);
  assert.equal(/starkes Wachstum/.test(inversion), false, inversion);
  assert.equal(inversion.includes(COLLISION), false, inversion);
  assert.match(inversion, /Exportregeln/);
  const ew = speakPercent(40);
  const impact = speakPercent(30);
  const harm = speakPercent(12);
  assert.ok(ew && impact && harm && inversion.includes(ew) && inversion.includes(impact) && inversion.includes(harm), inversion);
  const verdict = verifyChapter("inversion", inversion, sheet);
  assert.equal(verdict.ok, true, verdict.notes.join("|"));

  const anchorToken = "Der Anker [[inv_dcf]] kommt vor dem Zielkurs [[ra_target]] im neuen Jahr. Die Aktie bleibt der Maßstab für den Markt.";
  const anchorDrafts = seedDrafts(sheet, "ki", {
    chapters: [{ id: "inversion", paragraph: anchorToken, entities: [], none: true }],
  }, new Map([["inversion", []]]), new Set(), new Set(["inversion"]));
  const anchorSpoken = chaptersFromDrafts(sheet, "ki", anchorDrafts).chapters.find(chapter => chapter.id === "inversion")?.spoken ?? "";
  assert.equal(/Abwärtsanker|invertierte[rn]? DCF|\[\[/.test(anchorSpoken), false, anchorSpoken);
  const anchorWords = verifyChapter(
    "inversion",
    "Der Abwärtsanker liegt bei einhundert Dollar und der invertierte DCF bleibt der Maßstab im neuen Jahr. Die Aktie stützt die Bewertung.",
    sheet,
  );
  assert.equal(anchorWords.ok, false);
  assert.ok(anchorWords.reasons.includes("forbidden_valuation"), anchorWords.notes.join("|"));

  const s17 = fallbackParagraph("s17", sheet);
  assert.match(s17, /Blackwell-Ausbau/);
  assert.equal(s17.split(COLLISION).length - 1, 1, s17);
  assert.match(s17, /ist Katalysator mit einem Netto-Upside/);
  assert.match(s17, /zugleich Top-Risiko/);
  assert.ok(s17.includes(speakPercent(14) ?? "fehlt"), s17);
  assert.ok(s17.includes(speakPercent(10) ?? "fehlt"), s17);
  assert.ok(s17.includes(speakPercent(55) ?? "fehlt"), s17);
  assert.ok(s17.includes(speakPercent(8) ?? "fehlt"), s17);
  assert.match(s17, /China-Exposure/);
  assert.equal(s17.indexOf(COLLISION) < s17.indexOf("Blackwell-Ausbau"), true, s17);
  const china = sheet.facts.find(fact => fact.id === "china_geo");
  assert.ok(china);
  assert.match(china.source, /catalysts\.deepDive|macroCorrelations/);
  assert.equal(verifyChapter("s17", s17, sheet).ok, true);

  const these = fallbackParagraph("these", sheet);
  assert.ok(these.indexOf("Spezialist") >= 0, these);
  assert.ok(these.indexOf("Spezialist") < these.indexOf("Katalysatoren tragen"), these);
  assert.ok(these.indexOf("Katalysatoren tragen") < these.indexOf("Umsatzregionen"), these);
  assert.ok(these.includes(speakPercent(69.3) ?? ""), these);
  assert.ok(these.includes(speakPercent(19.6) ?? ""), these);
  assert.ok(these.includes(speakPercent(9.1) ?? ""), these);
  assert.ok(these.includes(speakPercent(28.7) ?? ""), these);
  assert.match(these, /Quelle Umsatzregionen/);
  assert.match(these, /Asien/);
  assert.equal(verifyChapter("these", these, sheet).ok, true);

  const enInv = spoken("inversion", nvdaAnalysis(), "en");
  const enSheet = sheetOf(nvdaAnalysis(), "en").sheet;
  const enUpside = enSheet.facts.find(fact => fact.id === "ra_upside")?.spoken ?? "";
  assert.ok(enInv.includes(enUpside), enInv);
  assert.match(enInv, /most likely value/);
  assert.match(enInv, /above the current price/);
  assert.equal(/undervalued|fair value|downside anchor|inverted DCF/.test(enInv), false, enInv);
  assert.equal(verifyChapter("inversion", enInv, enSheet).ok, true, verifyChapter("inversion", enInv, enSheet).notes.join("|"));
  const enS17 = spoken("s17", nvdaAnalysis(), "en");
  assert.match(enS17, /China exposure/i);
  assert.match(enS17, /is a catalyst with net upside/);
  assert.equal(enS17.split(COLLISION).length - 1, 1, enS17);
  assert.match(enS17, /at the same time a top risk/);
  const enThese = spoken("these", nvdaAnalysis(), "en");
  assert.match(enThese, /percent/);
  assert.match(enThese, /United States|USA/);
  assert.match(enThese, /Taiwan/);
  assert.match(enThese, /China/);
  assert.match(enThese, /Asia/);
  assert.equal(/\b(der|die|das|Prozent|Spezialist)\b/.test(enThese), false, enThese);
  const enThesis = sheetOf(nvdaAnalysis({
    growthThesisEn: "NVIDIA remains the specialist for accelerators and demand carries the story of the firm.",
  }), "en").sheet;
  const enTheseTranslated = fallbackParagraph("these", enThesis);
  assert.match(enTheseTranslated, /remains the specialist/);
  assert.equal(/Spezialist/.test(enTheseTranslated), false, enTheseTranslated);
  applyTitleMap(enSheet, [{ raw: thesis, text: "NVIDIA remains the specialist for accelerators and demand carries the verified story" }]);
  assert.match(enSheet.codeLines.filter(line => line.chapterId === "these").map(line => line.spoken).join(" "), /remains the specialist/);

  assert.equal(sheet.facts.find(fact => fact.id === "ra_target")?.spoken, speakPriceShown(valuation.target));

  const incomplete = spoken("these", nvdaAnalysis({
    geoSegments: [
      { name: "USA", percentage: 69.3, source: "fmp" },
      { name: "Taiwan", source: "fmp" },
      { name: "China", percentage: 9.1, source: "fmp" },
    ],
  }), "de");
  assert.equal(/Umsatzregionen|Asien|neunundsechzig/.test(incomplete), false, incomplete);
  assert.equal(/\bn\/a\b/.test(incomplete), false, incomplete);

  const unknown = spoken("these", nvdaAnalysis({
    geoSegments: [
      { name: "USA", percentage: 60, source: "fmp" },
      { name: "Atlantis", percentage: 40, source: "fmp" },
    ],
  }), "de");
  assert.match(unknown, /USA/);
  assert.match(unknown, /Atlantis/);
  assert.equal(/Asien/.test(unknown), false, unknown);

  const bare = spoken("inversion", {
    ticker: "NVDA",
    companyName: "NVIDIA",
    currency: "USD",
    currentPrice: 100,
    _podcastInternals: { fxRateToUsd: 1, reportedCurrency: "USD" },
  }, "de");
  assert.equal(/risikoadjustiert|invertierte|China-Exposure|n\/a/i.test(bare), false, bare);
  const bareS17 = spoken("s17", {
    ticker: "NVDA",
    companyName: "NVIDIA",
    currency: "USD",
    currentPrice: 100,
    _podcastInternals: { fxRateToUsd: 1, reportedCurrency: "USD" },
  }, "de");
  assert.equal(/China-Exposure|Geopolitik|n\/a/i.test(bareS17), false, bareS17);

  const earned = verifyChapter(
    "earnings",
    "Zuletzt gemeldet wurde das Quartal und der Zielkurs [[ra_target]] wiederholt die Inversion der Firma im neuen Jahr.",
    sheet,
  );
  assert.equal(earned.ok, false, earned.notes.join("|"));

  const copied = "Die Gesamtsicht aus dem risikoadjustierten Zielkurs trägt die Bewertung der Firma im Jahr.";
  const assembled = chaptersFromDrafts(sheet, "ki", [
    { id: "inversion", attempts: 1, reasons: [], notes: [], spoken: `${inversion} ${copied}` },
    { id: "earnings", attempts: 1, reasons: [], notes: [], spoken: `${copied} Zuletzt gemeldet wurde das Quartal drei im Geschäftsjahr und der Termin bleibt der nächste Call der Firma.` },
  ]).chapters;
  const inversionChapter = assembled.find(chapter => chapter.id === "inversion")?.spoken ?? "";
  const earningsChapter = assembled.find(chapter => chapter.id === "earnings")?.spoken ?? "";
  assert.ok(inversionChapter.includes(copied), inversionChapter);
  assert.equal(earningsChapter.includes(copied), false, earningsChapter);
  assert.match(earningsChapter, /gemeldet/);

  const kiThese = chaptersFromDrafts(sheet, "ki", []).chapters.find(chapter => chapter.id === "these");
  assert.ok(kiThese);
  assert.match(kiThese.spoken, /Umsatzregionen/);
  assert.match(kiThese.spoken, /Spezialist/);

  const above = spoken("inversion", nvdaAnalysis({
    currentPrice: 10,
    analystPT: { median: 20 },
    sharesOutstanding: 1_000_000,
  }), "de");
  assert.equal(/Abwärts|faire Wert|starkes Wachstum/.test(above), false, above);
  const gapPerShare = invertedDcf({
    fcfBase: 1_000_000_000,
    gBase: Math.max(12, 1),
    wacc: 10,
    terminalG: 2.5,
    sharesOutstanding: 2_000_000_000,
    netDebt: 0,
    sigmaGbDown: -22 / 100,
    mode: "growth",
    haircut: 0,
  }).perShare;
  const gapSpoken = spoken("inversion", nvdaAnalysis({
    currentPrice: gapPerShare / 2,
    analystPT: { median: gapPerShare * 2 },
  }), "de");
  assert.equal(/Abwärts|starkes Wachstum/.test(gapSpoken), false, gapSpoken);

  const taiwan = spoken("s17", nvdaAnalysis({
    catalysts: [
      { name: "Blackwell-Ausbau", pos: 55, nettoUpside: 8, generic: false, deepDive: { risiken: "Die Taiwan-Fertigung bleibt der Gegenwind für die Lieferkette." } },
    ],
    macroCorrelations: undefined,
    risks: [{ name: "Exportregeln", category: "Binary", ew: 40, impact: 30, expectedDamage: 22 }],
  }), "de");
  assert.match(taiwan, /Taiwan-Risiko/);
  assert.equal(/China/.test(taiwan), false, taiwan);

  const euroAnalysis = {
    ...nvdaAnalysis(),
    ticker: "BMW.DE",
    currency: "EUR",
    currentPrice: 50,
    analystPT: { median: 100 },
    _podcastInternals: { fxRateToUsd: 2, reportedCurrency: "EUR" },
  };
  const euroFacts = buildPodcastFacts(pack(euroAnalysis), NOON, podcastCardValuation(euroAnalysis));
  assert.equal(euroFacts.measures?.valuation?.analystPt, 100);
  assert.equal(euroFacts.measures?.valuation?.currency, "EUR");
  const euroSpoken = fallbackParagraph("inversion", buildSpeechSheet(euroFacts, "de"));
  assert.match(euroSpoken, /Euro/);
  assert.equal(/Dollar/.test(euroSpoken), false, euroSpoken);

  const tickers = [
    { id: "NVDA", analysis: nvdaAnalysis() },
    { id: "AAPL", analysis: nvdaAnalysis({ ticker: "AAPL", geoSegments: [] }) },
    { id: "MSFT", analysis: nvdaAnalysis({ ticker: "MSFT", analystPT: undefined, risks: [{ name: "Preis" }], sectorProfile: undefined }) },
    { id: "SAP", analysis: { ...nvdaAnalysis(), ticker: "SAP", currency: "USD", _podcastInternals: { fxRateToUsd: 1.25, reportedCurrency: "EUR" } } },
    { id: "TSM", analysis: nvdaAnalysis({ ticker: "TSM", geoSegments: [{ name: "Taiwan", percentage: 100, source: "fmp" }] }) },
  ];
  assert.equal(tickers.length, 5);
  for (const row of tickers) {
    const built = sheetOf(row.analysis, "de");
    assert.equal(verifyChapter("inversion", fallbackParagraph("inversion", built.sheet) || "Die Gegenseite begrenzt die Chance der Firma im neuen Jahr und der Markt bleibt offen.", built.sheet).ok || !built.facts.measures?.valuation, true, row.id);
    if (row.id === "AAPL") assert.equal(built.facts.measures?.regions?.length ?? 0, 0);
    if (row.id === "MSFT") assert.equal(built.facts.measures?.valuation, null);
  }

  const kiOrder = chaptersForSource("ki").map(chapter => chapter.id);
  assert.ok(kiOrder.indexOf("s17") < kiOrder.indexOf("inversion"), kiOrder.join(","));

  const hold = { company: "NVIDIA", peers: [] as string[], segments: [] as string[], regions: [] as string[] };
  const holdText = "Der Kurs bleibt der Maßstab für die Firma und der Markt trägt die Bewertung im neuen Jahr. Die Aktie stützt die Nachfrage.";
  for (const id of ["s17", "inversion", "these"]) {
    const judged = judgeHoldoutName({ pack: hold, language: "de", chapterId: id, text: holdText, column: "none" });
    assert.equal(judged.reasons.includes("order"), false, `${id} ${judged.notes.join("|")}`);
  }

  const damage = (1 - 146.79 / 230) * 100;
  const screenPrice = 151.52;
  const screen = nvdaAnalysis({
    currentPrice: screenPrice,
    analystPT: { median: 230 },
    dcfConservative: 32.5,
    dcfFairValue: 35.91,
    waccPct: 9,
    impliedGStar: 4,
    risks: [{ name: "Exportregeln", category: "Binary", ew: 40, impact: 30, expectedDamage: damage }],
    catalysts: [{ name: "Blackwell-Ausbau", pos: 55, nettoUpside: 8, generic: false }],
  });
  const screenSheet = sheetOf(screen, "de");
  const screenVal = screenSheet.facts.measures?.valuation;
  assert.ok(screenVal);
  assert.equal(screenSheet.facts.measures?.fair, 35.91);
  assert.notEqual(Math.round((screenVal.invertedPerShare ?? 0) * 100) / 100, 35.91);
  assert.equal(Math.round(screenVal.target * 100) / 100, 146.79);
  assert.equal(Math.round(screenVal.analystPt * 100) / 100, 230);
  assert.equal(Math.round(screenVal.upsideVsPricePct * 10) / 10, -3.1);
  assert.equal(Math.round(screenVal.analystVsPricePct * 10) / 10, 51.8);
  assert.equal(screenSheet.sheet.facts.some(fact => fact.id === "dcf_fair" || fact.id === "wacc" || fact.id === "g_star"), false);
  const screenSpoken = fallbackParagraph("inversion", screenSheet.sheet) + fallbackParagraph("dcf", screenSheet.sheet);
  const legacySpoken = assemblePodcastChapters("pdf", screenSheet.facts, null).map(chapter => chapter.spoken).join(" ");
  assert.ok(screenSpoken.includes(speakPriceShown(146.79) ?? ""), screenSpoken);
  assert.ok(screenSpoken.includes(speakPriceShown(230) ?? ""), screenSpoken);
  assert.equal(/Abwärtsanker|invertierte[rn]? DCF|downside anchor|inverted DCF/.test(screenSpoken), false, screenSpoken);
  assert.equal(/faire Wert|Kapitalkosten|implizite Wachstum/.test(screenSpoken + legacySpoken), false, screenSpoken + legacySpoken);
  const screenVerdict = verifyChapter("inversion", fallbackParagraph("inversion", screenSheet.sheet), screenSheet.sheet);
  assert.equal(screenVerdict.ok, true, screenVerdict.notes.join("|"));

  const fairWords = screenSheet.facts.values.dcf_fair ?? "";
  const waccWords = screenSheet.facts.values.wacc ?? "";
  const growthWords = screenSheet.facts.values.g_star ?? "";
  assert.ok(fairWords && waccWords && growthWords);
  const fakeDe = `Die Gegenseite nennt ${fairWords} und ${waccWords} sowie ${growthWords} und bleibt der Maßstab für die Firma im neuen Jahr.`;
  const fakeVerdict = verifyChapter("inversion", fakeDe, screenSheet.sheet);
  assert.equal(fakeVerdict.ok, false, fakeVerdict.notes.join("|"));
  assert.ok(fakeVerdict.reasons.includes("forbidden_valuation"), fakeVerdict.notes.join("|"));
  const tokenDe = "Der alte Wert liegt bei [[dcf_fair]] und die Kosten bei [[wacc]] und das Wachstum bei [[g_star]] und bleibt der Maßstab für die Firma im neuen Jahr.";
  const tokenVerdict = verifyChapter("inversion", tokenDe, screenSheet.sheet);
  assert.equal(tokenVerdict.ok, false);
  assert.ok(tokenVerdict.reasons.includes("placeholder"), tokenVerdict.notes.join("|"));
  assert.ok(tokenVerdict.reasons.includes("forbidden_valuation"), tokenVerdict.notes.join("|"));
  const enScreen = sheetOf(screen, "en");
  const enFake = `The verified view names ${enScreen.sheet.forbiddenValuation?.join(" and ")} and stays the measure for the firm this year.`;
  const enVerdict = verifyChapter("inversion", enFake, enScreen.sheet);
  assert.equal(enVerdict.ok, false, enVerdict.notes.join("|"));
  assert.ok(enVerdict.reasons.includes("forbidden_valuation"), enVerdict.notes.join("|"));
  const seeded = seedDrafts(screenSheet.sheet, "ki", {
    chapters: [{ id: "s17", paragraph: fakeDe, entities: [], none: true }],
  }, new Map([["s17", []]]), new Set(), new Set(["s17"]));
  const seededRow = seeded.find(row => row.id === "s17");
  assert.ok(seededRow);
  assert.ok(seededRow.reasons.includes("forbidden_valuation"), seededRow.notes.join("|"));

  const cleared = nvdaAnalysis({ dcfFairValue: null, dcfConservative: null, waccPct: null, impliedGStar: null });
  const clearedSheet = sheetOf(cleared, "de");
  assert.equal(clearedSheet.facts.measures?.fair, null);
  assert.equal(clearedSheet.facts.values.dcf_fair, null);
  assert.equal(clearedSheet.sheet.facts.some(fact => fact.id === "dcf_fair"), false);
  const clearedSpoken = `${fallbackParagraph("inversion", clearedSheet.sheet)} ${fallbackParagraph("dcf", clearedSheet.sheet)} ${assemblePodcastChapters("pdf", clearedSheet.facts, null).map(chapter => chapter.spoken).join(" ")}`;
  assert.equal(/faire Wert/.test(clearedSpoken), false, clearedSpoken);
  assert.equal(/\[\[|\{\{|…/.test(clearedSpoken), false, clearedSpoken);

  const sameDamage = sheetOf(nvdaAnalysis({
    waccPct: 9,
    impliedGStar: 4,
    risks: [{ name: "Exportregeln", category: "Binary", ew: 30, impact: 30, expectedDamage: 9 }],
  }), "de");
  const sameSpoken = fallbackParagraph("inversion", sameDamage.sheet);
  assert.match(sameSpoken, /neun Prozent/);
  const sameVerdict = verifyChapter("inversion", sameSpoken, sameDamage.sheet);
  assert.equal(sameVerdict.ok, true, sameVerdict.notes.join("|"));
  const sameEn = sheetOf(nvdaAnalysis({
    waccPct: 9,
    impliedGStar: 4,
    risks: [{ name: "Exportregeln", category: "Binary", ew: 30, impact: 30, expectedDamage: 9 }],
  }), "en");
  const sameEnSpoken = fallbackParagraph("inversion", sameEn.sheet);
  assert.match(sameEnSpoken, /nine percent/);
  assert.equal(verifyChapter("inversion", sameEnSpoken, sameEn.sheet).ok, true);

  const growthNine = sheetOf(nvdaAnalysis({
    financialStatements: { incomeStatement: { revenueGrowth: 9 } },
    _podcastInternals: { revenueY1: 1, fiscalYear: "2026", fxRateToUsd: 1, reportedCurrency: "USD" },
    waccPct: 9,
    impliedGStar: 4,
  }), "de");
  const growthNineSpoken = fallbackParagraph("umsatz", growthNine.sheet);
  assert.match(growthNineSpoken, /neun Prozent/);
  assert.equal(verifyChapter("umsatz", growthNineSpoken, growthNine.sheet).ok, true, growthNineSpoken);
  const growthFour = sheetOf(nvdaAnalysis({
    financialStatements: { incomeStatement: { revenueGrowth: 12.4 } },
    _podcastInternals: { revenueY1: 1, fiscalYear: "2026", fxRateToUsd: 1, reportedCurrency: "USD" },
    impliedGStar: 4,
  }), "de");
  const growthFourSpoken = fallbackParagraph("umsatz", growthFour.sheet);
  assert.match(growthFourSpoken, /Komma vier Prozent/);
  assert.equal(verifyChapter("umsatz", growthFourSpoken, growthFour.sheet).ok, true, growthFourSpoken);

  const targetSheet = sheetOf(nvdaAnalysis({
    currentPrice: 100,
    analystPT: { median: 150 },
    dcfFairValue: 35,
    dcfConservative: 32.5,
    risks: [{ name: "Exportregeln", category: "Binary", ew: 20, impact: 50, expectedDamage: 10 }],
  }), "de");
  const targetSpoken = fallbackParagraph("inversion", targetSheet.sheet);
  const hundredThirtyFive = speakPriceShown(135) ?? "";
  assert.ok(targetSpoken.includes(hundredThirtyFive), targetSpoken);
  assert.equal(verifyChapter("inversion", targetSpoken, targetSheet.sheet).ok, true, targetSpoken);
  const onlyThirtyFive = `Der alte Betrag liegt bei ${speakPriceShown(35)} und bleibt der Maßstab für die Firma im neuen Jahr.`;
  const thirtyFiveVerdict = verifyChapter("inversion", onlyThirtyFive, targetSheet.sheet);
  assert.equal(thirtyFiveVerdict.ok, false);
  assert.ok(thirtyFiveVerdict.reasons.includes("forbidden_valuation"), thirtyFiveVerdict.notes.join("|"));

  const enHundred = sheetOf(nvdaAnalysis({
    currentPrice: 100,
    analystPT: { median: 150 },
    dcfFairValue: 35,
    dcfConservative: 32.5,
    risks: [{ name: "Exportregeln", category: "Binary", ew: 35, impact: 20, expectedDamage: 10 }],
  }), "en");
  const enHundredSpoken = fallbackParagraph("inversion", enHundred.sheet);
  assert.match(enHundredSpoken, /one hundred thirty five point zero zero dollars/);
  assert.match(enHundredSpoken, /thirty five percent/);
  assert.equal(verifyChapter("inversion", enHundredSpoken, enHundred.sheet).ok, true, enHundredSpoken);
  const enMix = "The target stands at one hundred thirty five point zero zero dollars and the weight is thirty five percent for the firm this year.";
  const enMixVerdict = verifyChapter("inversion", enMix, enHundred.sheet);
  assert.equal(enMixVerdict.ok, true, enMixVerdict.notes.join("|"));

  const thousandDe = sheetOf(nvdaAnalysis({
    currentPrice: 1000,
    analystPT: { median: 1150 },
    dcfFairValue: 35,
    dcfConservative: 32.5,
    risks: [{ name: "Exportregeln", category: "Binary", ew: 20, impact: 50, expectedDamage: 10 }],
  }), "de");
  const thousandDeSpoken = fallbackParagraph("inversion", thousandDe.sheet);
  assert.ok(thousandDeSpoken.includes(speakPriceShown(1035) ?? ""), thousandDeSpoken);
  assert.equal(verifyChapter("inversion", thousandDeSpoken, thousandDe.sheet).ok, true, thousandDeSpoken);
  const thousandEn = sheetOf(nvdaAnalysis({
    currentPrice: 1000,
    analystPT: { median: 1150 },
    dcfFairValue: 35,
    dcfConservative: 32.5,
    risks: [{ name: "Exportregeln", category: "Binary", ew: 20, impact: 50, expectedDamage: 10 }],
  }), "en");
  const thousandEnSpoken = fallbackParagraph("inversion", thousandEn.sheet);
  assert.match(thousandEnSpoken, /one thousand thirty five point zero zero dollars/);
  assert.equal(verifyChapter("inversion", thousandEnSpoken, thousandEn.sheet).ok, true, thousandEnSpoken);

  const revenueDe = "Das Umsatzwachstum von neun Prozent trägt die Firma im neuen Jahr. Der Markt bleibt der Maßstab.";
  assert.equal(verifyChapter("umsatz", revenueDe, growthNine.sheet).ok, true, revenueDe);
  const growthNineEn = sheetOf(nvdaAnalysis({
    financialStatements: { incomeStatement: { revenueGrowth: 9 } },
    _podcastInternals: { revenueY1: 1, fiscalYear: "2026", fxRateToUsd: 1, reportedCurrency: "USD" },
    waccPct: 9,
    impliedGStar: 4,
  }), "en");
  const revenueEn = "Revenue growth of nine percent carries the firm this year. The market stays the verified view.";
  assert.equal(verifyChapter("umsatz", revenueEn, growthNineEn.sheet).ok, true, revenueEn);
  const rateSentence = "Die Wachstumsrate liegt bei neun Prozent und trägt die Firma im neuen Jahr. Der Markt bleibt der Maßstab.";
  const rateVerdict = verifyChapter("umsatz", rateSentence, growthNine.sheet);
  assert.equal(rateVerdict.ok, false);
  assert.ok(rateVerdict.reasons.includes("forbidden_valuation"), rateVerdict.notes.join("|"));

  const cardInputs = nvdaAnalysis({
    currentPrice: 150,
    currency: "USD",
    analystPT: { median: 200 },
    risks: [
      { name: "Exportregeln", category: "Binary", ew: 40, impact: 30, expectedDamage: 12 },
      { name: "Lieferengpass", category: "Gradual", ew: 25, impact: 40, expectedDamage: 10 },
    ],
  });
  const cardDamage = (cardInputs.risks as Array<{ expectedDamage: number }>).reduce((sum, row) => sum + row.expectedDamage, 0);
  const cardTarget = 200 * (1 - cardDamage / 100);
  const cardBuilt = sheetOf(cardInputs, "de");
  assert.equal(cardBuilt.facts.measures?.valuation?.analystPt, 200);
  assert.equal(cardBuilt.facts.measures?.valuation?.totalDamagePct, cardDamage);
  assert.equal(cardBuilt.facts.measures?.valuation?.target, cardTarget);

  const labelPt = enHundred.sheet.facts.find(fact => fact.id === "ra_pt")?.spoken ?? "";
  const labelRa = enHundred.sheet.facts.find(fact => fact.id === "ra_target")?.spoken ?? "";
  const mislabeled = `The analyst price target stands at ${labelRa} and remains the verified view for the firm this year.`;
  const mislabeledVerdict = verifyChapter("inversion", mislabeled, enHundred.sheet);
  assert.equal(mislabeledVerdict.ok, false);
  assert.ok(mislabeledVerdict.reasons.includes("label"), mislabeledVerdict.notes.join("|"));
  const labeled = `The risk-adjusted target stands at ${labelRa} and stays the verified figure for the firm this year. The analyst price target stands at ${labelPt} and remains the verified view.`;
  const labeledVerdict = verifyChapter("inversion", labeled, enHundred.sheet);
  assert.equal(labeledVerdict.ok, true, labeledVerdict.notes.join("|"));
  const deRa = targetSheet.sheet.facts.find(fact => fact.id === "ra_target")?.spoken ?? "";
  const deLabel = `Das Analystenziel liegt bei ${deRa} und bleibt der Maßstab für die Firma im neuen Jahr. Die Aktie stützt die Bewertung.`;
  const deLabelVerdict = verifyChapter("inversion", deLabel, targetSheet.sheet);
  assert.equal(deLabelVerdict.ok, false);
  assert.ok(deLabelVerdict.reasons.includes("label"), deLabelVerdict.notes.join("|"));

  const xbrl = sheetOf(nvdaAnalysis({
    geoSegments: [
      { name: "United States [member]", percentage: 70, source: "fmp" },
      { name: "Europe Middle East and Africa [member]", percentage: 30, source: "fmp" },
    ],
    revenueSegments: [{ name: "Data Center [member]", percentage: 80, fiscalYear: "2026" }],
  }), "en");
  const xbrlSpoken = `${fallbackParagraph("these", xbrl.sheet)} ${fallbackParagraph("umsatz", xbrl.sheet)}`;
  assert.equal(/\[member\]/i.test(xbrlSpoken), false, xbrlSpoken);
  assert.match(xbrlSpoken, /Europe Middle East and Africa/);
  assert.match(xbrlSpoken, /Data Center/);

  const nvdaDamage = (1 - 146.79 / 230) * 100;
  const cardPrice = 151.52;
  const card = { analystPt: 230, price: cardPrice, totalDamagePct: nvdaDamage, currency: "USD" as const };
  const fresh = nvdaAnalysis({
    currentPrice: 100,
    analystPT: { median: 999 },
    risks: [{ name: "Frisch", category: "Binary", ew: 10, impact: 10, expectedDamage: 50 }],
  });
  const cardFacts = buildPodcastFacts(pack(fresh), NOON, card);
  const cardVal = cardFacts.measures?.valuation;
  assert.ok(cardVal);
  assert.equal(cardVal.analystPt, 230);
  assert.equal(Math.round(cardVal.totalDamagePct * 10) / 10, 36.2);
  assert.equal(Math.round(cardVal.target * 100) / 100, 146.79);
  assert.equal(Math.round(cardVal.upsideVsPricePct * 10) / 10, -3.1);
  assert.equal(Math.round(cardVal.analystVsPricePct * 10) / 10, 51.8);
  const cardSpoken = fallbackParagraph("inversion", buildSpeechSheet(cardFacts, "de"));
  assert.ok(cardSpoken.includes(speakPriceShown(146.79) ?? ""), cardSpoken);
  assert.ok(cardSpoken.includes(speakPriceShown(230) ?? ""), cardSpoken);
  const otherCard = buildPodcastFacts(pack(fresh), NOON, { ...card, totalDamagePct: nvdaDamage + 1 });
  assert.notEqual(
    hashPodcastFacts(cardFacts.values, cardFacts.narrativeKey),
    hashPodcastFacts(otherCard.values, otherCard.narrativeKey),
  );
  const missingCard = buildPodcastFacts(pack(fresh), NOON, null);
  assert.equal(missingCard.measures?.valuation, null);
  const missingSpoken = fallbackParagraph("inversion", buildSpeechSheet(missingCard, "de"));
  assert.equal(/risikoadjustierte Zielkurs|Analysten-Zielkurs/.test(missingSpoken), false, missingSpoken);
  const stored = {
    currentPrice: cardPrice,
    currency: "USD",
    analystPT: { median: 230 },
    risks: [{ name: "Export", expectedDamage: nvdaDamage }],
  };
  assert.equal(podcastCardValuation(stored)?.analystPt, 230);
  assert.equal(podcastCardValuation({ ...stored, risks: [{ expectedDamage: 120 }] }), null);
  const loaded = parsePodcastCard({ ...stored, currency: "USD" });
  assert.equal(loaded?.totalDamagePct, nvdaDamage);
  assert.equal(parsePodcastCard({ ...stored, currency: "XYZ" }), null);
  const section8 = readFileSync(new URL("../client/src/components/sections/Section8.tsx", import.meta.url), "utf8");
  const formula = readFileSync(new URL("../shared/risk-adjusted-target.ts", import.meta.url), "utf8");
  assert.match(section8, /riskAdjustedTarget\(/);
  assert.match(section8, /cardMoneyLabel\(/);
  assert.match(section8, /cardPercentLine\(/);
  assert.equal(/analystPT \* \(1 - totalExpectedDamage \/ 100\)/.test(section8), false);
  assert.match(formula, /totalDamagePct \/ 100/);
  assert.equal(riskAdjustedTarget(230, nvdaDamage, cardPrice).target, cardVal.target);

  const halfCent = 430.78499999999997;
  assert.equal(Math.round(halfCent * 100) / 100, 430.79);
  assert.equal(cardMoneyLabel(halfCent, "USD"), "$430.78");
  const halfCard = { analystPt: halfCent, price: 100, totalDamagePct: 0, currency: "USD" as const };
  const halfDe = fallbackParagraph("inversion", buildSpeechSheet(buildPodcastFacts(pack(fresh), NOON, halfCard), "de"));
  const halfEn = fallbackParagraph("inversion", buildSpeechSheet(buildPodcastFacts(pack(fresh), NOON, halfCard), "en"));
  assert.match(halfDe, /vierhundertdreißig Komma sieben acht Dollar/);
  assert.equal(halfDe.includes("Komma sieben neun"), false, halfDe);
  assert.match(halfEn, /four hundred thirty point seven eight dollars/);
  assert.equal(halfEn.includes("point seven nine"), false, halfEn);
  const edgePct = (1.03 / 20 - 1) * 100;
  assert.equal(cardPercentLabel(edgePct), "-94.8");
  assert.equal((Math.round(Math.abs(edgePct) * 10) / 10).toFixed(1), "94.9");
  const edgeCard = { analystPt: 1.03, price: 20, totalDamagePct: 0, currency: "USD" as const };
  const edgeDe = fallbackParagraph("inversion", buildSpeechSheet(buildPodcastFacts(pack(fresh), NOON, edgeCard), "de"));
  const edgeEn = fallbackParagraph("inversion", buildSpeechSheet(buildPodcastFacts(pack(fresh), NOON, edgeCard), "en"));
  assert.match(edgeDe, /vierundneunzig Komma acht Prozent/);
  assert.equal(edgeDe.includes("Komma neun"), false, edgeDe);
  assert.match(edgeEn, /ninety four point eight percent/);
  assert.equal(edgeEn.includes("point nine"), false, edgeEn);
  for (const analystPt of [1.7e308, 1e300, 1e9 + 1, Number.NaN]) {
    assert.equal(parsePodcastCard({ analystPt, price: 10, totalDamagePct: 1, currency: "USD" }), null, String(analystPt));
  }
  assert.equal(parsePodcastCard({ analystPt: 1e9, price: 10, totalDamagePct: 0, currency: "USD" })?.analystPt, 1e9);
  assert.equal(cardPercentLabel(Number.NaN), "n/a");
  assert.equal(cardPercentLine(Number.NaN, true), "n/a");
  assert.equal(cardPercentLine(Number.NaN, false), "n/a");
  assert.equal(cardPercentLine(Number.POSITIVE_INFINITY, true), "+Infinity%");
  assert.equal(cardPercentLine(Number.NEGATIVE_INFINITY, false), "-Infinity%");
  assert.equal(cardMoneyLabel(Number.NaN, "USD"), "$0.00");
  assert.equal(speakPriceShown(Number.NaN), null);
  assert.equal(speakPriceShown(Number.POSITIVE_INFINITY), null);
  assert.equal(speakPercentShown(Number.NaN), null);
  assert.equal(speakPercentShown(Number.POSITIVE_INFINITY), null);
  const silent = buildSpeechSheet(buildPodcastFacts(pack(fresh), NOON, null), "de");
  assert.equal(silent.facts.some(fact => fact.id === "ra_target" || fact.id === "ra_upside"), false);

  console.log("ok ki podcast s10 s17 s3");
}

main();
