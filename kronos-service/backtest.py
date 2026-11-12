"""Walk-forward backtest of the Kronos signal on real Binance klines (no API keys).

Example:
  uv run python backtest.py --symbol BTCUSDT --interval 15m --days 3 --step 8

At every `step`-th candle i (only closed candles up to and including i are shown
to the model) forecaster.forecast() is called directly. Signal:
  prob_target_first >= min_prob  AND  expected_return_pct > 2*fee
Trade: long, enter at open of candle i+1, exit at TP/SL from later highs/lows
(both inside one candle -> stop), else at close of candle i+pred_len.
No overlapping trades. Net % = gross % - 2*fee.
BASELINE: same grid, same exits, but enters whenever flat (no model).
"""
from __future__ import annotations

import argparse
import json
import math
import os
import sys
import time
from datetime import datetime, timezone

import requests

KLINES_URL = "https://data-api.binance.vision/api/v3/klines"
INTERVAL_MIN = {"1m": 1, "3m": 3, "5m": 5, "15m": 15, "30m": 30, "1h": 60, "2h": 120,
                "4h": 240, "6h": 360, "8h": 480, "12h": 720, "1d": 1440}
BUCKETS = [(0.0, 0.4, "0-0.4"), (0.4, 0.5, "0.4-0.5"), (0.5, 0.6, "0.5-0.6"),
           (0.6, 0.7, "0.6-0.7"), (0.7, 1.0000001, "0.7+")]


def parse_args():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--symbol", default="BTCUSDT")
    p.add_argument("--interval", default="15m", choices=sorted(INTERVAL_MIN, key=INTERVAL_MIN.get))
    p.add_argument("--days", type=float, default=30)
    p.add_argument("--lookback", type=int, default=400)
    p.add_argument("--pred-len", type=int, default=8)
    p.add_argument("--samples", type=int, default=16)
    p.add_argument("--tp", type=float, default=1.2, help="take-profit %%")
    p.add_argument("--sl", type=float, default=0.8, help="stop-loss %%")
    p.add_argument("--fee", type=float, default=0.1, help="fee per side %%")
    p.add_argument("--min-prob", type=float, default=0.55)
    p.add_argument("--step", type=int, default=4)
    p.add_argument("--temperature", type=float, default=1.0)
    p.add_argument("--top-p", type=float, default=0.9)
    p.add_argument("--model", choices=["mini", "small", "base"], default=None,
                   help="overrides env KRONOS_MODEL")
    p.add_argument("--seed", type=int, default=0, help="torch RNG seed (sampling)")
    p.add_argument("--out", default=None, help="default: results/<symbol>_<interval>_<days>d_<model>.json")
    p.add_argument("--end-days-ago", type=float, default=0,
                   help="end the test window this many days before now (for out-of-sample checks)")
    return p.parse_args()


def fetch_klines(symbol: str, interval: str, count: int, end_days_ago: float = 0) -> list[list[float]]:
    """`count` CLOSED candles ending `end_days_ago` days before now, as [ts_ms, o, h, l, c, v], oldest first."""
    step_ms = INTERVAL_MIN[interval] * 60_000
    now_ms = int(time.time() * 1000) - int(end_days_ago * 86_400_000)
    start = now_ms - (count + 2) * step_ms
    rows: dict[int, list[float]] = {}
    sess = requests.Session()
    while start < now_ms:
        for attempt in range(5):
            try:
                r = sess.get(KLINES_URL, params={"symbol": symbol, "interval": interval,
                                                 "startTime": start, "limit": 1000}, timeout=30)
                r.raise_for_status()
                batch = r.json()
                break
            except Exception as exc:  # network hiccup -> retry
                if attempt == 4:
                    raise
                print(f"  fetch retry ({exc})", file=sys.stderr)
                time.sleep(2 * (attempt + 1))
        if not batch:
            break
        for k in batch:
            if int(k[6]) < now_ms:  # closeTime in the past -> closed candle
                rows[int(k[0])] = [int(k[0]), float(k[1]), float(k[2]), float(k[3]),
                                   float(k[4]), float(k[5])]
        start = int(batch[-1][0]) + step_ms
        if len(batch) < 1000:
            break
    data = [rows[t] for t in sorted(rows)]
    return data[-count:]


def simulate(data, i, pred_len, tp, sl):
    """Long entry at open of i+1. Returns (exit_idx, kind, gross_pct)."""
    entry = data[i + 1][1]
    tp_px = entry * (1 + tp / 100)
    sl_px = entry * (1 - sl / 100)
    last = i + pred_len
    for j in range(i + 1, last + 1):
        hi, lo = data[j][2], data[j][3]
        if lo <= sl_px:                       # stop checked first: both in one candle -> stop
            return j, "sl", -sl
        if hi >= tp_px:
            return j, "tp", tp
    return last, "time", (data[last][4] / entry - 1) * 100


def stats(trades, fee):
    n = len(trades)
    if n == 0:
        return {"trades": 0, "win_rate": None, "avg_net_pct": None, "total_compounded_pct": 0.0,
                "max_drawdown_pct": 0.0, "exits": {"tp": 0, "sl": 0, "time": 0}}
    nets = [t["net_pct"] for t in trades]
    eq, peak, mdd = 1.0, 1.0, 0.0
    for x in nets:
        eq *= 1 + x / 100
        peak = max(peak, eq)
        mdd = max(mdd, (peak - eq) / peak)
    exits = {"tp": 0, "sl": 0, "time": 0}
    for t in trades:
        exits[t["exit"]] += 1
    return {
        "trades": n,
        "win_rate": sum(1 for x in nets if x > 0) / n,
        "avg_net_pct": sum(nets) / n,
        "total_compounded_pct": (eq - 1) * 100,
        "max_drawdown_pct": mdd * 100,
        "exits": exits,
    }


def fmt_ts(ms):
    return datetime.fromtimestamp(ms / 1000, tz=timezone.utc).strftime("%Y-%m-%d %H:%M")


def fmt_dur(s):
    s = int(max(0, s))
    return f"{s // 3600}h{(s % 3600) // 60:02d}m{s % 60:02d}s" if s >= 3600 else f"{s // 60}m{s % 60:02d}s"


def pct(x, nd=2):
    return "n/a" if x is None else f"{x:.{nd}f}"


def main():
    a = parse_args()
    if a.model:
        os.environ["KRONOS_MODEL"] = a.model
    import torch
    import forecaster  # imported after KRONOS_MODEL is set

    torch.manual_seed(a.seed)
    tf = INTERVAL_MIN[a.interval]
    per_day = 1440 // tf
    test_candles = int(round(a.days * per_day))
    need = a.lookback + test_candles + a.pred_len
    if a.lookback < forecaster.MIN_CANDLES:
        sys.exit(f"--lookback must be >= {forecaster.MIN_CANDLES}")
    if a.lookback > forecaster.MAX_CONTEXT:
        print(f"note: lookback {a.lookback} > max_context {forecaster.MAX_CONTEXT}; model sees only the last "
              f"{forecaster.MAX_CONTEXT}", file=sys.stderr)

    print(f"Downloading {need} x {a.symbol} {a.interval} candles ...", file=sys.stderr)
    data = fetch_klines(a.symbol, a.interval, need, a.end_days_ago)
    n = len(data)
    if n < a.lookback + a.pred_len + 2:
        sys.exit(f"not enough data: got {n} candles")
    gaps = sum(1 for k in range(1, n) if data[k][0] - data[k - 1][0] != tf * 60_000)
    start = a.lookback - 1
    end = n - 1 - a.pred_len                      # last i that still has pred_len future candles
    grid = list(range(start, end + 1, a.step))
    print(f"Got {n} candles {fmt_ts(data[0][0])} -> {fmt_ts(data[-1][0])} UTC (gaps: {gaps}); "
          f"{len(grid)} forecasts with model {forecaster.MODEL_NAME}", file=sys.stderr)

    forecaster.load_model()
    forecasts, model_trades, base_trades = [], [], []
    model_free, base_free = -1, -1               # index of last exit candle
    t0 = time.time()
    for k, i in enumerate(grid, 1):
        hist = data[i - a.lookback + 1: i + 1]
        res = forecaster.forecast(hist, tf, a.pred_len, a.samples, a.tp, a.sl, a.fee,
                                  a.temperature, a.top_p)
        exit_idx, kind, gross = simulate(data, i, a.pred_len, a.tp, a.sl)
        ptf, exp = res["prob_target_first"], res["expected_return_pct"]
        signal = ptf >= a.min_prob and exp > 2 * a.fee
        trade = {"i": i, "signal_ts": data[i][0], "entry_ts": data[i + 1][0], "entry": data[i + 1][1],
                 "exit_ts": data[exit_idx][0], "exit": kind, "gross_pct": gross, "net_pct": gross - 2 * a.fee}
        took = False
        if signal and i >= model_free:
            model_trades.append({**trade, "prob_target_first": ptf, "expected_return_pct": exp})
            model_free, took = exit_idx, True
        if i >= base_free:
            base_trades.append(trade)
            base_free = exit_idx
        forecasts.append({"i": i, "ts": data[i][0], "close": data[i][4], "prob_target_first": ptf,
                          "prob_stop_first": res["prob_stop_first"], "prob_up": res["prob_up"],
                          "expected_return_pct": exp, "signal": signal, "traded": took,
                          "realised": kind, "realised_gross_pct": gross, "elapsed_ms": res["elapsed_ms"]})
        el = time.time() - t0
        eta = el / k * (len(grid) - k)
        print(f"[{k}/{len(grid)}] {fmt_ts(data[i][0])} ptf={ptf:.2f} exp={exp:+.2f}% "
              f"{'SIGNAL' if signal else '      '} -> {kind:4s} {gross:+.2f}% | "
              f"signals={sum(f['signal'] for f in forecasts)} trades={len(model_trades)} | "
              f"elapsed {fmt_dur(el)} ETA {fmt_dur(eta)}", file=sys.stderr, flush=True)

    total_s = time.time() - t0
    ms = stats(model_trades, a.fee)
    bs = stats(base_trades, a.fee)
    first_i, last_i = grid[0], grid[-1] + a.pred_len
    bh = (data[last_i][4] / data[first_i + 1][1] - 1) * 100

    calib = []
    for lo, hi, name in BUCKETS:
        rows = [f for f in forecasts if lo <= f["prob_target_first"] < hi]
        c = len(rows)
        calib.append({"bucket": name, "count": c,
                      "mean_pred": (sum(f["prob_target_first"] for f in rows) / c) if c else None,
                      "tp_hit_rate": (sum(f["realised"] == "tp" for f in rows) / c) if c else None})
    base_tp_rate = sum(f["realised"] == "tp" for f in forecasts) / len(forecasts)

    lines = [
        "",
        "=" * 72,
        f"Kronos walk-forward backtest  {a.symbol} {a.interval}  model={forecaster.MODEL_NAME}",
        f"window {fmt_ts(data[first_i][0])} -> {fmt_ts(data[last_i][0])} UTC  ({a.days:g} days)",
        f"lookback={a.lookback} pred_len={a.pred_len} samples={a.samples} step={a.step} "
        f"tp={a.tp}% sl={a.sl}% fee={a.fee}%/side min_prob={a.min_prob} T={a.temperature} "
        f"top_p={a.top_p} seed={a.seed}",
        f"forecasts made: {len(forecasts)}   signals: {sum(f['signal'] for f in forecasts)}   "
        f"runtime: {fmt_dur(total_s)} ({total_s / len(forecasts):.1f}s/forecast)",
        "-" * 72,
        f"{'':10s}{'trades':>8s}{'win%':>8s}{'avg net%':>10s}{'total%':>10s}{'maxDD%':>9s}   exits tp/sl/time",
    ]
    for name, s in (("KRONOS", ms), ("BASELINE", bs)):
        wr = None if s["win_rate"] is None else s["win_rate"] * 100
        lines.append(f"{name:10s}{s['trades']:>8d}{pct(wr, 1):>8s}{pct(s['avg_net_pct'], 3):>10s}"
                     f"{pct(s['total_compounded_pct']):>10s}{pct(s['max_drawdown_pct']):>9s}   "
                     f"{s['exits']['tp']}/{s['exits']['sl']}/{s['exits']['time']}")
    lines += [
        f"buy&hold over window: {bh:+.2f}% (no fees)",
        "-" * 72,
        "calibration: prob_target_first bucket -> realised TP-first rate (all forecasts)",
        f"{'bucket':>10s}{'count':>8s}{'mean pred':>11s}{'TP hit':>9s}",
    ]
    for c in calib:
        lines.append(f"{c['bucket']:>10s}{c['count']:>8d}{pct(c['mean_pred'], 3):>11s}"
                     f"{pct(None if c['tp_hit_rate'] is None else c['tp_hit_rate'], 3):>9s}")
    lines.append(f"{'all':>10s}{len(forecasts):>8d}"
                 f"{sum(f['prob_target_first'] for f in forecasts) / len(forecasts):>11.3f}{base_tp_rate:>9.3f}")
    lines.append("=" * 72)
    summary_text = "\n".join(lines)
    print(summary_text)

    out = a.out or os.path.join("results", f"{a.symbol}_{a.interval}_{a.days:g}d_{forecaster.MODEL_KEY}.json")
    os.makedirs(os.path.dirname(out) or ".", exist_ok=True)
    with open(out, "w", encoding="utf-8") as fh:
        json.dump({
            "args": vars(a), "model": forecaster.MODEL_NAME, "candles": n, "gaps": gaps,
            "window": {"start_ts": data[first_i][0], "end_ts": data[last_i][0]},
            "runtime_s": total_s,
            "summary": {"forecasts": len(forecasts), "signals": sum(f["signal"] for f in forecasts),
                        "kronos": ms, "baseline": bs, "buy_hold_pct": bh},
            "calibration": calib, "calibration_overall_tp_rate": base_tp_rate,
            "summary_text": summary_text,
            "kronos_trades": model_trades, "baseline_trades": base_trades, "forecasts": forecasts,
        }, fh, indent=1, default=lambda o: None if isinstance(o, float) and math.isnan(o) else o)
    print(f"saved {out}")


if __name__ == "__main__":
    main()
