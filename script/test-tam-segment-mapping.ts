// script/test-tam-segment-mapping.ts
//
// A1 Fixtures (WORK_TAM_SEGMENT_MAPPING.md §7 + §10 Acceptance-Checkliste).
// Reine Unit-Tests gegen matchSegmentTAM / assessTamQuality / generateTAMAnalysis
// — kein Live-FMP, kein Netzwerk. Lauf: `npx tsx script/test-tam-segment-mapping.ts`
//
// Legacy-Snapshot: matchSegmentTAMLegacy + die alte Gewichtungsformel muessen
// weiterhin exakt $896B fuer den MSFT-Screenshot-Mix liefern (Regressionsanker,
// beweist dass der Bug real war). Der NEUE Pfad (generateTAMAnalysis) darf
// diese Zahl NICHT mehr reproduzieren.

import {
  matchSegmentTAM,
  matchSegmentTAMLegacy,
  assessTamQuality,
  generateTAMAnalysis,
  normalizeSegmentKey,
} from "../server/sector-data";
import { computeFcfTTM } from "../server/analyze-helpers";
import { normalizeSegmentAliasKey, dedupeSegmentsByName } from "../server/fmp";

let passed = 0;
let failed = 0;

function expect(actual: unknown, expected: unknown, label: string) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (ok) {
    passed++;
    console.log(`  OK   ${label}`);
  } else {
    failed++;
    console.log(`  FAIL ${label}`);
    console.log(`       expected: ${JSON.stringify(expected)}`);
    console.log(`       actual:   ${JSON.stringify(actual)}`);
  }
}

function expectTrue(cond: boolean, label: string) {
  if (cond) {
    passed++;
    console.log(`  OK   ${label}`);
  } else {
    failed++;
    console.log(`  FAIL ${label}`);
  }
}

console.log("=== A1: matchSegmentTAM (kein desc-Fallback) ===");

expect(
  matchSegmentTAM("Microsoft 365 Commercial").catalog === undefined ? matchSegmentTAM("Microsoft 365 Commercial").tamLabel : null,
  "Global Productivity & Collaboration Software",
  "matchSegmentTAM('Microsoft 365 Commercial') -> PRODUCTIVITY, nicht Cloud"
);

{
  const r = matchSegmentTAM("XBOX");
  expect(r.matched, true, "matchSegmentTAM('XBOX') matched");
  expect(r.tamLabel, "Global PC & Gaming Market", "matchSegmentTAM('XBOX') -> PC_GAMING");
}

{
  const r = matchSegmentTAM("Linked In");
  expect(r.matched, true, "matchSegmentTAM('Linked In') matched");
  expect(r.tamLabel, "Global Talent Solutions & Professional Network", "matchSegmentTAM('Linked In') -> TALENT, nicht Cloud");
}

{
  const r = matchSegmentTAM("Dynamics");
  expect(r.matched, true, "matchSegmentTAM('Dynamics') matched");
  expect(r.tamLabel, "Global ERP/CRM & Enterprise Applications", "matchSegmentTAM('Dynamics') -> ENTERPRISE_APPS");
}

{
  // Bare "Server" darf NICHT matchen -> unmatched, kein $250B/51.8%-Bug.
  const r = matchSegmentTAM("Server");
  expectTrue(r.matched === false, "matchSegmentTAM('Server') -> unmatched (kein $250B / 51.8%)");
  expectTrue(r.tamSize === null, "matchSegmentTAM('Server').tamSize === null");
}

{
  // Qualifizierte Server-Begriffe matchen weiterhin ENTERPRISE_IT.
  const r = matchSegmentTAM("Windows Server");
  expectTrue(r.matched === true && r.tamLabel === "Global Enterprise IT Infrastructure", "matchSegmentTAM('Windows Server') -> ENTERPRISE_IT (qualifiziert)");
}

{
  // desc-Parameter wird komplett ignoriert -- Name reicht / desc darf nichts erzwingen.
  const r = matchSegmentTAM("Amazon Web Services", "retail desc");
  expectTrue(r.matched === true && r.tamLabel === "Global Cloud Computing", "matchSegmentTAM('Amazon Web Services', 'retail desc') -> CLOUD (desc ignoriert)");
}

{
  const r = matchSegmentTAM("iPhone", "Apple ... cloud ...");
  expectTrue(r.matched === false, "matchSegmentTAM('iPhone', 'Apple ... cloud ...') -> unmatched (kein desc-Fallback)");
}

{
  const r = matchSegmentTAM("Azure");
  expectTrue(r.matched === true && r.tamLabel === "Global Cloud Computing" && (r.marketShare === undefined || true), "matchSegmentTAM('Azure') -> CLOUD");
}

{
  const r = matchSegmentTAM("Intelligent Cloud");
  expectTrue(r.matched === true && r.tamLabel === "Global Cloud Computing", "matchSegmentTAM('Intelligent Cloud') -> CLOUD");
}

{
  const r = matchSegmentTAM("Data Center", "nvidia designs gaming gpus");
  expectTrue(r.matched === true && r.tamLabel === "Global AI/Data Center Infrastructure" && r.tamSize === 500, "matchSegmentTAM('Data Center') -> AI/Data-Center $500B (nicht Cloud, desc ignoriert)");
}

console.log("\n=== A1: normalizeSegmentKey ===");
expect(normalizeSegmentKey("Microsoft 365 Commercial"), "microsoft 365 commercial", "normalizeSegmentKey trims/lowercases");
expect(normalizeSegmentKey("Cloud Segment"), "cloud", "normalizeSegmentKey strips 'segment' word");

console.log("\n=== A1: assessTamQuality ===");
{
  // MSFT-Repro: Server unmatched, Coverage < 70% -> unreliable
  const q = assessTamQuality({
    segments: [
      { matched: false, tamLabel: null, segmentShare: 39.0, marketShare: null }, // Server
      { matched: true, tamLabel: "Global Productivity & Collaboration Software", segmentShare: 30.7, marketShare: 17.0 },
      { matched: true, tamLabel: "Global PC & Gaming Market", segmentShare: 6.6, marketShare: 5.5 },
      { matched: true, tamLabel: "Global Talent Solutions & Professional Network", segmentShare: 6.0, marketShare: 24.75 },
      { matched: true, tamLabel: "Global PC & Gaming Market", segmentShare: 5.1, marketShare: 4.3 },
      { matched: true, tamLabel: "Global Digital Advertising", segmentShare: 4.6, marketShare: 1.5 },
      { matched: true, tamLabel: "Global Productivity & Collaboration Software", segmentShare: 2.8, marketShare: 1.5 },
      { matched: true, tamLabel: "Global ERP/CRM & Enterprise Applications", segmentShare: 2.7, marketShare: 2.25 },
    ],
    coveragePct: 100 - 39.0, // Server unmatched -> nur der Rest zaehlt zur Coverage
  });
  expect(q.quality, "unreliable", "assessTamQuality: MSFT-Mix mit Server unmatched -> unreliable (Coverage < 70%)");
}

{
  const q = assessTamQuality({
    segments: [
      { matched: true, tamLabel: "A", segmentShare: 50, marketShare: 10 },
    ],
    coveragePct: 50,
  });
  expect(q.quality, "unreliable", "assessTamQuality: nur 1 distinct label -> unreliable (distinctLabels < 2)");
}

{
  const q = assessTamQuality({
    segments: [
      { matched: true, tamLabel: "A", segmentShare: 40, marketShare: 30 },
      { matched: true, tamLabel: "B", segmentShare: 40, marketShare: 10 },
    ],
    coveragePct: 80,
  });
  expect(q.quality, "weak", "assessTamQuality: coverage ok + 2 labels + 1x share>25 -> weak");
  expect(q.highShareFlags, 1, "assessTamQuality: highShareFlags zaehlt marketShare>25 korrekt");
}

{
  const q = assessTamQuality({
    segments: [
      { matched: true, tamLabel: "A", segmentShare: 40, marketShare: 10 },
      { matched: true, tamLabel: "B", segmentShare: 40, marketShare: 10 },
    ],
    coveragePct: 80,
  });
  expect(q.quality, "ok", "assessTamQuality: coverage>=70, 2 distinct labels, keine highShareFlags -> ok");
}

console.log("\n=== A1: generateTAMAnalysis Fixtures ===");

{
  // MSFT Ist-Namen (Screenshot-Repro): Server bleibt unmatched -> quality unreliable,
  // Karte zeigt keinen falschen $896B-Wert mehr (tamTotal === null).
  const msftSegments = [
    { name: "Server", revenue: 129.4e9, percentage: 39.0, growth: 31.5 },
    { name: "Microsoft 365 Commercial", revenue: 102.0e9, percentage: 30.7, growth: 16.2 },
    { name: "XBOX", revenue: 21.8e9, percentage: 6.6, growth: null },
    { name: "Linked In", revenue: 19.8e9, percentage: 6.0, growth: null },
    { name: "Windows", revenue: 17.1e9, percentage: 5.1, growth: null },
    { name: "Search Advertising", revenue: 15.2e9, percentage: 4.6, growth: null },
    { name: "Microsoft 365 Consumer", revenue: 9.2e9, percentage: 2.8, growth: null },
    { name: "Dynamics", revenue: 9.0e9, percentage: 2.7, growth: null },
  ];
  const result = generateTAMAnalysis("Technology", "Software", "Microsoft ... Azure ... cloud ...", 331.8e9, 17.8, msftSegments);
  expectTrue(result.quality === "unreliable", "MSFT Screenshot-Mix -> quality 'unreliable' (Server unmatched, Coverage < 70%)");
  expectTrue((result.coveragePct ?? 100) < 70, `MSFT Screenshot-Mix Coverage bleibt < 70 (ist: ${result.coveragePct})`);
  expectTrue(result.tamTotal === null, "MSFT Screenshot-Mix -> tamTotal === null (kein falscher $896B mehr)");
  expectTrue(result.tamTotal !== 896, "MSFT Screenshot-Mix -> NICHT mehr 896 (Regressionsschutz gegen den alten Bug)");
  const serverSeg = result.segments?.find((s: any) => s.segmentName === "Server");
  expectTrue(!!serverSeg && serverSeg.matched === false && serverSeg.tamSize === null, "MSFT Segment 'Server' -> matched:false, tamSize:null");
  const xboxSeg = result.segments?.find((s: any) => s.segmentName === "XBOX");
  expectTrue(!!xboxSeg && xboxSeg.matched === true && xboxSeg.tamLabel === "Global PC & Gaming Market", "MSFT Segment 'XBOX' -> matched PC_GAMING (nicht Cloud-Fallback)");
  expectTrue(!!xboxSeg && xboxSeg.segmentGrowth === null, "MSFT Segment 'XBOX' ohne Vorjahreszahl -> segmentGrowth null (nie 0/inverted)");
}

{
  // MSFT mit "Azure" / "Intelligent Cloud" statt "Server" -> CLOUD $1500B, Share < 25%
  const segments = [
    { name: "Intelligent Cloud (Azure)", revenue: 100e9, percentage: 50, growth: 20 },
    { name: "Productivity and Business Processes", revenue: 100e9, percentage: 50, growth: 12 },
  ];
  const result = generateTAMAnalysis("Technology", "Software", "Microsoft", 200e9, 15, segments);
  const cloudSeg = result.segments?.find((s: any) => s.segmentName === "Intelligent Cloud (Azure)");
  expectTrue(!!cloudSeg && cloudSeg.matched === true && cloudSeg.tamLabel === "Global Cloud Computing", "MSFT 'Intelligent Cloud (Azure)' -> CLOUD $1500B");
  expectTrue(!!cloudSeg && (cloudSeg.marketShare as number) < 25, "MSFT Cloud-Segment Share < 25%");
}

{
  // AMZN "Amazon Web Services" -> CLOUD, nicht ENTERPRISE_IT
  const segments = [
    { name: "Amazon Web Services", revenue: 100e9, percentage: 20, growth: 19 },
    { name: "Online Stores", revenue: 400e9, percentage: 80, growth: 8 },
  ];
  const result = generateTAMAnalysis("Consumer Cyclical", "Internet Retail", "Amazon", 500e9, 10, segments);
  const aws = result.segments?.find((s: any) => s.segmentName === "Amazon Web Services");
  expectTrue(!!aws && aws.tamLabel === "Global Cloud Computing", "AMZN 'Amazon Web Services' -> CLOUD (nicht ENTERPRISE_IT)");
  const stores = result.segments?.find((s: any) => s.segmentName === "Online Stores");
  expectTrue(!!stores && stores.tamLabel === "Global E-Commerce" && stores.tamSize === 6300, "AMZN 'Online Stores' -> E-Commerce (nicht Cloud-desc)");
}

{
  // AAPL "iPhone" ohne Alias -> unmatched, kein Services/Cloud-Fallback ueber desc
  const segments = [
    { name: "iPhone", revenue: 200e9, percentage: 60, growth: 5 },
    { name: "Services", revenue: 130e9, percentage: 40, growth: 12 },
  ];
  const result = generateTAMAnalysis("Technology", "Consumer Electronics", "Apple designs cloud services", 330e9, 8, segments);
  const iphone = result.segments?.find((s: any) => s.segmentName === "iPhone");
  expectTrue(!!iphone && iphone.matched === false, "AAPL 'iPhone' -> unmatched (kein desc-Fallback trotz 'cloud' in Konzernbeschreibung)");
}

{
  // Ein-Segment-Titel -> Pfad A, quality weak, kein weighted Mix
  const result = generateTAMAnalysis("Technology", "Software", "Enterprise software company", 50e9, 10, undefined);
  expect(result.quality, "weak", "Ein-Segment/kein-Segment-Titel -> Pfad A, quality 'weak'");
  expect(result.distinctLabels, 1, "Pfad A -> distinctLabels 1");
  expectTrue(result.segments === undefined, "Pfad A -> kein segments[]-Array (kein weighted Mix)");
}

{
  // Unmatched-only, mehrere Segmente -> quality unreliable
  const segments = [
    { name: "Segment Alpha", revenue: 50e9, percentage: 50, growth: 5 },
    { name: "Segment Beta", revenue: 50e9, percentage: 50, growth: 5 },
  ];
  const result = generateTAMAnalysis("Industrials", "Conglomerates", "Diversified industrial company", 100e9, 5, segments);
  expect(result.quality, "unreliable", "Unmatched-only Segmente -> quality 'unreliable'");
  expectTrue(result.tamTotal === null, "Unmatched-only -> tamTotal null (DCF nutzt Konzern-g, kein Segment-CAGR)");
}

console.log("\n=== A1: Legacy-Snapshot (Regressionsanker, beweist den alten Bug) ===");
{
  // matchSegmentTAMLegacy + alte manuelle Gewichtungsformel muss weiterhin
  // exakt 896.0 fuer den MSFT-Screenshot-Mix liefern -- NICHT weil das richtig
  // ist, sondern als Beweis, dass der neue Pfad ihn nicht mehr reproduziert.
  const desc = "microsoft azure cloud platform";
  const msftLegacyMix = [
    { name: "Server", share: 0.390 },
    { name: "Microsoft 365 Commercial", share: 0.307 },
    { name: "XBOX", share: 0.066 },
    { name: "Linked In", share: 0.060 },
    { name: "Windows", share: 0.051 },
    { name: "Search Advertising", share: 0.046 },
    { name: "Microsoft 365 Consumer", share: 0.028 },
    { name: "Dynamics", share: 0.027 },
  ];
  const oldWeighted = msftLegacyMix.reduce((sum, seg) => {
    const m = matchSegmentTAMLegacy(seg.name, desc);
    return sum + m.tamSize * seg.share;
  }, 0);
  expectTrue(Math.round(oldWeighted) === 896, `Legacy-Snapshot: oldWeighted (${oldWeighted.toFixed(1)}) === 896 (Beweis fuer den historischen Bug)`);
}

console.log("\n=== A1: Casino/Gaming-Reihenfolge (Regression) ===");
{
  // Casino-Regel steht vor PC_GAMING. "Casino & Gaming" enthaelt "gaming",
  // darf aber nicht in den PC-Pool fallen (Spec §7).
  const r = matchSegmentTAM("Casino & Gaming Resorts", "resort casino gambling");
  expectTrue(r.matched === true && r.tamLabel === "Global Casino & Gaming" && r.tamSize === 700, "matchSegmentTAM('Casino & Gaming Resorts') -> Casino, nicht PC_GAMING");
  const gaming = matchSegmentTAM("Gaming");
  expectTrue(gaming.matched === true && gaming.tamLabel === "Global PC & Gaming Market", "matchSegmentTAM('Gaming') ohne Casino-Wort -> PC_GAMING");
}

console.log("\n=== A2: Residuum-Mix (WORK_TAM_RESIDUAL_XBOX.md) ===");
{
  // MSFT Screenshot-Zahlen exakt: 8 Segmente summieren auf 97.5% / $323.5B,
  // Konzernumsatz $331.8B -> Residual $8.3B / 2.5% als "Other"-Zeile.
  const msftSegments = [
    { name: "Server", revenue: 129.4e9, percentage: 39.0, growth: 31.5 },
    { name: "Microsoft 365 Commercial", revenue: 102.0e9, percentage: 30.7, growth: 16.2 },
    { name: "XBOX", revenue: 21.8e9, percentage: 6.6, growth: null },
    { name: "Linked In", revenue: 19.8e9, percentage: 6.0, growth: null },
    { name: "Windows", revenue: 17.1e9, percentage: 5.1, growth: null },
    { name: "Search Advertising", revenue: 15.2e9, percentage: 4.6, growth: null },
    { name: "Microsoft 365 Consumer", revenue: 9.2e9, percentage: 2.8, growth: null },
    { name: "Dynamics", revenue: 9.0e9, percentage: 2.7, growth: null },
  ];
  const result = generateTAMAnalysis("Technology", "Software", "Microsoft Azure cloud", 331.8e9, 17.8, msftSegments);
  const other = result.segments?.find((s: any) => s.segmentName === "Other / nicht segmentiert");
  expectTrue(!!other, "MSFT Residuum: 'Other / nicht segmentiert'-Zeile wurde erzeugt");
  expectTrue(!!other && Math.abs(other.segmentRevenue - 8.3) < 0.15, `MSFT Residuum: Other-Revenue ~= $8.3B (ist: ${other?.segmentRevenue})`);
  expectTrue(!!other && Math.abs(other.segmentShare - 2.5) < 0.05, `MSFT Residuum: Other-Anteil ~= 2.5% (ist: ${other?.segmentShare})`);
  expectTrue(!!other && other.matched === false && other.tamSize === null, "MSFT Residuum: Other hat KEIN Katalog-TAM (matched:false, tamSize:null)");
  expectTrue(!!other && other.segmentGrowth === null, "MSFT Residuum: Other-Wachstum ist n/a (null), nicht 0");

  const xbox = result.segments?.find((s: any) => s.segmentName === "XBOX");
  expectTrue(!!xbox && xbox.segmentGrowth === null, "MSFT Xbox: Wachstum bleibt n/a ohne Vorjahreszahl (kein Invertieren aus 17.8% vs 21.3%)");
  expectTrue(!!xbox && xbox.segmentRevenue !== undefined, "MSFT Xbox: Revenue bleibt aus FMP ($21.8B), Residuum fuellt NICHT Xbox");

  const server = result.segments?.find((s: any) => s.segmentName === "Server");
  expectTrue(!!server && server.matched === false, "MSFT Residuum fuellt nicht Server-TAM (Server bleibt separat unmatched)");
}

{
  // nHolesRev === 2 (zwei Segmente ohne revenue) -> kein Solve, keine Other-Zeile.
  const segments = [
    { name: "Segment A", revenue: 50e9, percentage: 50, growth: 5 },
    { name: "Segment B", revenue: 0, percentage: 25, growth: null },
    { name: "Segment C", revenue: 0, percentage: 25, growth: null },
  ];
  const result = generateTAMAnalysis("Technology", "Software", "desc", 100e9, 5, segments);
  const other = result.segments?.find((s: any) => s.segmentName === "Other / nicht segmentiert");
  expectTrue(!other, "Zwei Rev-Loecher -> kein Solve, keine synthetische Other-Zeile");
  expect(result.segments?.length, 3, "Zwei Rev-Loecher -> Segmentanzahl unveraendert (3, nicht 4)");
}

{
  // residualMix ausserhalb (0, 15] -> keine Other-Zeile (z.B. > 15% oder negativ/Rundungsrauschen).
  const segments = [
    { name: "Segment A", revenue: 50e9, percentage: 50, growth: 5 },
    { name: "Segment B", revenue: 20e9, percentage: 20, growth: 5 },
  ];
  const result = generateTAMAnalysis("Technology", "Software", "desc", 100e9, 5, segments);
  const other = result.segments?.find((s: any) => s.segmentName === "Other / nicht segmentiert");
  expectTrue(!other, "residualMix 30% (> 15%) -> keine synthetische Other-Zeile");
}

console.log("\n=== A3: computeFcfTTM (WORK_SECTION4_DATA_BUGS.md §4) ===");
{
  const r1 = computeFcfTTM([{ freeCashFlow: 45_000_000_000 }]);
  expect(r1, 45_000_000_000, "computeFcfTTM: freeCashFlow-Feld hat Vorrang");

  const r2 = computeFcfTTM([{ operatingCashFlow: 50_000_000_000, capitalExpenditure: -8_000_000_000 }]);
  expect(r2, 42_000_000_000, "computeFcfTTM: Fallback OCF - |capex| (capex FMP-typisch negativ)");

  const r3 = computeFcfTTM([{ operatingCashFlow: 50_000_000_000, capitalExpenditure: 8_000_000_000 }]);
  expect(r3, 42_000_000_000, "computeFcfTTM: Fallback OCF - |capex| auch wenn capex positiv geliefert wird (nie addieren)");

  const r4 = computeFcfTTM([{ freeCashFlow: 0, operatingCashFlow: 0, capitalExpenditure: 0 }, { freeCashFlow: 33_000_000_000 }]);
  expect(r4, 33_000_000_000, "computeFcfTTM: erste Periode leer -> zweite (aeltere) Periode wird verwendet, kein stilles $0");

  const r5 = computeFcfTTM([{ freeCashFlow: 0, operatingCashFlow: 0, capitalExpenditure: 0 }, {}, null as any]);
  expect(r5, null, "computeFcfTTM: keine der bis zu 3 Perioden plausibel -> null, NIEMALS 0");

  const r6 = computeFcfTTM([]);
  expect(r6, null, "computeFcfTTM: leeres Array -> null");

  const r7 = computeFcfTTM(undefined);
  expect(r7, null, "computeFcfTTM: undefined -> null (kein Crash)");
}

console.log("\n=== A4: Segment-Alias-Dedup (WORK_IMPLEMENTIERUNG_OFFEN.md A4) ===");
{
  expect(normalizeSegmentAliasKey("AWS"), "aws", "normalizeSegmentAliasKey('AWS') -> 'aws'");
  expect(normalizeSegmentAliasKey("Amazon Web Services"), "aws", "normalizeSegmentAliasKey('Amazon Web Services') -> 'aws' (gleicher Key wie 'AWS')");
  expect(normalizeSegmentAliasKey("Amazon Web Services (AWS)"), "aws", "normalizeSegmentAliasKey('Amazon Web Services (AWS)') -> 'aws'");
  expect(normalizeSegmentAliasKey("North America"), "northamerica", "normalizeSegmentAliasKey('North America') bleibt unveraendert (kein Alias-Treffer)");
  expect(normalizeSegmentAliasKey("Thawson Inc"), "thawsoninc", "normalizeSegmentAliasKey('Thawson Inc') -- 'aws' als Teilstring in 'Thawson' matcht NICHT (Wortgrenze)");

  // AMZN-Test aus dem Ticket: 'AWS' Produkt-Segment vs. 'Amazon Web Services'
  // Geo-/Alt-Segment werden als Duplikat erkannt und aus geoWithoutOverlap gefiltert.
  const revenueSegments = [
    { name: "AWS", revenue: 100e9 },
    { name: "North America", revenue: 200e9 },
    { name: "International", revenue: 50e9 },
  ];
  const rawGeo = [
    { name: "Amazon Web Services", revenue: 100e9 },
    { name: "United States", revenue: 220e9 },
    { name: "Germany", revenue: 15e9 },
  ];
  const geoSegmentsClean = dedupeSegmentsByName(rawGeo);
  const productKeys = new Set(revenueSegments.map(s => normalizeSegmentAliasKey(s.name)));
  const geoWithoutOverlap = geoSegmentsClean.filter(g => !productKeys.has(normalizeSegmentAliasKey(g.name)));
  expectTrue(!geoWithoutOverlap.find(g => g.name === "Amazon Web Services"), "AMZN: 'Amazon Web Services' (Geo) wird durch 'AWS' (Produkt) ueberdeckt und entfernt");
  expectTrue(!!geoWithoutOverlap.find(g => g.name === "United States"), "AMZN: 'United States' bleibt in geoWithoutOverlap (kein Produkt-Alias)");
  expect(geoWithoutOverlap.length, 2, "AMZN: geoWithoutOverlap hat nur noch 2 Zeilen (US, Germany) statt 3");

  // dedupeSegmentsByName selbst: zwei Zeilen mit Alias-Namen im selben Array werden zu einer.
  const mixed = dedupeSegmentsByName([
    { name: "AWS", revenue: 90e9 },
    { name: "Amazon Web Services", revenue: 100e9 },
  ]);
  expect(mixed.length, 1, "dedupeSegmentsByName: 'AWS' + 'Amazon Web Services' im selben Array -> 1 Zeile");
  expect(mixed[0]?.revenue, 100e9, "dedupeSegmentsByName: behaelt den Eintrag mit hoeherem Revenue (100e9 statt 90e9)");
}

console.log("\n=== Coverage-Lift: unmatched FMP-Labels (Name-only, kein desc-Fallback) ===");
{
  const cases: Array<{ name: string; desc?: string; label: string | null; size?: number }> = [
    { name: "Advertising", label: "Global Digital Advertising", size: 1000 },
    { name: "YouTube", label: "Global Digital Advertising", size: 1000 },
    { name: "More Personal Computing", label: "Global PC & Gaming Market", size: 400 },
    { name: "Online Stores", desc: "amazon web services cloud azure", label: "Global E-Commerce", size: 6300 },
    { name: "E-Commerce", label: "Global E-Commerce", size: 6300 },
    { name: "Data Center", desc: "gaming gpu", label: "Global AI/Data Center Infrastructure", size: 500 },
    { name: "HPC (AI & Data Center)", label: "Global AI/Data Center Infrastructure", size: 500 },
    { name: "High Performance Computing", label: "Global AI/Data Center Infrastructure", size: 500 },
    { name: "Infrastructure Software", label: "Global AI/Data Center Infrastructure", size: 500 },
    { name: "Foundry", label: "Global Semiconductor", size: 850 },
    { name: "Pharmaceuticals", desc: "cloud software", label: "Global Pharmaceuticals", size: 1700 },
    { name: "Fashion & Leather Goods", label: "Global Personal Luxury Goods", size: 380 },
    { name: "Wines & Spirits", label: "Global Premium Wines & Spirits", size: 500 },
    { name: "Perfumes & Cosmetics", label: "Global Prestige Beauty", size: 430 },
    { name: "Watches & Jewelry", label: "Global Luxury Watches & Jewelry", size: 100 },
    { name: "Selective Retailing", label: "Global Selective/Specialty Retail", size: 500 },
    { name: "Automotive", label: "Global Automotive", size: 3000 },
    { name: "Subscription Services", label: "Global Streaming & Digital Media", size: 700 },
    { name: "Payment Services", label: "Global FinTech", size: 350 },
    { name: "Devices", label: "Global PC & Gaming Market", size: 400 },
    { name: "Server Products and Cloud Services", label: "Global Cloud Computing", size: 1500 },
    // Bewusst unmatched: nacktes server, Services, iPhone, medical devices, bare infrastructure.
    { name: "Server", desc: "azure cloud", label: null },
    { name: "Services", desc: "apple cloud services", label: null },
    { name: "iPhone", desc: "Apple ... cloud ...", label: null },
    { name: "Medical Devices", label: null },
    { name: "Infrastructure", label: null },
    { name: "Third-Party Seller Services", label: null },
  ];
  for (const c of cases) {
    const r = matchSegmentTAM(c.name, c.desc);
    if (c.label == null) {
      expectTrue(r.matched === false && r.tamSize === null, `Coverage-Lift: '${c.name}' bleibt unmatched`);
    } else {
      expectTrue(r.matched === true && r.tamLabel === c.label && r.tamSize === c.size, `Coverage-Lift: '${c.name}' -> ${c.label} $${c.size}B`);
    }
  }
}

{
  // NVDA-artiger Mix: Data Center ist der bisher unmatched Block. Mit dem
  // AI-Pool steigt Coverage ueber 70, Share von 80/500 = 16% < 25 -> ok.
  const segments = [
    { name: "Data Center", revenue: 80e9, percentage: 80, growth: 40 },
    { name: "Gaming", revenue: 10e9, percentage: 10, growth: 5 },
    { name: "Automotive", revenue: 5e9, percentage: 5, growth: 10 },
    { name: "OEM and Other", revenue: 5e9, percentage: 5, growth: 0 },
  ];
  const result = generateTAMAnalysis("Technology", "Semiconductors", "designs gaming gpus and data center accelerators", 100e9, 30, segments);
  const dc = result.segments?.find((s: any) => s.segmentName === "Data Center");
  expectTrue(!!dc && dc.tamLabel === "Global AI/Data Center Infrastructure" && dc.marketShare === 16, "NVDA 'Data Center' Share 80/500 = 16% (< 25, nicht Cloud)");
  expectTrue((result.coveragePct ?? 0) >= 70, `NVDA-Mix Coverage >= 70 (ist: ${result.coveragePct})`);
  expect(result.quality, "ok", "NVDA-Mix mit Data Center + Gaming + Auto -> quality 'ok'");
  expectTrue(result.tamTotal !== null && result.tamTotal !== 896, "NVDA-Mix liefert einen Segment-TAM, nicht den MSFT-896-Dummy");
}

{
  // AMZN-Mix knackt 70 ohne Third-Party (unmatched) und ohne desc-Fallback.
  const segments = [
    { name: "Online Stores", revenue: 220e9, percentage: 40, growth: 8 },
    { name: "Third-Party Seller Services", revenue: 165e9, percentage: 30, growth: 12 },
    { name: "Amazon Web Services", revenue: 100e9, percentage: 18, growth: 19 },
    { name: "Advertising", revenue: 65e9, percentage: 12, growth: 20 },
  ];
  const result = generateTAMAnalysis("Consumer Cyclical", "Internet Retail", "amazon web services cloud retail", 550e9, 11, segments);
  expectTrue((result.coveragePct ?? 0) >= 70, `AMZN-Mix Coverage >= 70 (ist: ${result.coveragePct})`);
  expect(result.quality, "ok", "AMZN Online Stores + AWS + Advertising -> quality 'ok'");
  const stores = result.segments?.find((s: any) => s.segmentName === "Online Stores");
  expectTrue(!!stores && stores.tamLabel === "Global E-Commerce", "AMZN-Mix 'Online Stores' bleibt E-Commerce trotz Cloud in der Beschreibung");
  const third = result.segments?.find((s: any) => s.segmentName === "Third-Party Seller Services");
  expectTrue(!!third && third.matched === false, "AMZN 'Third-Party Seller Services' bleibt unmatched (kein Services-Fallback)");
}

console.log(`\n=== Ergebnis (final): ${passed} bestanden, ${failed} fehlgeschlagen ===`);
if (failed > 0) {
  process.exit(1);
}
