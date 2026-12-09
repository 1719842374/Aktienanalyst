/**
 * Umsatzkonzentration aus dem jüngsten 10-K/20-F.
 * XBRL-Fakten, die das Filing schon trägt. Kein LLM.
 * Eine Zeile, die die Summe anderer Zeilen ist, fällt weg. Übrig bleibt die
 * feinste Aufteilung, die sich zum Konzernumsatz addiert.
 */
import { fetchLatestAnnualFilingHtml } from "./sec-segments";
import { FRAGILITY_ROLLUP_TOLERANCE, type FilingSlice } from "../shared/fragility-measure";

export interface FilingCustomer {
  name: string;
  /** Prozentpunkte des Konzernumsatzes. */
  pct: number;
  distributor: boolean;
}

export interface FilingConcentration {
  formType: "10-K" | "20-F";
  filingDate: string;
  fiscalYearEnd: string | null;
  sourceLabel: string;
  product: FilingSlice | null;
  geo: FilingSlice | null;
  customers: FilingCustomer[];
  customerReason: string | null;
  /** xbrl = getaggte Prozentfakten. text = wörtliche Sätze im Filing. */
  customerVia: "xbrl" | "text" | null;
}

interface ContextInfo {
  start: string | null;
  end: string | null;
  members: Array<{ dimension: string; member: string }>;
}

interface Fact {
  name: string;
  start: string | null;
  end: string | null;
  value: number;
  members: Array<{ dimension: string; member: string }>;
}

const REVENUE_NAMES = new Set([
  "us-gaap:Revenues",
  "us-gaap:RevenueFromContractWithCustomerExcludingAssessedTax",
  "us-gaap:RevenueFromContractWithCustomerIncludingAssessedTax",
  "us-gaap:SalesRevenueNet",
  "us-gaap:SalesRevenueGoodsNet",
  "ifrs-full:Revenue",
  "ifrs-full:RevenueFromContractsWithCustomers",
]);

const PRODUCT_AXES = [
  "srt:ProductOrServiceAxis",
  "ifrs-full:ProductsAndServicesAxis",
  "us-gaap:StatementBusinessSegmentsAxis",
  "ifrs-full:SegmentsAxis",
];
const GEO_AXES = ["srt:StatementGeographicalAxis", "ifrs-full:GeographicalAreasAxis"];
const CUSTOMER_AXIS_SUFFIX = "MajorCustomersAxis";
const BENCHMARK_AXIS = "us-gaap:ConcentrationRiskByBenchmarkAxis";
const SALES_BENCHMARK = "us-gaap:SalesRevenueNetMember";
const CONCENTRATION_NAME = "us-gaap:ConcentrationRiskPercentage1";

const ANNUAL_DAY_MIN = 300;
const ANNUAL_DAY_MAX = 380;
/** Zeilen unter diesem Anteil am Konzernumsatz sind Rundungsreste, keine Segmente. */
const MIN_LINE_SHARE = 0.001;

const DISTRIBUTOR_RE = /\b(mckesson|cencora|amerisource(?:bergen)?|cardinal health|distributor|wholesaler|grosshaendler|großhändler)\b/i;

export function memberLabel(member: string): string {
  const local = member.includes(":") ? member.slice(member.lastIndexOf(":") + 1) : member;
  const stripped = local.replace(/Member$/, "").replace(/Segment$/, "");
  if (/^[A-Z]{2}$/.test(stripped)) return stripped;
  return stripped
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/\s+/g, " ")
    .trim();
}

export function isDistributorName(name: string): boolean {
  return DISTRIBUTOR_RE.test(name);
}

function daysBetween(start: string, end: string): number {
  const ms = Date.parse(end) - Date.parse(start);
  if (!Number.isFinite(ms)) return 0;
  return ms / 86_400_000;
}

function isAnnual(start: string | null, end: string | null): boolean {
  if (!start || !end) return false;
  const days = daysBetween(start, end);
  return days >= ANNUAL_DAY_MIN && days <= ANNUAL_DAY_MAX;
}

function tagText(body: string, tag: string): string | null {
  const match = body.match(new RegExp(`<(?:[A-Za-z0-9]+:)?${tag}>([^<]+)`));
  return match?.[1]?.trim() ?? null;
}

function parseContexts(html: string): Map<string, ContextInfo> {
  const contexts = new Map<string, ContextInfo>();
  const re = /<(?:[A-Za-z0-9]+:)?context id="([^"]+)">([\s\S]*?)<\/(?:[A-Za-z0-9]+:)?context>/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(html)) !== null) {
    const body = match[2];
    const members: ContextInfo["members"] = [];
    const memberRe = /dimension="([^"]+)">([^<]+)<\/(?:[A-Za-z0-9]+:)?explicitMember>/g;
    let memberMatch: RegExpExecArray | null;
    while ((memberMatch = memberRe.exec(body)) !== null) {
      members.push({ dimension: memberMatch[1], member: memberMatch[2].trim() });
    }
    contexts.set(match[1], {
      start: tagText(body, "startDate"),
      end: tagText(body, "endDate") ?? tagText(body, "instant"),
      members,
    });
  }
  return contexts;
}

function pushFact(
  facts: Fact[],
  contexts: Map<string, ContextInfo>,
  name: string,
  ctxId: string,
  raw: string,
  scale: number,
): void {
  const context = contexts.get(ctxId);
  if (!context) return;
  const parsed = Number(raw.replace(/,/g, "").replace(/\(/g, "-").replace(/\)/g, "").trim());
  if (!Number.isFinite(parsed)) return;
  facts.push({
    name,
    start: context.start,
    end: context.end,
    value: parsed * 10 ** scale,
    members: context.members,
  });
}

function parseFacts(html: string, contexts: Map<string, ContextInfo>): Fact[] {
  const facts: Fact[] = [];
  const inline = /<ix:nonFraction([^>]*)>([\s\S]*?)<\/ix:nonFraction>/g;
  let match: RegExpExecArray | null;
  while ((match = inline.exec(html)) !== null) {
    const attrs = match[1];
    const name = attrs.match(/name="([^"]+)"/)?.[1];
    const ctxId = attrs.match(/contextRef="([^"]+)"/)?.[1];
    if (!name || !ctxId) continue;
    const scaleText = attrs.match(/scale="([^"]+)"/)?.[1];
    const scale = scaleText != null && Number.isFinite(Number(scaleText)) ? Number(scaleText) : 0;
    const text = match[2].replace(/<[^>]+>/g, "");
    pushFact(facts, contexts, name, ctxId, text, scale);
  }
  if (facts.length >= 30) return facts;
  const classic = /<([A-Za-z0-9_-]+:[A-Za-z0-9_-]+)(\s[^>]*\bcontextRef="([^"]+)"[^>]*)>([^<]*)<\/\1>/g;
  while ((match = classic.exec(html)) !== null) {
    const name = match[1];
    if (/^(xbrli|link|xlink|xbrldi):/.test(name)) continue;
    const scaleText = match[2].match(/\bscale="([^"]+)"/)?.[1];
    const scale = scaleText != null && Number.isFinite(Number(scaleText)) ? Number(scaleText) : 0;
    pushFact(facts, contexts, name, match[3], match[4], scale);
  }
  return facts;
}

function axisMember(fact: Fact, axis: string): string | null {
  const found = fact.members.find((member) => member.dimension === axis);
  return found?.member ?? null;
}

function hasAxis(fact: Fact, axis: string): boolean {
  return fact.members.some((member) => member.dimension === axis);
}

interface Line {
  name: string;
  revenue: number;
}

function subsetSummingTo(rows: Line[], target: number): Line[] | null {
  const n = rows.length;
  if (n < 2 || n > 16) return null;
  const tol = Math.max(Math.abs(target) * FRAGILITY_ROLLUP_TOLERANCE, 1);
  let best: Line[] | null = null;
  const limit = 1 << n;
  for (let mask = 1; mask < limit; mask++) {
    let count = 0;
    let sum = 0;
    for (let i = 0; i < n; i++) {
      if ((mask & (1 << i)) === 0) continue;
      count += 1;
      sum += rows[i].revenue;
    }
    if (count < 2) continue;
    if (Math.abs(sum - target) > tol) continue;
    if (best != null && count >= best.length) continue;
    const chosen: Line[] = [];
    for (let i = 0; i < n; i++) {
      if ((mask & (1 << i)) !== 0) chosen.push(rows[i]);
    }
    best = chosen;
  }
  return best;
}

/** Summenzeile entfernen, die Teile bleiben. Wiederholen, bis keine Summe mehr übrig ist. */
export function dropRollupParents(rows: readonly Line[]): Line[] {
  let current = rows.map((row) => ({ ...row }));
  for (let guard = 0; guard < current.length + 2; guard++) {
    let removed = false;
    for (const parent of current) {
      const others = current.filter((row) => row !== parent);
      const children = subsetSummingTo(others, parent.revenue);
      if (!children) continue;
      current = current.filter((row) => row !== parent);
      removed = true;
      break;
    }
    if (!removed) break;
  }
  return current;
}

function nearTotal(sum: number, total: number): boolean {
  if (!(total > 0)) return false;
  const ratio = sum / total;
  return ratio >= 0.98 && ratio <= 1.02;
}

function largestSubsetNearTotal(lines: readonly Line[], total: number): Line[] | null {
  const n = lines.length;
  if (n === 0 || n > 18) return null;
  const tol = Math.max(Math.abs(total) * 0.02, 1);
  let best: Line[] | null = null;
  const limit = 1 << n;
  for (let mask = 1; mask < limit; mask++) {
    let sum = 0;
    let count = 0;
    for (let i = 0; i < n; i++) {
      if ((mask & (1 << i)) === 0) continue;
      sum += lines[i].revenue;
      count += 1;
    }
    if (Math.abs(sum - total) > tol) continue;
    if (best != null && count <= best.length) continue;
    const chosen: Line[] = [];
    for (let i = 0; i < n; i++) {
      if ((mask & (1 << i)) !== 0) chosen.push(lines[i]);
    }
    best = chosen;
  }
  return best;
}

function pickPartition(lines: Line[], total: number | null): Line[] | null {
  const positive = lines.filter((line) => line.revenue > 0 && !/eliminat/i.test(line.name));
  const material = total == null ? positive : positive.filter((line) => line.revenue / total >= MIN_LINE_SHARE);
  if (material.length === 0) return null;
  const reduced = material.length > 18 ? dropRollupParents(material) : material;
  if (total == null) return dropRollupParents(reduced);
  return largestSubsetNearTotal(reduced, total);
}

function lineMember(fact: Fact, axis: string): string | null {
  const member = axisMember(fact, axis);
  if (!member || /eliminat/i.test(member)) return null;
  const extras = fact.members.filter((item) => item.dimension !== axis);
  for (const extra of extras) {
    if (/RevenueFlow/i.test(extra.dimension)) {
      if (!/ExternalCustomer/i.test(extra.member)) return null;
      continue;
    }
    return null;
  }
  return member;
}

function linesFromFacts(facts: Fact[], axis: string, concept: string, start: string, end: string): Line[] {
  const byMember = new Map<string, number>();
  for (const fact of facts) {
    if (fact.name !== concept || fact.start !== start || fact.end !== end) continue;
    const member = lineMember(fact, axis);
    if (!member) continue;
    const previous = byMember.get(member);
    if (previous == null || fact.value > previous) byMember.set(member, fact.value);
  }
  const lines: Line[] = [];
  byMember.forEach((revenue, member) => {
    lines.push({ name: memberLabel(member), revenue });
  });
  return lines;
}

function isCompanyTotal(fact: Fact): boolean {
  if (fact.members.length === 0) return true;
  return fact.members.length === 1
    && /RevenueFlow/i.test(fact.members[0].dimension)
    && /ExternalCustomer/i.test(fact.members[0].member);
}

function chooseRevenuePeriod(facts: Fact[]): { concept: string; start: string; end: string; total: number } | null {
  let best: { concept: string; start: string; end: string; total: number } | null = null;
  for (const fact of facts) {
    if (!REVENUE_NAMES.has(fact.name)) continue;
    if (!isCompanyTotal(fact)) continue;
    if (!isAnnual(fact.start, fact.end) || !fact.start || !fact.end) continue;
    if (!(fact.value > 0)) continue;
    if (best == null || fact.end > best.end || (fact.end === best.end && fact.value > best.total)) {
      best = { concept: fact.name, start: fact.start, end: fact.end, total: fact.value };
    }
  }
  return best;
}

function bestOnAxes(
  facts: Fact[],
  period: { concept: string; start: string; end: string; total: number },
  axes: readonly string[],
): Line[] | null {
  let best: Line[] | null = null;
  for (const axis of axes) {
    const partition = pickPartition(linesFromFacts(facts, axis, period.concept, period.start, period.end), period.total);
    if (!partition || partition.length === 0) continue;
    const sum = partition.reduce((total, line) => total + line.revenue, 0);
    if (!nearTotal(sum, period.total)) continue;
    if (best == null || partition.length > best.length) best = partition;
  }
  return best;
}

function percentOfTotal(value: number): number | null {
  if (!Number.isFinite(value) || !(value > 0)) return null;
  if (value <= 1.5) return value * 100;
  if (value <= 100) return value;
  return null;
}

function customerMember(fact: Fact): string | null {
  const found = fact.members.find((member) => member.dimension.endsWith(CUSTOMER_AXIS_SUFFIX));
  return found?.member ?? null;
}

function customersFromXbrl(facts: Fact[], end: string): FilingCustomer[] {
  const byName = new Map<string, number>();
  for (const fact of facts) {
    if (fact.end !== end || !isAnnual(fact.start, fact.end)) continue;
    if (GEO_AXES.some((axis) => hasAxis(fact, axis))) continue;
    const member = customerMember(fact);
    if (!member) continue;
    const percentFact = fact.name === CONCENTRATION_NAME || fact.name.endsWith("PercentageOfEntitysRevenue");
    if (fact.name === CONCENTRATION_NAME && axisMember(fact, BENCHMARK_AXIS) !== SALES_BENCHMARK) continue;
    if (!percentFact) continue;
    const pct = percentOfTotal(fact.value);
    if (pct == null) continue;
    const name = memberLabel(member);
    if (/\b(customers|kunden)\b/i.test(name) && !/\b(customer|wholesaler|distributor) (one|two|three|four)\b/i.test(name)) continue;
    const previous = byName.get(name) ?? 0;
    byName.set(name, previous + pct);
  }
  const customers: FilingCustomer[] = [];
  byName.forEach((pct, name) => {
    if (pct <= 0 || pct > 100) return;
    customers.push({ name, pct, distributor: isDistributorName(name) });
  });
  const sum = customers.reduce((total, customer) => total + customer.pct, 0);
  if (sum > 100.5) return [];
  return customers.sort((a, b) => b.pct - a.pct);
}

function customersFromText(text: string): { year: number; customers: FilingCustomer[] } | null {
  const plain = text
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#160;|&nbsp;|&#160;/g, " ")
    .replace(/&#\d+;|&[a-z]+;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");
  const found = new Map<string, { year: number; customer: FilingCustomer }>();
  const add = (year: number, customer: FilingCustomer) => {
    const key = customer.name.toLowerCase();
    const previous = found.get(key);
    if (!previous || year >= previous.year) found.set(key, { year, customer });
  };
  let match: RegExpExecArray | null;
  const direct = /fiscal year (\d{4}), sales to one direct customer represented ([\d.]+)\s*% of total revenue(?: and sales to another direct customer represented ([\d.]+)\s*% of total revenue)?/gi;
  while ((match = direct.exec(plain)) !== null) {
    const year = Number(match[1]);
    const pcts = [Number(match[2]), match[3] != null ? Number(match[3]) : null].filter((pct): pct is number => typeof pct === "number" && pct > 0 && pct <= 100);
    pcts.forEach((pct, index) => add(year, { name: `Direktkunde ${index + 1}`, pct, distributor: false }));
  }
  const accounted = /(?:fiscal year (\d{4})[^.]{0,80})?one customer accounted for (?:approximately |about )?([\d.]+)\s*% of (?:our |the )?(?:total |net |consolidated )?(?:revenues?|net sales|sales)/gi;
  while ((match = accounted.exec(plain)) !== null) {
    const year = match[1] ? Number(match[1]) : 9999;
    const pct = Number(match[2]);
    if (pct > 0 && pct <= 100) add(year, { name: "Kunde 1", pct, distributor: false });
  }
  const pair = /two customers accounted for (?:approximately |about )?([\d.]+)\s*% and ([\d.]+)\s*% of (?:our |the )?(?:total |net |consolidated )?(?:revenues?|net sales|sales)/gi;
  while ((match = pair.exec(plain)) !== null) {
    [Number(match[1]), Number(match[2])].forEach((pct, index) => {
      if (pct > 0 && pct <= 100) add(9999, { name: `Kunde ${index + 1}`, pct, distributor: false });
    });
  }
  const wholesaler = /(McKesson|Cencora|AmerisourceBergen|Cardinal Health)[^.]{0,100}?([\d.]+)\s*% of (?:our |the )?(?:total |net |consolidated )?(?:revenues?|net sales)/gi;
  while ((match = wholesaler.exec(plain)) !== null) {
    const pct = Number(match[2]);
    if (pct > 0 && pct <= 100) add(9999, { name: match[1], pct, distributor: true });
  }
  if (found.size === 0) return null;
  const customers: FilingCustomer[] = [];
  let year = 0;
  found.forEach((entry) => {
    customers.push(entry.customer);
    const entryYear = entry.year === 9999 ? 0 : entry.year;
    if (entryYear > year) year = entryYear;
  });
  const sum = customers.reduce((total, customer) => total + customer.pct, 0);
  if (sum > 100.5) return null;
  return { year, customers };
}

export function parseFilingConcentration(html: string, formType: "10-K" | "20-F", filingDate: string): FilingConcentration {
  const contexts = parseContexts(html);
  const facts = parseFacts(html, contexts);
  const period = chooseRevenuePeriod(facts);
  const productLinesChosen = period ? bestOnAxes(facts, period, PRODUCT_AXES) : null;
  const geoChosen = period ? bestOnAxes(facts, period, GEO_AXES) : null;
  const year = period ? period.end.slice(0, 4) : filingDate.slice(0, 4);
  const sourceLabel = `${formType} FY${year}`;
  let customers = period ? customersFromXbrl(facts, period.end) : [];
  let customerVia: FilingConcentration["customerVia"] = customers.length > 0 ? "xbrl" : null;
  let customerReason: string | null = null;
  if (customers.length === 0) {
    const fromText = customersFromText(html);
    if (fromText && (fromText.year === 0 || !period || String(fromText.year) === year || fromText.year >= Number(year))) {
      customers = fromText.customers;
      customerVia = "text";
    }
  }
  if (customers.length === 0) {
    customerReason = `${sourceLabel}: keine belegten Umsatzanteile von Großkunden`;
  }
  const toSlice = (lines: Line[] | null): FilingSlice | null => {
    if (!lines || lines.length === 0) return null;
    return { lines: lines.map((line) => ({ name: line.name, revenue: line.revenue })) };
  };
  return {
    formType,
    filingDate,
    fiscalYearEnd: period?.end ?? null,
    sourceLabel,
    product: toSlice(productLinesChosen),
    geo: toSlice(geoChosen),
    customers,
    customerReason,
    customerVia,
  };
}

const cache = new Map<string, { at: number; value: FilingConcentration | null }>();
const CACHE_MS = 6 * 60 * 60 * 1000;

async function instanceHtml(filing: { html: string; url: string }): Promise<string> {
  if ((filing.html.match(/ix:nonFraction/gi) ?? []).length >= 30) return filing.html;
  const dir = filing.url.slice(0, filing.url.lastIndexOf("/") + 1);
  try {
    const indexResp = await fetch(`${dir}index.json`, {
      headers: { "User-Agent": "StockAnalystPro contact@stockanalyst-pro.app" },
      signal: AbortSignal.timeout(15000),
    });
    if (!indexResp.ok) return filing.html;
    const index = await indexResp.json() as { directory?: { item?: Array<{ name?: string }> } };
    const name = (index.directory?.item ?? [])
      .map((item) => item.name ?? "")
      .find((item) => item.endsWith("_htm.xml"));
    if (!name) return filing.html;
    const xmlResp = await fetch(`${dir}${name}`, {
      headers: { "User-Agent": "StockAnalystPro contact@stockanalyst-pro.app" },
      signal: AbortSignal.timeout(20000),
    });
    if (!xmlResp.ok) return filing.html;
    return await xmlResp.text();
  } catch {
    return filing.html;
  }
}

export async function loadFilingConcentration(ticker: string): Promise<FilingConcentration | null> {
  const key = ticker.trim().toUpperCase();
  if (!key) return null;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
  const filing = await fetchLatestAnnualFilingHtml(key);
  if (!filing) {
    cache.set(key, { at: Date.now(), value: null });
    return null;
  }
  const html = await instanceHtml(filing);
  const parsed = parseFilingConcentration(html, filing.formType, filing.filingDate);
  cache.set(key, { at: Date.now(), value: parsed });
  return parsed;
}

export function clearFilingConcentrationCache(): void {
  cache.clear();
}
