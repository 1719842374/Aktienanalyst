/**
 * FX-Abruf schlägt fehl, kein Cache: Beträge in Berichtswährung werden nicht als USD
 * weitergereicht. Ein echter Kurs, auch 1, rechnet um. USD bleibt die Zeile selbst.
 *
 * Kein Netz, kein FMP-Key. Kurs kommt aus dem Test-Loader.
 * Run: npx tsx script/test-fx-missing-rate.ts
 */
import assert from "node:assert/strict";
import {
  FX_RATE_UNAVAILABLE_REASON,
  clearFxRateCacheForTests,
  convertFmpRowToUsd,
  convertFmpRowsToUsd,
  getFxRateToUsd,
  setFxQuoteLoaderForTests,
  statementFxMissingMark,
} from "../server/fmp";

const DKK_REVENUE = 80;
const DKK_EPS = 4;
const RATE = 0.25;

function dkkRow() {
  return { reportedCurrency: "DKK", revenue: DKK_REVENUE, eps: DKK_EPS, date: "2025-12-31" };
}

function usdRow() {
  return { reportedCurrency: "USD", revenue: DKK_REVENUE, eps: DKK_EPS };
}

async function withLoader(price: number | null, run: () => Promise<void>) {
  clearFxRateCacheForTests();
  setFxQuoteLoaderForTests(async () => (price == null ? null : { price }));
  try {
    await run();
  } finally {
    setFxQuoteLoaderForTests(null);
    clearFxRateCacheForTests();
  }
}

async function main() {
  await withLoader(null, async () => {
    const rate = await getFxRateToUsd("DKK");
    assert.equal(rate, null, "Fehlschlag ohne Cache ist null, nicht 1");
    const row = await convertFmpRowToUsd(dkkRow());
    assert.equal(row.revenue, null);
    assert.equal(row.eps, null);
    assert.notEqual(row.revenue, DKK_REVENUE);
    assert.equal(row._fxMissing?.reason, FX_RATE_UNAVAILABLE_REASON);
    assert.equal(row._fxMissing?.from, "DKK");
    assert.equal(row._fxConverted, undefined);
    const rows = await convertFmpRowsToUsd([dkkRow(), { ...dkkRow(), revenue: DKK_REVENUE / 2 }]);
    assert.equal(rows[0].revenue, null);
    assert.equal(rows[1].eps, null);
    assert.equal(statementFxMissingMark({ income: rows }, [])?.reason, FX_RATE_UNAVAILABLE_REASON);
    const usdRate = await getFxRateToUsd("USD");
    assert.equal(usdRate, 1);
  });

  await withLoader(RATE, async () => {
    const row = await convertFmpRowToUsd(dkkRow());
    assert.equal(row.revenue, DKK_REVENUE * RATE);
    assert.equal(row.eps, DKK_EPS * RATE);
    assert.equal(row._fxConverted?.from, "DKK");
    assert.equal(row._fxConverted?.rate, RATE);
    assert.equal(row._fxMissing, undefined);
    const rows = await convertFmpRowsToUsd([dkkRow()]);
    assert.equal(rows[0].revenue, DKK_REVENUE * RATE);
  });

  await withLoader(1, async () => {
    const row = await convertFmpRowToUsd(dkkRow());
    assert.equal(row.revenue, DKK_REVENUE);
    assert.equal(row.eps, DKK_EPS);
    assert.equal(row._fxConverted?.rate, 1);
    assert.equal(row._fxMissing, undefined);
  });

  clearFxRateCacheForTests();
  setFxQuoteLoaderForTests(async () => {
    throw new Error("fx down");
  });
  try {
    const usd = usdRow();
    const out = await convertFmpRowToUsd(usd);
    assert.equal(out, usd);
    assert.equal(out.revenue, DKK_REVENUE);
    assert.equal(out._fxConverted, undefined);
    assert.equal(out._fxMissing, undefined);
    const rows = await convertFmpRowsToUsd([usd]);
    assert.equal(rows[0], usd);
  } finally {
    setFxQuoteLoaderForTests(null);
    clearFxRateCacheForTests();
  }

  console.log("fx-missing-rate: ok");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
