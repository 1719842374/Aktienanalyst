/**
 * Standbild der Umsatzkonzentration aus der echten Rechnung und dem echten Tooltip.
 * Chrome headless, Desktop 1440 und 375 px. Kein API-Key.
 * Ausführen: npx tsx script/preview-revenue-fragility.ts
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import {
  computeRevenueFragility,
  fragilityTooltip,
  formatFragilityNumber,
} from "../shared/revenue-fragility";

const view = computeRevenueFragility({
  product: {
    source: "fmp",
    companyRevenue: 100,
    segments: [
      { name: "iPhone", revenue: 53, percentage: 53 },
      { name: "Services", revenue: 45, percentage: 45 },
      { name: "Other", revenue: 2, percentage: 2 },
    ],
  },
  region: {
    source: "fmp",
    companyRevenue: 100,
    segments: [
      { name: "Americas", revenue: 40, percentage: 40 },
      { name: "Europe", revenue: 25, percentage: 25 },
      { name: "Greater China", revenue: 20, percentage: 20 },
      { name: "Rest of Asia", revenue: 15, percentage: 15 },
    ],
  },
});

const missing = computeRevenueFragility({
  product: { source: "curated", companyRevenue: 100, segments: [{ name: "A", revenue: 60, percentage: 60 }, { name: "B", revenue: 40, percentage: 40 }] },
  region: { source: "none", segments: [], emptyReason: "Keine Regionalsegmente" },
});

function badge(kind: "value" | "na"): string {
  const current = kind === "value" ? view : missing;
  const color = current.color === "red" ? "#dc2626" : current.color === "yellow" ? "#f59e0b" : current.color === "green" ? "#059669" : "#a1a1aa";
  const tooltip = fragilityTooltip(current);
  const detail = current.status === "ok" && current.f != null && current.nEff != null
    ? `<span class="muted">${current.dimensionLabel}</span><span>F ${formatFragilityNumber(current.f)}</span><span>N_eff ${formatFragilityNumber(current.nEff)}</span>`
    : `<span class="muted">n/a</span>`;
  return `<div class="row">
    <button class="badge" data-testid="exec-summary-fragility" data-color="${current.color}" style="border-color:${color}">
      <span class="dot" style="background:${color}"></span>
      <span>Umsatzkonzentration</span>
      ${detail}
    </button>
    <div class="tip">${tooltip.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/\n/g, "<br>")}</div>
  </div>`;
}

function page(width: number): string {
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<style>
  html, body { margin: 0; background: #0b1220; color: #e5e7eb; font-family: ui-sans-serif, system-ui, sans-serif; }
  body { width: ${width}px; }
  .card { margin: 16px; border: 2px solid rgba(255,255,255,0.12); border-radius: 12px; padding: 12px; }
  .neutral { font-size: 10px; letter-spacing: 0.08em; text-transform: uppercase; color: #9ca3af; font-weight: 600; }
  ul { margin: 6px 0 10px; padding: 0; list-style: none; font-size: 12px; color: rgba(229,231,235,0.6); }
  .row { display: flex; flex-direction: column; align-items: flex-end; gap: 8px; max-width: 100%; }
  .badge { display: inline-flex; max-width: 100%; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 6px 6px; border: 1px solid; border-radius: 6px; background: transparent; color: inherit; padding: 4px 8px; font-size: 11px; line-height: 1.35; text-align: left; }
  .dot { width: 6px; height: 6px; border-radius: 999px; flex: 0 0 auto; }
  .muted { color: #9ca3af; font-weight: 400; }
  .tip { max-width: 16rem; border: 1px solid rgba(255,255,255,0.16); border-radius: 6px; background: #111827; padding: 8px 10px; font-size: 12px; line-height: 1.4; }
  .second { margin-top: 14px; }
</style>
</head>
<body>
  <div class="card">
    <div class="neutral">Neutral (2)</div>
    <ul><li>Bewertung im Rahmen</li><li>Bilanz ohne neuen Bruch</li></ul>
    ${badge("value")}
    <div class="second">${badge("na")}</div>
  </div>
  <script>
    const overflow = document.documentElement.scrollWidth > document.documentElement.clientWidth + 1;
    document.body.dataset.overflow = overflow ? "yes" : "no";
  </script>
</body>
</html>`;
}

const outDir = "/opt/cursor/artifacts";
mkdirSync(outDir, { recursive: true });
const shots: Array<{ name: string; width: number; height: number }> = [
  { name: "fragility-desktop-1440", width: 1440, height: 900 },
  { name: "fragility-mobile-375", width: 375, height: 812 },
];

for (const shot of shots) {
  const htmlPath = `${outDir}/${shot.name}.html`;
  const pngPath = `${outDir}/${shot.name}.png`;
  writeFileSync(htmlPath, page(shot.width));
  const chromeArgs = [
    "--headless=new",
    "--disable-gpu",
    "--hide-scrollbars",
    "--no-sandbox",
    "--disable-dev-shm-usage",
    `--user-data-dir=/tmp/fragility-chrome-${shot.name}`,
    "--virtual-time-budget=2000",
    `--window-size=${shot.width},${shot.height}`,
  ];
  const run = spawnSync("/opt/google/chrome/chrome", [
    ...chromeArgs,
    `--screenshot=${pngPath}`,
    `file://${htmlPath}`,
  ], { encoding: "utf8", timeout: 20000 });
  if (run.status !== 0) {
    console.error(run.stderr || run.stdout);
    process.exit(run.status ?? 1);
  }
  const dump = spawnSync("/opt/google/chrome/chrome", [
    ...chromeArgs,
    "--dump-dom",
    `file://${htmlPath}`,
  ], { encoding: "utf8", timeout: 20000 });
  const overflow = /data-overflow="([^"]+)"/.exec(dump.stdout ?? "")?.[1] ?? "unknown";
  console.log(`${shot.name} overflow=${overflow} png=${pngPath}`);
  if (overflow === "yes") process.exitCode = 1;
}
