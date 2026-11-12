"""Kronos forecaster: loads the model once and turns candle history into
Monte-Carlo sample paths plus trade-oriented probabilities.

Env vars:
  KRONOS_MODEL    mini | small | base   (default: small)
  KRONOS_DEVICE   torch device string   (default: cpu)
  KRONOS_THREADS  torch.set_num_threads (default: torch's own default)
"""
from __future__ import annotations

import math
import os
import threading
import time
from collections import OrderedDict

os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")

import numpy as np
import pandas as pd
import torch

from kronos_model.kronos import Kronos, KronosTokenizer, auto_regressive_inference, calc_time_stamps

MODELS = {
    "mini": ("NeoQuasar/Kronos-mini", "NeoQuasar/Kronos-Tokenizer-2k", 2048),
    "small": ("NeoQuasar/Kronos-small", "NeoQuasar/Kronos-Tokenizer-base", 512),
    "base": ("NeoQuasar/Kronos-base", "NeoQuasar/Kronos-Tokenizer-base", 512),
}

MIN_CANDLES = 64
MAX_PRED_LEN = 64
MAX_SAMPLES = 64
CLIP = 5.0
FEATURES = ["open", "high", "low", "close", "volume", "amount"]

MODEL_KEY = os.environ.get("KRONOS_MODEL", "small").strip().lower()
if MODEL_KEY not in MODELS:
    raise RuntimeError(f"KRONOS_MODEL must be one of {sorted(MODELS)}, got {MODEL_KEY!r}")
MODEL_NAME, TOKENIZER_NAME, MAX_CONTEXT = MODELS[MODEL_KEY]
DEVICE = os.environ.get("KRONOS_DEVICE", "cpu").strip() or "cpu"

_threads = os.environ.get("KRONOS_THREADS", "").strip()
if _threads:
    torch.set_num_threads(int(_threads))

_lock = threading.Lock()
_model: Kronos | None = None
_tokenizer: KronosTokenizer | None = None

_CACHE_SIZE = 32
_cache: "OrderedDict[tuple, dict]" = OrderedDict()
_cache_lock = threading.Lock()


def info() -> dict:
    return {"model": MODEL_NAME, "device": DEVICE, "max_context": MAX_CONTEXT}


def load_model() -> None:
    """Download (first time) and load tokenizer + model. Safe to call repeatedly."""
    global _model, _tokenizer
    if _model is not None:
        return
    with _lock:
        if _model is not None:
            return
        tok = KronosTokenizer.from_pretrained(TOKENIZER_NAME).to(DEVICE).eval()
        mdl = Kronos.from_pretrained(MODEL_NAME).to(DEVICE).eval()
        _tokenizer, _model = tok, mdl


# ---------------------------------------------------------------- validation
def _num(name, value, lo=None, hi=None, lo_inclusive=True, integer=False):
    if isinstance(value, bool) or value is None:
        raise ValueError(f"{name} must be a number")
    try:
        v = float(value)
    except (TypeError, ValueError):
        raise ValueError(f"{name} must be a number") from None
    if not math.isfinite(v):
        raise ValueError(f"{name} must be finite")
    if integer:
        if v != int(v):
            raise ValueError(f"{name} must be an integer")
        v = int(v)
    if lo is not None and (v < lo if lo_inclusive else v <= lo):
        raise ValueError(f"{name} must be {'>=' if lo_inclusive else '>'} {lo}")
    if hi is not None and v > hi:
        raise ValueError(f"{name} must be <= {hi}")
    return v


def _parse_candles(candles) -> np.ndarray:
    if not isinstance(candles, (list, tuple)):
        raise ValueError("candles must be an array of [ts_ms, open, high, low, close, volume]")
    if len(candles) < MIN_CANDLES:
        raise ValueError(f"need at least {MIN_CANDLES} candles, got {len(candles)}")
    try:
        arr = np.asarray(candles, dtype=np.float64)
    except (TypeError, ValueError):
        raise ValueError("candles must contain only numbers") from None
    if arr.ndim != 2 or arr.shape[1] < 6:
        raise ValueError("each candle must be [ts_ms, open, high, low, close, volume]")
    arr = arr[:, :6]
    if not np.isfinite(arr).all():
        raise ValueError("candles contain NaN/Infinity")
    if (arr[:, 1:5] <= 0).any():
        raise ValueError("candles contain non-positive prices")
    if (arr[:, 5] < 0).any():
        raise ValueError("candles contain negative volume")
    if (np.diff(arr[:, 0]) <= 0).any():
        raise ValueError("candle timestamps must be strictly increasing (oldest first)")
    return arr


# ---------------------------------------------------------------- inference
def _sample_paths(arr: np.ndarray, timeframe_minutes: float, pred_len: int, samples: int,
                  temperature: float, top_p: float) -> tuple[np.ndarray, np.ndarray]:
    """Returns (paths [samples, pred_len, 6], future_ts_ms [pred_len])."""
    ts_ms = arr[:, 0].astype(np.int64)
    ohlcv = arr[:, 1:6]
    amount = ohlcv[:, 4] * ohlcv[:, 0:4].mean(axis=1)
    x = np.column_stack([ohlcv, amount]).astype(np.float32)

    step_ms = int(round(timeframe_minutes * 60_000))
    future_ms = ts_ms[-1] + step_ms * np.arange(1, pred_len + 1, dtype=np.int64)
    # tz-naive UTC timestamps for the calendar features
    x_ts = pd.Series(pd.to_datetime(ts_ms, unit="ms"))
    y_ts = pd.Series(pd.to_datetime(future_ms, unit="ms"))
    x_stamp = calc_time_stamps(x_ts).values.astype(np.float32)
    y_stamp = calc_time_stamps(y_ts).values.astype(np.float32)

    x_mean, x_std = x.mean(axis=0), x.std(axis=0)
    xn = np.clip((x - x_mean) / (x_std + 1e-5), -CLIP, CLIP)

    # One batch row per sample path; sample_count=1 so nothing gets averaged.
    xt = torch.from_numpy(np.repeat(xn[None], samples, axis=0)).to(DEVICE)
    xst = torch.from_numpy(np.repeat(x_stamp[None], samples, axis=0)).to(DEVICE)
    yst = torch.from_numpy(np.repeat(y_stamp[None], samples, axis=0)).to(DEVICE)

    with _lock:
        preds = auto_regressive_inference(
            _tokenizer, _model, xt, xst, yst, MAX_CONTEXT, pred_len,
            clip=CLIP, T=temperature, top_k=0, top_p=top_p, sample_count=1, verbose=False,
        )
    preds = np.asarray(preds)[:, -pred_len:, :]          # (samples, pred_len, 6)
    paths = preds * (x_std + 1e-5) + x_mean
    return paths.astype(np.float64), future_ms


def path_stats(paths: np.ndarray, last_close: float, target_pct: float, stop_pct: float,
               fee_pct: float) -> dict:
    """paths: [N, pred_len, >=4] OHLC(...). Pure numpy, no model needed."""
    o, h, l, c = paths[:, :, 0], paths[:, :, 1], paths[:, :, 2], paths[:, :, 3]
    # Model output is not guaranteed to be a valid candle; use the candle's true range.
    hi = np.maximum.reduce([o, h, l, c])
    lo = np.minimum.reduce([o, h, l, c])
    n, steps = c.shape

    final = c[:, -1]
    rets = (final / last_close - 1.0) * 100.0
    up_level = last_close * (1.0 + 2.0 * fee_pct / 100.0)
    tp_level = last_close * (1.0 + target_pct / 100.0)
    sl_level = last_close * (1.0 - stop_pct / 100.0)

    hit_tp = hi >= tp_level
    hit_sl = lo <= sl_level
    big = steps + 1
    first_tp = np.where(hit_tp.any(axis=1), hit_tp.argmax(axis=1), big)
    first_sl = np.where(hit_sl.any(axis=1), hit_sl.argmax(axis=1), big)
    target_first = (first_tp < first_sl)           # same step -> stop (conservative)
    stop_first = (first_sl <= first_tp) & (first_sl < big)

    return {
        "expected_return_pct": float(rets.mean()),
        "median_return_pct": float(np.median(rets)),
        "p10_return_pct": float(np.percentile(rets, 10)),
        "p90_return_pct": float(np.percentile(rets, 90)),
        "prob_up": float((final > up_level).mean()),
        "prob_target_first": float(target_first.mean()),
        "prob_stop_first": float(stop_first.mean()),
        "_hi": hi, "_lo": lo,
    }


def forecast(candles, timeframe_minutes=15, pred_len=8, samples=16, target_pct=1.2,
             stop_pct=0.8, fee_pct=0.1, temperature=1.0, top_p=0.9) -> dict:
    t0 = time.perf_counter()
    timeframe_minutes = _num("timeframe_minutes", timeframe_minutes, lo=0, lo_inclusive=False, hi=60 * 24 * 31)
    if timeframe_minutes == int(timeframe_minutes):
        timeframe_minutes = int(timeframe_minutes)
    pred_len = _num("pred_len", pred_len, lo=1, hi=MAX_PRED_LEN, integer=True)
    samples = _num("samples", samples, lo=1, hi=MAX_SAMPLES, integer=True)
    target_pct = _num("target_pct", target_pct, lo=0, lo_inclusive=False, hi=100)
    stop_pct = _num("stop_pct", stop_pct, lo=0, lo_inclusive=False, hi=99)
    fee_pct = _num("fee_pct", fee_pct, lo=0, hi=10)
    temperature = _num("temperature", temperature, lo=0, lo_inclusive=False, hi=10)
    top_p = _num("top_p", top_p, lo=0, lo_inclusive=False, hi=1)

    arr = _parse_candles(candles)
    if len(arr) > MAX_CONTEXT:
        arr = arr[-MAX_CONTEXT:]
    last_ts = int(arr[-1, 0])
    last_close = float(arr[-1, 4])

    key = (last_ts, last_close, len(arr), timeframe_minutes, pred_len, samples, target_pct,
           stop_pct, fee_pct, temperature, top_p)
    with _cache_lock:
        hit = _cache.get(key)
        if hit is not None:
            _cache.move_to_end(key)
            out = dict(hit)
            out["cached"] = True
            out["elapsed_ms"] = round((time.perf_counter() - t0) * 1000, 1)
            return out

    load_model()
    paths, future_ms = _sample_paths(arr, timeframe_minutes, pred_len, samples, temperature, top_p)
    st = path_stats(paths, last_close, target_pct, stop_pct, fee_pct)
    hi, lo = st.pop("_hi"), st.pop("_lo")

    mo = paths[:, :, 0].mean(axis=0)
    mh = hi.mean(axis=0)
    ml = lo.mean(axis=0)
    mc = paths[:, :, 3].mean(axis=0)
    mean_path = [
        {"ts": int(future_ms[k]), "open": float(mo[k]), "high": float(mh[k]),
         "low": float(ml[k]), "close": float(mc[k])}
        for k in range(pred_len)
    ]

    out = {
        "ok": True,
        "model": MODEL_NAME,
        "last_ts": last_ts,
        "last_close": last_close,
        "horizon_minutes": pred_len * timeframe_minutes,
        "samples": samples,
        **st,
        "mean_path": mean_path,
        "cached": False,
    }
    with _cache_lock:
        _cache[key] = out
        _cache.move_to_end(key)
        while len(_cache) > _CACHE_SIZE:
            _cache.popitem(last=False)
    out = dict(out)
    out["elapsed_ms"] = round((time.perf_counter() - t0) * 1000, 1)
    return out
