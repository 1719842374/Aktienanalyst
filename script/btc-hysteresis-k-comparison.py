#!/usr/bin/env python3
"""Entscheidungsstütze k=0 gegen k=1 mit σ̂-Boden.

Logik aus c441f5c7 client/src/lib/taCrossConfirmation.ts, Historie, nicht auf main
(HYSTERESIS_BARS=3, SIGMA_WINDOW=250, SIGMA_LAG=20, MAD_SCALE=1.4826,
MIN_EVENT_INDEX=199). Der Hysterese-Freeze heißt HYSTERESIS_FREEZE_BARS=10.
CONFIRM_WINDOW_BARS=90 ist Philips 4/4-Fenster auf BTC-Tagesbars, nicht der Freeze.
k=1 multipliziert mit σ̂ = max(σ_MAD, prior-only 10. Perzentil).
k=0 bleibt der bindende Default. Ein gehaltener Hysterese-Commit ist nicht LEVERAGE_CONFIRMED.
Dieses Skript ändert keinen Score und läuft nicht in CI.

Spot: Binance BTCUSDT 1d, data.binance.vision, nur vollständig geschlossene Kerzen.
USD-M: dieselbe Börse, futures/um, für das Tief nach dem Hoch 2025-10-07.

Aufruf offline: python3 script/btc-hysteresis-k-comparison.py --fixtures-only
Der volle Lauf lädt Binance, USD-M, blockchain.info und Funding. Er ist nicht der CI-Pflichtteil.
"""

from __future__ import annotations

import io
import json
import math
import random
import sys
import zipfile
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timedelta, timezone
from urllib.error import HTTPError
from urllib.request import Request, urlopen

ASOF = datetime(2026, 12, 2, 21, 7, tzinfo=timezone.utc)
HYSTERESIS_BARS = 3
SIGMA_WINDOW = 250
SIGMA_LAG = 20
MAD_SCALE = 1.4826
MIN_EVENT_INDEX = 199
HYSTERESIS_FREEZE_BARS = 10
CONFIRM_WINDOW_BARS = 90
SIGMA_NORM_WINDOW = 365
SIGNAL_MOVE_K = 1.0
PRIOR_HORIZON_MIN = 20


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
    if not math.isfinite(mad) or mad == 0:
        return None
    return MAD_SCALE * mad


def sigma_norm(closes: list[float], index: int, window: int = SIGMA_NORM_WINDOW) -> float | None:
    end = index - 1
    start = end - window
    if window < 2 or start < 0 or end >= len(closes):
        return None
    returns = []
    for cursor in range(start + 1, end + 1):
        prev = closes[cursor - 1]
        now = closes[cursor]
        if prev <= 0 or now <= 0:
            return None
        returns.append(math.log(now / prev))
    if len(returns) != window:
        return None
    center = sum(returns) / len(returns)
    variance = sum((value - center) ** 2 for value in returns) / (len(returns) - 1)
    if not math.isfinite(variance) or variance <= 0:
        return None
    return math.sqrt(variance)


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
    partials: list[dict] = []
    partial = false_signal = superseded = hysteresis_confirmed = 0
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
                if 0 < streak < HYSTERESIS_BARS:
                    partial += 1
                    partials.append({
                        "date": dates[index],
                        "index": index,
                        "side": "death" if regime == "golden" else "golden",
                        "committed": False,
                    })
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
                if commits and commits[-1]["open_for_counter"]:
                    previous = commits[-1]
                    bars = index - previous["detected"]
                    if index <= previous["index"] + HYSTERESIS_FREEZE_BARS:
                        previous["confirmation"] = "false_signal"
                        previous["color"] = "grey"
                        previous["open_for_counter"] = False
                        false_signal += 1
                        events.append({"date": dates[index], "kind": "false_signal"})
                    else:
                        previous["superseded"] = True
                        previous["superseded_on"] = dates[index]
                        previous["bars_to_counter"] = bars
                        previous["open_for_counter"] = False
                        superseded += 1
                        events.append({"date": dates[index], "kind": "SUPERSEDED"})
                for attempt in partials:
                    if attempt["side"] == nxt and not attempt["committed"] and attempt["index"] >= tau:
                        attempt["committed"] = True
                commits.append({
                    "date": dates[index],
                    "type": nxt,
                    "index": tau,
                    "detected": index,
                    "confirmation": "open",
                    "color": "green" if nxt == "golden" else "red",
                    "open_for_counter": True,
                    "superseded": False,
                    "superseded_on": None,
                    "bars_to_counter": None,
                })
                regime = nxt
        for episode in commits:
            if episode["confirmation"] == "open" and index >= episode["index"] + HYSTERESIS_FREEZE_BARS:
                episode["confirmation"] = "HYSTERESIS_CONFIRMED"
                hysteresis_confirmed += 1
                freeze_at = episode["index"] + HYSTERESIS_FREEZE_BARS
                events.append({"date": dates[freeze_at], "kind": "HYSTERESIS_CONFIRMED"})
    committed = sum(1 for attempt in partials if attempt["committed"])
    aborted = sum(1 for attempt in partials if not attempt["committed"])
    return {
        "partial": partial,
        "partial_committed": committed,
        "partial_aborted": aborted,
        "false_signal": false_signal,
        "superseded": superseded,
        "hysteresis_confirmed": hysteresis_confirmed,
        "changes": partial + false_signal + superseded + hysteresis_confirmed,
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
        rows.append({**cross, "commit_date": hit["date"] if hit else None, "detected": None if hit is None else hit["detected"], "delay": delay})
    return rows


MIN_PRIOR_GAPS = 5
BOOTSTRAP_B = 2000
BOOTSTRAP_SEED = 20261202


def percentile_ceil(values: list[float], p: float) -> float | None:
    if not values:
        return None
    ordered = sorted(values)
    rank = math.ceil(p * len(ordered))
    rank = min(max(rank, 1), len(ordered))
    return ordered[rank - 1]


def signal_path(closes: list[float], index: int, side: str, horizon: int) -> dict | None:
    if index < 0 or index + horizon >= len(closes):
        return None
    base = closes[index]
    if base <= 0:
        return None
    signed = []
    for step in range(1, horizon + 1):
        raw = closes[index + step] / base - 1
        signed.append(raw if side == "golden" else -raw)
    return {"ret": signed[-1], "mae": min(signed), "mfe": max(signed)}


def prior_horizon_sigma(closes: list[float], index: int, horizon: int) -> float | None:
    last = index - 1
    returns = []
    for cursor in range(horizon, last + 1):
        prev = closes[cursor - horizon]
        now = closes[cursor]
        if prev <= 0 or now <= 0:
            continue
        returns.append(now / prev - 1)
    if len(returns) < PRIOR_HORIZON_MIN:
        return None
    center = sum(returns) / len(returns)
    variance = sum((value - center) ** 2 for value in returns) / (len(returns) - 1)
    if not math.isfinite(variance) or variance < 0:
        return None
    return math.sqrt(variance)


def move_label(ret: float | None, sigma: float | None) -> str:
    if ret is None or sigma is None:
        return "Fenster unvollständig"
    threshold = SIGNAL_MOVE_K * sigma
    if ret > threshold:
        return "echte Bewegung verpasst"
    if ret < -threshold:
        return "Fehlsignal korrekt geschluckt"
    return "unter der Schwelle"


def forward_window(closes: list[float], index: int | None, horizon: int) -> dict | None:
    if index is None or index < 0 or index + horizon >= len(closes):
        return None
    base = closes[index]
    path = [closes[index + step] / base - 1 for step in range(1, horizon + 1)]
    return {"ret": path[-1], "trough": min(path), "peak": max(path)}


def gap_status(gap: int | None, freeze: float | None) -> str:
    if gap is None:
        return "held"
    if freeze is None:
        return "n/a"
    if gap <= freeze:
        return "false_signal"
    return "SUPERSEDED"


def bootstrap_median_interval(gaps: list[int]) -> tuple[float, float, float]:
    rng = random.Random(BOOTSTRAP_SEED)
    count = len(gaps)
    draws = []
    for _ in range(BOOTSTRAP_B):
        sample = [gaps[rng.randrange(count)] for _ in range(count)]
        draws.append(median([float(value) for value in sample]))
    draws.sort()
    low = draws[math.ceil(0.025 * BOOTSTRAP_B) - 1]
    high = draws[math.ceil(0.975 * BOOTSTRAP_B) - 1]
    return median([float(value) for value in gaps]), low, high


def signed_return(kind: str, value: float) -> float:
    return value if kind == "golden" else -value


def summarize_returns(rows: list[dict], horizon: int) -> str:
    usable = [row for row in rows if row.get(f"ret{horizon}") is not None]
    if not usable:
        return f"h{horizon} n=0"
    returns = [row[f"ret{horizon}"] for row in usable]
    hits = sum(1 for row in usable if signed_return(row["type"], row[f"ret{horizon}"]) > 0)
    return (
        f"h{horizon} n={len(usable)} mean={sum(returns)/len(returns):.4f} "
        f"median={median(returns):.4f} hit={hits/len(usable):.3f}"
    )


def first_hit_offset(flags: list[bool], window: int = CONFIRM_WINDOW_BARS) -> int | None:
    for offset, flag in enumerate(flags[:window]):
        if flag:
            return offset
    return None


def ampel_color(offset: int | None, side: str) -> str:
    if offset is None:
        return "yellow"
    if side == "golden":
        return "green"
    if side == "death":
        return "red"
    raise AssertionError(side)


def display_value(value: float | None) -> str:
    if value is None:
        return "kein Wert"
    return f"{value:.6f}"


def n_h_field(count: int) -> str | None:
    if count < 8:
        return f"n_H = {count} < 8, keine Schätzung"
    return None


def run_fixtures() -> None:
    flat = [0.02] * 260
    assert sigma_at(flat, 250) is None
    skipped = run_machine([f"d{i:04d}" for i in range(260)], flat, 1.0)
    assert skipped["commits"] == []
    assert skipped["partial"] == 0
    assert skipped["hysteresis_confirmed"] == 0

    def opening(extra: int) -> dict:
        tau = MIN_EVENT_INDEX
        death_at = tau + HYSTERESIS_FREEZE_BARS + extra
        length = death_at + 1
        spreads = [0.02] * length
        for cursor in range(death_at - 2, death_at + 1):
            spreads[cursor] = -0.02
        result = run_machine([f"d{i:04d}" for i in range(length)], spreads, 0.0)
        assert len(result["commits"]) == 2
        return result

    plus_one = opening(1)
    assert plus_one["partial_committed"] == 2
    assert plus_one["partial_aborted"] == 0
    at_plus_one = plus_one["commits"][0]
    assert at_plus_one["superseded"] is True
    assert at_plus_one["confirmation"] == "HYSTERESIS_CONFIRMED"
    assert at_plus_one["color"] == "green"
    at_plus_forty = opening(40)["commits"][0]
    assert at_plus_forty["superseded"] is True
    assert at_plus_forty["confirmation"] == "HYSTERESIS_CONFIRMED"
    assert at_plus_forty["color"] == "green"
    before = opening(-1)["commits"][0]
    assert before["confirmation"] == "false_signal"
    assert before["color"] == "grey"
    assert before["superseded"] is False

    length = 220
    broken = [0.02] * length
    broken[210] = -0.02
    broken[211] = -0.02
    partial = run_machine([f"d{i:04d}" for i in range(length)], broken, 0.0)
    assert partial["partial"] == 2
    assert partial["partial_aborted"] == 2
    assert partial["partial_committed"] == 0

    assert first_hit_offset([False] * 89 + [True, False, False]) == 89
    assert ampel_color(89, "golden") == "green"
    assert first_hit_offset([False] * 90 + [True]) is None
    assert first_hit_offset([False] * 91 + [True]) is None
    assert ampel_color(None, "death") == "yellow"
    assert n_h_field(7) == "n_H = 7 < 8, keine Schätzung"
    assert n_h_field(8) is None
    climb = [100.0, 110.0, 90.0]
    golden = signal_path(climb, 0, "golden", 2)
    death = signal_path(climb, 0, "death", 2)
    assert golden is not None and death is not None
    assert math.isclose(golden["ret"], -0.1) and math.isclose(golden["mae"], -0.1) and math.isclose(golden["mfe"], 0.1)
    assert math.isclose(death["ret"], 0.1) and math.isclose(death["mae"], -0.1) and math.isclose(death["mfe"], 0.1)
    assert move_label(0.2, 0.1) == "echte Bewegung verpasst"
    assert move_label(-0.2, 0.1) == "Fehlsignal korrekt geschluckt"
    assert move_label(0.05, 0.1) == "unter der Schwelle"
    diverge_close = [100.0, 110.0]
    diverge_fast = [100.0, 120.0]
    diverge_slow = [90.0, 100.0]
    above = [1.0, 0.5]
    above_band = [0.0, 0.2]
    assert four_hit(diverge_close, diverge_fast, diverge_slow, above, above_band, 1, "golden", "signal")
    assert not four_hit(diverge_close, diverge_fast, diverge_slow, above, above_band, 1, "golden", "rising")
    rising = [0.1, 0.5]
    rising_band = [0.0, 0.8]
    assert not four_hit(diverge_close, diverge_fast, diverge_slow, rising, rising_band, 1, "golden", "signal")
    assert four_hit(diverge_close, diverge_fast, diverge_slow, rising, rising_band, 1, "golden", "rising")
    path = [100.0 * math.exp(0.001 * i) for i in range(400)]
    before_shock = sigma_norm(path, 300, 30)
    shocked = path[:]
    shocked[300] = shocked[300] * 3
    assert sigma_norm(shocked, 300, 30) == before_shock
    shocked[299] = shocked[299] * 3
    assert sigma_norm(shocked, 300, 30) != before_shock
    assert sigma_norm(path, 10, 30) is None
    assert sigma_at([0.02] * 260, 250) is None
    assert display_value(None) == "kein Wert"
    print("FIXTURES ok")


def ema_series(data: list[float], period: int) -> list[float | None]:
    result: list[float | None] = [None] * len(data)
    weight = 2 / (period + 1)
    value = None
    for index, point in enumerate(data):
        if index < period - 1:
            continue
        if value is None:
            value = sum(data[index - period + 1 : index + 1]) / period
        else:
            value = point * weight + value * (1 - weight)
        result[index] = value
    return result


def macd_lines(closes: list[float]) -> tuple[list[float | None], list[float | None]]:
    fast = ema_series(closes, 12)
    slow = ema_series(closes, 26)
    macd: list[float | None] = []
    for left, right in zip(fast, slow):
        macd.append(None if left is None or right is None else left - right)
    present = [point for point in macd if point is not None]
    raw = ema_series(present, 9)
    signal: list[float | None] = []
    cursor = 0
    for point in macd:
        if point is None:
            signal.append(None)
            continue
        signal.append(raw[cursor])
        cursor += 1
    return macd, signal


def sma_series(closes: list[float], period: int) -> list[float | None]:
    result: list[float | None] = [None] * len(closes)
    for index in range(period - 1, len(closes)):
        result[index] = sum(closes[index - period + 1 : index + 1]) / period
    return result


def four_flags(
    closes: list[float],
    ma50: list[float | None],
    ma200: list[float | None],
    macd: list[float | None],
    signal: list[float | None],
    index: int,
    side: str,
    variant: str,
) -> tuple[bool, bool, bool, bool]:
    price = closes[index]
    slow = ma200[index]
    fast = ma50[index]
    line = macd[index]
    band = signal[index]
    bull = side == "golden"
    if side not in ("golden", "death"):
        raise AssertionError(side)
    if variant == "signal":
        fourth = line is not None and band is not None and (line > band if bull else line < band)
    elif variant == "rising":
        prev = macd[index - 1] if index > 0 else None
        fourth = line is not None and prev is not None and (line > prev if bull else line < prev)
    else:
        raise AssertionError(variant)
    return (
        slow is not None and (price > slow if bull else price < slow),
        slow is not None and fast is not None and (fast > slow if bull else fast < slow),
        line is not None and (line > 0 if bull else line < 0),
        fourth,
    )


def four_hit(
    closes: list[float],
    ma50: list[float | None],
    ma200: list[float | None],
    macd: list[float | None],
    signal: list[float | None],
    index: int,
    side: str,
    variant: str,
) -> bool:
    return all(four_flags(closes, ma50, ma200, macd, signal, index, side, variant))


def wilson(hits: int, total: int) -> tuple[float, float] | None:
    if total <= 0:
        return None
    z = 1.96
    share = hits / total
    den = 1 + z * z / total
    center = (share + z * z / (2 * total)) / den
    margin = z * math.sqrt(share * (1 - share) / total + z * z / (4 * total * total)) / den
    return center - margin, center + margin


def assert_pinned_crosses(raw: list[dict]) -> None:
    expected = {
        "2020-02-18": ("golden", 36),
        "2023-09-12": ("death", 48),
        "2025-04-07": ("death", 45),
    }
    seen: set[str] = set()
    for position, cross in enumerate(raw):
        if cross["date"] not in expected:
            continue
        side, gap = expected[cross["date"]]
        assert cross["type"] == side
        assert position + 1 < len(raw)
        assert raw[position + 1]["index"] - cross["index"] == gap
        seen.add(cross["date"])
    assert seen == set(expected)
    print("PINNED ok")


def report_ampel(dates: list[str], closes: list[float], spreads: list[float | None]) -> None:
    raw = [cross for cross in raw_crosses(dates, spreads) if cross["date"] >= "2018-01-01"]
    ma50 = sma_series(closes, 50)
    ma200 = sma_series(closes, 200)
    macd, signal = macd_lines(closes)
    matched0 = match_crosses(raw, run_machine(dates, spreads, 0.0)["commits"])
    matched1 = match_crosses(raw, run_machine(dates, spreads, 1.0)["commits"])
    waits: list[int] = []
    within = later = never = 0
    by_side: dict[str, list[int]] = {"golden": [], "death": []}
    rows = []
    for position, cross in enumerate(raw):
        nxt = raw[position + 1]["index"] if position + 1 < len(raw) else len(closes)
        gap = None if position + 1 == len(raw) else nxt - cross["index"]
        ever = None
        for cursor in range(cross["index"], nxt):
            if four_hit(closes, ma50, ma200, macd, signal, cursor, cross["type"], "signal"):
                ever = cursor - cross["index"]
                break
        if ever is None:
            never += 1
            print(f"  never {cross['date']} {cross['type']}")
        else:
            waits.append(ever)
            by_side[cross["type"]].append(ever)
            if ever < CONFIRM_WINDOW_BARS:
                within += 1
            else:
                later += 1
        hit = ever if ever is not None and ever < CONFIRM_WINDOW_BARS else None
        rows.append({"cross": cross, "gap": gap, "ever": ever, "hit": hit, "k0": matched0[position], "k1": matched1[position]})

    def qtext(values: list[int]) -> str:
        if not values:
            return "keine"
        floats = [float(value) for value in values]
        return (
            f"n={len(values)} median={median(floats):.1f} "
            f"p75={percentile_ceil(floats, 0.75)} p90={percentile_ceil(floats, 0.90)} max={max(values)}"
        )

    print(
        f"\n== Variante A 4/4 window={CONFIRM_WINDOW_BARS} n={len(raw)} within={within} later={later} never={never}"
    )
    print(" all", qtext(waits))
    print(" golden", qtext(by_side["golden"]))
    print(" death", qtext(by_side["death"]))
    band = wilson(within, len(raw))
    print(f" within_share={within}/{len(raw)} wilson95={None if band is None else (round(band[0], 3), round(band[1], 3))}")

    def color_at(row: dict, rule: str) -> int | None:
        cross = row["cross"]
        gap = row["gap"]
        if rule == "raw":
            return cross["index"]
        if rule == "k0":
            detected = row["k0"]["detected"]
            if detected is None or (gap is not None and gap <= HYSTERESIS_FREEZE_BARS):
                return None
            return detected - (HYSTERESIS_BARS - 1) + HYSTERESIS_FREEZE_BARS
        if rule == "k1":
            return row["k1"]["detected"]
        if rule == "four":
            if row["hit"] is None:
                return None
            return cross["index"] + row["hit"]
        if rule == "both":
            detected = row["k0"]["detected"]
            if detected is None or row["hit"] is None:
                return None
            return max(detected, cross["index"] + row["hit"])
        raise AssertionError(rule)

    def adverse(side: str, stats: dict) -> float:
        return stats["trough"] if side == "golden" else stats["peak"]

    print("== rules")
    for rule in ("raw", "k0", "k1", "four", "both"):
        colored = before = after = open_colored = 0
        delays: list[float] = []
        bag30: list[tuple[float, float]] = []
        bag90: list[tuple[float, float]] = []
        for row in rows:
            point = color_at(row, rule)
            gap = row["gap"]
            if point is None:
                if gap is not None:
                    before += 1
                continue
            colored += 1
            delays.append(point - row["cross"]["index"])
            if gap is None:
                open_colored += 1
            elif point < row["cross"]["index"] + gap:
                after += 1
            else:
                before += 1
            for horizon, bag in ((30, bag30), (90, bag90)):
                stats = forward_window(closes, point, horizon)
                if stats is not None:
                    bag.append((stats["ret"], adverse(row["cross"]["type"], stats)))
        false_band = wilson(after, len(rows))

        def bag_text(bag: list[tuple[float, float]]) -> str:
            if not bag:
                return "n=0"
            returns = [item[0] for item in bag]
            adverses = [item[1] for item in bag]
            return f"n={len(bag)} ret_mean={sum(returns)/len(returns):.4f} ret_med={median(returns):.4f} adv_mean={sum(adverses)/len(adverses):.4f} adv_med={median(adverses):.4f}"

        print(
            f" {rule} colored={colored} before={before} after={after} open={open_colored} "
            f"delay_med={median(delays) if delays else float('nan'):.1f} "
            f"false={after}/{len(rows)} wilson95={None if false_band is None else (round(false_band[0], 3), round(false_band[1], 3))}"
        )
        print(f"   h30 {bag_text(bag30)}")
        print(f"   h90 {bag_text(bag90)}")

    print("== three pairs")
    wanted = {"2020-02-18", "2023-09-12", "2025-04-07"}
    for row in rows:
        if row["cross"]["date"] not in wanted:
            continue
        bits = [row["cross"]["date"], row["cross"]["type"], f"gap={row['gap']}", f"ever={row['ever']}", f"hit={row['hit']}"]
        for rule in ("raw", "four", "both", "k0"):
            point = color_at(row, rule)
            bits.append(f"{rule}={point}")
            for horizon in (30, 90):
                stats = forward_window(closes, point, horizon)
                if stats is None:
                    bits.append(f"{rule}h{horizon}=na")
                else:
                    bits.append(
                        f"{rule}h{horizon} ret={stats['ret']:.4f} adv={adverse(row['cross']['type'], stats):.4f}"
                    )
        print(" | ".join(bits))
    report_unconfirmed(closes, rows)
    report_wait_and_criteria(closes, rows, ma50, ma200, macd, signal)
    report_variants(closes, raw, ma50, ma200, macd, signal)
    assert_pinned_crosses(raw)
    print("== signal by cross")
    for row in rows:
        cross = row["cross"]
        bits = [cross["date"], cross["type"], f"gap={row['gap']}"]
        for label, index in (("raw", cross["index"]), ("conf", row["k0"]["detected"])):
            for horizon in (30, 90):
                path = None if index is None else signal_path(closes, index, cross["type"], horizon)
                if path is None:
                    bits.append(f"{label}{horizon}=na")
                else:
                    bits.append(
                        f"{label}{horizon} s={path['ret']:.4f} mae={path['mae']:.4f} mfe={path['mfe']:.4f}"
                    )
        print(" | ".join(bits))


def report_unconfirmed(closes: list[float], rows: list[dict]) -> None:
    def fmt(value: float | None) -> str:
        return "na" if value is None else f"{value:.4f}"

    def quartiles(values: list[float]) -> str:
        if not values:
            return "n=0"
        return (
            f"n={len(values)} med={median(values):.4f} "
            f"p25={percentile_ceil(values, 0.25):.4f} p75={percentile_ceil(values, 0.75):.4f}"
        )

    missed = [row for row in rows if row["hit"] is None]
    confirmed = [row for row in rows if row["hit"] is not None]
    print(f"\n== unconfirmed n={len(missed)} k={SIGNAL_MOVE_K:g} prior_min={PRIOR_HORIZON_MIN}")
    for row in missed:
        cross = row["cross"]
        sigma = prior_horizon_sigma(closes, cross["index"], 90)
        path30 = signal_path(closes, cross["index"], cross["type"], 30)
        path90 = signal_path(closes, cross["index"], cross["type"], 90)
        label = move_label(None if path90 is None else path90["ret"], sigma)
        print(
            f" {cross['date']} {cross['type']} gap={row['gap']} "
            f"sig30={fmt(None if path30 is None else path30['ret'])} "
            f"mae30={fmt(None if path30 is None else path30['mae'])} "
            f"mfe30={fmt(None if path30 is None else path30['mfe'])} "
            f"sig90={fmt(None if path90 is None else path90['ret'])} "
            f"mae90={fmt(None if path90 is None else path90['mae'])} "
            f"mfe90={fmt(None if path90 is None else path90['mfe'])} "
            f"sigma90={fmt(sigma)} {label}"
        )
    bags: dict[str, list[float]] = {key: [] for key in ("gap", "sig30", "mae30", "mfe30", "sig90", "mae90", "mfe90")}
    for row in confirmed:
        cross = row["cross"]
        if row["gap"] is not None:
            bags["gap"].append(float(row["gap"]))
        for horizon, prefix in ((30, "30"), (90, "90")):
            path = signal_path(closes, cross["index"], cross["type"], horizon)
            if path is None:
                continue
            bags[f"sig{prefix}"].append(path["ret"])
            bags[f"mae{prefix}"].append(path["mae"])
            bags[f"mfe{prefix}"].append(path["mfe"])
    print(f"== confirmed n={len(confirmed)} from raw bar")
    for key, values in bags.items():
        print(f"  {key} {quartiles(values)}")


def report_wait_and_criteria(
    closes: list[float],
    rows: list[dict],
    ma50: list[float | None],
    ma200: list[float | None],
    macd: list[float | None],
    signal: list[float | None],
) -> None:
    def fmt(value: float | None) -> str:
        return "na" if value is None else f"{value:.4f}"

    def quartiles(values: list[float], digits: str = ".4f") -> str:
        if not values:
            return "n=0"
        return (
            f"n={len(values)} med={format(median(values), digits)} "
            f"p25={format(percentile_ceil(values, 0.25) or 0, digits)} "
            f"p75={format(percentile_ceil(values, 0.75) or 0, digits)} max={format(max(values), digits)}"
        )

    print("== wait cost confirmed")
    waits: list[float] = []
    shares: list[float] = []
    for row in rows:
        if row["hit"] is None:
            continue
        cross = row["cross"]
        offset = int(row["hit"])
        if offset == 0:
            missed = 0.0
        else:
            path = signal_path(closes, cross["index"], cross["type"], offset)
            missed = 0.0 if path is None else path["ret"]
        path90 = signal_path(closes, cross["index"], cross["type"], 90)
        sig90 = None if path90 is None else path90["ret"]
        share = None if sig90 is None or sig90 == 0 else missed / sig90
        waits.append(missed)
        if share is not None:
            shares.append(share)
        print(
            f" {cross['date']} {cross['type']} off={offset} bar={cross['index'] + offset} "
            f"missed={missed:.4f} sig90={fmt(sig90)} share={fmt(share)}"
        )
    print(" wait", quartiles(waits))
    print(" share", quartiles(shares))

    print("== criteria inside 90 for unconfirmed Variante A")
    for row in rows:
        if row["hit"] is not None:
            continue
        cross = row["cross"]
        best = -1
        best_at = None
        end = min(cross["index"] + CONFIRM_WINDOW_BARS, len(closes))
        for cursor in range(cross["index"], end):
            count = sum(four_flags(closes, ma50, ma200, macd, signal, cursor, cross["type"], "signal"))
            if count > best:
                best = count
                best_at = cursor - cross["index"]
        print(f" {cross['date']} {cross['type']} max={best} at={best_at} gap={row['gap']}")


def scan_variant(
    closes: list[float],
    raw: list[dict],
    ma50: list[float | None],
    ma200: list[float | None],
    macd: list[float | None],
    signal: list[float | None],
    variant: str,
) -> list[dict]:
    found = []
    for position, cross in enumerate(raw):
        nxt = raw[position + 1]["index"] if position + 1 < len(raw) else len(closes)
        gap = None if position + 1 == len(raw) else nxt - cross["index"]
        end = min(cross["index"] + CONFIRM_WINDOW_BARS, len(closes))
        best = -1
        best_at = None
        hit = None
        drops = 0
        previous = None
        for cursor in range(cross["index"], end):
            count = sum(four_flags(closes, ma50, ma200, macd, signal, cursor, cross["type"], variant))
            offset = cursor - cross["index"]
            if count > best:
                best = count
                best_at = offset
            before_counter = gap is None or offset < gap
            if hit is None and count == 4 and before_counter:
                hit = offset
            if previous == 4 and count <= 3:
                drops += 1
            previous = count
        found.append({"cross": cross, "gap": gap, "hit": hit, "best": best, "best_at": best_at, "drops": drops})
    return found


def report_variants(
    closes: list[float],
    raw: list[dict],
    ma50: list[float | None],
    ma200: list[float | None],
    macd: list[float | None],
    signal: list[float | None],
) -> None:
    def fmt(value: float | None) -> str:
        return "na" if value is None else f"{value:.4f}"

    def quartiles(values: list[float]) -> str:
        if not values:
            return "n=0"
        return (
            f"n={len(values)} med={median(values):.4f} "
            f"p25={percentile_ceil(values, 0.25):.4f} p75={percentile_ceil(values, 0.75):.4f} "
            f"max={max(values):.4f}"
        )

    scanned = {
        name: scan_variant(closes, raw, ma50, ma200, macd, signal, name)
        for name in ("signal", "rising")
    }
    print("\n== variants A=signal B=rising")
    switches = []
    for left, right in zip(scanned["signal"], scanned["rising"]):
        cross = left["cross"]
        changed = (left["hit"] is None) != (right["hit"] is None)
        if changed:
            switches.append(cross["date"])
        print(
            f" {cross['date']} {cross['type']} "
            f"A={left['hit']} maxA={left['best']}@{left['best_at']} dropA={left['drops']} "
            f"B={right['hit']} maxB={right['best']}@{right['best_at']} dropB={right['drops']} "
            f"wechsel={'ja' if changed else 'nein'}"
        )
    print(" wechsel", len(switches), " ".join(switches))
    for name, rows in scanned.items():
        drops = [float(row["drops"]) for row in rows]
        confirmed = [row for row in rows if row["hit"] is not None]
        missed = [row for row in rows if row["hit"] is None]
        false_n = sum(1 for row in confirmed if row["gap"] is not None)
        waits = []
        for row in confirmed:
            offset = int(row["hit"])
            if offset == 0:
                waits.append(0.0)
                continue
            path = signal_path(closes, row["cross"]["index"], row["cross"]["type"], offset)
            waits.append(0.0 if path is None else path["ret"])
        n_bar0 = sum(1 for row in confirmed if row["hit"] == 0)
        n_positive = sum(1 for value in waits if value > 0)
        mean = sum(waits) / len(waits) if waits else float("nan")
        print(
            f" {name} confirmed={len(confirmed)} never={len(missed)} false={false_n} "
            f"drops {quartiles(drops)} wait {quartiles(waits)} mean={mean:.4f} bar0={n_bar0} positive={n_positive}"
        )
        for row in missed:
            cross = row["cross"]
            sigma = prior_horizon_sigma(closes, cross["index"], 90)
            path30 = signal_path(closes, cross["index"], cross["type"], 30)
            path90 = signal_path(closes, cross["index"], cross["type"], 90)
            label = move_label(None if path90 is None else path90["ret"], sigma)
            print(
                f"  miss {cross['date']} {cross['type']} max={row['best']}@{row['best_at']} "
                f"sig30={fmt(None if path30 is None else path30['ret'])} "
                f"mae30={fmt(None if path30 is None else path30['mae'])} "
                f"mfe30={fmt(None if path30 is None else path30['mfe'])} "
                f"sig90={fmt(None if path90 is None else path90['ret'])} "
                f"mae90={fmt(None if path90 is None else path90['mae'])} "
                f"mfe90={fmt(None if path90 is None else path90['mfe'])} "
                f"sigma90={fmt(sigma)} {label}"
            )


def empirical_percentile(value: float, sample: list[float]) -> float | None:
    if not sample:
        return None
    return sum(1 for item in sample if item <= value) / len(sample)


def report_live_case(dates: list[str], closes: list[float], spreads: list[float | None]) -> None:
    raw = [cross for cross in raw_crosses(dates, spreads) if cross["date"] >= "2018-01-01"]
    if not raw:
        print("LIVE none")
        return
    cross = raw[-1]
    last = len(closes) - 1
    bars = last - cross["index"]
    ma50 = sma_series(closes, 50)
    ma200 = sma_series(closes, 200)
    macd, sig = macd_lines(closes)
    print(f"\n== live {cross['date']} {cross['type']} asof={dates[last]} bars={bars} px={closes[last]:.2f}")
    for variant in ("signal", "rising"):
        flags = four_flags(closes, ma50, ma200, macd, sig, last, cross["type"], variant)
        count = sum(flags)
        if count == 4 and cross["type"] == "golden":
            color = "green"
        elif count == 4 and cross["type"] == "death":
            color = "red"
        else:
            color = "yellow"
        label = "Variante A" if variant == "signal" else "Variante B"
        print(f"  {label} n={count} {color} flags={''.join('1' if flag else '0' for flag in flags)}")
    path = signal_path(closes, cross["index"], cross["type"], bars) if bars >= 1 else None
    sigma = prior_horizon_sigma(closes, cross["index"], 90)
    ret = None if path is None else path["ret"]
    print(
        f"  ret_since={ret} mae_since={None if path is None else path['mae']} "
        f"mfe_since={None if path is None else path['mfe']} sigma90={sigma} "
        f"multiple={None if ret is None or not sigma else ret / sigma}"
    )

    def window_high(start: str, end: str) -> tuple[str, float, int]:
        best = None
        for index, day in enumerate(dates):
            if start <= day <= end and (best is None or closes[index] > best[1]):
                best = (day, closes[index], index)
        assert best is not None
        return best

    def close_on(day: str) -> tuple[int, float] | None:
        if day not in dates:
            return None
        index = dates.index(day)
        return index, closes[index]

    named_high = close_on("2025-10-07")
    named_2022 = close_on("2021-11-09")
    trough = close_on("2026-07-01")
    if named_high is not None:
        high_i, high_px = named_high
        age = last - high_i
        print(f"  named_high 2025-10-07 {high_px:.2f} dd_today={closes[last] / high_px - 1:.4f} age={age}")
        if trough is not None:
            print(f"  trough 2026-07-01 {trough[1]:.2f} dd_from_named={trough[1] / high_px - 1:.4f}")
        if named_2022 is not None:
            bear_i, bear_px = named_2022
            parallel = bear_i + age
            if parallel < len(closes):
                print(
                    f"  named_2022 2021-11-09 {bear_px:.2f} parallel={dates[parallel]} "
                    f"px={closes[parallel]:.2f} dd={closes[parallel] / bear_px - 1:.4f} age={age}"
                )
    scanned_high, scanned_px, _ = window_high("2023-01-01", dates[last])
    print(f"  window_max_since_2023 {scanned_high} {scanned_px:.2f}")
    groups = {"A15": [], "A3": []}
    unconfirmed = {"2020-02-18", "2020-03-25", "2023-09-12"}
    for item in raw:
        if item["date"] == cross["date"]:
            continue
        horizon = min(bars, len(closes) - 1 - item["index"])
        if horizon < 1:
            continue
        older = signal_path(closes, item["index"], item["type"], horizon)
        if older is None:
            continue
        key = "A3" if item["date"] in unconfirmed else "A15"
        groups[key].append(older["ret"])
    for key, sample in groups.items():
        print(f"  pct {key} n={len(sample)} ret={empirical_percentile(ret, sample) if ret is not None else None}")


def report_freeze_and_paths(dates: list[str], closes: list[float], spreads: list[float | None]) -> None:
    raw = [cross for cross in raw_crosses(dates, spreads) if cross["date"] >= "2018-01-01"]
    gaps = [raw[i + 1]["index"] - raw[i]["index"] for i in range(len(raw) - 1)]
    point, low, high = bootstrap_median_interval(gaps)
    print(
        f"\n== gaps n={len(gaps)} median={point:.1f} "
        f"boot2.5={low:.1f} boot97.5={high:.1f} B={BOOTSTRAP_B} seed={BOOTSTRAP_SEED}"
    )
    print("gaps", " ".join(str(gap) for gap in gaps))

    matched = {k: match_crosses(raw, run_machine(dates, spreads, k)["commits"]) for k in (0.0, 0.5, 1.0)}
    print(f"k=0.5 missed {sum(1 for row in matched[0.5] if row['commit_date'] is None)} "
          f"median_delay={median([float(row['delay']) for row in matched[0.5] if row['delay'] is not None])}")
    print("k=0.5 MISSED")
    for row in matched[0.5]:
        if row["commit_date"] is None:
            print(f"  {row['date']} {row['type']}")

    print("\n== per cross")
    for i, cross in enumerate(raw):
        gap = gaps[i] if i < len(gaps) else None
        prior = gaps[: i - 1] if i else []
        adaptive = len(prior) >= MIN_PRIOR_GAPS
        freeze_med = median([float(value) for value in prior]) if adaptive else 10.0
        freeze_p25 = percentile_ceil([float(value) for value in prior], 0.25) if adaptive else 10.0
        pair = gap is not None and adaptive and gap <= freeze_med
        within60 = gap is not None and gap <= 60
        bits = [
            cross["date"], cross["type"],
            f"gap={gap}", f"w60={'yes' if within60 else 'no'}",
            f"adapt={'yes' if adaptive else 'no'}",
            f"frMed={freeze_med:.1f}", f"frP25={None if freeze_p25 is None else round(freeze_p25, 1)}",
            f"pair={'yes' if pair else 'no'}",
        ]
        for k in (0.0, 1.0):
            row = matched[k][i]
            label = "kein Commit" if row["commit_date"] is None else gap_status(gap, 10)
            bits.append(f"k{k:g}:{label}")
            for horizon in (30, 90):
                stats = forward_window(closes, row["detected"], horizon)
                if stats is None:
                    bits.append(f"k{k:g}h{horizon}=na")
                else:
                    adverse = stats["trough"] if cross["type"] == "golden" else stats["peak"]
                    bits.append(f"k{k:g}h{horizon} ret={stats['ret']:.4f} adv={adverse:.4f}")
        for length in (10, 20, 40):
            bits.append(f"F{length}:{gap_status(gap, length)}")
        bits.append(f"Fmed:{gap_status(gap, freeze_med)}")
        bits.append(f"Fp25:{gap_status(gap, freeze_p25)}")
        bits.append(f"rawSup={'yes' if gap is not None else 'no'}")
        for horizon in (30, 90):
            stats = forward_window(closes, cross["index"], horizon)
            if stats is None:
                bits.append(f"rawh{horizon}=na")
            else:
                adverse = stats["trough"] if cross["type"] == "golden" else stats["peak"]
                bits.append(f"rawh{horizon} ret={stats['ret']:.4f} adv={adverse:.4f}")
        print(" | ".join(bits))

    def cohort(rows: list[dict], rule: str) -> list[dict]:
        kept = []
        for row in rows:
            if row["status_" + rule] == "false_signal":
                continue
            if row.get("ret90") is None and row.get("ret30") is None:
                continue
            kept.append(row)
        return kept

    enriched = []
    for i, cross in enumerate(raw):
        gap = gaps[i] if i < len(gaps) else None
        prior = gaps[: i - 1] if i else []
        adaptive = len(prior) >= MIN_PRIOR_GAPS
        freeze_med = median([float(value) for value in prior]) if adaptive else 10.0
        freeze_p25 = percentile_ceil([float(value) for value in prior], 0.25) if adaptive else 10.0
        base = matched[0.0][i]
        item = {
            "date": cross["date"],
            "type": cross["type"],
            "delay": base["delay"],
            "status_f10": gap_status(gap, 10),
            "status_med": gap_status(gap, freeze_med),
            "status_p25": gap_status(gap, freeze_p25),
        }
        for horizon in (30, 90):
            stats = forward_window(closes, base["detected"], horizon)
            item[f"ret{horizon}"] = None if stats is None else stats["ret"]
        enriched.append(item)

    def report_split(name: str, rows: list[dict], status_key: str) -> None:
        survivors = [row for row in rows if row[status_key] != "false_signal"]
        print(f"  {name} n={len(rows)} false={sum(1 for row in rows if row[status_key]=='false_signal')} "
              f"super={sum(1 for row in rows if row[status_key]=='SUPERSEDED')} "
              f"held={sum(1 for row in rows if row[status_key]=='held')} "
              f"delay_median={median([float(row['delay']) for row in rows if row['delay'] is not None])}")
        print("   all", summarize_returns(rows, 30), summarize_returns(rows, 90))
        print("   survive", summarize_returns(survivors, 30), summarize_returns(survivors, 90))

    print("\n== IS/OOS k=0")
    ins = [row for row in enriched if row["date"] < "2023-01-01"]
    oos = [row for row in enriched if row["date"] >= "2023-01-01"]
    for label, rows in (("IS", ins), ("OOS", oos)):
        for key in ("status_f10", "status_med", "status_p25"):
            report_split(f"{label} {key}", rows, key)

    print("\n== fixed freeze counts")
    for length in (10, 20, 40):
        labels = [gap_status(gap, length) for gap in gaps]
        last = "held"
        labels.append(last)
        print(f"  F{length} false={labels.count('false_signal')} super={labels.count('SUPERSEDED')} held={labels.count('held')}")


def in_span(date: str, start: str, end: str) -> bool:
    return start <= date <= end


def count_between(result: dict, start: str, end: str) -> int:
    partial = sum(1 for episode in result["commits"] if False)
    # PARTIAL dates were stored only as a counter. Recompute from commit/resolve dates in range
    # plus the stored partial counter is global. Count resolved events and commits by date.
    changes = 0
    changes += sum(1 for commit in result["commits"] if in_span(commit["date"], start, end) and commit["resolved"] == "HYSTERESIS_CONFIRMED")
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


def http_status(url: str) -> int:
    request = Request(url, method="HEAD", headers={"User-Agent": "aktienanalyst-research"})
    try:
        with urlopen(request, timeout=30) as response:
            return int(response.status)
    except HTTPError as error:
        return int(error.code)
    except Exception:
        return -1


def report_chain_and_funding() -> None:
    chain_url = "https://api.blockchain.info/charts/market-price?timespan=all&format=json&sampled=false&cors=true"
    try:
        payload = json.loads(fetch(chain_url))
    except HTTPError as error:
        print(f"CHAIN status {error.code}")
        payload = None
    except Exception as error:
        print(f"CHAIN fail {type(error).__name__}")
        payload = None
    if payload is not None:
        points: dict[str, float] = {}
        for row in payload.get("values", []):
            day = datetime.fromtimestamp(int(row["x"]), tz=timezone.utc).date().isoformat()
            points[day] = float(row["y"])
        ordered = sorted(points)
        print(f"CHAIN n={len(points)} first={ordered[0] if ordered else None} last={ordered[-1] if ordered else None}")
        closes = [points[day] for day in ordered]

        def show(label: str, peak: str, low: str) -> None:
            if peak not in points or low not in points:
                print(f"CHAIN {label} missing")
                return
            i_peak = ordered.index(peak)
            i_low = ordered.index(low)
            depth = closes[i_low] / closes[i_peak] - 1
            bars = i_low - i_peak
            print(f"CHAIN {label} {peak} {closes[i_peak]} -> {low} {closes[i_low]} T={bars} dd={depth:.6f}")
            for window in (SIGMA_NORM_WINDOW, 90, 30):
                sigma = sigma_norm(closes, i_peak, window)
                if sigma is None:
                    print(f"  w={window} sigma=None")
                    continue
                print(f"  w={window} sigma={sigma:.6f} |D*|={abs(depth) / (sigma * math.sqrt(bars)):.4f}")

        show("2026", "2025-10-07", "2026-07-01")
        show("2022", "2021-11-09", "2022-11-22")

    statuses: list[tuple[str, int]] = []
    year, month = 2019, 9
    while (year, month) <= (2026, 11):
        ym = f"{year:04d}-{month:02d}"
        url = f"https://data.binance.vision/data/futures/um/monthly/fundingRate/BTCUSDT/BTCUSDT-fundingRate-{ym}.zip"
        statuses.append((ym, http_status(url)))
        month += 1
        if month == 13:
            year, month = year + 1, 1
    ok = [ym for ym, code in statuses if code == 200]
    missing = [ym for ym, code in statuses if code != 200]
    print("FUNDING codes", " ".join(f"{ym}:{code}" for ym, code in statuses if code != 200))
    print(f"FUNDING first={ok[0] if ok else None} last={ok[-1] if ok else None} ok={len(ok)} other={len(missing)}")
    if not ok:
        return
    blob = fetch(
        f"https://data.binance.vision/data/futures/um/monthly/fundingRate/BTCUSDT/BTCUSDT-fundingRate-{ok[0]}.zip"
    )
    archive = zipfile.ZipFile(io.BytesIO(blob))
    lines = [line for line in archive.read(archive.namelist()[0]).decode().splitlines() if line]
    print("FUNDING header", lines[0][:160])
    times = []
    for line in lines[1:]:
        parts = line.split(",")
        times.append(int(float(parts[0])))
    if len(times) >= 2:
        deltas = sorted(times[i] - times[i - 1] for i in range(1, len(times)))
        print(f"FUNDING rows={len(times)} delta_ms median={deltas[len(deltas)//2]} min={deltas[0]} max={deltas[-1]}")


def calendar_days(start: str, end: str) -> list[str]:
    cursor = datetime.fromisoformat(start).date()
    stop = datetime.fromisoformat(end).date()
    days: list[str] = []
    while cursor <= stop:
        days.append(cursor.isoformat())
        cursor += timedelta(days=1)
    return days


def parse_number(text: str) -> float | None:
    raw = text.strip().strip('"')
    if raw == "":
        return None
    try:
        value = float(raw)
    except ValueError:
        return None
    return value if math.isfinite(value) else None


def metrics_day(day: str) -> tuple[str, tuple[float, float, float] | None]:
    url = f"https://data.binance.vision/data/futures/um/daily/metrics/BTCUSDT/BTCUSDT-metrics-{day}.zip"
    try:
        blob = fetch(url)
    except Exception:
        return day, None
    archive = zipfile.ZipFile(io.BytesIO(blob))
    lines = [line for line in archive.read(archive.namelist()[0]).decode().splitlines() if line]
    if len(lines) < 2:
        return day, None
    header = lines[0].split(",")
    index = {name: pos for pos, name in enumerate(header)}
    needed = ("sum_open_interest", "sum_open_interest_value", "count_long_short_ratio")
    if any(name not in index for name in needed):
        return day, None
    last_coin = None
    last_usd = None
    ratios: list[float] = []
    for line in lines[1:]:
        parts = line.split(",")
        coin = parse_number(parts[index["sum_open_interest"]]) if len(parts) > index["sum_open_interest"] else None
        usd = parse_number(parts[index["sum_open_interest_value"]]) if len(parts) > index["sum_open_interest_value"] else None
        ratio = parse_number(parts[index["count_long_short_ratio"]]) if len(parts) > index["count_long_short_ratio"] else None
        if coin is not None:
            last_coin = coin
        if usd is not None:
            last_usd = usd
        if ratio is not None:
            ratios.append(ratio)
    if last_coin is None or last_usd is None or not ratios:
        return day, None
    return day, (last_coin, last_usd, sum(ratios) / len(ratios))


def load_metrics(start: str, end: str) -> dict[str, tuple[float, float, float]]:
    found: dict[str, tuple[float, float, float]] = {}
    with ThreadPoolExecutor(max_workers=16) as pool:
        jobs = [pool.submit(metrics_day, day) for day in calendar_days(start, end)]
        for job in as_completed(jobs):
            day, row = job.result()
            if row is not None:
                found[day] = row
    return found


def load_funding_daily(start_ym: tuple[int, int], end_ym: tuple[int, int]) -> dict[str, float]:
    bucket: dict[str, list[float]] = {}
    year, month = start_ym
    while (year, month) <= end_ym:
        ym = f"{year:04d}-{month:02d}"
        url = f"https://data.binance.vision/data/futures/um/monthly/fundingRate/BTCUSDT/BTCUSDT-fundingRate-{ym}.zip"
        try:
            blob = fetch(url)
        except Exception:
            blob = None
        if blob is not None:
            archive = zipfile.ZipFile(io.BytesIO(blob))
            lines = [line for line in archive.read(archive.namelist()[0]).decode().splitlines() if line and not line.startswith("calc")]
            for line in lines:
                parts = line.split(",")
                if len(parts) < 3:
                    continue
                stamp = parse_number(parts[0])
                rate = parse_number(parts[2])
                if stamp is None or rate is None:
                    continue
                day = datetime.fromtimestamp(stamp / 1000, tz=timezone.utc).date().isoformat()
                bucket.setdefault(day, []).append(rate * 3 * 365)
        month += 1
        if month == 13:
            year, month = year + 1, 1
    return {day: sum(values) / len(values) for day, values in bucket.items() if values}


def robust_z(prior: list[float], current: float) -> float | None:
    if len(prior) < SIGMA_WINDOW:
        return None
    center = median(prior)
    mad = median([abs(value - center) for value in prior])
    if not math.isfinite(mad) or mad == 0:
        return None
    return (current - center) / (MAD_SCALE * mad)


def report_crowding(dates: list[str], spreads: list[float | None]) -> None:
    if not dates:
        print("CROWDING no price dates")
        return
    metrics = load_metrics("2020-09-01", dates[-1])
    funding = load_funding_daily((2020, 1), (int(dates[-1][:4]), int(dates[-1][5:7])))
    print(f"\n== crowding metrics_days={len(metrics)} funding_days={len(funding)} CME=missing")
    ordered = sorted(metrics)
    coin = [metrics[day][0] for day in ordered]
    usd = [metrics[day][1] for day in ordered]
    ratio = [metrics[day][2] for day in ordered]
    impulse: list[float | None] = [None] * len(ordered)
    for index in range(30, len(ordered)):
        window = coin[index - 30 : index]
        center = median(window)
        if center > 0:
            impulse[index] = coin[index] / center - 1
    fund = [funding.get(day) for day in ordered]
    index_by_day: dict[str, dict[str, float | None]] = {}
    history_oi: list[float] = []
    history_f: list[float] = []
    history_ls: list[float] = []
    history_index: list[float] = []
    for index, day in enumerate(ordered):
        z_oi = None if impulse[index] is None else robust_z(history_oi, impulse[index])
        z_f = None if fund[index] is None else robust_z(history_f, fund[index])
        z_ls = robust_z(history_ls, ratio[index])
        parts = [value for value in (z_oi, z_f, z_ls) if value is not None]
        score = sum(parts) / len(parts) if len(parts) >= 2 else None
        percentile = None
        q90 = None
        if score is not None and len(history_index) >= SIGMA_WINDOW:
            percentile = empirical_percentile(score, history_index)
            q90 = percentile_ceil(history_index, 0.90)
        index_by_day[day] = {
            "score": score,
            "pct": percentile,
            "q90": q90,
            "high": None if score is None or q90 is None else score > q90,
            "z_oi": z_oi,
            "z_f": z_f,
            "z_ls": z_ls,
            "usd": usd[index],
        }
        if impulse[index] is not None:
            history_oi.append(impulse[index])
        if fund[index] is not None:
            history_f.append(fund[index])
        history_ls.append(ratio[index])
        if score is not None:
            history_index.append(score)

    def show(label: str, day: str) -> None:
        row = index_by_day.get(day)
        if row is None or row["score"] is None:
            print(f"  {label} {day} kein Wert")
            return
        high = "kein Wert" if row["high"] is None else str(row["high"]).lower()
        pct = "kein Wert" if row["pct"] is None else f"{row['pct']:.3f}"
        print(
            f"  {label} {day} score={row['score']:.3f} pct={pct} high={high} "
            f"z_oi={display_value(row['z_oi'])} z_f={display_value(row['z_f'])} z_ls={display_value(row['z_ls'])}"
        )

    raw = [cross for cross in raw_crosses(dates, spreads) if cross["date"] >= "2018-01-01"]
    print("== crowding crosses")
    for cross in raw:
        if cross["date"] < "2020-09-01":
            print(f"  {cross['date']} {cross['type']} kein Wert")
            continue
        show(cross["type"], cross["date"])
    show("last", ordered[-1] if ordered else "")
    unconfirmed_a = {"2020-02-18", "2020-03-25", "2023-09-12"}
    unconfirmed_b = {"2020-02-18"}

    def split(name: str, missed: set[str]) -> None:
        high_yes = high_no = missing = 0
        groups = {"confirmed_high": 0, "confirmed_low": 0, "confirmed_na": 0, "open_high": 0, "open_low": 0, "open_na": 0}
        for cross in raw:
            row = index_by_day.get(cross["date"])
            kind = "open" if cross["date"] in missed else "confirmed"
            if row is None or row["high"] is None:
                groups[f"{kind}_na"] += 1
                missing += 1
                continue
            if row["high"]:
                groups[f"{kind}_high"] += 1
                high_yes += 1
            else:
                groups[f"{kind}_low"] += 1
                high_no += 1
        print(f"  split {name} {groups} usable_high={high_yes} usable_low={high_no} missing={missing}")

    split("A", unconfirmed_a)
    split("B", unconfirmed_b)


def pinned_fixture() -> list[dict]:
    return [
        {"date": "2020-02-18", "type": "golden", "index": 0},
        {"date": "2020-03-25", "type": "death", "index": 36},
        {"date": "2023-09-12", "type": "death", "index": 100},
        {"date": "2023-10-30", "type": "golden", "index": 148},
        {"date": "2025-04-07", "type": "death", "index": 200},
        {"date": "2025-05-22", "type": "golden", "index": 245},
    ]


def main() -> None:
    run_fixtures()
    if "--fixtures-only" in sys.argv or "--fixtures" in sys.argv:
        assert_pinned_crosses(pinned_fixture())
        return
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
    for k in (0.0, 0.5, 1.0):
        result = run_machine(dates, series, k)
        print(
            f"\n== k={k:g} total changes {result['changes']} "
            f"P {result['partial']} committed {result['partial_committed']} aborted {result['partial_aborted']} "
            f"hysteresis_confirmed {result['hysteresis_confirmed']} F {result['false_signal']} "
            f"S {result['superseded']} commits {len(result['commits'])}"
        )
        for year in range(2018, 2027):
            start, end = f"{year}-01-01", f"{year}-12-31"
            kinds = [event["kind"] for event in result["events"] if start <= event["date"] <= end]
            print(f"  {year} changes {len(kinds)} " + " ".join(f"{kind} {kinds.count(kind)}" for kind in ("PARTIAL", "false_signal", "SUPERSEDED", "HYSTERESIS_CONFIRMED")))
        for name, (start, end) in windows.items():
            kinds = [event["kind"] for event in result["events"] if start <= event["date"] <= end]
            print(f"  window {name} changes {len(kinds)} " + " ".join(f"{kind} {kinds.count(kind)}" for kind in ("PARTIAL", "false_signal", "SUPERSEDED", "HYSTERESIS_CONFIRMED")))

    report_freeze_and_paths(dates, closes, series)
    report_ampel(dates, closes, series)
    report_live_case(dates, closes, series)
    raw = [cross for cross in raw_crosses(dates, series) if cross["date"] >= "2018-01-01"]
    for k in (0.0, 1.0):
        matched = match_crosses(raw, run_machine(dates, series, k)["commits"])
        delays = [row["delay"] for row in matched if row["delay"] is not None]
        missed = [row for row in matched if row["commit_date"] is None]
        print(f"\n== crosses k={k:g} n={len(matched)} missed={len(missed)} median_delay={median([float(d) for d in delays]) if delays else None}")
        for row in matched:
            print(f"  {row['date']} {row['type']:6} raw#{row['index']} commit={row['commit_date']} delay={row['delay']}")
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

    def dstar(source: dict[str, float], peak_date: str, low: str, label: str) -> None:
        ordered = sorted(source)
        if peak_date not in source or low not in source:
            print(f"D* {label} missing {peak_date} or {low}")
            return
        closes_local = [source[date] for date in ordered]
        i_peak = ordered.index(peak_date)
        i_low = ordered.index(low)
        bars = i_low - i_peak
        depth = closes_local[i_low] / closes_local[i_peak] - 1
        print(f"D* {label} {peak_date} {closes_local[i_peak]} -> {low} {closes_local[i_low]} T={bars} dd={depth:.6f}")
        for window in (SIGMA_NORM_WINDOW, 90, 30):
            sigma = sigma_norm(closes_local, i_peak, window)
            if sigma is None:
                print(f"  w={window} sigma=None")
                continue
            star = abs(depth) / (sigma * math.sqrt(bars))
            print(f"  w={window} sigma={sigma:.6f} |D*|={star:.4f}")

    if high in usdm and low_date in usdm:
        dstar(usdm, high, low_date, "USDM")
        if "2026-07-01" in usdm:
            dstar(usdm, high, "2026-07-01", "USDM-0701")
    if high in spot and "2022-11-22" in spot and "2021-11-09" in spot:
        dstar(spot, "2021-11-09", "2022-11-22", "SPOT-2022")
    if high in spot:
        spot_after = [(date, spot[date]) for date in dates if date > high]
        spot_low = min(spot_after, key=lambda item: item[1])
        print("SPOT low after", high, spot_low, "spot high", spot.get(high))
        dstar(spot, high, spot_low[0], "SPOT-2026")
        if "2026-07-01" in spot:
            dstar(spot, high, "2026-07-01", "SPOT-0701")
    report_crowding(dates, series)
    report_chain_and_funding()


if __name__ == "__main__":
    main()
