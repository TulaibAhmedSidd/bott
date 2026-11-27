---
name: crypto-trader
description: >-
  Operate and evaluate the botRate Binance Spot trading bot safely. Checks the engine and bots,
  asks the Kronos AI model for odds, runs the Time Machine (thousands of replays from the coin's own
  history), runs the Risk Manager (PASS/BLOCK), backtests Kronos with fees, and explains the honest
  answer before any money is risked. Use when the user says "check my bot", "should I start BTC",
  "what are the odds", "run the time machine", "ask kronos", "backtest", "is this trade safe",
  "how much did the bot make today", "why didn't it buy", or wants to tune a strategy.
argument-hint: "[SYMBOL like BTC/USDT] [target% stop% hold-minutes]"
---

# crypto-trader

The pipeline for ONE trade idea, in order. Each step can say "no". Stop at the first "no" and tell the user why.

```
status → kronos → timemachine → risk → (user starts the bot in the dashboard, TESTNET first)
```

Ideas ported from the day-trader skill (MIT, Jake Schincariol — Time Machine, Risk Manager, Budget sizing)
and the Kronos foundation model (MIT, shiyu-coder/Kronos), adapted to Binance Spot crypto.

Run every command from the repo root.

## 1. Status — is the engine alive, what is open, what happened today

```bash
npm run status            # needs MONGO_URI in .env.local; read-only
npm run status -- --json
```
Say: engine ONLINE/OFFLINE, each bot's account (TESTNET/LIVE), open positions, today's PnL after fees,
and any `PAUSED` / `last error`. If the engine is OFFLINE, nothing will trade — say that first.

## 2. Kronos — what does the AI model think about the next hours

Needs the Kronos service (`kronos-service/`, see its README) running at `KRONOS_URL`.
```bash
curl -s "$KRONOS_URL/health"
```
From the dashboard: **AI Desk → Ask Kronos**, or `GET /api/kronos?symbol=BTC/USDT&target=1.2&stop=0.8&hold=120`
(needs the login cookie). Report `prob_target_first`, `prob_stop_first`, `prob_up` and `expected_return_pct`.
The KRONOS_AI bot buys only when `prob_target_first >= kronosMinProb` (default 0.55) AND the average path beats
0.2% fees.

## 3. Time Machine — replay the trade from the coin's own last 30 days

```bash
npm run timemachine -- BTC/USDT --target 1.2 --stop 0.8 --hold 120 --tf 15m          # seed 19, 10,000 replays
npm run timemachine -- ETH/USDT --target 1.5 --stop 1.5 --hold 240 --tf 15m --json
```
Public market data only, no keys, never trades. Repeat the printed odds, the history line and the verdict
**exactly as printed**, and say the seed. If the verdict leans toward the stop or is a coin flip, say so plainly.

## 4. Risk Manager — PASS or BLOCK

```bash
npm run risk -- --usdt 20 --target 1.2 --stop 0.8 --daily-max-loss 5 [--max-loss-per-trade 0.5] [--mode LIVE]
```
Exit code 0 = PASS, 1 = BLOCK. Explain size, worst-case loss at the stop, reward:risk after fees and the win
rate needed to break even. The engine runs this same check before EVERY buy.

## 5. Backtest Kronos (before trusting it with money)

```bash
cd kronos-service && uv run python backtest.py --symbol BTCUSDT --interval 15m --days 30 --tp 1.2 --sl 0.8 --min-prob 0.55
```
Compare Kronos trades vs the no-model BASELINE on the same grid, after fees. If Kronos does not beat the
baseline, say so — do not tune numbers until it looks good (that is overfitting).

## Rules (never break)

- **You never place orders and never start a LIVE bot.** Starting bots happens in the dashboard by the user.
  Never set `ALLOW_LIVE_TRADING=true`, never raise `MAX_TRADE_USDT`, never change a risk limit on your own.
- **TESTNET first.** A strategy goes LIVE only after weeks on TESTNET and a backtest with fees — the user decides.
- **Never print, log, commit or paste secrets** (`.env`, `.env.local`, API keys, Mongo URI). Refer to them by name.
- Every number comes from a tool run. Never round a coin flip up into an edge. Never promise a daily profit.
  "$10 a day" is a goal, not a forecast.
- Fees are 0.1% per side (0.2% round trip). Any target under 0.3% cannot make money; say so.
- Simulations and model forecasts are estimates from history, not predictions. Say it once, plainly.
- Education and tooling, not financial advice.

## Files

| file | what |
| --- | --- |
| `app/bot/engine.ts` | the only code that sends orders (lease lock, BUYING/SELLING recovery, exchange safety stop) |
| `app/bot/risk.ts` | Risk Manager + position sizing |
| `app/bot/timemachine.ts` | Time Machine (seeded, deterministic) |
| `app/bot/kronos.ts` | Kronos client; `kronos-service/` is the Python model server + backtester |
| `app/bot/strategy.ts` | entry signals and fee-aware exits |
| `AUDIT-2026-11-12.md` | the original audit and what was wrong |
