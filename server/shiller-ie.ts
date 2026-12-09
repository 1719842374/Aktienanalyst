/**
 * Robert Shiller, ie_data.xls (Yale). Spalte E: nominales S&P-Composite-EPS.
 * Die aktuelle Datei wird gelesen. Ein Formatbruch bleibt n/a, kein festgenagelter Auszug.
 * http://www.econ.yale.edu/~shiller/data/ie_data.xls
 * https bricht den TLS-Handshake mit unexpected EOF ab (geprüft 09.12.2026). http liefert die Datei.
 */
import { GROWTH_GAP_PARAMS, type GrowthPrint } from "../shared/recession-growth";

/** https://www.econ.yale.edu schließt TLS mit unexpected EOF. http antwortet 200, application/vnd.ms-excel. */
export const SHILLER_IE_URL = "http://www.econ.yale.edu/~shiller/data/ie_data.xls";
export const SHILLER_EPS_SOURCE = "Shiller ie_data.xls Spalte E (nominales S&P-Composite-EPS)";
export const SHILLER_EPS_FORMULA = "g_t = E_Dez,t / E_Dez,t−1 − 1";

interface CellBucket { [key: string]: number[] }

function sectorSizeOf(buf: Buffer): number {
  return 1 << buf.readUInt16LE(0x1E);
}

function fatNext(buf: Buffer, sector: number, sectorSize: number, difat: number[]): number {
  let left = sector;
  for (const fat of difat) {
    if (fat < 0) continue;
    const count = sectorSize / 4;
    if (left < count) return buf.readInt32LE((fat + 1) * sectorSize + left * 4);
    left -= count;
  }
  return -2;
}

function fatChain(buf: Buffer, sector: number, sectorSize: number, difat: number[]): number[] {
  const chain: number[] = [];
  const seen = new Set<number>();
  let next = sector;
  while (next >= 0 && !seen.has(next) && chain.length < 100000) {
    seen.add(next);
    chain.push(next);
    next = fatNext(buf, next, sectorSize, difat);
  }
  return chain;
}

function readChain(buf: Buffer, start: number, size: number, sectorSize: number, difat: number[]): Buffer {
  const out = Buffer.alloc(size);
  let filled = 0;
  for (const sector of fatChain(buf, start, sectorSize, difat)) {
    const off = (sector + 1) * sectorSize;
    const take = Math.min(sectorSize, size - filled);
    buf.copy(out, filled, off, off + take);
    filled += take;
    if (filled >= size) break;
  }
  return out;
}

function difatSectors(buf: Buffer, sectorSize: number): number[] {
  const difat: number[] = [];
  for (let i = 0; i < 109; i++) difat.push(buf.readInt32LE(0x4C + i * 4));
  let sector = buf.readInt32LE(0x44);
  const count = buf.readInt32LE(0x48);
  for (let n = 0; n < count && sector >= 0 && n < 1024; n++) {
    const off = (sector + 1) * sectorSize;
    const per = sectorSize / 4 - 1;
    for (let i = 0; i < per; i++) difat.push(buf.readInt32LE(off + i * 4));
    sector = buf.readInt32LE(off + per * 4);
  }
  return difat;
}

function workbookStream(buf: Buffer): Buffer | null {
  if (buf.length < 512 || buf.readUInt32LE(0) !== 0xE011CFD0) return null;
  const sectorSize = sectorSizeOf(buf);
  const difat = difatSectors(buf, sectorSize);
  const dir = readChain(buf, buf.readInt32LE(0x30), sectorSize * 64, sectorSize, difat);
  for (let i = 0; i + 128 <= dir.length; i += 128) {
    const nameLen = dir.readUInt16LE(i + 64);
    if (nameLen < 4) continue;
    const name = dir.slice(i, i + nameLen - 2).toString("utf16le");
    if (name !== "Workbook" && name !== "Book") continue;
    const start = dir.readInt32LE(i + 116);
    const size = dir.readUInt32LE(i + 120);
    if (start < 0 || size < 8) return null;
    return readChain(buf, start, size, sectorSize, difat);
  }
  return null;
}

function rkValue(rk: number): number {
  const div100 = (rk & 1) !== 0;
  let value: number;
  if ((rk & 2) !== 0) {
    value = rk >> 2;
    if (rk & 0x80000000) value -= 0x40000000;
  } else {
    const raw = Buffer.alloc(8);
    raw.writeUInt32LE(rk & 0xFFFFFFFC, 4);
    value = raw.readDoubleLE(0);
  }
  return div100 ? value / 100 : value;
}

function addCell(rows: Map<number, CellBucket>, row: number, col: number, value: number): void {
  if (!Number.isFinite(value)) return;
  let cols = rows.get(row);
  if (!cols) {
    cols = {};
    rows.set(row, cols);
  }
  const key = String(col);
  const list = cols[key] ?? [];
  list.push(value);
  cols[key] = list;
}

/** YYYY.MM mit Monat 01–12, nicht die Datumsfraktion YYYY.0416. */
export function shillerMonth(value: number): { year: number; month: number } | null {
  if (!Number.isFinite(value)) return null;
  const year = Math.floor(value);
  const hundredths = Math.round((value - year) * 100);
  if (year < 1870 || year > 2100 || hundredths < 1 || hundredths > 12) return null;
  if (Math.abs(value - (year + hundredths / 100)) > 0.0008) return null;
  return { year, month: hundredths };
}

function saneEps(value: number): boolean {
  return value > 0 && value < 500;
}

function decemberFromRows(rows: Map<number, CellBucket>): { year: number; eps: number }[] {
  const byYear = new Map<number, number>();
  for (const cols of Array.from(rows.values())) {
    const dates = (cols["0"] ?? []).map(shillerMonth).filter((d): d is { year: number; month: number } => d != null && d.month === 12);
    const eps = (cols["3"] ?? []).filter(saneEps);
    if (dates.length !== 1 || eps.length !== 1) continue;
    byYear.set(dates[0].year, eps[0]);
  }
  return Array.from(byYear.entries())
    .map(([year, eps]) => ({ year, eps }))
    .sort((a, b) => a.year - b.year);
}

function absorbCell(rows: Map<number, CellBucket>, rec: number, body: Buffer): void {
  if (rec === 0x0203 && body.length >= 14) {
    addCell(rows, body.readUInt16LE(0), body.readUInt16LE(2), body.readDoubleLE(6));
  } else if (rec === 0x027E && body.length >= 10) {
    addCell(rows, body.readUInt16LE(0), body.readUInt16LE(2), rkValue(body.readUInt32LE(6)));
  } else if (rec === 0x00BD && body.length >= 10) {
    const row = body.readUInt16LE(0);
    const first = body.readUInt16LE(2);
    const last = body.readUInt16LE(body.length - 2);
    let pos = 4;
    for (let col = first; col <= last && pos + 6 <= body.length - 2; col++) {
      addCell(rows, row, col, rkValue(body.readUInt32LE(pos + 2)));
      pos += 6;
    }
  } else if (rec === 0x0006 && body.length >= 16 && body[12] !== 0xFF) {
    addCell(rows, body.readUInt16LE(0), body.readUInt16LE(2), body.readDoubleLE(6));
  }
}

/**
 * Workbook-Stream. Die Spalte mit den meisten eindeutigen Dezember-Paaren gewinnt.
 * Ein Strom ohne BOF gilt als ein Blatt, damit ein Formatbruch am Container sichtbar bleibt.
 */
export function decemberEarningsFromStream(stream: Buffer): { year: number; eps: number }[] {
  const sheets: Map<number, CellBucket>[] = [];
  let current: Map<number, CellBucket> | null = null;
  let depth = 0;
  let sawBof = false;
  let i = 0;
  while (i + 4 <= stream.length) {
    const rec = stream.readUInt16LE(i);
    const len = stream.readUInt16LE(i + 2);
    const bodyAt = i + 4;
    if (len > 8224 || bodyAt + len > stream.length) break;
    const body = stream.subarray(bodyAt, bodyAt + len);
    if (rec === 0x0809) {
      sawBof = true;
      depth += 1;
      if (depth === 1) current = new Map();
    } else if (rec === 0x000A) {
      if (depth === 1 && current) sheets.push(current);
      current = null;
      depth = Math.max(0, depth - 1);
    } else if (current) {
      absorbCell(current, rec, body);
    }
    i = bodyAt + len;
  }
  if (!sawBof) {
    const only = new Map<number, CellBucket>();
    i = 0;
    while (i + 4 <= stream.length) {
      const rec = stream.readUInt16LE(i);
      const len = stream.readUInt16LE(i + 2);
      const bodyAt = i + 4;
      if (len > 8224 || bodyAt + len > stream.length) break;
      absorbCell(only, rec, stream.subarray(bodyAt, bodyAt + len));
      i = bodyAt + len;
    }
    sheets.push(only);
  }
  let best: { year: number; eps: number }[] = [];
  for (const rows of sheets) {
    const found = decemberFromRows(rows);
    if (found.length > best.length) best = found;
  }
  return best;
}

/** Dezember-EPS aus der aktuellen Datei. Leer bei Formatbruch. */
export function decemberEarningsFromXls(buf: Buffer): { year: number; eps: number }[] {
  const stream = workbookStream(buf);
  if (!stream) return [];
  return decemberEarningsFromStream(stream);
}

export function shillerDecemberYoy(rows: { year: number; eps: number }[]): GrowthPrint[] {
  const out: GrowthPrint[] = [];
  for (let i = 1; i < rows.length; i++) {
    const prev = rows[i - 1];
    const cur = rows[i];
    if (cur.year !== prev.year + 1 || !(prev.eps > 0) || !(cur.eps > 0)) continue;
    out.push({
      date: `${cur.year}-12-31`,
      yoyPct: (cur.eps / prev.eps - 1) * GROWTH_GAP_PARAMS.percentScale,
    });
  }
  return out;
}

/** Format ist brauchbar, wenn die letzten Dezemberwerte eine zusammenhängende, plausible EPS-Reihe sind. */
export function shillerSeriesValid(rows: { year: number; eps: number }[]): boolean {
  const recent = rows.filter(r => r.year >= 2000);
  if (recent.length < 10) return false;
  const last = recent[recent.length - 1];
  const prev = recent[recent.length - 2];
  if (last.year !== prev.year + 1) return false;
  return recent.every(r => r.eps > 5 && r.eps < 400);
}
