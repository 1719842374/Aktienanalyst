/**
 * FX-Kette FMP → Yahoo → null. Offline, kein FMP-Key, kein Netz.
 * Run: npx tsx script/test-fx-missing-rate.ts
 */
import assert from "node:assert/strict";
import { FX_RATE_UNAVAILABLE_REASON, isFxRateUnavailable } from "../shared/data-source";
import { parseNumber } from "../server/analyze-helpers";
import {
  clearFxRateCacheForTests,
  convertFmpRowToUsd,
  convertFmpRowsToUsd,
  readStatementFxSource,
  setFxQuoteLoaderForTests,
  setYahooFxLoaderForTests,
  statementFxMissingMark,
} from "../server/fmp";

const DKK_REVENUE = 80;
const DKK_EPS = 4;
const FMP_RATE = 0.25;
const YAHOO_RATE = 0.2;

function dkkRow() {
  return { reportedCurrency: "DKK", currency: "USD", revenue: DKK_REVENUE, eps: DKK_EPS, date: "2025-12-31" };
}

function usdRow() {
  return { reportedCurrency: "USD", revenue: DKK_REVENUE, eps: DKK_EPS };
}

async function withRates(fmp: number | null, yahoo: number | null, run: () => Promise<void>) {
  clearFxRateCacheForTests();
  setFxQuoteLoaderForTests(async () => (fmp == null ? null : { price: fmp }));
  setYahooFxLoaderForTests(async () => yahoo);
  try {
    await run();
  } finally {
    setFxQuoteLoaderForTests(null);
    setYahooFxLoaderForTests(null);
    clearFxRateCacheForTests();
  }
}

async function main() {
  assert.equal(parseNumber(undefined), 0);
  assert.equal(parseNumber(undefined, true), null);
  const nullTimesRate = (null as unknown as number) * FMP_RATE;
  assert.equal(nullTimesRate, 0);

  await withRates(FMP_RATE, null, async () => {
    const row = await convertFmpRowToUsd(dkkRow());
    assert.equal(row.revenue, DKK_REVENUE * FMP_RATE);
    assert.equal(row.eps, DKK_EPS * FMP_RATE);
    assert.equal(row._fxConverted?.fxSource, "fmp");
    assert.notEqual(row.revenue, 0);
    const again = await convertFmpRowToUsd(row);
    assert.equal(again.revenue, DKK_REVENUE * FMP_RATE);
    assert.equal(again, row);
    const rows = await convertFmpRowsToUsd([dkkRow()]);
    const twice = await convertFmpRowsToUsd(rows);
    assert.equal(twice[0].revenue, DKK_REVENUE * FMP_RATE);
    assert.equal(readStatementFxSource({ income: rows }, []), "fmp");
    assert.equal(statementFxMissingMark({ income: rows }, []), null);
  });

  await withRates(null, YAHOO_RATE, async () => {
    const row = await convertFmpRowToUsd(dkkRow());
    assert.equal(row._fxConverted?.fxSource, "yahoo");
    assert.equal(row.revenue, DKK_REVENUE * YAHOO_RATE);
    assert.equal(row.eps, DKK_EPS * YAHOO_RATE);
    assert.equal(row.revenue === 0, false);
    assert.equal(readStatementFxSource({ income: [row] }, []), "yahoo");
  });

  await withRates(null, null, async () => {
    const row = await convertFmpRowToUsd(dkkRow());
    assert.equal(row.revenue, null);
    assert.equal(row.eps, null);
    assert.notEqual(row.revenue, 0);
    assert.notEqual(row.revenue, DKK_REVENUE);
    assert.equal(row._fxMissing?.reason, FX_RATE_UNAVAILABLE_REASON);
    assert.equal(row._fxConverted, undefined);
    const rows = await convertFmpRowsToUsd([dkkRow()]);
    assert.equal(rows[0].revenue, null);
    assert.equal(statementFxMissingMark({ income: rows }, [])?.reason, FX_RATE_UNAVAILABLE_REASON);
    assert.equal(readStatementFxSource({ income: rows }, []), null);
    assert.equal(isFxRateUnavailable({ dcfNaReason: FX_RATE_UNAVAILABLE_REASON }), true);
  });

  await withRates(null, YAHOO_RATE, async () => {
    const usd = usdRow();
    const out = await convertFmpRowToUsd(usd);
    assert.equal(out, usd);
    assert.equal(out.revenue, DKK_REVENUE);
    assert.equal(out._fxConverted, undefined);
    assert.equal(out._fxMissing, undefined);
    const rows = await convertFmpRowsToUsd([usd]);
    assert.equal(rows[0], usd);
    assert.equal(readStatementFxSource({ income: rows }, []), null);
  });

  console.log("fx-missing-rate: ok");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
