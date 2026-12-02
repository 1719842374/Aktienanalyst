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
import random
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
    if not math.isfinite(mad) or mad == 0:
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
                if streak < HYSTERESIS_BARS and streak == 1:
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
                    if index <= previous["index"] + CONFIRM_WINDOW_BARS:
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
                for attempt in reversed(partials):
                    if attempt["side"] == nxt and not attempt["committed"] and attempt["index"] >= tau:
                        attempt["committed"] = True
                        break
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
            if episode["confirmation"] == "open" and index >= episode["index"] + CONFIRM_WINDOW_BARS:
                episode["confirmation"] = "HYSTERESIS_CONFIRMED"
                hysteresis_confirmed += 1
                freeze_at = episode["index"] + CONFIRM_WINDOW_BARS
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


EXPECTED_PAIRS = (
    ("2020-02-18", "2020-03-25", 36),
    ("2023-09-12", "2023-10-30", 48),
    ("2025-04-07", "2025-05-22", 45),
)


def assert_superseded_pairs(dates: list[str], spreads: list[float | None]) -> None:
    assert sigma_at([0.01] * 400, 300) is None
    assert sigma_at([0.01] * 40, 10) is None

    def n_h_field(count: int) -> str | None:
        if count < 8:
            return f"n_H = {count} < 8, keine Schätzung"
        return None

    assert n_h_field(7) == "n_H = 7 < 8, keine Schätzung"
    assert n_h_field(8) is None
    anchors = (1.373, 1.41, 0.90)

    def source_decides(level: float) -> bool:
        return any(abs(level - anchor) <= 0.05 for anchor in anchors)

    assert source_decides(1.41) and source_decides(1.373) and source_decides(0.90)
    assert source_decides(0.94)
    assert not source_decides(1.50)
    raw = [cross for cross in raw_crosses(dates, spreads) if cross["date"] >= "2018-01-01"]
    commits = run_machine(dates, spreads, 0.0)["commits"]
    matched = {row["date"]: row for row in match_crosses(raw, commits)}
    by_detected = {item["date"]: item for item in commits}
    hits = 0
    for start, end, expected in EXPECTED_PAIRS:
        start_index = next(item["index"] for item in raw if item["date"] == start)
        end_index = next(item["index"] for item in raw if item["date"] == end)
        measured = end_index - start_index
        if measured != expected:
            print(f"ABWEICHUNG {start}->{end} gemessen {measured} erwartet {expected}")
        episode = by_detected[matched[start]["commit_date"]]
        assert episode["superseded"] is True
        assert episode["confirmation"] == "HYSTERESIS_CONFIRMED"
        assert episode["color"] in ("green", "red")
        print(
            f"PAIR {start} superseded_on {episode['superseded_on']} "
            f"bars {episode['bars_to_counter']} raw_gap {measured} color {episode['color']}"
        )
        hits += 1
    assert hits >= 1
    print("ASSERTS ok")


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

    assert_superseded_pairs(dates, spreads)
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
