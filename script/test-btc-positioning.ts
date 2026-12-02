/**
 * BTC-Crowding, nur Fixtures. Kein Live-Call.
 * Ausführen: npx tsx script/test-btc-positioning.ts
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { deflateRawSync } from "node:zlib";
import {
  BTC_POSITIONING_PARAMS,
  BTC_POSITIONING_SOURCES,
  addDays,
  annualizedBasis,
  assembleBtcPositioning,
  binanceTransportForRegion,
  btcPerContractFromUnits,
  buildCrowdingIndex,
  cmeBtcExpiry,
  cotPublicationDate,
  cotStatusPhrase,
  easterSunday,
  emptyBtcPositioning,
  fundingAnnualized,
  medianSorted,
  oiImpulse,
  parseCsv,
  parseCftcRows,
  parseRenderRegion,
  priorQuantile,
  robustZ,
  zonedToUtc,
  type BtcPositioningResponse,
  type DatedNumber,
  type SeriesInput,
} from "../shared/btc-positioning";
import { handleBtcPositioning, registerBtcPositioningRoute } from "../server/btc-positioning-route";
import { buildBtcPositioningResponse, resetBtcPositioningCache, unzipFirst } from "../server/btc-positioning";

let failed = 0;
function check(name: string, condition: boolean, detail?: string) {
  if (condition) console.log(`  ✅ ${name}`);
  else {
    failed++;
    console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ""}`);
  }
}
const near = (value: number | null | undefined, expected: number, eps = 1e-9) =>
  value != null && Math.abs(value - expected) < eps;

function zip(name: string, content: string, method: 0 | 8): Buffer {
  const data = Buffer.from(content);
  const payload = method === 8 ? deflateRawSync(data) : data;
  const nameBuf = Buffer.from(name);
  const header = Buffer.alloc(30);
  header.writeUInt32LE(0x04034b50, 0);
  header.writeUInt16LE(20, 4);
  header.writeUInt16LE(method, 8);
  header.writeUInt32LE(payload.length, 18);
  header.writeUInt32LE(data.length, 22);
  header.writeUInt16LE(nameBuf.length, 26);
  header.writeUInt16LE(0, 28);
  return Buffer.concat([header, nameBuf, payload]);
}

const METRIC_HEADER = "create_time,symbol,sum_open_interest,sum_open_interest_value,count_toptrader_long_short_ratio,sum_toptrader_long_short_ratio,count_long_short_ratio,sum_taker_long_short_vol_ratio";

function metricCsv(date: string, oi: number, ls: number): string {
  return [
    METRIC_HEADER,
    `${date} 00:00:00,BTCUSDT,${oi},${oi * 10},1,1.5,${ls},1`,
    `${date} 12:00:00,BTCUSDT,${oi + 10},${(oi + 10) * 10},1,1.7,${ls + 2},1`,
  ].join("\n");
}

function fundingCsv(rows: { timeMs: number; rate: number }[]): string {
  return ["calc_time,funding_interval_hours,last_funding_rate", ...rows.map(row => `${row.timeMs},8,${row.rate}`)].join("\n");
}

function dayIndex(date: string, origin: string): number {
  return Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${origin}T00:00:00Z`)) / 86_400_000);
}

function yahooChart(bars: { date: string; close: number }[], shortName: string) {
  return {
    chart: {
      result: [{
        meta: { shortName },
        timestamp: bars.map(bar => Date.parse(`${bar.date}T00:00:00Z`) / 1000),
        indicators: { quote: [{ close: bars.map(bar => bar.close) }] },
      }],
    },
  };
}

const COT_NOV = {
  cftc_contract_market_code: "133741",
  report_date_as_yyyy_mm_dd: "2026-11-24T00:00:00.000",
  contract_units: "(5 Bitcoins)",
  lev_money_positions_long: "4787",
  lev_money_positions_short: "5728",
  asset_mgr_positions_long: "3467",
  asset_mgr_positions_short: "2262",
  open_interest_all: "16679",
  market_and_exchange_names: "BITCOIN - CHICAGO MERCANTILE EXCHANGE",
};
const COT_DEC = {
  ...COT_NOV,
  report_date_as_yyyy_mm_dd: "2026-12-01T00:00:00.000",
  lev_money_positions_long: "4800",
  lev_money_positions_short: "5700",
  open_interest_all: "16000",
};
const COT_OTHER = { ...COT_NOV, cftc_contract_market_code: "999999", report_date_as_yyyy_mm_dd: "2026-11-17T00:00:00.000" };

function responseOf(body: Buffer | string, status: number): Response {
  return new Response(body, { status, headers: { "content-type": "application/octet-stream" } });
}

console.log("\n=== Parameter, z, Quantil, nur Vorwerte ===");
{
  check("mindestens 8 Vorwerte, sonst kein z", robustZ(100, [1, 2, 3, 4, 5, 6, 7]) === null);
  const priors = [1, 2, 3, 4, 5, 6, 7, 8];
  const center = medianSorted([...priors].sort((a, b) => a - b));
  const scale = medianSorted(priors.map(value => Math.abs(value - center!)).sort((a, b) => a - b));
  const expected = (100 - center!) / (BTC_POSITIONING_PARAMS.madScale * scale!);
  check("z nutzt nur die Vorwerte", near(robustZ(100, priors), expected));
  const inclusive = [1, 2, 3, 4, 5, 6, 7, 8, 100];
  const inclusiveCenter = medianSorted([...inclusive].sort((a, b) => a - b))!;
  const inclusiveScale = medianSorted(inclusive.map(value => Math.abs(value - inclusiveCenter)).sort((a, b) => a - b))!;
  const inclusiveZ = (100 - inclusiveCenter) / (BTC_POSITIONING_PARAMS.madScale * inclusiveScale);
  check("der aktuelle Wert steckt nicht im z", !near(robustZ(100, priors), inclusiveZ));
  check("MAD 0 ist null, nicht 0", robustZ(5, [5, 5, 5, 5, 5, 5, 5, 5]) === null);

  const bandPriors = Array.from({ length: 250 }, (_, index) => index);
  check("Q10 der 250 Vorwerte 0..249 ist 24.9", near(priorQuantile(bandPriors, 0.1), 24.9));
  const withToday = [...bandPriors, -1];
  check("mit heutigem Wert wäre Q10 ein anderes Quantil", !near(priorQuantile(withToday, 0.1), 24.9));
  check("249 Vorwerte reichen für kein Band", priorQuantile(bandPriors.slice(0, 249), 0.1) != null && BTC_POSITIONING_PARAMS.minPriorForBands === 250);
}

console.log("\n=== OI-Impuls, Funding, Basis, Verfall ===");
{
  const levels: DatedNumber[] = Array.from({ length: 31 }, (_, index) => ({
    date: addDays("2026-01-01", index),
    value: 100 + index,
  }));
  const impulse = oiImpulse(levels);
  const day = impulse.find(point => point.date === "2026-01-31");
  const priors = levels.filter(point => point.date >= "2026-01-01" && point.date < "2026-01-31").map(point => point.value);
  const med = medianSorted([...priors].sort((a, b) => a - b))!;
  check("30 Vorwerte im Median", priors.length === 30);
  check("Impuls ohne den Tag selbst", near(day?.value, 130 / med - 1), String(day?.value));
  check("der erste Tag hat keinen Impuls", !impulse.some(point => point.date === "2026-01-01"));

  const rate = fundingAnnualized([{ timeMs: Date.parse("2026-11-30T00:00:00Z"), rate: 0.0001 }, { timeMs: Date.parse("2026-11-30T08:00:00Z"), rate: 0.0002 }, { timeMs: Date.parse("2026-11-30T16:00:00Z"), rate: 0.0003 }]);
  check("Funding = Tagesmittel × 3 × 365", near(rate[0]?.value, 0.0002 * 3 * 365));
  check("leeres Funding ist keine 0", fundingAnnualized([]).length === 0);
  check("leeres CSV ist keine Zeile", parseCsv(`${METRIC_HEADER}\n`).length === 0);

  check("CME-Verfall 02.12.2026 ist der 25.12.", cmeBtcExpiry("2026-12-02") === "2026-12-25");
  check("am Verfallstag wechselt der Kontrakt", cmeBtcExpiry("2026-11-28") === "2026-12-25");
  check("Basis 10 % auf 365 Tage", near(annualizedBasis(110, 100, 365), 0.1));
  check("Verfallstag: Basis null, nicht unendlich", annualizedBasis(110, 100, 0) === null);
  check("Spot 0 ist null", annualizedBasis(110, 0, 30) === null);
}

console.log("\n=== COT-Kalender ===");
{
  check("Ostern 2026 ist der 05.04.", easterSunday(2026) === "2026-04-05");
  check("Bericht 24.11.2026 erscheint am 30.11.", cotPublicationDate("2026-11-24") === "2026-11-30");
  check("Bericht 01.12.2026 erscheint am 04.12.", cotPublicationDate("2026-12-01") === "2026-12-04");
  check("Freitag 03.07.2026 ist beobachtet, Veröffentlichung am 06.07.", cotPublicationDate("2026-06-30") === "2026-07-06");
  check("15:30 ET im Dezember ist 20:30 UTC", zonedToUtc("2026-12-04", 15, 30, "America/New_York") === Date.parse("2026-12-04T20:30:00Z"));
  check("Code 133741 bleibt, anderer Code fällt weg", parseCftcRows([COT_NOV, COT_OTHER]).length === 1);
  check("(5 Bitcoins) wird 5", btcPerContractFromUnits("(5 Bitcoins)", 5).value === 5 && btcPerContractFromUnits("(5 Bitcoins)", 5).fromSource);
  check("unlesbare Einheit wird nicht zu 5", btcPerContractFromUnits("keine Zahl", 5).value === null);
  check("Statusphrase ist vollständig", cotStatusPhrase("pending") === "noch nicht veröffentlicht" && cotStatusPhrase("error") === "Quelle nicht erreichbar");
}

console.log("\n=== Region ===");
{
  check("kein render.yaml → Vision", binanceTransportForRegion(null).transport === "vision" && binanceTransportForRegion(null).reason.includes("kein render.yaml"));
  check("Oregon → Vision", binanceTransportForRegion("oregon").transport === "vision");
  check("Frankfurt → fapi, mit Fallback", binanceTransportForRegion("frankfurt").transport === "fapi");
  check("Region aus YAML", parseRenderRegion("services:\n  - type: web\n    region: frankfurt\n") === "frankfurt");
  check("YAML ohne Region", parseRenderRegion("services:\n  - type: web\n") === null);
}

console.log("\n=== n < 250 und Normalfall mit Bändern ===");
{
  const now = new Date("2026-12-02T12:00:00Z");
  const short = varying(30, "2026-10-01");
  const young = assembleBtcPositioning({
    now,
    fetchedAt: now.toISOString(),
    meta: { renderRegion: null, renderRegionSource: "fehlt", binanceTransport: "vision", binanceReason: "Test", fapiHttp: null },
    oiBtc: input(short.oi, null),
    oiUsd: input(short.oi, null),
    lsAccounts: input(short.ls, null),
    lsTop: input(short.top, null),
    funding: { ...input(short.funding, null), shortBasis: false },
    futures: short.futures,
    futuresError: null,
    spot: short.spot,
    cotRows: parseCftcRows([COT_NOV]),
    cotError: null,
  });
  check("Index unter 250 hat Werte", (young.index.values?.length ?? 0) > 0);
  check("unter 250 keine Bänder", young.index.bands === false && young.index.values!.every(point => point.q10 === null && point.q90 === null && point.extreme === null));
  check("Grund nennt 250", (young.index.bandsReason ?? "").includes("250"));
  check("kein Perzentil am Index", young.index.values!.every(point => point.percentilePct === null));
  check("OI trägt Basis 30 T", young.series.oiBtc.basisLabel === "Basis 30 T" && young.series.oiBtc.percentilePct === null);
  check("Long/Short trägt Basis 30 T", young.series.lsAccounts.basisLabel === "Basis 30 T");
  check("Funding vortäuscht kein 30-Tage-Perzentil", young.series.fundingAnn.basisLabel === null && young.series.fundingAnn.percentilePct === null);
  check("COT wartet auf den 01.12.", young.cot.status === "pending" && young.cot.expectedReportDate === "2026-12-01" && young.cot.expectedPublishedDate === "2026-12-04");
  check("letzter COT-Wert bleibt", young.cot.values?.[0]?.levNetShort === 5728 - 4787 && young.cot.values?.[0]?.publishedDate === "2026-11-30");
  check("erste Woche hat kein Delta 0", young.cot.values?.[0]?.value === null);
  check("COT steckt nicht im Index", young.index.components.join(",") === "oiImpulse,fundingAnn,lsAccounts");
  check("kein Score", young.inScore === false);

  const grown = varying(270, "2025-01-01");
  const mature = buildCrowdingIndex([
    { points: grown.impulse },
    { points: grown.funding },
    { points: grown.ls },
  ]);
  const last = mature[mature.length - 1]!;
  const previous = mature.filter(point => point.date < last.date && point.value != null).map(point => point.value!);
  check("ab 250 Vorwerten gibt es Bänder", previous.length >= 250 && last.q10 != null && last.q90 != null && last.extreme != null);
  check("Q10 ist das Quantil der Vorwerte", near(last.q10, priorQuantile(previous, 0.1)));
  check("Q90 ist das Quantil der Vorwerte", near(last.q90, priorQuantile(previous, 0.9)));
  const firstBand = mature.find(point => point.q10 != null);
  const priorsAtFirstBand = mature.filter(point => point.date < firstBand!.date && point.value != null).length;
  check("das erste Band hat genau 250 Vorwerte", priorsAtFirstBand === 250, String(priorsAtFirstBand));

  const spikedLevels = grown.impulse.map((point, index) => index === grown.impulse.length - 1 ? { ...point, value: 50 } : point);
  const spiked = buildCrowdingIndex([{ points: spikedLevels }, { points: grown.funding }, { points: grown.ls }]);
  const spikedLast = spiked[spiked.length - 1]!;
  const spikedPrev = spiked.filter(point => point.date < spikedLast.date && point.value != null).map(point => point.value!);
  check("ein Sprung heute färbt extrem, ohne Q90 zu verschieben", spikedLast.extreme === true && near(spikedLast.q90, priorQuantile(spikedPrev, 0.9)));

  const flat = buildCrowdingIndex([
    { points: levelsOf(20, 5) },
    { points: levelsOf(20, 5) },
    { points: levelsOf(20, 5) },
  ]);
  check("flache Reihe ergibt keinen Index 0", flat.length === 0);
}

console.log("\n=== Leer, Lücke, 451, Normalfall über die Route ===");
{
  const now = new Date("2026-12-02T12:00:00Z");
  const calls: string[] = [];
  const fetchImpl: typeof fetch = async (input) => {
    const url = String(input);
    calls.push(url);
    if (url.includes("fapi.binance.com")) return responseOf("restricted location", 451);
    if (url.includes("data.binance.vision")) return responseOf("down", 503);
    if (url.includes("cftc.gov")) return responseOf("down", 503);
    if (url.includes("yahoo.com")) return responseOf("down", 503);
    return responseOf("unbekannt", 500);
  };
  resetBtcPositioningCache();
  const blocked = await buildBtcPositioningResponse({ fetchImpl, now, region: "frankfurt", regionSource: "env" });
  check("Frankfurt ruft fapi", calls.some(url => url.includes("fapi.binance.com")));
  check("451 fällt auf Vision zurück", calls.some(url => url.includes("data.binance.vision")));
  check("OI ist null mit 451", blocked.series.oiBtc.values === null && (blocked.series.oiBtc.naReason ?? "").includes("451"));
  check("Funding ist null mit 451", blocked.series.fundingAnn.values === null && (blocked.series.fundingAnn.naReason ?? "").includes("451"));
  check("Long/Short ist null", blocked.series.lsAccounts.values === null && blocked.series.lsTop.values === null);
  check("Index ist null", blocked.index.values === null && (blocked.index.naReason ?? "").includes("451"));
  check("Basis ist null", blocked.series.cmeBasisAnn.values === null);
  check("COT-Fehler ist kein leeres Wochenfeld", blocked.cot.status === "error" && blocked.cot.values === null);
  check("nirgends ein erfundener Wert 0", !hasInventedZero(blocked));
  check("meta merkt sich HTTP 451", blocked.meta.fapiHttp === 451 && blocked.meta.binanceTransport === "vision");

  resetBtcPositioningCache();
  const skipped: string[] = [];
  const skippedFetch: typeof fetch = async (input) => {
    const url = String(input);
    skipped.push(url);
    if (url.includes("fapi.binance.com")) return responseOf("sollte nicht laufen", 451);
    return emptySources(url, now);
  };
  const oregon = await buildBtcPositioningResponse({ fetchImpl: skippedFetch, now, region: "oregon", regionSource: "env" });
  check("Oregon ruft fapi nicht", !skipped.some(url => url.includes("fapi.binance.com")));
  check("leere Vision-Datei ist null, nicht 0", oregon.series.oiBtc.values === null && !hasInventedZero(oregon));
  check("leeres COT ist n/a", oregon.cot.status === "na" && oregon.cot.values === null && (oregon.cot.naReason ?? "").includes("133741"));

  resetBtcPositioningCache();
  const liveCalls: string[] = [];
  const liveFetch: typeof fetch = async (input) => {
    const url = String(input);
    liveCalls.push(url);
    return normalSources(url, now);
  };
  const normal = await buildBtcPositioningResponse({ fetchImpl: liveFetch, now, region: null, regionSource: "fehlt" });
  const oi = normal.series.oiBtc.values?.find(point => point.date === "2026-12-01");
  const gap = normal.series.oiBtc.values?.find(point => point.date === "2026-11-15");
  const ls = normal.series.lsAccounts.values?.find(point => point.date === "2026-12-01");
  check("kein fapi ohne Region", !liveCalls.some(url => url.includes("fapi.binance.com")));
  check("OI ist der letzte Snapshot, nicht 0", oi?.value === 110 + dayIndex("2026-12-01", "2026-11-02"));
  check("Lücke ist null und gezählt", gap?.value === null && normal.series.oiBtc.gaps.includes("2026-11-15"));
  check("Long/Short ist das Tagesmittel", ls?.value === ((2 + dayIndex("2026-12-01", "2026-11-02") * 0.01) + (4 + dayIndex("2026-12-01", "2026-11-02") * 0.01)) / 2);
  check("Basis 30 T und kein Perzentil", normal.series.oiBtc.basisLabel === "Basis 30 T" && normal.series.lsAccounts.percentilePct === null && normal.series.lsTop.basisLabel === "Basis 30 T");
  check("Index unter 250 ohne Band", normal.index.bands === false && (normal.index.priorCount ?? 0) < 250 && normal.index.values != null);
  check("Funding-Formel im Payload", near(normal.series.fundingAnn.values?.find(point => point.date === "2026-11-30")?.value, 0.0001 * 3 * 365));
  check("COT bereit, Delta ohne die erste Woche", normal.cot.status === "ready" && normal.cot.values?.at(-1)?.value === (5700 - 4800) - (5728 - 4787));
  check("Veröffentlichung bleibt der 30.11.", normal.cot.values?.find(week => week.date === "2026-11-24")?.publishedDate === "2026-11-30");
  check("Basis ist Proxy und keine 0", normal.series.cmeBasisAnn.source === BTC_POSITIONING_SOURCES.basis && normal.series.cmeBasisAnn.values?.some(point => point.value != null && point.value !== 0));
  check("Top-Trader ändert den Index nicht", sameIndexWithoutTop(normal, now));
  check("Normalfall ohne erfundene 0", !hasInventedZero(normal));
  await writeExample(normal);

  const again = liveCalls.length;
  await buildBtcPositioningResponse({ fetchImpl: liveFetch, now, region: null, regionSource: "fehlt" });
  check("zweiter Abruf kommt aus dem Cache", liveCalls.length === again, String(liveCalls.length - again));
  const later = new Date(now.getTime() + 16 * 60 * 1000);
  const beforeLater = liveCalls.length;
  await buildBtcPositioningResponse({ fetchImpl: liveFetch, now: later, region: null, regionSource: "fehlt" });
  const freshUrls = liveCalls.slice(beforeLater);
  check("nach 15 Minuten nur Perp und Basis neu", freshUrls.some(url => url.includes("/metrics/")) && freshUrls.some(url => url.includes("yahoo.com")) && !freshUrls.some(url => url.includes("fundingRate")) && !freshUrls.some(url => url.includes("cftc.gov")));
  const afterHour = new Date(now.getTime() + 61 * 60 * 1000);
  const beforeHour = liveCalls.length;
  await buildBtcPositioningResponse({ fetchImpl: liveFetch, now: afterHour, region: null, regionSource: "fehlt" });
  check("Funding-Cache hält eine Stunde", liveCalls.slice(beforeHour).some(url => url.includes("fundingRate")));
  const beforeCot = liveCalls.length;
  const afterCot = new Date(now.getTime() + 7 * 60 * 60 * 1000);
  await buildBtcPositioningResponse({ fetchImpl: liveFetch, now: afterCot, region: null, regionSource: "fehlt" });
  check("COT-Cache hält sechs Stunden", liveCalls.slice(beforeCot).some(url => url.includes("cftc.gov")));
}

console.log("\n=== Route, Isolierung, ZIP ===");
{
  const stored = unzipFirst(zip("a.csv", "hello", 0)).toString("utf8");
  const deflated = unzipFirst(zip("a.csv", METRIC_HEADER + "\n2026-11-01 00:00:00,BTCUSDT,1,2,3,4,5,6", 8)).toString("utf8");
  check("ZIP store", stored === "hello");
  check("ZIP deflate", deflated.includes("sum_open_interest"));

  const sent: unknown[] = [];
  const res = {
    headersSent: false,
    json(body: unknown) { sent.push(body); },
  };
  await handleBtcPositioning(res, async () => { throw new Error("kaputt"); });
  const fallen = sent[0] as BtcPositioningResponse;
  check("Handler-Fehler bleibt 200-JSON mit null", fallen.series.oiBtc.values === null && (fallen.series.oiBtc.naReason ?? "").includes("kaputt") && fallen.inScore === false && fallen.cot.values === null);

  const routes: string[] = [];
  registerBtcPositioningRoute({ get(path: string) { routes.push(path); } } as never);
  check("Route heißt /api/analyze-btc/positioning", routes.includes("/api/analyze-btc/positioning"));
  const routesSrc = readFileSync("server/routes.ts", "utf8");
  const btcRoutes = readFileSync("server/btc-routes.ts", "utf8");
  const analysis = readFileSync("client/src/lib/btcAnalysis.ts", "utf8");
  const signals = readFileSync("shared/btc-signals.ts", "utf8");
  const researcher = readFileSync("server/researcher.ts", "utf8");
  check("eingehängt neben registerBTCRoutes", routesSrc.includes("registerBTCRoutes(app)") && routesSrc.includes("registerBtcPositioningRoute(app)"));
  check("bestehende BTC-Routen unverändert ohne positioning", !btcRoutes.includes("positioning"));
  check("GIS-Analyse importiert die Route nicht", !analysis.includes("btc-positioning") && !analysis.includes("/api/analyze-btc/positioning"));
  check("4/4-Signale und Researcher bleiben außen vor", !signals.includes("btc-positioning") && !researcher.includes("btc-positioning"));
  const serverSrc = readFileSync("server/btc-positioning.ts", "utf8");
  check("der Abruf importiert keine Score-Datei", !serverSrc.includes("analyze-route") && !serverSrc.includes("researcher") && !serverSrc.includes("btcAnalysis"));
  check("Schema exportiert die Antwort", readFileSync("shared/schema.ts", "utf8").includes("BtcPositioningResponse"));
  check("leere Hülle hat keinen Wert", emptyBtcPositioning("x").series.fundingAnn.values === null);
}

function input(points: DatedNumber[], error: string | null): SeriesInput {
  return { points, gaps: [], source: "Fixture", error, shortBasis: true };
}

function levelsOf(count: number, value: number): DatedNumber[] {
  return Array.from({ length: count }, (_, index) => ({ date: addDays("2026-01-01", index), value }));
}

function varying(count: number, start: string) {
  const oi: DatedNumber[] = [];
  const ls: DatedNumber[] = [];
  const top: DatedNumber[] = [];
  const funding: DatedNumber[] = [];
  const futures: DatedNumber[] = [];
  const spot: DatedNumber[] = [];
  const impulse: DatedNumber[] = [];
  for (let index = 0; index < count; index++) {
    const date = addDays(start, index);
    const level = 100 + index + (index % 5);
    oi.push({ date, value: level });
    ls.push({ date, value: 1.2 + (index % 4) * 0.1 });
    top.push({ date, value: 1.1 + (index % 3) * 0.05 });
    funding.push({ date, value: 0.05 + (index % 6) * 0.01 });
    futures.push({ date, value: 100 + (index % 7) });
    spot.push({ date, value: 100 });
  }
  for (const point of oiImpulse(oi)) impulse.push(point);
  return { oi, ls, top, funding, futures, spot, impulse };
}

function emptySources(url: string, _now: Date): Response {
  if (url.includes("/metrics/") || url.includes("fundingRate")) {
    const name = url.includes("fundingRate") ? "f.csv" : "m.csv";
    const header = url.includes("fundingRate")
      ? "calc_time,funding_interval_hours,last_funding_rate\n"
      : `${METRIC_HEADER}\n`;
    return responseOf(zip(name, header, 8), 200);
  }
  if (url.includes("cftc.gov")) return responseOf("[]", 200);
  if (url.includes("yahoo.com")) return responseOf(JSON.stringify({ chart: { result: [] } }), 200);
  return responseOf("no", 404);
}

function normalSources(url: string, now: Date): Response {
  const day = url.match(/\d{4}-\d{2}-\d{2}/)?.[0];
  const month = url.match(/\d{4}-\d{2}(?!\-\d{2})/)?.[0];
  if (url.includes("/metrics/")) {
    if (!day || day === "2026-11-15") return responseOf("missing", 404);
    const index = dayIndex(day, "2026-11-02");
    return responseOf(zip("m.csv", metricCsv(day, 100 + index, 2 + index * 0.01), 8), 200);
  }
  if (url.includes("fundingRate")) {
    const rows = (day ? [day] : daysOfMonth(month, now)).map(date => ({
      timeMs: Date.parse(`${date}T00:00:00Z`),
      rate: date === "2026-11-30" ? 0.0001 : 0.00008,
    }));
    return responseOf(zip("f.csv", fundingCsv(rows), 8), 200);
  }
  if (url.includes("cftc.gov")) return responseOf(JSON.stringify([COT_OTHER, COT_NOV, COT_DEC]), 200);
  if (url.includes("BTC%3DF") || url.includes("BTC=F")) {
    return responseOf(JSON.stringify(yahooChart(priceBars(now, 2), "Bitcoin Futures,Dec-2026")), 200);
  }
  if (url.includes("BTC-USD")) return responseOf(JSON.stringify(yahooChart(priceBars(now, 0), "Bitcoin USD")), 200);
  return responseOf("no", 404);
}

function daysOfMonth(month: string | undefined, now: Date): string[] {
  if (!month) return [];
  const today = now.toISOString().slice(0, 10);
  const out: string[] = [];
  for (let day = 1; day <= 31; day++) {
    const date = `${month}-${String(day).padStart(2, "0")}`;
    const parsed = new Date(`${date}T00:00:00Z`);
    if (parsed.getUTCMonth() + 1 !== Number(month.slice(5))) break;
    if (date < today) out.push(date);
  }
  return out;
}

function priceBars(now: Date, premium: number): { date: string; close: number }[] {
  const today = now.toISOString().slice(0, 10);
  const out: { date: string; close: number }[] = [];
  for (let offset = 40; offset >= 1; offset--) {
    const date = addDays(today, -offset);
    out.push({ date, close: 100 + premium });
  }
  return out;
}

function hasInventedZero(body: BtcPositioningResponse): boolean {
  const series = Object.values(body.series);
  for (const row of series) {
    if (row.values == null) continue;
    for (const point of row.values) {
      if (point.value === 0) return true;
    }
  }
  if (body.cot.values) {
    for (const week of body.cot.values) {
      if (week.value === 0 || week.levNetShort === 0 || week.openInterest === 0) return true;
    }
  }
  return false;
}

function sameIndexWithoutTop(body: BtcPositioningResponse, now: Date): boolean {
  const again = assembleBtcPositioning({
    now,
    fetchedAt: now.toISOString(),
    meta: body.meta,
    oiBtc: seriesBack(body.series.oiBtc),
    oiUsd: seriesBack(body.series.oiUsd),
    lsAccounts: seriesBack(body.series.lsAccounts),
    lsTop: { points: [{ date: "2026-11-01", value: 99 }], gaps: [], source: "anders", error: null, shortBasis: true },
    funding: { ...seriesBack(body.series.fundingAnn), shortBasis: false },
    futures: (body.series.cmeBasisAnn.values ?? []).filter(point => point.value != null).map(point => ({ date: point.date, value: point.value! })),
    futuresError: body.series.cmeBasisAnn.naReason ?? null,
    spot: [],
    cotRows: [],
    cotError: "andere COT-Zeile",
  });
  return JSON.stringify(again.index.values) === JSON.stringify(body.index.values);
}

function seriesBack(series: BtcPositioningResponse["series"]["oiBtc"]): SeriesInput {
  return {
    points: (series.values ?? []).filter(point => point.value != null).map(point => ({ date: point.date, value: point.value! })),
    gaps: series.gaps,
    source: series.source,
    error: series.values == null ? series.naReason ?? "leer" : null,
    shortBasis: series.basisLabel === "Basis 30 T",
    basisDays: series.basisDays,
  };
}

async function writeExample(body: BtcPositioningResponse): Promise<void> {
  const slim = {
    asOf: body.asOf,
    inScore: body.inScore,
    meta: body.meta,
    index: {
      asOf: body.index.asOf,
      priorCount: body.index.priorCount,
      bands: body.index.bands,
      bandsReason: body.index.bandsReason,
      last: body.index.values?.at(-1) ?? null,
    },
    oiBtc: {
      asOf: body.series.oiBtc.asOf,
      source: body.series.oiBtc.source,
      basisLabel: body.series.oiBtc.basisLabel,
      percentilePct: body.series.oiBtc.percentilePct,
      gaps: body.series.oiBtc.gaps.filter(date => date === "2026-11-15"),
      last: body.series.oiBtc.values?.find(point => point.date === "2026-12-01") ?? null,
      gapPoint: body.series.oiBtc.values?.find(point => point.date === "2026-11-15") ?? null,
    },
    fundingAnn: {
      source: body.series.fundingAnn.source,
      last: body.series.fundingAnn.values?.find(point => point.date === "2026-11-30") ?? null,
      basisLabel: body.series.fundingAnn.basisLabel,
    },
    lsAccounts: {
      basisLabel: body.series.lsAccounts.basisLabel,
      percentilePct: body.series.lsAccounts.percentilePct,
      last: body.series.lsAccounts.values?.find(point => point.date === "2026-12-01") ?? null,
    },
    cmeBasisAnn: {
      source: body.series.cmeBasisAnn.source,
      last: body.series.cmeBasisAnn.values?.at(-1) ?? null,
    },
    cot: {
      status: body.cot.status,
      asOf: body.cot.asOf,
      source: body.cot.source,
      pendingReason: body.cot.pendingReason,
      weeks: body.cot.values?.map(week => ({
        date: week.date,
        value: week.value,
        publishedDate: week.publishedDate,
        publishedAtEt: week.publishedAtEt,
        levNetShort: week.levNetShort,
        btcPerContract: week.btcPerContract,
        cmeBasisAnn: week.cmeBasisAnn,
      })),
    },
  };
  mkdirSync("script/fixtures/btc-positioning", { recursive: true });
  writeFileSync("script/fixtures/btc-positioning/normal-response.json", `${JSON.stringify(slim, null, 2)}\n`);
}

if (failed > 0) {
  console.error(`\n❌ ${failed} Test(s) fehlgeschlagen`);
  process.exit(1);
}
console.log("\n✅ Alle BTC-Positionierungs-Tests bestanden");
