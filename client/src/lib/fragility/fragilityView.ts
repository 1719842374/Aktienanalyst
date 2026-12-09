/**
 * Anzeige des Fragilitätsindex. Rechnet keinen Score und liest keinen.
 * `level` kommt vom Server. `levelFromThresholds` liegt nur für den Test
 * der Ampelregel hier nicht: die Karte färbt nach `fragility.level`.
 */
import type { FragilityComponent, FragilityIndex, FragilityLevel } from "@shared/schema";
import {
  FRAGILITY_COMPONENT_KEYS,
  FRAGILITY_MIN_COVERAGE,
  fragilityLevelLabel,
  type FragilityKey,
} from "@shared/fragility-contract";
import { fragilityToPorterThreat } from "@shared/fragility-k4";

export type FragilityPhase = "loading" | "refreshing" | "ready" | "na" | "error" | "uncomputed";

/** Abstand zur Schwelle, ab dem der Hinweis „Grenzbereich“ erscheint. Kein Farbwechsel mit Trägheit. */
export const FRAGILITY_NEAR_BAND = 5;

export const FRAGILITY_ONLY_DISPLAY = "Nur Anzeige – kein Einfluss auf Score, Rating, Entry oder Peers.";
export const FRAGILITY_MINI_ONLY_DISPLAY = "Nur Anzeige – kein Einfluss auf den Score.";
export const FRAGILITY_LOADING = "Fragilitätsindex wird mit der Analyse berechnet. Die Anzeige bleibt ohne Einfluss auf den Score.";
export const FRAGILITY_ERROR = "Fragilitätsindex konnte nicht berechnet werden.";
export const FRAGILITY_ERROR_REST = "Die übrige Analyse ist unverändert.";
export const FRAGILITY_UNCOMPUTED = "Noch nicht berechnet";
export const FRAGILITY_UNCOMPUTED_DETAIL = "Diese Analyse stammt aus dem Cache vor Einführung des Index. Ein Refresh in der Kopfzeile rechnet sie neu.";
export const FRAGILITY_LEVEL_HELP = "Hoch = Index ab P75 der Verteilung im Referenzset. Mittel ab P50. Der Hinweis „Grenzbereich“ erscheint, wenn der Wert höchstens 5 Punkte von einer Grenze entfernt liegt.";
export const FRAGILITY_KI_TITLE = "Anteile per KI aus dem Filing gelesen und belegt. Keine Schätzung.";
export const FRAGILITY_FOOTER_SOURCES = "Quellen: SEC EDGAR 10-K/20-F (XBRL), kuratierte Abschrift, FMP-Segmente. Vorjahreszuschnitte können abweichen.";

export const FRAGILITY_K_HELP: Record<FragilityKey, string> = {
  k1: "Misst, wie stark der Umsatz an einem Produkt bzw. Segment hängt. Grundlage ist die Produktaufschlüsselung, wenn die berichteten Segmente geografisch sind (z. B. Apple), sonst die Segmente. Kennzahl ist der größte Anteil; HHI und N_eff (Deckel 5) stehen daneben und gehen nicht in den Mittelwert. Eliminierungen, Corporate und Intersegment bilden ein Band, keine Zeile.",
  k2: "Größter Anteil in den Zellen Americas, EMEA, APAC und Rest. Sammelposten wie „Rest of World“ bleiben eine Zelle, Posten über zwei Zellen bleiben ein Block (Flag „Block über Raster“). Fehlen alle Geo-Zeilen, ist K2 n/a.",
  k3: "Größter Umsatzkunde ab 10 % (ASC 280, IFRS 8). Stufen: <10 %, 10–<20 %, 20–<35 %, ≥35 %, Gruppe. Schweigt ein lesbares Filing, gilt <10 %. Großhändler (Distributor) zählen nicht. Forderungsanteile zählen nie.",
  k4: "Übernimmt den Porter-Avg.-Score aus Sektion 13, den Mittelwert der fünf Kräfte auf der Bedrohungsskala 1–5 (1 = geringste Bedrohung). Eine starke Position ist ein niedriger Bedrohungswert und damit wenig fragil. Abbildung auf 0–100, höher = fragiler: (Mittel − 1) / 4 × 100. Keine eigene Rechnung und keine Abschlussproxys.",
};

const TITLES: Record<FragilityKey, string> = {
  k1: "Produkt / Segment",
  k2: "Region",
  k3: "Kunden",
  k4: "Porter",
};

export const K3_STUFEN = ["<10", "10-<20", "20-<35", ">=35", "Gruppe"] as const;
export const K3_STUFE_LABELS = ["<10", "10–<20", "20–<35", "≥35", "Gruppe"] as const;

const FLAG_LABELS: Record<string, string> = {
  Distributor: "Distributor",
  crossRaster: "Block über Raster",
  segmentRecut: "Neuzuschnitt",
};

/**
 * Deutsches Zahlenformat ohne Ersatz-Null.
 * formatNumber aus formatters.ts setzt fehlende Werte auf 0. Das wäre hier ein erfundener Wert.
 */
export function formatDe(value: number | null | undefined, digits: number): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "n/a";
  return value.toLocaleString("de-DE", { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

/** S1 zeigt die ganze Zahl. Regel: Math.round. Die Stufe bleibt die des ungerundeten Server-Werts. */
export function fragilityMiniDigits(value: number): string {
  return String(Math.round(value));
}

export function fragilitySectionDigits(value: number): string {
  return formatDe(value, 1);
}

export function fragilityPhase(f: FragilityIndex | undefined, refreshing: boolean): FragilityPhase {
  if (f == null) return refreshing ? "loading" : "uncomputed";
  switch (f.status) {
    case "error":
      return "error";
    case "na":
      return refreshing ? "refreshing" : "na";
    case "ok":
      if (f.value == null || !Number.isFinite(f.value)) return refreshing ? "refreshing" : "na";
      return refreshing ? "refreshing" : "ready";
    default: {
      const unreachable: never = f.status;
      return unreachable;
    }
  }
}

export function levelStyle(level: FragilityLevel | null): { label: string; text: string; chip: string; dot: string } {
  switch (level) {
    case "low":
      return {
        label: "Niedrig",
        text: "text-emerald-500",
        chip: "bg-emerald-500/10 text-emerald-500 border-emerald-500/20",
        dot: "bg-emerald-500",
      };
    case "mid":
      return {
        label: "Mittel",
        text: "text-amber-500",
        chip: "bg-amber-500/10 text-amber-500 border-amber-500/20",
        dot: "bg-amber-500",
      };
    case "high":
      return {
        label: "Hoch",
        text: "text-red-500",
        chip: "bg-red-500/10 text-red-500 border-red-500/20",
        dot: "bg-red-500",
      };
    case null:
      return {
        label: "n/a",
        text: "text-muted-foreground",
        chip: "bg-muted/30 text-muted-foreground border-border/50",
        dot: "bg-muted-foreground",
      };
    default: {
      const unreachable: never = level;
      return unreachable;
    }
  }
}

export function nearThreshold(
  value: number | null,
  thresholds: { yellow: number; red: number } | null,
  band = FRAGILITY_NEAR_BAND,
): boolean {
  if (value == null || !Number.isFinite(value) || thresholds == null) return false;
  const { yellow, red } = thresholds;
  if (!Number.isFinite(yellow) || !Number.isFinite(red)) return false;
  return Math.abs(value - yellow) <= band || Math.abs(value - red) <= band;
}

export function markerPct(value: number | null): number | null {
  if (value == null || !Number.isFinite(value)) return null;
  return Math.min(100, Math.max(0, value));
}

export function scaleZones(
  thresholds: { yellow: number; red: number } | null,
): { green: number; amber: number; red: number } | null {
  if (thresholds == null) return null;
  if (!Number.isFinite(thresholds.yellow) || !Number.isFinite(thresholds.red)) return null;
  const yellow = Math.min(100, Math.max(0, thresholds.yellow));
  const red = Math.min(100, Math.max(yellow, thresholds.red));
  return { green: yellow, amber: red - yellow, red: 100 - red };
}

export function coverageBlocks(f: FragilityIndex): Array<{ k: FragilityKey; present: boolean }> {
  return FRAGILITY_COMPONENT_KEYS.map((k) => ({
    k,
    present: f.components[k].status === "ok" && f.components[k].percentile != null && Number.isFinite(f.components[k].percentile),
  }));
}

export function coveragePct(f: FragilityIndex): number {
  if (!Number.isFinite(f.coverage)) return 0;
  return Math.round(f.coverage * 100);
}

export function weightLabel(weight: number): string {
  if (!Number.isFinite(weight)) return "n/a";
  return `${Math.round(weight * 100)} %`;
}

export interface ComponentViewModel {
  key: FragilityKey;
  title: string;
  weightLabel: string;
  headline: string;
  percentileLabel: string;
  hint: string;
  facts: string[];
  chips: string[];
  flags: string[];
  ki: boolean;
  naReason?: string;
  stufeIndex: number | null;
  band: string | null;
}

function flagLabel(flag: string): string {
  return FLAG_LABELS[flag] ?? flag;
}

export function componentView(key: FragilityKey, component: FragilityComponent, weight: number): ComponentViewModel {
  const ki = component.source === "sec-llm";
  const flags = (component.flags ?? []).map(flagLabel);
  const chips: string[] = [];
  if (component.basis) chips.push(component.basis);
  if (component.sourceLabel && key !== "k4") chips.push(component.sourceLabel);
  if (key === "k4" && component.sourceLabel) chips.push(component.sourceLabel);
  const stufeIndex = component.stufe ? K3_STUFEN.indexOf(component.stufe) : -1;
  const band = component.band && Number.isFinite(component.band.share)
    ? `Band: ${component.band.label} ${formatDe(component.band.share * 100, 2)} %`
    : null;
  const base = {
    key,
    title: TITLES[key],
    weightLabel: weightLabel(weight),
    flags,
    ki,
    chips,
    stufeIndex: stufeIndex >= 0 ? stufeIndex : null,
    band,
  };
  if (component.status !== "ok" || component.percentile == null || !Number.isFinite(component.percentile)) {
    return {
      ...base,
      headline: "n/a",
      percentileLabel: "n/a",
      hint: component.reason ?? "n/a",
      facts: [],
      naReason: component.reason ?? "n/a",
    };
  }
  const facts: string[] = [];
  if (typeof component.hhi === "number" && Number.isFinite(component.hhi)) facts.push(`HHI ${formatDe(component.hhi, 2)}`);
  if (typeof component.nEff === "number" && Number.isFinite(component.nEff)) facts.push(`N_eff ${formatDe(component.nEff, 2)}`);
  if (key === "k4") {
    const avg = fragilityToPorterThreat(component.percentile);
    const avgText = avg == null ? "n/a" : formatDe(avg, 1);
    facts.unshift(`Bedrohung ${avgText} / 5`);
    return {
      ...base,
      headline: `Porter-Avg. ${avgText} / 5`,
      percentileLabel: fragilityMiniDigits(component.percentile),
      hint: "0–100 · höher = fragiler",
      facts,
      naReason: undefined,
    };
  }
  const share = typeof component.maxShare === "number" && Number.isFinite(component.maxShare)
    ? `größter Anteil ${formatDe(component.maxShare * 100, 2)} %`
    : null;
  return {
    ...base,
    headline: share ?? `Perzentil ${formatDe(component.percentile, 0)}`,
    percentileLabel: `P${formatDe(component.percentile, 0)}`,
    hint: "Perzentil · höher = konzentrierter",
    facts,
    naReason: undefined,
  };
}

export function naBand(f: FragilityIndex): { title: string; detail: string } {
  const reason = f.naReason?.trim() ?? "";
  if (reason.includes("Referenzset v1 fehlt")) {
    return { title: "n/a – Referenzset v1 fehlt", detail: reason };
  }
  const k1Reason = f.components.k1.reason ?? "";
  if (k1Reason.includes("nicht freigegeben") || reason.includes("nicht freigegeben")) {
    return {
      title: "n/a – K1 nicht freigegeben",
      detail: reason || "K1 nur als KI-Extraktion verfügbar. KI-extrahierte Anteile sind für den Index nicht freigegeben (sec-llm nicht freigegeben).",
    };
  }
  if (f.components.k1.status === "na") {
    return {
      title: "n/a – K1 fehlt",
      detail: reason || "K1 fehlt: keine Produkt- oder Segmentaufschlüsselung im Bericht. Ohne K1 gibt es keinen Index.",
    };
  }
  if (!Number.isFinite(f.coverage) || f.coverage < FRAGILITY_MIN_COVERAGE) {
    const missing = FRAGILITY_COMPONENT_KEYS
      .filter((key) => f.components[key].status !== "ok")
      .map((key) => key.toUpperCase());
    const pct = Number.isFinite(f.coverage) ? Math.round(f.coverage * 100) : 0;
    const who = missing.length ? missing.join(" und ") : "Komponenten";
    return {
      title: "n/a – Abdeckung zu gering",
      detail: reason || `Abdeckung ${pct} % (unter 75 %): ${who} liefern kein Perzentil.`,
    };
  }
  return { title: "n/a", detail: reason || "n/a" };
}

export function fragilityFooter(f: FragilityIndex | undefined): string {
  const ref = f?.reference;
  if (ref && ref.n > 0 && ref.asOf && ref.thresholds) {
    return `Perzentile gegen Referenzset ${ref.version} · n = ${ref.n} · eingefroren ${ref.asOf}. ${FRAGILITY_FOOTER_SOURCES}`;
  }
  return `Referenzset v1 fehlt. Perzentil-Schwellen folgen, sobald das Set eingefroren ist. ${FRAGILITY_FOOTER_SOURCES}`;
}

export function miniShortReason(f: FragilityIndex | undefined, phase: FragilityPhase): string {
  if (phase === "error") return "Fehler";
  if (phase === "uncomputed" || f == null) return "nicht berechnet";
  const title = naBand(f).title;
  if (title.includes("Referenzset")) return "Referenzset fehlt";
  if (title.includes("nicht freigegeben")) return "K1 nicht freigegeben";
  if (title.includes("K1 fehlt")) return "K1 fehlt";
  if (title.includes("Abdeckung")) return "Abdeckung < 75 %";
  return "n/a";
}

export function miniShowsKi(f: FragilityIndex | undefined): boolean {
  if (!f) return false;
  return FRAGILITY_COMPONENT_KEYS.some((key) => f.components[key].source === "sec-llm");
}

export function miniAria(f: FragilityIndex | undefined, phase: FragilityPhase): string {
  if ((phase === "ready" || phase === "refreshing") && f?.value != null && Number.isFinite(f.value)) {
    return `Fragilitätsindex ${fragilityMiniDigits(f.value)}, Stufe ${levelStyle(f.level).label}. Zur Sektion Fragilitätsindex springen.`;
  }
  return "Fragilitätsindex n/a. Zur Sektion Fragilitätsindex springen.";
}

export function miniTooltipLines(f: FragilityIndex | undefined, phase: FragilityPhase): string[] {
  const lines: string[] = [];
  if ((phase === "ready" || phase === "refreshing") && f?.value != null && Number.isFinite(f.value)) {
    lines.push(`Fragilitätsindex ${fragilityMiniDigits(f.value)} · ${fragilityLevelLabel(f.level)}`);
    if (f.reference.thresholds) {
      lines.push(`Rot ab P75 der Verteilung im Referenzset (${formatDe(f.reference.thresholds.red, 1)}). Gelb ab P50 (${formatDe(f.reference.thresholds.yellow, 1)}), darunter Grün. Antippen springt zur Sektion „Fragilitätsindex“.`);
    } else {
      lines.push("Rot ab P75 der Verteilung im Referenzset. Gelb ab P50, darunter Grün. Antippen springt zur Sektion „Fragilitätsindex“.");
    }
  } else if (phase === "error") {
    lines.push(FRAGILITY_ERROR);
  } else if (phase === "loading") {
    lines.push(FRAGILITY_LOADING);
  } else if (f) {
    lines.push(naBand(f).detail);
  } else {
    lines.push(FRAGILITY_UNCOMPUTED_DETAIL);
  }
  lines.push(FRAGILITY_MINI_ONLY_DISPLAY);
  if (miniShowsKi(f)) lines.push("Anteile per KI aus dem Filing gelesen.");
  return lines;
}

export { fragilityLevelLabel };
