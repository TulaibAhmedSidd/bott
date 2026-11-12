---
title: Kronos Forecast Service
emoji: 📈
colorFrom: blue
colorTo: green
sdk: docker
app_port: 7860
pinned: false
license: mit
---

# kronos-service

A small CPU forecasting service and walk-forward backtester around
[Kronos](https://github.com/shiyu-coder/Kronos), a foundation model for financial candlesticks (MIT).
The model code is vendored in `kronos_model/` (see `kronos_model/LICENSE`); weights are
downloaded from Hugging Face on first use.

Unlike `KronosPredictor.predict` (which averages its samples), this service keeps every sampled
path, so it can report a return distribution and the probability that take-profit is hit
before stop-loss.

## Run locally (Windows / macOS / Linux, no GPU)

```bash
uv python install 3.11
uv sync                                   # CPU-only torch from download.pytorch.org/whl/cpu
uv run uvicorn server:app --host 0.0.0.0 --port 8008
curl http://localhost:8008/health
```

The first start downloads the weights (~100 MB for small) into the Hugging Face cache.

## Environment variables

| var | default | meaning |
|---|---|---|
| `KRONOS_MODEL` | `small` | `mini` (Kronos-mini + Tokenizer-2k, context 2048), `small` or `base` (Tokenizer-base, context 512) |
| `KRONOS_DEVICE` | `cpu` | torch device |
| `KRONOS_THREADS` | torch default | `torch.set_num_threads` |
| `KRONOS_API_KEY` | unset | if set, `POST /forecast` needs header `X-Kronos-Key: <key>` (else 401) |
| `KRONOS_PRELOAD` | `1` | load the model at server start (`0` = on first request) |
| `PORT` | `7860` | Docker image only |

## API

`GET /health` → `{"ok": true, "model": "NeoQuasar/Kronos-small", "device": "cpu", "max_context": 512}`

`POST /forecast`

```json
{
  "candles": [[1731400000000, 72000.1, 72100.0, 71950.5, 72050.2, 123.4], "..."],
  "timeframe_minutes": 15,
  "pred_len": 8,
  "samples": 16,
  "target_pct": 1.2,
  "stop_pct": 0.8,
  "fee_pct": 0.1,
  "temperature": 1.0,
  "top_p": 0.9
}
```

* `candles`: CLOSED candles `[ts_ms, open, high, low, close, volume]`, oldest first, at least 64;
  only the last `max_context` are used. Rejected if any value is NaN/Inf, a price is ≤ 0, volume
  is negative, or timestamps are not strictly increasing.
* `pred_len` ≤ 64, `samples` ≤ 64.

Response:

```json
{
  "ok": true, "model": "NeoQuasar/Kronos-small", "last_ts": 1731400000000, "last_close": 72050.2,
  "horizon_minutes": 120, "samples": 16,
  "expected_return_pct": 0.21, "median_return_pct": 0.18, "p10_return_pct": -0.6, "p90_return_pct": 1.1,
  "prob_up": 0.56, "prob_target_first": 0.25, "prob_stop_first": 0.19,
  "mean_path": [{"ts": 1731400900000, "open": 0, "high": 0, "low": 0, "close": 0}],
  "cached": false, "elapsed_ms": 27000.0
}
```

* returns are `(final_close / last_close - 1) * 100` over the sampled paths.
* `prob_up`: share of paths whose final close beats `last_close * (1 + 2*fee_pct/100)`.
* `prob_target_first` / `prob_stop_first`: walk each path step by step; target = high ≥
  `last_close*(1+target_pct/100)`, stop = low ≤ `last_close*(1-stop_pct/100)`; both in the same
  step counts as stop. Paths that hit neither count for neither. Each sampled candle's high/low
  is taken as max/min of its OHLC, because the model's raw output is not always a valid candle.
* `mean_path`: per-step mean over paths (high/low use the same max/min rule).
* Errors: HTTP 400 (bad input) / 401 (bad key) / 500 with `{"ok": false, "error": "..."}`.
* Requests run one at a time (a lock); identical requests (same last candle, length and
  params) are served from a small LRU cache.

### Speed (measured on a 12-thread AVX2 laptop CPU, 400 candles, samples=16, pred_len=8)

| model | per forecast |
|---|---|
| Kronos-mini | ~4–7 s |
| Kronos-small | ~26–31 s |

Cost grows roughly with `samples × context length × pred_len` (the vendored model has no
KV cache, so every step re-runs the whole context). A free HF Space has 2 vCPUs, so expect it to
be several times slower than the numbers above; use `KRONOS_MODEL=mini` or fewer candles there.

## Backtest

Walk-forward test on real Binance klines (public `data-api.binance.vision`, no keys). It calls
`forecaster.forecast()` directly.

```bash
uv run python backtest.py --symbol BTCUSDT --interval 15m --days 30 --lookback 400 \
  --pred-len 8 --samples 16 --tp 1.2 --sl 0.8 --fee 0.1 --min-prob 0.55 --step 4 \
  --out results/btc_30d.json
# extra: --model mini|small|base  --seed 0  --temperature 1.0  --top-p 0.9
```

* Every `step`-th candle *i* the model sees only closed candles up to *i*.
* Signal: `prob_target_first >= min_prob` and `expected_return_pct > 2*fee`.
* Trade: long at open of *i+1*; TP/SL checked on later highs/lows (both in one candle → stop),
  else exit at close of *i+pred_len*. No overlapping trades. Net = gross − 2×fee.
* BASELINE: same grid and exits, but enters whenever flat — "no model".
* Prints/saves forecasts, signals, trades, win rate, avg net %, compounded %, max drawdown,
  buy & hold, and a calibration table of `prob_target_first` vs realised TP-first rate.

Runtime ≈ `(days × candles_per_day / step) × seconds_per_forecast`, e.g. 30 days of 15m with
step 4 = 720 forecasts ≈ 6 h with small, ≈ 1–1.5 h with mini on the CPU above.

## Deploy to a free Hugging Face Docker Space

1. Create a Space → SDK **Docker** → hardware **CPU basic** (free).
2. Push the contents of this folder (`Dockerfile`, `pyproject.toml`, `uv.lock`, `.python-version`,
   `kronos_model/`, `*.py`, this `README.md` with its YAML header) to the Space repo root:
   ```bash
   git clone https://huggingface.co/spaces/<you>/<space> && cd <space>
   cp -r /path/to/kronos-service/. . && rm -rf .venv results
   git add . && git commit -m "kronos service" && git push
   ```
3. Optional: Space settings → Variables/Secrets: `KRONOS_MODEL` (build arg defaults to `small`;
   weights are baked in at build time), `KRONOS_API_KEY` as a **secret**.
4. The API is at `https://<you>-<space>.hf.space/health` and `/forecast`.
   Free Spaces sleep after inactivity; the first call after sleep pays the cold start.
