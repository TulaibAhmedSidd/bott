# botRate — Binance Spot trading bot

Dashboard + 24/7 trading engine for Binance Spot, with an AI forecast model (Kronos), a Time Machine
(replays a trade thousands of times from the coin's own history) and a Risk Manager that can block any buy.

> Trading loses money more often than it makes it. Nothing here promises a daily profit.
> Run on **TESTNET** (paper money) for weeks before you put real money in.

## How it works

```
Dashboard (Next.js)  ──writes settings / commands──▶  MongoDB  ◀──reads / writes──  Engine (app/bot/engine.ts)
                                                                                      │
                                                     Kronos service (Python) ◀────────┤ forecasts
                                                                                      ▼
                                                                                Binance Spot
```

- The **engine is the only thing that sends orders.** The dashboard only sets flags (`isRunning`, `SELL_NOW`).
- Each coin: `IDLE → BUYING → HOLDING → SELLING → IDLE`. Pending states are saved **before** the order is
  sent (with a `clientOrderId`), so a crash or timeout is checked against Binance instead of buying twice.
- After every buy a real **STOP_LOSS_LIMIT** is placed on Binance (a bit below the bot's own stop), so the
  coin is protected even if the server dies.
- Quantities are **fee-aware** (Binance takes the fee from the coin you buy) and PnL is **after fees**.
- Every bot remembers its own account (**TESTNET or LIVE**) — it can never sell on the wrong one.
- **LIVE trading is OFF** until the server has `ALLOW_LIVE_TRADING=true`. `MAX_TRADE_USDT` caps every trade.
- Before every buy: strategy signal → (optional) Kronos filter → (optional) Time Machine → **Risk Manager**.
- Daily limits: profit target (default 10 USDT) and max loss (default 5 USDT) pause new buys until the next UTC day.

## Run locally

```bash
npm install
cp .env.example .env.local        # fill in MONGO_URI, DASHBOARD_PASSWORD, TESTNET keys
npm run dev                       # dashboard on http://localhost:3000
npm run worker                    # trading engine (or set ENGINE_IN_WEB=true in .env.local)
```

Kronos (optional, for the AI Desk and the `KRONOS_AI` strategy):
```bash
cd kronos-service && uv sync && uv run uvicorn server:app --port 8008
```

## Deploy 24/7 on Render (free)

1. Render → **New → Blueprint** → pick this repo (uses `render.yaml`), or edit your existing web service:
   - Start command `npm start`, build `npm ci && npm run build`, health check path `/api/health`.
   - **Region: Frankfurt** (Binance blocks US servers).
2. Environment variables (Render dashboard → Environment):
   `ENGINE_IN_WEB=true`, `DASHBOARD_PASSWORD`, `MONGO_URI`, `TEST_BINANCE_API_KEY`, `TEST_BINANCE_API_SECRET`,
   later `BINANCE_API_KEY`, `BINANCE_API_SECRET`. Leave `ALLOW_LIVE_TRADING=false` until you decide.
3. **Keep it awake.** A free Render web service sleeps after 15 minutes with no visits. The engine pings its
   own `/api/health` every 10 minutes (Render gives it `RENDER_EXTERNAL_URL`). As a backup, add a free
   monitor at <https://cron-job.org> or <https://uptimerobot.com> calling `https://<your-app>.onrender.com/api/health`
   every 5–10 minutes — that also wakes it if it ever sleeps.
4. Free plan = 750 instance hours a month, enough for ONE service running all month. Render still restarts free
   instances sometimes (deploys, maintenance); the engine recovers by itself (lease + order reconciliation),
   and the Binance safety stop protects open coins meanwhile.
5. If you also deploy on **Vercel**, set `DASHBOARD_PASSWORD` there too. Vercel never runs the engine.

The dashboard shows a red **"Trading engine is OFFLINE"** banner whenever the engine has not reported for 30 s.

## Binance API keys (important)

- Enable **Spot trading** only. **Withdrawals must stay OFF.**
- Never paste keys in chat, never commit them. `.env` and `.env.*` are git-ignored.
- If a key was ever shared or committed, delete it on Binance and make a new one.

## Commands

| command | what |
| --- | --- |
| `npm test` | 27 tests: exits, risk, Time Machine, the full engine against a fake Binance + in-memory MongoDB, and AI-doc consistency |
| `npm run typecheck` | TypeScript |
| `npm run status` | read-only status of the engine and every bot |
| `npm run timemachine -- BTC/USDT --target 1.2 --stop 0.8 --hold 120` | replay odds from the last 30 days (public data) |
| `npm run risk -- --usdt 20 --target 1.2 --stop 0.8` | PASS / BLOCK for a trade idea |
| `cd kronos-service && uv run python backtest.py ...` | walk-forward Kronos backtest with fees vs a no-model baseline |

AI tools: start with `AGENTS.md` → `AI_RULES.md` → `docs/`. The project skill `crypto-trader`
(`.agents/skills/` for Antigravity, `.claude/skills/` for Claude Code) runs the full check pipeline.

## Credits

- [Kronos](https://github.com/shiyu-coder/Kronos) — foundation model for candlesticks (MIT), vendored in `kronos-service/kronos_model/`.
- [day-trader-skill](https://github.com/Jakeschincariol/day-trader-skill) — Time Machine, Risk Manager and Budget sizing ideas (MIT), ported to crypto.
