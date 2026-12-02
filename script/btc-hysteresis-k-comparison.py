#!/usr/bin/env python3
"""Entscheidungsstütze k=0 gegen k=1 mit σ̂-Boden.

Logik aus c441f5c7 client/src/lib/taCrossConfirmation.ts
(HYSTERESIS_BARS=3, SIGMA_WINDOW=250, SIGMA_LAG=20, MAD_SCALE=1.4826,
MIN_EVENT_INDEX=199, CONFIRM_WINDOW_BARS=10).
k=1 multipliziert mit σ̂ = max(σ_MAD, prior-only 10. Perzentil).
k=0 bleibt der bindende Default. Ein gehaltener Hysterese-Commit ist nicht LEVERAGE_CONFIRMED.
Dieses Skript ändert keinen Score und läuft nicht in CI.

Spot: Binance BTCUSDT 1d, data.binance.vision, nur vollständig geschlossene Kerzen.
USD-M: dieselbe Börse, futures/um, für das Tief nach dem Hoch 2025-10-07.

Aufruf: python3 script/btc-hysteresis-k-comparison.py
Kein CI-Lauf. Netz nur für den Archivabruf.
"""

from __future__ import annotations

import io
import math
import zipfile
from datetime import datetime, timezone
from urllib.request import Request, urlopen

ASOF = datetime(2026, 12, 2, 21, 7, tzinfo=timezone.utc)
HYSTERESIS_BARS = 3
SIGMA_WINDOW = 250
SIGMA_LAG = 20
MAD_SCALE = 1.4826
MIN_EVENT_INDEX = 199
CONFIRM_WINDOW_BARS = 10


def fetch(url: str) -> bytes:
    req = Request(url, headers={"User-Agent": "aktienanalyst-research"})
    with urlopen(req, timeout=60) as response:
        return response.read()


def utc_date(ot: int) -> str:
    seconds = ot / 1_000_000 if ot > 10**14 else ot / 1_000 if ot > 10**11 else float(ot)
    return datetime.fromtimestamp(seconds, tz=timezone.utc).date().isoformat()


def candle_closed(close_time: int) -> bool:
    seconds = close_time / 1_000_000 if close_time > 10**14 else close_time / 1_000
    return datetime.fromtimestamp(seconds, tz=timezone.utc) <= ASOF


def load_monthly(base: str, start: tuple[int, int], end: tuple[int, int]) -> dict[str, float]:
    rows: dict[str, float] = {}
    year, month = start
    while (year, month) <= end:
        ym = f"{year:04d}-{month:02d}"
        url = base.format(ym=ym)
        try:
            blob = fetch(url)
        except Exception:
            month += 1
            if month == 13:
                year, month = year + 1, 1
            continue
        archive = zipfile.ZipFile(io.BytesIO(blob))
        for line in archive.read(archive.namelist()[0]).decode().splitlines():
            if not line or line.startswith("open"):
                continue
            parts = line.split(",")
            if not candle_closed(int(float(parts[6]))):
                continue
            rows[utc_date(int(float(parts[0])))] = float(parts[4])
        month += 1
        if month == 13:
            year, month = year + 1, 1
    return rows


def load_daily_tail(base: str, dates: list[str], rows: dict[str, float]) -> None:
    for day in dates:
        url = base.format(day=day)
        try:
            blob = fetch(url)
        except Exception:
            continue
        archive = zipfile.ZipFile(io.BytesIO(blob))
        lines = [ln for ln in archive.read(archive.namelist()[0]).decode().splitlines() if ln and not ln.startswith("open")]
        if not lines:
            continue
        parts = lines[0].split(",")
        if not candle_closed(int(float(parts[6]))):
            continue
        rows[utc_date(int(float(parts[0])))] = float(parts[4])


def median(values: list[float]) -> float:
    ordered = sorted(values)
    count = len(ordered)
    if count == 0:
        return math.nan
    mid = count // 2
    if count % 2 == 1:
        return ordered[mid]
    return (ordered[mid - 1] + ordered[mid]) / 2


def sma(closes: list[float], index: int, period: int) -> float | None:
    if index < period - 1:
        return None
    window = closes[index - period + 1 : index + 1]
    if any(not math.isfinite(value) or value <= 0 for value in window):
        return None
    return sum(window) / period


def spreads_of(closes: list[float]) -> list[float | None]:
    out: list[float | None] = []
    for index, _close in enumerate(closes):
        fast = sma(closes, index, 50)
        slow = sma(closes, index, 200)
        if fast is None or slow is None or fast <= 0 or slow <= 0:
            out.append(None)
            continue
        value = math.log(fast / slow)
        out.append(value if math.isfinite(value) else None)
    return out


def sigma_at(spreads: list[float | None], index: int) -> float | None:
    start = index - (SIGMA_WINDOW - 1)
    deltas: list[float] = []
    for cursor in range(start, index + 1):
        if cursor < 0 or cursor - SIGMA_LAG < 0:
            continue
        now = spreads[cursor]
        prev = spreads[cursor - SIGMA_LAG]
        if now is None or prev is None:
            continue
        deltas.append(now - prev)
    if not deltas:
        return None
    center = median(deltas)
    mad = median([abs(delta - center) for delta in deltas])
    if not math.isfinite(mad):
        return None
    return MAD_SCALE * mad


def prior_q10(history: list[float]) -> float | None:
    count = len(history)
    if count == 0:
        return None
    rank = math.ceil(0.10 * count)
    return sorted(history)[rank - 1]


def run_machine(dates: list[str], spreads: list[float | None], k: float):
    regime: str | None = None
    commits: list[dict] = []
    events: list[dict] = []
    partial = false_signal = superseded = confirmed = 0
    prior_sigma: list[float] = []
    for index, _date in enumerate(dates):
        sigma = None if k == 0 else sigma_at(spreads, index)
        if k == 0:
            theta: float | None = 0.0
        elif sigma is None or not math.isfinite(sigma):
            theta = None
        else:
            floor = prior_q10(prior_sigma)
            theta = k * (sigma if floor is None else max(sigma, floor))
            if sigma > 0:
                prior_sigma.append(sigma)
        if theta is not None and regime is not None:
            positive = spreads[index] is not None and spreads[index] > theta
            negative = spreads[index] is not None and spreads[index] < -theta
            oppose = (regime == "golden" and negative) or (regime == "death" and positive)
            if oppose:
                streak = 1
                cursor = index - 1
                while cursor >= 0:
                    value = spreads[cursor]
                    if regime == "golden":
                        if value is None or not (value < -theta):
                            break
                    elif value is None or not (value > theta):
                        break
                    streak += 1
                    cursor -= 1
                if streak < HYSTERESIS_BARS and streak == 1:
                    partial += 1
                    events.append({"date": dates[index], "kind": "PARTIAL"})
        if theta is not None and index >= HYSTERESIS_BARS - 1:
            golden = True
            death = True
            for lag in range(HYSTERESIS_BARS):
                value = spreads[index - lag]
                if value is None or not (value > theta):
                    golden = False
                if value is None or not (value < -theta):
                    death = False
            tau = index - (HYSTERESIS_BARS - 1)
            if tau < MIN_EVENT_INDEX:
                golden = False
                death = False
            nxt = "golden" if golden else "death" if death else None
            if nxt is not None and nxt != regime:
                if commits and commits[-1]["resolved"] == "open":
                    previous = commits[-1]
                    if index <= previous["index"] + CONFIRM_WINDOW_BARS:
                        previous["resolved"] = "false_signal"
                        false_signal += 1
                        events.append({"date": dates[index], "kind": "false_signal"})
                    else:
                        previous["resolved"] = "SUPERSEDED"
                        superseded += 1
                        events.append({"date": dates[index], "kind": "SUPERSEDED"})
                commits.append({
                    "date": dates[index],
                    "type": nxt,
                    "index": tau,
                    "detected": index,
                    "resolved": "open",
                })
                regime = nxt
        for episode in commits:
            if episode["resolved"] == "open" and index >= episode["index"] + CONFIRM_WINDOW_BARS:
                episode["resolved"] = "CONFIRMED"
                confirmed += 1
                freeze_at = episode["index"] + CONFIRM_WINDOW_BARS
                events.append({"date": dates[freeze_at], "kind": "HYST_COMMIT_HELD"})
    return {
        "partial": partial,
        "false_signal": false_signal,
        "superseded": superseded,
        "confirmed": confirmed,
        "changes": partial + false_signal + superseded + confirmed,
        "commits": commits,
        "events": events,
    }


def raw_crosses(dates: list[str], spreads: list[float | None]) -> list[dict]:
    found = []
    for index in range(1, len(spreads)):
        prev = spreads[index - 1]
        curr = spreads[index]
        if prev is None or curr is None:
            continue
        if prev <= 0 < curr:
            found.append({"date": dates[index], "index": index, "type": "golden"})
        elif prev >= 0 > curr:
            found.append({"date": dates[index], "index": index, "type": "death"})
    return found


def match_crosses(raw: list[dict], commits: list[dict]) -> list[dict]:
    rows = []
    for position, cross in enumerate(raw):
        nxt = raw[position + 1]["index"] if position + 1 < len(raw) else 10**9
        hit = next(
            (
                commit
                for commit in commits
                if commit["type"] == cross["type"] and cross["index"] <= commit["detected"] < nxt
            ),
            None,
        )
        delay = None if hit is None else hit["detected"] - cross["index"]
        rows.append({**cross, "confirmed": hit["date"] if hit else None, "detected": None if hit is None else hit["detected"], "delay": delay})
    return rows


def in_span(date: str, start: str, end: str) -> bool:
    return start <= date <= end


def count_between(result: dict, start: str, end: str) -> int:
    partial = sum(1 for episode in result["commits"] if False)
    # PARTIAL dates were stored only as a counter. Recompute from commit/resolve dates in range
    # plus the stored partial counter is global. Count resolved events and commits by date.
    changes = 0
    changes += sum(1 for commit in result["commits"] if in_span(commit["date"], start, end) and commit["resolved"] == "CONFIRMED")
    changes += sum(1 for commit in result["commits"] if commit.get("resolved") in ("false_signal", "SUPERSEDED") and False)
    return changes


def changes_in(dates: list[str], spreads: list[float | None], k: float, start: str, end: str) -> dict:
    mask = [in_span(date, start, end) for date in dates]
    # Run on the full series so sigma and SMA keep their history, then count events whose date is inside the window.
    full = run_machine(dates, spreads, k)
    partial_dates = []
    # Re-walk is embedded: PARTIAL events were not stored with dates except via the counter.
    # Store them by patching run. The function above appends PARTIAL into episodes.
    # Rebuild with a local copy that keeps partial episodes. run_machine already appends PARTIAL rows.
    # Wait: run_machine appends PARTIAL into episodes AND commits. Filter both.
    return full


def main() -> None:
    spot_base = "https://data.binance.vision/data/spot/monthly/klines/BTCUSDT/1d/BTCUSDT-1d-{ym}.zip"
    spot = load_monthly(spot_base, (2017, 8), (2026, 11))
    load_daily_tail(
        "https://data.binance.vision/data/spot/daily/klines/BTCUSDT/1d/BTCUSDT-1d-{day}.zip",
        ["2026-12-01", "2026-12-02"],
        spot,
    )
    usdm = load_monthly(
        "https://data.binance.vision/data/futures/um/monthly/klines/BTCUSDT/1d/BTCUSDT-1d-{ym}.zip",
        (2019, 9),
        (2026, 11),
    )
    load_daily_tail(
        "https://data.binance.vision/data/futures/um/daily/klines/BTCUSDT/1d/BTCUSDT-1d-{day}.zip",
        ["2026-12-01", "2026-12-02"],
        usdm,
    )
    dates = sorted(spot)
    closes = [spot[date] for date in dates]
    series = spreads_of(closes)
    print(f"spot {dates[0]} .. {dates[-1]} n={len(dates)} last={closes[-1]}")
    um_dates = sorted(usdm)
    print(f"usdm {um_dates[0]} .. {um_dates[-1]} n={len(um_dates)} last={usdm[um_dates[-1]]}")

    windows = {
        "2019Q3Q4": ("2019-07-01", "2019-12-31"),
        "2023Q2Q3": ("2023-04-01", "2023-09-30"),
        "2018-heute": ("2018-01-01", dates[-1]),
    }
    for k in (0.0, 1.0):
        result = run_machine(dates, series, k)
        print(f"\n== k={k:g} total changes {result['changes']} P {result['partial']} held {result['confirmed']} F {result['false_signal']} S {result['superseded']} commits {len(result['commits'])}")
        for year in range(2018, 2027):
            start, end = f"{year}-01-01", f"{year}-12-31"
            kinds = [event["kind"] for event in result["events"] if start <= event["date"] <= end]
            print(f"  {year} changes {len(kinds)} " + " ".join(f"{kind} {kinds.count(kind)}" for kind in ("PARTIAL", "false_signal", "SUPERSEDED", "HYST_COMMIT_HELD")))
        for name, (start, end) in windows.items():
            kinds = [event["kind"] for event in result["events"] if start <= event["date"] <= end]
            print(f"  window {name} changes {len(kinds)} " + " ".join(f"{kind} {kinds.count(kind)}" for kind in ("PARTIAL", "false_signal", "SUPERSEDED", "HYST_COMMIT_HELD")))

    raw = [cross for cross in raw_crosses(dates, series) if cross["date"] >= "2018-01-01"]
    for k in (0.0, 1.0):
        matched = match_crosses(raw, run_machine(dates, series, k)["commits"])
        delays = [row["delay"] for row in matched if row["delay"] is not None]
        missed = [row for row in matched if row["confirmed"] is None]
        print(f"\n== crosses k={k:g} n={len(matched)} missed={len(missed)} median_delay={median([float(d) for d in delays]) if delays else None}")
        for row in matched:
            print(f"  {row['date']} {row['type']:6} raw#{row['index']} conf={row['confirmed']} delay={row['delay']}")
        print("  MISSED")
        for row in missed:
            print(f"  {row['date']} {row['type']}")

    high = "2025-10-07"
    after = [(date, usdm[date]) for date in um_dates if date > high]
    low_date, low_px = min(after, key=lambda item: item[1])
    high_px = usdm.get(high)
    print(f"\nUSDM high {high} {high_px} low {low_date} {low_px}")
    # also the max close on/after the nominal high, in case 07.10 is not the peak close
    window = [(date, usdm[date]) for date in um_dates if "2025-10-01" <= date <= "2025-10-15"]
    peak = max(window, key=lambda item: item[1])
    print("USDM peak in early Oct", peak)
    july = usdm.get("2026-07-01")
    print("USDM 2026-07-01", july)

    def dstar(source: dict[str, float], peak_date: str, low: str) -> None:
        ordered = sorted(source)
        closes_local = [source[date] for date in ordered]
        i_peak = ordered.index(peak_date)
        i_low = ordered.index(low)
        rets = []
        for cursor in range(i_peak - 29, i_peak + 1):
            rets.append(math.log(closes_local[cursor] / closes_local[cursor - 1]))
        mu = sum(rets) / len(rets)
        sigma = math.sqrt(sum((value - mu) ** 2 for value in rets) / (len(rets) - 1))
        bars = i_low - i_peak
        depth = closes_local[i_low] / closes_local[i_peak] - 1
        star = abs(depth) / (sigma * math.sqrt(bars))
        print(f"D* peak {peak_date} {closes_local[i_peak]} -> {low} {closes_local[i_low]} T={bars} dd={depth:.6f} sigma={sigma:.6f} |D*|={star:.4f}")

    if high in usdm and low_date in usdm:
        dstar(usdm, high, low_date)
        if "2026-07-01" in usdm:
            dstar(usdm, high, "2026-07-01")
    if high in spot:
        spot_after = [(date, spot[date]) for date in dates if date > high]
        spot_low = min(spot_after, key=lambda item: item[1])
        print("SPOT low after", high, spot_low, "spot high", spot.get(high))
        dstar(spot, high, spot_low[0])
        if "2026-07-01" in spot:
            dstar(spot, high, "2026-07-01")


if __name__ == "__main__":
    main()
