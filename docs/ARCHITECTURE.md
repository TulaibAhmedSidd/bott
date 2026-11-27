# Architecture

Derived from the code as of commit `21563dc` (2026-11-12). Update this file when you change structure.

## 1. System overview

```mermaid
flowchart LR
  U[Owner's phone / laptop] -->|HTTPS + rb_session cookie| MW[middleware.ts<br/>password check]
  MW --> UI[app/page.tsx<br/>dashboard tabs]
  MW --> API[app/api/*<br/>route handlers]
  UI -->|fetch every 2.5 s| API
  API -->|read/write| DB[(MongoDB<br/>BotState · BotConfig · Trade · EngineHeartbeat)]
  ENG[app/bot/engine.ts<br/>trading engine] -->|lease, state, trades, heartbeat| DB
  ENG -->|ccxt REST| BIN[Binance Spot<br/>TESTNET or LIVE]
  ENG -->|POST /forecast| KR[kronos-service<br/>Python, FastAPI]
  API -->|read-only market data / balances| BIN
  API -->|AI Desk only| KR
```

Key point: **API routes never place orders.** `/api/start`, `/api/stop`, `/api/sell`, `/api/clear-bots` only change
`BotState` fields; the engine notices within ~5 s and acts.

## 2. Folder structure

```
app/
  page.tsx                 dashboard (client component, all tabs + bot cards + ledger)
  layout.tsx, globals.css  dark shell, Geist font files, PWA meta
  manifest.ts              PWA manifest
  login/page.tsx           password form
  components/              one tab per file (AiDeskTab, CompoundingDayTab, SignalsTab, SafeStrategyTab,
                           FastScalperTab, ConfigForm, WalletAssetsTab)
  api/<route>/route.ts     REST handlers (see docs/API_AND_DATABASE.md)
  bot/                     engine, strategy, risk, timemachine, kronos, exchange
  lib/                     validate, engineStatus, launchBot (client), authToken (edge+node)
  models/                  Mongoose models
  mongodb.js               cached connection (MONGO_URI | MONGODB_URI | NEXT_PUBLIC_MONGO_URI)
middleware.ts              auth for every page and API
instrumentation.ts         Next server start hook → instrumentation-node.ts → startEngine() if ENGINE_IN_WEB=true
worker/                    standalone engine (index.ts) + env loader (env.ts)
scripts/                   CLIs: timemachine, risk-check, status (read-only, never trade)
tests/unit/                node:test suites (strategy/risk, timemachine, engine end-to-end)
kronos-service/            Python model server + backtester (own README)
render.yaml                Render blueprint (one free web service, Frankfurt)
vercel.json                Vercel region (fra1) — dashboard only, engine never runs there
```

## 3. Frontend

- **One page app.** `app/page.tsx` holds `activeTab` state (`'AI' | 'SIGNALS' | 'COMPOUND' | 'SAFE' | 'FAST' |
  'WALLET' | 'CUSTOM' | 'BOTS' | 'TRADES'`, default `'AI'`) and renders one tab component at a time.
- **State management:** React `useState`/`useRef` only. No Redux/Zustand/React Query. [inferred: keep it that way]
- **Data fetching:** `refresh()` polls `/api/status` and `/api/trades` every 2.5 s with an in-flight guard
  (`isRefreshingRef`). Tabs fetch their own data (`SignalsTab` every 6 s, `WalletAssetsTab` on demand).
  Responses whose `mode` doesn't match the current mode are ignored (prevents flicker on switch).
- **Trading mode source of truth:** the server's `BotConfig.tradingMode`, read from `/api/config` on mount.
  `localStorage` is only written for convenience. Never let the UI decide the mode on its own.
- **Starting a bot:** always `launchBot(settings)` → POST `/api/config` then POST `/api/start`; it throws readable errors.
- **Dialogs:** native `confirm()` / `alert()` (no modal component exists).

## 4. Backend / API request lifecycle

```mermaid
sequenceDiagram
  participant B as Browser
  participant M as middleware.ts
  participant R as route.ts
  participant V as app/lib/validate.ts
  participant D as MongoDB
  B->>M: request + rb_session cookie
  M-->>B: 401 JSON (API) / 307 → /login (page) if no valid cookie
  M->>R: allowed (non-GET API also needs same-origin)
  R->>D: connectDB()
  R->>V: cleanSymbol / cleanSettings (throw ValidationError)
  R->>D: read / update BotState, BotConfig, Trade
  R-->>B: JSON  (errors via errorResponse → {error}, 400/500)
```

## 5. Engine

```mermaid
stateDiagram-v2
  [*] --> IDLE
  IDLE --> BUYING: signal + Kronos/TimeMachine gates + Risk PASS<br/>(state saved with clientOrderId FIRST)
  BUYING --> HOLDING: fill confirmed (finalizeBuy)<br/>→ place Binance STOP_LOSS_LIMIT
  BUYING --> IDLE: rejected / never reached Binance
  HOLDING --> SELLING: target / stop / trailing / time exit / SELL_NOW<br/>(cancel safety stop first)
  HOLDING --> IDLE: safety stop filled on Binance (EXCHANGE_STOP)
  SELLING --> IDLE: fill confirmed (finalizeSell → PnL after fees, daily limits)
  SELLING --> HOLDING: sell rejected
```

- **Supervisor** (`startEngine` → `superviseOnce` every 5 s): finds bots with `isRunning` OR an open/pending position
  OR a `command`, starts one loop per symbol, writes `EngineHeartbeat {_id:'engine'}`.
- **Tick** (`engineTick(symbol)`): acquire lease (120 s) → daily reset → reconcile BUYING/SELLING → manage holding or
  maybe enter → save → return next delay (2 s fast strategies, 5 s others, 15 s after errors, `null` = stop loop).
- **Stopped bots still manage open coins** until they close. `isRunning=false` only stops NEW buys.
- **Entry gates, in order:** paused/cooldown → strategy `shouldBuy` (or Kronos for `KRONOS_AI`) → optional Kronos filter
  (`prob_up ≥ 0.5`) → spread < 0.08 % → optional Time Machine (`edge ≥ 0`) → `checkEntry()` → `openPosition()`.
- **Startup:** retries DB connection forever, runs `migrateLegacyStates()` (adds `mode` to old records), starts keep-alive.
- **Keep-alive:** if `RENDER_EXTERNAL_URL` or `KEEP_ALIVE_URL` is set and `KEEP_ALIVE != false`, GET `/api/health` every 10 min.

Where new engine behaviour goes: entry signals → `strategy.ts` (`shouldBuy`), exits → `shouldSell`, new gates →
`maybeEnter()` before `checkEntry`, new limits → `risk.ts` `checkEntry`. Always add a test with `FakeBinance`.

## 6. Database

Four collections (details and fields in `docs/API_AND_DATABASE.md`):
- `botstates` — one document per symbol (unique `symbol`), the live state machine + per-bot settings.
- `botconfigs` — a single document: dashboard mode + last form values.
- `trades` — append-only ledger (BUY / SELL / START / STOP), PnL after fees on SELL.
- `engineheartbeats` — one document `_id: 'engine'`.

## 7. Authentication & authorization

Single owner, single password. No users/roles collection. Flow: `/login` → POST `/api/login` compares SHA-256 of
`botrate-v1:<password>:<AUTH_SECRET>` → sets httpOnly `rb_session` cookie (SameSite=Strict, 30 days) → `middleware.ts`
recomputes the token on every request. Details: `docs/SECURITY_AND_PERMISSIONS.md`.

## 8. Integrations

| service | how | notes |
|---|---|---|
| Binance Spot | `ccxt.binance`, `fetchMarkets: ['spot']`, testnet via `setSandboxMode(true)` | US IPs are blocked → host in Frankfurt (Render) / fra1 (Vercel) |
| Kronos | `kronos-service` FastAPI, `KRONOS_URL`, optional `X-Kronos-Key` | mini ≈ 5 s, small ≈ 30 s per forecast on a laptop CPU; free HF Space is slower |
| Binance public data | `data-api.binance.vision` (backtester), public ccxt (Time Machine CLI) | no keys |

## 9. Deployment

```mermaid
flowchart TB
  GH[GitHub TulaibAhmedSidd/bott<br/>branch main] -->|auto deploy| R[Render free web service<br/>Frankfurt · npm start<br/>ENGINE_IN_WEB=true]
  GH -->|auto deploy| V[Vercel<br/>dashboard only, behind Vercel login]
  R --- A[(MongoDB Atlas)]
  V --- A
  R -->|KRONOS_URL| HF[Hugging Face Space<br/>kronos-service Docker — not deployed yet]
  CJ[cron-job.org ping<br/>/api/health] -.-> R
```

- Render URL: `https://binance-bot-j7tw.onrender.com` (health: `/api/health`).
- Vercel never runs the engine (`instrumentation-node.ts` refuses when `VERCEL` is set).
- Both deploy from `main`; work on a branch and merge only when the owner says.
