import { z } from "zod";
import type { BiasFixPayload, CatalystSource } from "./bias-fixes";
import type { AnalysisDataSource } from "./data-source";

// === Request Schema ===
export const analyzeRequestSchema = z.object({
  ticker: z.string().min(1).max(32).toUpperCase(),  // 32 deckt internationale Ticker ab: BAJAJ-AUTO.NS, 600519.SS, 0700.HK, etc.
  useLLM: z.boolean().optional().default(false), // KI-Katalysatoren toggle
  force: z.boolean().optional().default(false), // Bypass cache and re-fetch live data
  // Auftrag 09.08.2026 ("Peer-Liste nachziehbar"): manuelle Peer-Ergaenzung/
  // -Entfernung, additiv zur Auto-Peer-Auswahl. Kein Ticker-Hardcode im Core --
  // der User kann JEDEN fehlenden Wettbewerber nachziehen (z.B. LLY bei NVO),
  // nicht nur einen vordefinierten. Leere/fehlende Listen -> unveraendertes
  // Verhalten (reine Auto-Auswahl wie bisher).
  peerOverrides: z.object({
    add: z.array(z.string().min(1).max(20)).max(8).optional().default([]),
    remove: z.array(z.string().min(1).max(20)).max(8).optional().default([]),
  }).optional(),
});

export type AnalyzeRequest = z.infer<typeof analyzeRequestSchema>;

// === Response Types ===
export interface AnalystPT {
  median: number;
  high: number;
  low: number;
  count: number;
}

export interface Ratings {
  buy: number;
  hold: number;
  sell: number;
  /** "grade-events" when a grade row has no analyst or firm name. */
  basis?: "analysts" | "grade-events";
}

export interface HistoricalPrice {
  date: string;
  close: number;
}

export interface TAMSegment {
  segmentName: string; // e.g. "Intelligent Cloud"
  segmentRevenue: number; // Segment revenue in $B
  segmentGrowth: number | null; // Segment YoY growth % — null = keine Vorjahreszahl (NIEMALS 0 als Platzhalter)
  segmentShare: number; // % of total company revenue
  tamSize: number | null; // TAM for this segment in $B — null wenn unmatched (A1 Qualitaetstor)
  tamLabel: string | null; // e.g. "Global Cloud Computing" — null wenn unmatched
  tamCAGR: number | null; // Industry CAGR for this segment — null wenn unmatched
  marketShare: number | null; // Segment revenue / TAM % — null wenn unmatched
  outperforming: boolean | null; // Segment growing faster than its TAM CAGR? null wenn unmatched/keine Wachstumsrate
  /** A1: true nur wenn ein TAM_ALIASES-Eintrag den Segmentnamen getroffen hat (kein desc-Fallback mehr). */
  matched?: boolean;
  /** A1: Segment-Marktanteil > TAM_SHARE_WARN (25%) — Hinweis-Badge, keine harte Fehlermeldung. */
  shareWarning?: boolean;
}

export interface TAMAnalysis {
  tamTotal: number | null; // Weighted total TAM in $B — null wenn quality==='unreliable' oder coveragePct<=0
  tamLabel: string; // Primary TAM label
  tamCAGR: number | null; // Weighted average industry CAGR % — null wenn tamTotal null ist
  companyGrowth: number | null; // Company revenue growth % — null wenn kein Konzernumsatz (companyDataMissing)
  companyRevenue: number | null; // Company revenue in $B — null wenn kein Konzernumsatz
  marketShare: number | null; // Company share of weighted TAM in % — null wenn tamTotal null ist
  tamSource: string; // Source description
  outperforming: boolean | null; // Company growing faster than weighted TAM CAGR? null wenn tamCAGR null ist
  segments?: TAMSegment[]; // Per-segment TAM breakdown (if revenue segments available)
  /** Umsatzgewichtetes Wachstum aus den ECHTEN Segment-YoY-Raten. null = keine Segment-Vorjahresdaten. */
  segmentWeightedGrowth?: number | null;
  /** Anteil des Umsatzes (%), fuer den eine echte Segment-Wachstumsrate vorliegt (Abdeckung der Gewichtung). */
  segmentGrowthCoveragePct?: number;
  /** A1 Qualitaetstor (assessTamQuality): 'ok' | 'weak' | 'unreliable'. Fehlt bei aelteren Cache-Eintraegen. */
  quality?: 'ok' | 'weak' | 'unreliable';
  /** A1: Anzahl unterschiedlicher TAM-Labels unter den gematchten Segmenten. */
  distinctLabels?: number;
  /** A1: Umsatzanteil (%) mit matched===true — Basis fuer das Qualitaetstor. */
  coveragePct?: number;
  /** A1: mindestens ein Segment hat marketShare > TAM_SHARE_WARN (25%). */
  shareWarning?: boolean;
  /** Follow-up #271: 'no-revenue' = kein Konzernumsatz (z.B. Yahoo-only). tamTotal, companyGrowth, companyRevenue,
   *  marketShare, outperforming sind dann null (n/a), nie 0/Sektor-Default. */
  companyDataMissing?: 'no-revenue';
}

export interface PeerCompany {
  ticker: string;
  name: string;
  pe: number | null;
  peg: number | null;
  ps: number | null; // Price/Sales
  pb: number | null; // Price/Book
  epsGrowth1Y: number | null; // EPS Growth 1Y %
  epsGrowth5Y: number | null; // EPS Growth 5Y CAGR %
  marketCap: number | null;
  revenueGrowth: number | null;
  /** Return on Invested Capital in % (FMP returnOnInvestedCapital × 100). null = nicht berechenbar. */
  roic?: number | null;
  /** Fiskaljahr der ROIC-Zahl, z.B. "2025" — zeigt Datenaktualität in der UI. */
  roicFiscalYear?: string | null;
  /** Auftrag 05.08.2026: arithmetischer Durchschnitt der ROIC-Werte der letzten
   *  bis zu 5 Geschaeftsjahre (nur Jahre mit echtem numerischem Wert, negative
   *  Werte/0 zaehlen normal). null, wenn < 3 Jahre verfuegbar — UI zeigt dann
   *  "n/a", niemals 0 %. */
  roic5Y?: number | null;
  /** Anzahl der Jahre, die tatsaechlich in roic5Y eingeflossen sind (0, 3, 4 oder 5) — fuer den UI-Tooltip. */
  roic5YYearsUsed?: number;
  /** PR B Peer-Selection (Filter-Tabs): FMP-Profil-Branche aus den in peer-adaptive bereits geladenen
   *  2-Hop-Profilen, kein Extra-Call. null = kein Profil (z.B. manuell hinzugefuegter Peer) → UI „n/a“.
   *  Feld fehlt = Server ohne Profil-Map (Altdaten). Nur Ansicht/Filter, nicht score-wirksam. */
  industry?: string | null;
  /** wie industry, FMP-Profil-Sektor. */
  sector?: string | null;
  /** Peer-Variante A: Forward-KGV (Kurs / EPS-Konsens nächstes GJ, shared/peer-forward-pe.ts). null = nicht verfügbar
   *  oder Währung nicht sicher → Ansicht fällt auf pe (trailing) zurück. Nur Ansicht/Filter, nicht score-wirksam. */
  forwardPe?: number | null;
  /** F1-17: Dividendenrendite in % aus der bereits geladenen FMP-Ratios-Zeile (normalizeDividendYieldPct).
   *  null = Feld fehlt (nicht 0). 0 = keine Dividende. Nur Anzeige in Sektion 6, nicht score-wirksam. */
  dividendYield?: number | null;
}

export type WarningSeverity = 'critical' | 'warning' | 'info';

export interface ConsistencyWarning {
  id: string; // e.g. 'dcf-implausible', 'margin-mismatch'
  severity: WarningSeverity;
  title: string;
  detail: string;
}

export interface EpsDataPoint {
  year: number; // e.g. 2020, 2021, ...
  eps: number;
  isEstimate: boolean; // true for forward estimates
}

/**
 * Relativ-Scoring (RELATIVE_GROWTH) nur bei peerMaterial und |Peers| ≥ 3.
 * banner ist der sichtbare Hinweis „Peer-Set unvollständig“, sonst null.
 */
export interface PeerSetStatus {
  peerMaterial: boolean;
  peerCount: number;
  relativeApplies: boolean;
  banner: string | null;
}

export interface PeerComparison {
  subject: PeerCompany; // The analyzed stock itself
  peers: PeerCompany[]; // 4-6 competitor peers
  peerAvg: {
    pe: number | null;
    peg: number | null;
    ps: number | null;
    pb: number | null;
    epsGrowth1Y: number | null;
    epsGrowth5Y: number | null;
    /** Peer-Durchschnitt des ROIC (FY), in %. Additiv — war zuvor bereits in
     *  news-peers.ts befuellt, aber nicht im Schema deklariert. */
    roic?: number | null;
    /** Peer-Durchschnitt des ROIC 5Y, in %. Auftrag 05.08.2026. */
    roic5Y?: number | null;
  };
  sectorMedian: { // Damodaran sector medians
    pe: number | null;
    peg: number | null;
    ps: number | null;
    pb: number | null;
    epsGrowth: number | null;
    sectorName: string;
    /** F1-17: Median-Dividendenrendite des Sektors in %. Damodaran-Profil liefert das heute nicht → UI „n/a — Grund“. Nicht score-wirksam. */
    dividendYield?: number | null;
  };
  // EPS history for chart
  epsHistory?: EpsDataPoint[]; // Subject's historical + estimated EPS
  peerAvgEpsHistory?: EpsDataPoint[]; // Peer average EPS (where available)
}

export interface NewsItem {
  title: string;
  source: string;
  pubDate: string; // ISO date string
  url: string;
  relativeTime: string; // e.g. "vor 2 Std.", "vor 3 Tagen"
  sentiment?: 'bullish' | 'bearish' | 'neutral'; // LLM-scored
  sentimentScore?: number; // -1.0 (very bearish) to +1.0 (very bullish)
  matchedCatalyst?: string; // Name of the catalyst this news relates to (K1-K5)
  matchedCatalystIdx?: number; // Index of matched catalyst (0-4)
}

export interface CatalystDeepDive {
  unternehmenskontext: string;   // Warum dieser Katalysator für dieses Unternehmen spezifisch relevant ist
  posHerleitung: string;         // Begründung der PoS% - unternehmensspezifische Faktoren
  bewertungsauswirkung: string;  // Konkrete Auswirkung auf Umsatz, Margen, FCF oder DCF
  marktumfeld: string;           // Externe Treiber: Wettbewerb, Regulation, Macro-Kontext
  risiken: string;               // Konkrete Risiken die diesen Katalysator verhindern könnten
  unterschaetzt: boolean;        // Ist Brutto-Upside unterschaetzt gegenueber Konsensus?
}

export interface Catalyst {
  name: string;
  timeline: string;
  pos: number; // Probability of Success %
  bruttoUpside: number; // Gross upside %
  einpreisungsgrad: number; // Pricing-in degree %
  nettoUpside: number; // Net upside (calculated)
  gb: number; // Weighted contribution (calculated)
  context?: string; // Business-model-specific context text explaining what needs to happen
  deepDive?: CatalystDeepDive; // LLM-generated per-catalyst deep dive (Section 15)
  // News-Sentiment linkage
  newsSentiment?: 'bullish' | 'bearish' | 'neutral' | 'mixed'; // Aggregated news sentiment for this catalyst
  newsCount?: number; // Number of news items linked to this catalyst
  tags?: string[]; // Optional tags e.g. ["gov-spending", "capex-tailwind"]
  posAdjustment?: number; // PoS adjustment from news sentiment (e.g. +5 or -5)
  posOriginal?: number; // Original PoS before news adjustment

  // WORK_REVERSE_DCF_BRIDGE.md Teil 3 — additive Fiscal-/Program-Felder.
  // Generischer string statt Fix-Enum (Spezifikation: "keine Fixnamen-Enum-Beschraenkung noetig").
  type?: 'fiscal' | 'capacity' | string;
  confidence?: 'low' | 'medium' | 'high';
  source?: { url: string; publishedAt: string; snippet: string };
  status?: 'announced' | 'legislated' | 'funded' | 'deploying' | 'expired';
  probability?: number; // 0-1
  addressableVolume?: number; // USD, adressierbares Programmvolumen (falls quantifizierbar)
  epsImpact?: number; // $ pro Aktie, analog server/regulatory.ts Muster
  startYear?: number;
  endYear?: number;

  // Auftrag 08.08.2026 ("Live-These + Thesis-Score + Katalysatoren"): explizites
  // Flag statt Heuristik (z.B. llmModelUsed leer) -- eindeutig fuer UI, These-
  // Generierung und Baustein-E-Deckelung. true = Template-/Fallback-Katalysator
  // (generateCatalysts()), false = firmenspezifischer LLM-Output
  // (generateCatalystsAndMatchNews()).
  generic?: boolean;
  /** Bias-Fix K5: "negative" schließt den Katalysator aus der positiven GB-Summe aus. */
  direction?: "positive" | "negative" | string;
  /** "▼" = Downside-Katalysator (Variante A), "▲" = Upside. */
  flag?: string;
}

export interface Risk {
  name: string;
  category: "Binary" | "Gradual" | "Correlated";
  ew: number; // Expected probability %
  impact: number; // Impact %
  expectedDamage: number; // Expected damage % (calculated)
  explanation?: RiskExplanation; // Optional LLM-generated deep-dive
}

export interface RiskExplanation {
  kontext: string;               // 1. Risiko-Kontext: Warum relevant?
  gewichtungsBegrundung: string; // 2. Begruendung EW% & Impact%
  bewertungsAuswirkung: string;  // 3. Auswirkungen auf Bewertung (DCF, Margen, FCF)
  mitigation: string;            // 4. Gegenmassnahmen / Mitigation
  gesamtEinschaetzung: string;   // 5. Gesamteinschaetzung Kritikalitaet
  unterschaetzt: boolean;        // Ist das Risiko im Expected Damage unterschaetzt?
}

export interface DCFScenario {
  name: string;
  wacc: number;
  g1: number;
  g2: number;
  terminalG: number;
  fcfBase: number;
  haircut: number;
  result: number;
}

export interface SectorProfile {
  sector?: string;
  cycleClass: string;
  politicalCycle: string;
  waccScenarios: { kons: number; avg: number; opt: number };
  growthAssumptions: { g1: number; g2: number; terminal: number };
  macroSensitivity: {
    interestUp: { wacc: string; dcf: string };
    interestDown: { wacc: string; dcf: string };
    fiscalUp: string;
    fiscalDown: string;
    geoUp: string;
    geoDown: string;
  };
  regulatoryNotes: string;
  geopoliticalRisks?: {
    event: string;
    impact: string;
    exposure: "Hoch" | "Mittel" | "Niedrig";
  }[];
}

// === NEW: OHLCV and Technical Analysis Types ===
export interface OHLCVPoint {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface MADataPoint {
  date: string;
  close: number;
  ma200?: number;
  ma100?: number;
  ma50?: number;
  ma20?: number;
  ema26?: number;
  ema12?: number;
  ema9?: number;
}

export interface MACDDataPoint {
  date: string;
  macd?: number;
  signal?: number;
  histogram?: number;
}

export interface TradingSignal {
  date: string;
  type: "buy" | "sell";
  reason: string;
  price: number;
}

export interface TechnicalStatus {
  priceAboveMA200: boolean;
  ma50AboveMA200: boolean;
  macdAboveZero: boolean;
  macdRising: boolean;
  buySignal: boolean;
  ma200Value?: number;
  ma50Value?: number;
  macdValue?: number;
  signalValue?: number;
}

export interface TechnicalIndicators {
  maData: MADataPoint[];
  macdData: MACDDataPoint[];
  signals: TradingSignal[];
  currentStatus: TechnicalStatus;
}

/** Unterpunkt einer Porter-Kraft. Threat 1–5 (1 = geringste Bedrohung, 5 = höchste). */
export interface PorterSubScore {
  label: string;
  score: number;
}

export interface PorterForce {
  name: string;
  /**
   * Threat-Band auf der Skala 1–5 (niedriger = geringere Bedrohung):
   * Low = 1–2, Medium = 3, High = 4–5.
   */
  rating: "Low" | "Medium" | "High";
  /** Threat 1–5. Mit subScores: gerundeter Mittelwert der Unterpunkte, danach Clamp. */
  score: number;
  reasoning: string;
  /** Optionale Unterpunkte, aus denen `score` abgeleitet wird. */
  subScores?: PorterSubScore[];
}

export interface MoatAssessment {
  overallRating: string; // Wide, Narrow, None
  moatSources: string[];
  porterForces: PorterForce[];
  businessModelStrength: string;
  sustainabilityRating: string; // 1-5 stars as text
  // Qualitative chip only (§13 Moat-Quellen). false/undefined → UI renders nothing.
  // Does not change moat score, Lynch class, or DCF.
  hasEcosystem?: boolean;
  ecosystemNote?: string;
}

// === Currency Conversion Info ===
export interface CurrencyInfo {
  reportedCurrency: string; // e.g. "EUR", "CNY", "GBP"
  tradingCurrency: string; // usually "USD" for US-listed ADRs
  fxRate: number; // e.g. 1.08 for EUR→USD
  fxPair: string; // e.g. "EURUSD"
  converted: boolean; // true if financials were converted
  note: string; // explanation for user
}

// === PESTEL Analysis ===
export interface PESTELFactorItem {
  name: string;
  impact: "Positiv" | "Neutral" | "Negativ"; // Generic macro impact
  stockCorrelation: "Positiv" | "Neutral" | "Negativ"; // Stock-specific: e.g. defense stock BENEFITS from conflict
  stockCorrelationNote: string; // Short explanation of WHY this is positive/negative for THIS stock
  severity: "Hoch" | "Mittel" | "Niedrig";
  description: string;
}

export interface PESTELFactor {
  category: "Political" | "Economic" | "Social" | "Technological" | "Environmental" | "Legal";
  categoryDE: string; // German label
  icon: string;
  factors: PESTELFactorItem[];
  regionalOutlook: string; // Macro outlook for this category
  exposureRating: "Hoch" | "Mittel" | "Niedrig";
}

export interface PESTELAnalysis {
  factors: PESTELFactor[];
  overallExposure: "Hoch" | "Mittel" | "Niedrig";
  macroSummary: string; // Short macro outlook summary
  geopoliticalScore: number; // 1-10 exposure score
  interestRateOutlook: string; // Zinsen-Ausblick
  capitalCostImpact: string; // Kapitalkosten-Auswirkung
}

export interface CatalystReasoning {
  whyInteresting: string;
  keyDrivers: string[];
  timingRationale: string;
}

// === Revenue Segments ===
export interface RevenueSegment {
  name: string;           // Segment name (e.g. "AWS", "Advertising", "Online Stores")
  revenue: number;        // Revenue in reporting currency
  percentage: number;     // Percentage of total revenue
  growth?: number | null; // YoY growth % — null = keine Vorjahreszahl berichtet (NIEMALS 0 als Platzhalter)
  prevRevenue?: number;   // Umsatz der Vergleichsperiode (Nachvollziehbarkeit der YoY-Rate)
  // NEW (Segment-Fallback-Pipeline, 2026-08): provenance metadata so the UI can
  // show "Quelle: FMP" vs. "Quelle: 10-K FY2025" instead of a silent number.
  // Optional + additive — never renames/removes the fields above.
  source?: "fmp" | "sec" | "curated"; // where this row's numbers came from
  fiscalYear?: string;     // e.g. "FY2025" or "2025-06-30" — reporting period label
  /** Berichtswährung einer kuratierten Zeile. */
  reportedCurrency?: string;
  /** Accession und URL. Kuratiert heißt: belegt, aber kein Live-Messwert. */
  filingSource?: string;
  /** Betrag aus dem Bericht, in filingAmountUnit. Nicht der auf den Konzernumsatz skalierte Wert. */
  filingRevenue?: number;
  filingAmountUnit?: string;
  /** Dimension aus dem Bericht, z. B. Geschäftssegment. */
  segmentDimension?: string;
  // Management-Score-Fix (05.08.2026): Umsatzanteil (%) dieses Segments in der
  // VORPERIODE — noetig fuer ΔSegment-Anteil (S_Segment.S_Share). undefined,
  // wenn keine Vorperiode gefunden wurde (kein Fake-0).
  prevPercentage?: number;
  yoyChangePercent?: number; // YoY revenue change in % (distinct from `growth`, which some
                              // older callers already populate with a slightly different basis)
}

// === Macro Correlation Section ===
export interface MacroCorrelation {
  name: string;           // e.g. "ISM Manufacturing PMI", "WTI Crude Oil", "S&P 500"
  category: "Index" | "Commodity" | "Macro-Indikator" | "Währung" | "Edelmetall" | "Industriemetall" | "Crypto";
  correlation: "Positiv" | "Neutral" | "Negativ" | "Invers";
  strength: "Stark" | "Moderat" | "Schwach";
  mechanism: string;      // Why this correlation exists for this stock
  currentLevel?: string;  // Current value of the indicator
}

export interface MacroCorrelations {
  correlations: MacroCorrelation[];
  overallMacroSensitivity: "Hoch" | "Mittel" | "Niedrig";
  keyInsight: string;     // One-sentence summary of most important macro relationship
}

/**
 * Fragilitätsindex, nur Anzeige.
 * K4 übernimmt den Porter-Avg.-Score aus S13 (`moatAssessment.porterForces[].score`,
 * Bedrohung 1–5). Die 0–100-Abbildung liegt nicht im Schema, sondern in
 * `shared/fragility-k4.ts`. `diagnosticOnly` und `raw` gibt es nicht:
 * K4 zählt in der Indexzahl mit, sobald das Referenzset den Index freigibt.
 */
export type FragilitySource = "fmp" | "curated" | "sec-llm" | "sec-xbrl";

/** Ampel. Setzt der Server aus den Schwellen des Referenzsets. Die UI rechnet sie nicht. */
export type FragilityLevel = "low" | "mid" | "high";

export interface FragilityComponent {
  status: "ok" | "na";
  /** Pflicht bei status "na". Deutsch, ohne Ersatzwert. */
  reason?: string;
  source: FragilitySource | null;
  /** z. B. "20-F 2025" oder "S13 Porter". */
  sourceLabel?: string;
  /** Nur K1. */
  basis?: "Produktaufschlüsselung" | "Segmente";
  /**
   * 0–100, höher = fragiler. null bei na.
   * K1–K3: Perzentil gegen das eingefrorene Referenzset (Rechenkern, noch nicht da).
   * K4: lineare Abbildung des Porter-Avg.-Scores, kein Perzentil.
   */
  percentile: number | null;
  flags?: string[];
}

export interface FragilityReference {
  version: string;
  /** ISO-Datum des Einfrierens. null, solange das Set fehlt. */
  asOf: string | null;
  /** Anzahl Firmen im Set. 0, solange es fehlt. Keine erfundene Stichprobe. */
  n: number;
  /**
   * Indexwert an P50 (`yellow`) und P75 (`red`) der Verteilung im Set.
   * null, solange kein eingefrorenes Set vorliegt.
   */
  thresholds: { yellow: number; red: number } | null;
}

export interface FragilityIndex {
  status: "ok" | "na" | "error";
  /** 0–100, höher = fragiler. null bei na oder error. */
  value: number | null;
  level: FragilityLevel | null;
  naReason?: string;
  /** 0–1, Summe der Gewichte belegter Komponenten. */
  coverage: number;
  weights: { k1: number; k2: number; k3: number; k4: number };
  reference: FragilityReference;
  components: {
    k1: FragilityComponent;
    k2: FragilityComponent;
    k3: FragilityComponent;
    k4: FragilityComponent;
  };
  /** Kurz, ohne Stacktrace. Nur bei status "error". */
  error?: string;
}

export interface StockAnalysis {
  // Section 1: Data & Plausibility
  ticker: string;
  companyName: string;
  exchange: string;
  sector: string;
  industry: string;
  description: string;
  currentPrice: number;
  priceTimestamp: string;
  currency: string;
  marketCap: number; // DCF-FX/Tester #252-Prod: bei dataSource "yahoo" zur Laufzeit auch null (= n/a); Typ bewusst number, Leser geprüft
  sharesOutstanding: number;

  // Analyst data
  analystPT: AnalystPT;
  ratings: Ratings;

  // Earnings
  epsTTM: number;
  epsAdjFY: number;
  epsConsensusNextFY: number;
  epsGrowth5Y: number;
  /** False when epsGrowth5Y fell back to revenue growth because EPS history could not form a CAGR. */
  epsCagrFromIncome?: boolean;

  // Valuation metrics
  peRatio: number;
  forwardPE: number;
  pegRatio: number;
  peg?: number | null;
  lynchClass?: string;      // 'slow_grower' | 'stalwart' | 'fast_grower' | 'cyclical' | 'turnaround' | 'asset_play'
  lynchPEGBasis?: string;   // Erklärung welche Methode verwendet wurde
  evEbitda: number;
  beta5Y: number;
  /** Aktuelles Beta: letzte 252 Handelstage täglich gegen SPY. Nicht das Mehrjahres-Beta des Profils und nicht der DCF-Input. */
  betaLive?: number | null;
  fcfTTM: number;
  fcfMargin: number;
  /** A3 (WORK_SECTION4_DATA_BUGS.md §4): false wenn weder freeCashFlow noch
   * OCF-|capex| in irgendeiner der bis zu 3 Cashflow-Perioden einen
   * plausiblen (!=0) Wert ergaben -- UI kann dann n/a statt $0 anzeigen. */
  fcfAvailable?: boolean;
  /** Infra / Alternatives / RE / Asset Management: GAAP-FCF is capex-distorted. */
  fcfCapexHint?: string;
  /** Alternatives: FRE, DE, FBC, fundraising and deployable capital outrank GAAP-FCF and GAAP-P/E. */
  alternativesMetricsNote?: string;
  /** Datenaktualität Section 1: nächster bestätigter FMP-Earnings-Termin. */
  nextEarningsDate?: string | null;
  nextEarningsTime?: string;
  nextEarningsIsEstimate?: boolean;
  lastReportedQuarter?: string | null;
  /** FCF-Yield nach derselben FCF-TTM/Market-Cap-Definition wie Section 1. */
  fcfYield?: number | null;
  fcfYieldYoyPp?: number | null;
  fcfYieldYoyAvailable?: boolean;
  /** Trailing Dividendenrendite in % (FMP quote/ratios, in analyze-route schon auf % normiert). 0 = keine Dividende. */
  dividendYield?: number | null;
  fcfMarginYoyPp?: number | null;
  fcfMarginYoyAvailable?: boolean;
  revenue: number;
  ebitda: number;
  operatingIncome: number;
  netIncome: number;
  totalDebt: number;
  cashEquivalents: number;
  enterpriseValue: number;

  // Historical price data
  historicalPrices: HistoricalPrice[];

  // Sector averages
  sectorAvgPE: number;
  sectorAvgForwardPE: number;
  sectorAvgEVEBITDA: number;
  sectorAvgPEG: number;

  // Financial Statements Summary
  financialStatements?: {
    incomeStatement: {
      revenue: number; revenueGrowth: number;
      grossProfit: number; grossMargin: number;
      operatingIncome: number; operatingMargin: number;
      netIncome: number; netMargin: number;
      ebitda: number; ebitdaMargin: number;
      eps: number; epsGrowth: number;
    };
    balanceSheet: {
      totalAssets: number; totalLiabilities: number; totalEquity: number;
      cashEquivalents: number; totalDebt: number; netDebt: number;
      debtToEquity: number; currentRatio: number;
    };
    cashFlow: {
      operatingCashFlow: number; capex: number; fcf: number;
      fcfMargin: number; fcfPerShare: number;
      capexWarning?: string;
    };
    health: 'Excellent' | 'Good' | 'Moderate' | 'Weak' | 'Critical';
    healthReasons: string[];
  };

  /**
   * Optionaler Ausweis der Bilanz-Kalibrierung. Alte Cache-Einträge ohne das Feld
   * bleiben gültig. Die Anzeige rechnet Stufe, WACC, g1 und Terminal aus
   * financialStatements.health neu und liest hier keinen gespeicherten Zielwert.
   */
  calibration?: {
    lage: number;
    waccAddPp: number;
    g1Before: number;
    g1After: number;
    terminalBefore: number;
    terminalAfter: number;
    tvSharePct: number | null;
  };

  // TAM Analysis
  tamAnalysis?: TAMAnalysis;

  /** Scoring-Pipeline-Ergebnis (WORK_SCORING_VORLAGE.md §0 + §17) — serverseitig
   * aus echten Analyse-Daten berechnet (server/scoring-integration.ts). Optional:
   * fehlt bei alten Cache-Einträgen, die vor der Verdrahtung erzeugt wurden. */
  scoring?: {
    finalScore: number;
    rawScore: number;
    qualityScore: number;
    trendMultiplier: number;
    cappedBy: string | null;
    gates: Array<{ id: string; active: boolean; cap: number; severity: string; rationale: string }>;
    gateInputs: {
      impliedGrowthPercent: number | null;
      realizedGrowth8QPercent: number | null;
      realizedGrowthMethod: string;
      realizedGrowthQuartersUsed: number;
      marginDeltaYoYPp: number | null;
      relativeGrowthDeltaYoYPp: number | null;
      /** false = RELATIVE_GROWTH nicht score-wirksam (peerMaterial-Gate). Fehlt bei älteren Einträgen. */
      relativeScoreApplies?: boolean;
      inventoryDaysDeltaYoYPct: number | null;
    };
    fiscal: { qualifies: boolean; evPercent: number; reasons: string[] };
    conflictTexts: string[];
  };

  /**
   * signal_v1 from the existing §9 rule, only when the price series was filled
   * from the home listing. value null names the missing input in reason.
   * Absent on an unfilled series.
   */
  signalV1?: {
    value: "Buy" | "Accumulate" | "Hold" | "Reduce" | "Avoid" | null;
    reason: string | null;
  };

  /** Sprint D3 (WORK_REVERSE_DCF_BRIDGE.md Teil 3, §3.2–§3.6) — additiver,
   * separater Fiscal-DCF-Overlay auf den FORWARD-FCF-Pfad. Befuellt NUR wenn
   * ein qualifizierendes Fiskalprogramm (status ∈ {legislated,funded,deploying},
   * confidence=high, isProgramActive) UND eine belastbare, dokumentierte
   * companyShare/volumeUsdBn-Quelle vorliegen — sonst bleibt dieses Feld
   * undefined (KEIN geratener Wert, Zahlen-Prinzip). Beeinflusst NIEMALS
   * invDcfValue/crvValue/dcfFairValue/impliedGStar (§3.4 "Reverse-DCF bleibt
   * clean") — rein additive UI-Zusatzinfo (FV base | FV fiscal | g* | Gate). */
  fiscalOverlay?: {
    fvBase: number;
    fvFiscal: number;
    programIds: string[];
    totalDeltaFcfYear1: number;
    gateSoftened: boolean;
  };

  // For investment thesis
  moatRating: string;
  governmentExposure: number;
  beta?: number; // 5Y beta estimate
  growthThesis: string;
  growthThesisFingerprint?: string; // fingerprint of inputs used — used for stale-thesis detection
  growthThesisGeneratedAt?: string; // ISO-Timestamp: wann die aktuelle These generiert (oder aus Fingerprint-Cache uebernommen) wurde
  structuralTrends: string[];

  // Cycle info
  cycleClassification: string;
  politicalCycle: string;

  // Sector drawdown for risk calc
  sectorMaxDrawdown: number;

  // Sector profile with WACC, growth, macro sensitivity
  sectorProfile: SectorProfile;

  // Pre-generated catalysts and risks (sector-specific)
  catalysts: Catalyst[];
  risks: Risk[];

  // Government exposure details
  govExposureDetail: string;
  fcfHaircut: number;

  // Historical drawdown reference
  maxDrawdownHistory: string;
  maxDrawdownYear: string;

  // NEW: OHLCV data for interactive chart
  ohlcvData?: OHLCVPoint[];

  /** Sprint B1 (WORK_DATA_PROVIDERS.md §5, additiv): woher die geladene
   *  Kurshistorie stammt. 'fmp' = volle Historie von FMP allein.
   *  'fmp+yahoo' / 'fmp+stooq' = FMP-Basis + Alt-Provider hat Luecken
   *  gefuellt/nach links verlaengert (z.B. weil der FMP-Plan nur 5 Jahre
   *  liefert, der UI-Timeframe aber 10Y anfordert). Optional: fehlt bei
   *  alten Cache-Eintraegen vor diesem Ticket.
   *  'yahoo' = C1 (#252): FMP 402, Historie komplett aus dem Yahoo-Fallback.
   *  'fmp-home' / 'yahoo-home' = wiederholte OTC-Schlüsse und fehlende Handelstage
   *  wurden mit der Heimatbörse gefüllt, vorher taggenau nach USD. historySourceNote nennt das Symbol. */
  historyDataSource?: 'fmp' | 'fmp+yahoo' | 'fmp+stooq' | 'fmp+alt' | 'fmp+nasdaq' | 'fmp+onvista' | 'yahoo' | 'fmp-home' | 'yahoo-home';

  /** Sichtbares Quellen-Label der Kursreihe, z. B. "Yahoo G24.DE (EUR→USD täglich)". */
  historySourceNote?: string;

  /** true, wenn selbst nach Alt-Provider-Fallback nicht genug Historie fuer
   *  den urspruenglich gewuenschten Zeitraum vorhanden war (ehrliche
   *  Kennzeichnung statt Kuenstlich-Verlaengern/Interpolieren, siehe Ticket-
   *  Regel "Zahlen-Prinzip"). Optional, additiv. */
  historyTruncated?: boolean;

  // NEW: Technical indicators (MAs, MACD, signals)
  technicalIndicators?: TechnicalIndicators;

  // NEW: Porter's Five Forces & Moat
  moatAssessment?: MoatAssessment;

  // NEW: Catalyst reasoning
  catalystReasoning?: CatalystReasoning;

  // NEW: Currency conversion info (for non-USD reporting companies)
  currencyInfo?: CurrencyInfo;

  /** FMP-ADR (#265 v2): gesetzt, wenn ein Nicht-US-Listing (FMP 402) seine Fundamentaldaten von FMP über das
   *  US-/ADR-Symbol bekommt (SAP.DE→SAP, VOW3.DE→VWAPY, Rückfall VWAGY = Proxy Stammaktie). Kurs und Chart vom
   *  lokalen Listing. Fehlt bei allen anderen Analysen. Shape: server/fmp-adr-map.ts AdrSourceInfo. */
  adrSource?: {
    fmpSymbol: string; sharesPerAdr: number; proxy: boolean; impliedSharesPerAdr: number;
    ratioDeviationPct: number; mcapDeviationPct: number; perShareUnit: "adr" | "ordinary"; note: string;
  };

  // NEW: PESTEL analysis
  pestelAnalysis?: PESTELAnalysis;

  // NEW: Macro correlations (PMI, commodities, indices)
  macroCorrelations?: MacroCorrelations;

  // NEW: Revenue segments (Umsatzanteil nach Produkten/Segmenten)
  revenueSegments?: RevenueSegment[];
  keyProjects?: string[]; // Key projects/expansions from SEC 10-K
  secFilingExcerpts?: string[]; // Key sentences from 10-K about projects
  newsHeadlines?: string[]; // Recent news headlines (legacy)
  // NEW: Structured news items from Google News RSS
  newsItems?: NewsItem[];
  peerComparison?: PeerComparison;
  /** Server-Ergebnis des peerMaterial-Gates. Die UI zeigt banner, sie berechnet es nicht. */
  peerSet?: PeerSetStatus;
  // Auftrag 09.08.2026 ("Peer-Liste nachziehbar"): spiegelt die tatsaechlich
  // angewendeten User-Overrides zurueck, damit die UI den Add/Remove-Zustand
  // korrekt vorbelegen kann (z.B. nach einem Seiten-Reload mit demselben Request).
  activePeerOverrides?: { add: string[]; remove: string[] };
  llmMode?: boolean; // Whether LLM-powered catalysts were used
  /** Zwei-Pfad: generische Sektor-Katalysatoren vs. KI-firmenspezifisch. */
  catalystsSource?: CatalystSource;
  /** Regelbasierte Bias-Entscheidung (Inverse/Hardened DCF als Basis bei ≥2 Triggern). */
  biasFix?: BiasFixPayload;
  /** 1–10, gesetzt nach dem Management-Score-Lauf (Variante B). */
  managementScore?: number | null;
  /** 0–10, gesetzt nach dem Thesis-Strength-Lauf (Variante B). */
  thesisStrengthScore?: number | null;
  /** Reverse-DCF g* in Prozent, serverseitig an der Analyse. */
  impliedGStar?: number | null; // null bei Yahoo-Daten (C1, #252): keine Bewertung
  /** Server-FCF-DCF je Aktie; null = n/a (Yahoo-Daten oder nicht berechenbar, nie 0 als Ersatz). */
  dcfFairValue?: number | null;
  /** Grund für dcfFairValue = null. „negativer FCF“ (#326) oder fehlender FX-Kurs. */
  dcfNaReason?: "negativer FCF" | "FX-Kurs nicht verfügbar";
  /** Kursquelle der Statement-Umrechnung. null bei USD oder wenn FMP und Yahoo keinen Kurs liefern. */
  fxSource?: "fmp" | "yahoo" | null;
  consistencyWarnings?: ConsistencyWarning[];
  dataTimestamp?: string; // ISO date when data was fetched
  /** Datenquelle der Analyse. 'yahoo' = C1 (#252): FMP 402, Yahoo-Fallback ohne Statements →
   *  DCF, Inverse-DCF, CRV, Score und Rating n/a (siehe shared/data-source.ts). Fehlt bei Altdaten. */
  dataSource?: AnalysisDataSource;
  /** Nur bei dataSource 'yahoo': sichtbarer Hinweis „Yahoo-Daten – keine Bewertung“. */
  valuationNotice?: string;
  _cached?: boolean; // True if served from server cache
  _cacheAge?: number; // Cache age in minutes
  _cacheDate?: string; // ISO date when data was cached
  _cachedAt?: string; // ISO timestamp when this analysis was originally computed (set on save)
  _useLLM?: boolean; // LLM mode of the cached entry
  // NEW: Geographic segments (Umsatzanteil nach Regionen)
  geoSegments?: RevenueSegment[];
  /** Set when a business segment was removed from the geographic list. */
  geoSegmentsNote?: string;

  // NEW (Segment-Fallback-Pipeline, 2026-08): explains WHERE revenueSegments came
  // from and what to render when it's empty. Additive-only, see server/sec-segments.ts
  // and server/analyze-route.ts for the fallback chain (FMP -> SEC EDGAR 10-K/20-F -> none).
  revenueSegmentsSource?: "fmp" | "sec" | "curated" | "none";
  // Human-readable message shown in the UI ONLY when revenueSegments is empty
  // (e.g. "Segmentreporting nicht in den letzten 10-K/20-F enthalten" or
  // "Unternehmen berichtet nur geografisch"). Never a generic "N/A".
  revenueSegmentsMessage?: string;
  isEtf?: boolean;
  isFund?: boolean;
  /**
   * Fragilitätsindex. Nur Anzeige. Fließt in keinen Score, kein Rating, keinen Entry und keine Peers.
   * Optional, weil Cache-Einträge vor dem Feld das Feld nicht tragen.
   */
  fragility?: FragilityIndex;
}

// ─── NEW (WORK_PORTFOLIO.md — Virtuelles Portfolio, additive-only) ─────────────
// Eigenstaendige, komplett neue Interfaces fuer das Virtuelle-Portfolio-Feature.
// Beruehren KEINE bestehenden Typen (Catalyst, Risk, StockAnalysis etc.).
// Siehe WORK_PORTFOLIO.md Kapitel A.2 fuer das normative Datenmodell.

/** Ein Kandidat fuer die virtuelle Buy-Liste / das Portfolio (WORK_PORTFOLIO.md §A.2/§A.3). */
export interface PortfolioCandidate {
  ticker: string;
  score: number; // 0-100, Scoring-Ergebnis
  conviction: "high" | "medium" | "low";
  mu?: number; // erwartete annualisierte Rendite (Dezimal, z.B. 0.12 = 12%)
  beta?: number;
  price: number;
  status: "active" | "excluded" | "pending";
  source: "researcher" | "manual" | "both";
}

/** Container fuer das virtuelle Portfolio inkl. Benchmark/rf/Kapitalbasis (WORK_PORTFOLIO.md §A.2). */
export interface VirtualPortfolio {
  candidates: PortfolioCandidate[];
  benchmark: string; // z.B. "SPY", "^GSPC"
  rf: number; // risikofreier Zins, Dezimal p.a.
  capitalBase: number; // Gesamtkapital K in EUR/USD
}

/** Ergebnis eines Basket-Gewichtungslaufs (Modus A/B/C) inkl. Sharpe-Vergleich (WORK_PORTFOLIO.md Kapitel B/C). */
export interface BasketResult {
  mode: "A" | "B" | "C" | "kelly-only";
  rows: Array<{
    ticker: string;
    weight: number;
    amount: number;
    sharpeSingle: number | null;
  }>;
  sharpePortfolio: number | null;
  sharpeEqualWeight: number | null;
}

/** Kelly-Sizing-Ergebnis fuer EINEN Einzeltitel bezogen auf Gesamtkapital K (WORK_PORTFOLIO.md Kapitel D). */
export interface KellySizing {
  fStar: number;
  fHalf: number;
  fCapped: number;
  amount: number;
}

/**
 * Ein Eintrag der lokalen Watchlist für das Watchlist-Portfolio (P2) bzw.
 * Researcher-Portfolio (P3). Eigenständig und additiv: P1 verwendet weiterhin
 * ausschließlich PortfolioPosition aus client/src/lib/portfolio/positions.ts.
 */
export interface WatchlistEntry {
  ticker: string;
  name?: string;
  addedAt: string; // ISO
  source: "manual" | "researcher" | "screener" | "dashboard" | "btc";
  score?: number | null;
  /** Nur für P3-/Researcher-Einträge relevant. */
  region?: "US" | "EU" | "ASIA" | "MIXED";
}

/** GET /api/researcher/liquidity-briefing — Quellenkatalog, keine LI-Summe. */
export interface LiquidityBriefingRate {
  value: number | null;
  asOf: string | null;
  source: string;
}

export interface LiquidityBriefingChannel {
  id: "us-asia-carry" | "us-ez" | "ez-qt" | "fx-jpy" | "fx-eur" | "fx-cny";
  latest: number | null;
  unit: string;
  z: number | null;
  event: boolean;
}

export interface LiquidityBriefingRegion {
  stockBn: number | null;
  yoy: number | null;
  stockAsOf: string | null;
  ngdpAnnualizedBn: number | null;
  ngdpQuarter: string | null;
  velocity: number | null;
  velocityMedian10y: number | null;
}

export interface EurozoneAggregates {
  m1StockBn: number | null;
  m1Yoy: number | null;
  m1AsOf: string | null;
  m2StockBn: number | null;
  m2Yoy: number | null;
  m2AsOf: string | null;
}

export interface JapanMonetaryBase {
  monetaryBaseTn: number | null;
  monetaryBaseYoy: number | null;
  monetaryBaseAsOf: string | null;
}

export interface LiquidityBriefingProgram {
  period: string | null;
  netBn: number | null;
  holdingsBn: number | null;
  psppNetBn: number | null;
  psppHoldingsBn: number | null;
  cumulativeNetPurchasesBn: number | null;
}

export interface LiquidityBriefing {
  asOf: string;
  eurozone: LiquidityBriefingRegion & EurozoneAggregates;
  japan: LiquidityBriefingRegion & JapanMonetaryBase;
  app: LiquidityBriefingProgram;
  pepp: LiquidityBriefingProgram;
  us: {
    velocity: number | null;
    emg: number | null;
    velocityMedian10y: number | null;
    source: "liquidity-regime" | "FRED M2V" | "NGDP/M2" | null;
  };
  sources: {
    m3: string;
    ngdpEa: string;
    m2: string;
    ngdpJp: string;
    app: string;
    pepp: string;
    rates: string;
    mof: string;
    mspd: string;
    wfs: string;
  };
  cache: { us: string; eu: string; m3: string; asia: string; briefing: string };
  available: { ez: boolean; jp: boolean; app: boolean; pepp: boolean };
  rates: {
    usReal: LiquidityBriefingRate;
    us10y: LiquidityBriefingRate;
    usBei: LiquidityBriefingRate;
    jp10y: LiquidityBriefingRate;
    jpCpiYoy: LiquidityBriefingRate;
    jpRealExPost: number | null;
    cn10y: LiquidityBriefingRate;
    cnCpiYoy: LiquidityBriefingRate;
    de10y: LiquidityBriefingRate;
    in2y: LiquidityBriefingRate;
  };
  halfLife: { usYears: number | null; jpYears: number | null; ezYears: number | null };
  pricedIn: { pi: number | null; available: boolean; phi: number; addedToLi: false; note?: string | null };
  spillover: LiquidityBriefingChannel[];
  em: {
    weightCap: number;
    cnM2Yoy: number | null;
    cnM2AsOf: string | null;
    cnM2Source: string;
    cnRr7d: number | null;
    cnRrAsOf: string | null;
    cnRrSource: string;
    cn10y: number | null;
    in2y: number | null;
    in2yAsOf: string | null;
    in2ySource: string;
    tradeNote: string;
  };
  books: {
    us: {
      walclBn: number | null;
      rrpBn: number | null;
      tgaBn: number | null;
      dff: number | null;
      dffDelta90: number | null;
      somaBillsMn: number | null;
      somaNotesBn: number | null;
      debtGdp: number | null;
      billsDiffBn: number | null;
    };
    eu: {
      wfsDepositsBn: number | null;
      appNetBn: number | null;
      peppNetBn: number | null;
      qtNetBn: number | null;
    };
    jp: { assetsTn: number | null; m2Bn: number | null };
  };
  qra: { nextRelease: string; stale: boolean; usFrontendOnly: true };
  nakajima: { cached: false };
}

export type { RegionalCatalogs, RegionCatalog, RegionSlot } from "./recession-regions";

// ─── Credit-Overlay Stufe 1 (JOB A1): Markt-Spread Baa, FRED BAA10Y ─────────────
// GET /api/credit-spread/market. Markt-Aggregat (alle US-Unternehmen), keine Anleihe
// des analysierten Titels. Nur Anzeige in der Technischen Analyse — kein Score, kein Fazit-Faktor.

/** Eine FRED-Beobachtung in Prozentpunkten (BAA10Y ist bereits Baa − 10Y Treasury). */
export interface CreditPoint {
  date: string;
  value: number;
}

/** „Spread steigt“: aktuelle 3M-Änderung > 0 und über dem P80 der rollierenden 3M-Änderungen (20J). */
export interface CreditStressSignal {
  rising: boolean;
  asOf: string;
  last: number;
  change3MPp: number;
  percentileThresholdPp: number;
  percentileRank: number;
  sampleSize: number;
}

export interface CreditSpreadResponse {
  seriesId: string;
  source: string;
  sourceUrl: string;
  /** Aufsteigend nach Datum. Leer = n/a (FRED nicht erreichbar). */
  points: CreditPoint[];
  /** null = zu wenig Historie oder keine Daten → kein Hinweis. */
  stress: CreditStressSignal | null;
  note: string | null;
}

/**
 * F1-20/F1-21: Debt/Equity und Zinsdeckung aus vorhandenen FMP-Ratios.
 * GET /api/credit-fundamentals/:ticker. Nur Anzeige in Sektion 10 — kein Score, kein CRV.
 * value null = nicht geliefert; die UI zeigt dann unavailable, nie 0 als Ersatz.
 */
export type CreditStance = "angespannt" | "im Mittelfeld" | "entspannt";
export type CreditBasis = "eigene Historie" | "Peers";

export interface CreditMetricReading {
  value: number | null;
  asOf: string | null;
  /** Grund, wenn value null ist. */
  unavailable: string | null;
  /** Mid-Rank 0..1 gegen die gewählte Referenz. null = Stichprobe zu klein. */
  percentile: number | null;
  zScore: number | null;
  sampleSize: number;
  basis: CreditBasis | null;
  stance: CreditStance | null;
}

export interface CreditFundamentalsResponse {
  ticker: string;
  /** z. B. "FMP ratios" */
  source: string;
  debtToEquity: CreditMetricReading;
  interestCoverage: CreditMetricReading;
  note: string | null;
}

/** Spread je Kurstag (as-of-Join). null = kein FRED-Wert innerhalb der Lückentoleranz. */
export interface CreditOverlayPoint {
  date: string;
  spreadPct: number | null;
  spreadDate: string | null;
}

// ─── 10Y-Treasury-Overlay (A3, Offen_WORK_BUFFETT_ASIA_10Y §3): FRED DGS10 ─────────
// GET /api/treasury-10y/market. Marktzins (10-Year Treasury Constant Maturity), nicht tickerabhängig.
// Nur Anzeige in der Technischen Analyse (Sektion 12) — kein Score, kein Fazit-Faktor.

/** Eine FRED-Beobachtung DGS10 in Prozent. */
export interface Treasury10YPoint {
  date: string;
  value: number;
}

export interface Treasury10YResponse {
  seriesId: string;
  source: string;
  sourceUrl: string;
  /** Aufsteigend nach Datum. Leer = n/a (FRED nicht erreichbar). */
  points: Treasury10YPoint[];
  note: string | null;
}

/** Rendite je Kurstag (as-of-Join). null = kein FRED-Wert innerhalb der Lückentoleranz. */
export interface Treasury10YOverlayPoint {
  date: string;
  yieldPct: number | null;
  yieldDate: string | null;
}

// ─── Gold-AISC-Linie (Future_10 §5, Ticket B1, additiv) ─────────────────────────
// Quartals-AISC der großen Goldproduzenten aus server/data/gold-aisc.json, über
// GET /api/analyze-gold als `aiscLine` an den Gold-Chart (GoldPriceChart.tsx).
// Nur Anzeige: GIS, getTechnicalScore und `aisc: null` in gold-routes.ts bleiben (B2).

/** NEM = Newmont, B = Barrick (vormals GOLD), AEM = Agnico Eagle. */
export type GoldAiscCompanyCode = "NEM" | "B" | "AEM";

/** Ein belegter Quartalswert. Ohne Quelle und Datum kein Eintrag (nichts geschätzt). */
export interface GoldAiscValue {
  company: GoldAiscCompanyCode;
  /** z. B. "2026-Q2" */
  quarter: string;
  /** AISC in USD je Unze Gold, by-product */
  aisc: number;
  /** Quartalsbericht bzw. Pressemitteilung (SEC-Exhibit) */
  sourceUrl: string;
  sourceTitle: string;
  /** Datum der Quelle (SEC-Einreichung), YYYY-MM-DD */
  sourceDate: string;
  note?: string;
}

/** Eine Stufe der Linie: Mittelwert der belegten Firmenwerte eines Quartals. */
export interface GoldAiscQuarterStep {
  quarter: string;
  /** Quartalsende YYYY-MM-DD */
  periodEnd: string;
  /** Ab hier zeichnet der Chart die Stufe (Quartalsende + lagDays, Berichtsverzug). */
  availableFrom: string;
  /** Ø USD/oz oder null (n/a: weniger als minCompanies belegte Werte) */
  aisc: number | null;
  count: number;
  values: GoldAiscValue[];
}

export interface GoldAiscSeries {
  unit: "USD/oz";
  basis: "by-product";
  /** Mittelwert der belegten Firmenwerte je Quartal */
  method: "mean";
  minCompanies: number;
  lagDays: number;
  /** Stresszone: Preis < AISC × stressLow (Stress) bzw. < AISC × stressHigh (Vorwarnung) */
  stressLow: number;
  stressHigh: number;
  companies: Record<GoldAiscCompanyCode, { name: string; ticker: string; metric: string }>;
  /** älteste zuerst */
  quarters: GoldAiscQuarterStep[];
  /** Firma × Quartal ohne belegten Wert im abgedeckten Zeitraum, z. B. "NEM 2024-Q1" */
  gaps: string[];
  retrievedAt: string;
  source: "server/data/gold-aisc.json";
  /** Kein Score-Effekt in B1. */
  inScore: false;
}

// ─── Gold Miner-Breakeven (Spot vs. AISC), nur Anzeige ───────────────────────
// Adaptive Perzentil-Zonen aus der eigenen Multiple-Historie. Kein GIS, kein
// adaptiver Score. Euphorie (P90) ist ein Typ-Slot; ob sie klassifiziert wird,
// entscheidet Philip — die Rechnung setzt euph nicht.

/** capitulation · transition · profitable sind aktiv. euphoria ist reserviert, nicht vergeben. */
export type GoldMinerZoneName = "capitulation" | "transition" | "profitable" | "euphoria";

export interface GoldMinerZonePoint {
  date: string;
  spot: number;
  aisc: number | null;
  multiple: number | null;
  marginPct: number | null;
  zone: GoldMinerZoneName | null;
}

export interface GoldMinerZone {
  /** ausgedünnt ≤ 800 */
  points: GoldMinerZonePoint[];
  segments: { x1: string; x2: string; zone: GoldMinerZoneName }[];
  thresholds: {
    pLowRank: 20;
    pHighRank: 50;
    pEuphRank: 90;
    low: number | null;
    high: number | null;
    /** null, solange die Euphorie-Zone (P90) nicht freigegeben ist. */
    euph: number | null;
    obs: number;
    since: string | null;
  };
  latest: {
    date: string;
    spot: number;
    aisc: number;
    quarter: string;
    multiple: number;
    marginUsd: number;
    marginPct: number;
    score: number;
    zone: GoldMinerZoneName;
    perCompany: { company: GoldAiscCompanyCode; aisc: number }[];
  } | null;
  /** z. B. "Historie < 120 Handelstage" */
  naReason: string | null;
  inScore: false;
}

// ─── BTC-Liquiditätsblock (C1/C2, Philip-Freigabe 18.10.2026) ─────────────────
// GET /api/analyze-btc/liquidity. Drei freie FRED-Reihen: Fed-Bilanz (WALCL),
// T-Bill-Anteil an den marktfähigen Treasuries (Z.1, BOGZ1FL313161110Q /
// BOGZ1FL313161275Q) und 10Y-Treasury-Trend (DGS10). Regeln + Gewichte:
// shared/btc-liquidity.ts (BTC_LIQUIDITY_CONFIG). Fehlt eine Reihe → Komponente
// n/a, Gewichte im Block renormalisiert; fehlt der Block → GIS exakt wie vorher.

export type BtcLiquidityComponentKey = "walcl" | "bills" | "dgs10";

export interface BtcLiquidityComponent {
  key: BtcLiquidityComponentKey;
  label: string;
  /** false = n/a (keine/zu alte Daten). score und metric sind dann null. */
  available: boolean;
  /** −1 … +1 (wie die übrigen GIS-Indikatoren), null = n/a */
  score: number | null;
  /** Kennzahl, nach der bewertet wird (Einheit in metricUnit), null = n/a */
  metric: number | null;
  metricUnit: "%" | "pp" | "bp";
  /** Anzeigetext, z. B. "6,76 Bio. $ (13W +0,4 %)" oder "n/a" */
  value: string;
  /** Gewicht im Block laut Config */
  subWeight: number;
  /** nach Renormalisierung über die verfügbaren Komponenten (0 bei n/a) */
  effectiveSubWeight: number;
  /** Datum der letzten verwendeten Beobachtung */
  asOf: string | null;
  seriesIds: string[];
  source: string;
  /** Regel in Kurzform bzw. Grund für n/a */
  note: string;
}

export interface BtcLiquidityBlock {
  /** false = Block n/a → GIS ohne Liquiditätsblock (Gewichte unverändert) */
  available: boolean;
  /** gewichteter Mittelwert der verfügbaren Komponenten, −1 … +1; null = n/a */
  score: number | null;
  /** Gewicht des Blocks im GIS laut Config (wirkt nur, wenn available) */
  weight: number;
  /** Summe der Config-Gewichte der verfügbaren Komponenten (0 … 1) */
  coverage: number;
  components: BtcLiquidityComponent[];
  /** Stichtag der Berechnung (YYYY-MM-DD) */
  asOf: string;
  note: string | null;
}

/** Wochenwert der Fed-Bilanz für das Chart-Overlay (Bio. USD). */
export interface WalclPoint {
  date: string;
  valueTn: number;
}

export interface BtcLiquidityResponse {
  block: BtcLiquidityBlock;
  /** WALCL wöchentlich, aufsteigend. Leer = n/a. */
  walcl: WalclPoint[];
  fetchedAt: string;
  sources: { walcl: string; bills: string; otherMarketable: string; dgs10: string };
}

// ─── Earnings Yield / ROIC 5Y (Anzeige, Sektion 12) ─────────────────────────
// GET /api/chart/earnings-yield/:symbol und GET /api/chart/roic/:symbol.
// Kein Score, kein Rating. Fehlende Punkte: value null + note, nie 0.
export type {
  FundamentalPoint,
  EarningsYieldResponse,
  RoicSeriesResponse,
  FundJoinPoint,
} from "./earnings-yield-roic";

// ─── Sektor-KGV (Anzeige, Researcher) ────────────────────────────────────────
// GET /api/researcher/sector-pe. Getrennt von pe/pe10y der Sektorrotation.
export type { SectorPeDisplay, SectorPeResponse } from "./sector-pe-display";

// ─── BTC Crowding / Positionierung (Anzeige) ────────────────────────────────
// GET /api/analyze-btc/positioning. z und Q10/Q90 liegen in shared/btc-positioning.ts.
// COT.adjustment ist "unbereinigt": für die CME-Basis gibt es keine Formel.
// Funding ist das Tagesmittel × 1095. Der Basis-Spot ist Yahoo BTC-USD.
// Kein GIS, kein GWS, keine 4/4-Ampel, kein Score.
export type {
  BtcPositioningResponse,
  PositioningSeries,
  PositioningPoint,
  CrowdingIndexPoint,
  CrowdingIndexSeries,
  CotWeek,
  CotField,
  CotStatus,
  PositioningLoadStatus,
} from "./btc-positioning";
