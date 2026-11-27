# API & database

All routes are Next.js App Router handlers in `app/api/<name>/route.ts`, JSON in/out, `runtime = 'nodejs'`.
All except `/api/health` and `/api/login` need the `rb_session` cookie (see `docs/SECURITY_AND_PERMISSIONS.md`).
There is no API versioning, pagination or OpenAPI spec.

## 1. Conventions

- **Methods:** `GET` reads; `POST` changes state (also for "actions" like start/stop/sell); `DELETE` only for logout
  and `DELETE /api/config` (deletes configs). No PUT/PATCH.
- **Input:** JSON body parsed with `await req.json().catch(() => ({}))`, then `app/lib/validate.ts`.
- **Errors:** `errorResponse(e)` → `{ "error": "<message>" }` with **400** for `ValidationError`, **500** otherwise.
  Auth: 401 / 403 / 503 from middleware; login 429. Dashboard-feed routes (`status`, `wallet`, `signals`, `trades`)
  return **200 with fallback data + `error`** so the UI never breaks — keep that behaviour for feed routes.
- **No orders from routes.** Actions set `BotState` fields; the engine executes.
- **Caching:** in-memory per server instance — status balance 3 s, wallet 4 s, signals 5 s (+ scan lock),
  Time Machine history 30 min (`getHistoryCached`). Feed routes set `dynamic = 'force-dynamic'`, `fetchCache = 'force-no-store'`.
- `preferredRegion = ['fra1','sin1','lhr1']` on Binance-calling routes for Vercel (Binance blocks US).

## 2. Endpoints

| route | method | body / query | response | notes |
|---|---|---|---|---|
| `/api/health` | GET | – | `{ ok: true, at }` | public, no DB; used by Render health check and keep-alive |
| `/api/login` | POST | `{ password }` | `{ ok: true }` + cookie / 401 / 429 / 503 | |
| `/api/login` | DELETE | – | `{ ok: true }` (cookie cleared) | logout |
| `/api/config` | GET | – | BotConfig doc + `liveTradingAllowed`, `feePct` | creates the doc if missing |
| `/api/config` | POST | any of `tradingMode, symbol, strategy, tradeUSDT, dailyTarget (TP %), stopLoss (%), maxTrades, timeframe, dailyTargetUSDT, dailyMaxLossUSDT, maxLossPerTradeUSDT, minRewardRisk, kronosMinProb, maxHoldMinutes, useKronosFilter, useTimeMachine` | same as GET | with `symbol`: upserts that coin's BotState settings (`dailyTarget→targetPct`, `stopLoss→stopLossPct`) |
| `/api/config` | DELETE | – | `{ deleted: true }` | not used by UI |
| `/api/start` | POST | `{ symbol }` | `{ started, symbol, mode, engineOnline, warning? }` | copies config → state, `isRunning=true`; 403 LIVE when not allowed; 409 if position open in other mode |
| `/api/stop` | POST | `{ symbol, closePosition? }` | `{ stopped, positionOpen, sellQueued }` | stops new buys; `closePosition` queues SELL_NOW |
| `/api/sell` | POST | `{ symbol }` | `{ queued, mode, engineOnline, warning? }` / 400 no position | sets `command='SELL_NOW'` |
| `/api/clear-bots` | POST | `{ closePositions? }` | `{ success, deleted, keptWithOpenPositions, message }` | deletes only IDLE/STOPPED bots |
| `/api/clear` | POST | – | `{ cleared: true }` | deletes ALL trades, resets PnL counters |
| `/api/status` | GET | `?mode=TESTNET\|LIVE` | `{ bots[], mode, configMode, liveTradingAllowed, feePct, engine{online,ageSeconds,…}, freeUsdt, usedUsdt, totalBalance }` | bots = running, non-IDLE or updated in last 24 h; internal lock fields stripped |
| `/api/trades` | GET | – | array of Trade docs (last 50) + in LIVE up to 5 real Binance fills for 5 pairs (`isExchangeTrade: true`) | sorted newest first |
| `/api/wallet` | GET | `?mode=` | `{ mode, freeUSDT, totalEstPortfolioUSDT, totalAssetsCount, accountInfo{…, apiKeyMasked}, assets[] }` | |
| `/api/signals` | GET | – | `{ signals: [{symbol, price, score, action, targetTP, stopLoss, reasons[], rsi, adx, bidRatio, vwapDev}], cached?, updatedAt }` | 5 fixed pairs |
| `/api/symbols` | GET | – | `["BTC/USDT", …]` active spot USDT pairs | |
| `/api/kronos` | GET | `?health=1` or `?symbol&target&stop&hold&tf&minProb` | health JSON, or `{ symbol, timeframe, target, stop, minProb, wouldBuy, forecast }` | `maxDuration = 60` |
| `/api/timemachine` | GET | `?symbol&target&stop&hold&tf&usdt&seed` | `{ symbol, timeframe, entryPrice, …, timeMachine, risk }` | balance not checked in preview |

`kronos-service` (Python) contract: `GET /health`, `POST /forecast` — see `kronos-service/README.md`. The Node side
(`app/bot/kronos.ts`) depends on exactly those field names (`prob_target_first`, `prob_up`, `expected_return_pct`, …).

## 3. Models (Mongoose, `app/models/*`)

**BotState** (`botstates`) — one per coin; the engine's state machine. Index: unique `symbol`.
| group | fields |
|---|---|
| identity | `symbol` (unique, e.g. `BTC/USDT`), `mode` (`TESTNET`/`LIVE`, never changes while a position is open) |
| control | `isRunning` (new buys allowed), `command` (`'SELL_NOW'`/null), `status` (`IDLE`/`BUYING`/`HOLDING`/`SELLING`/`STOPPED` legacy) |
| settings | `strategy`, `timeframe`, `tradeUSDT`, `targetPct`, `stopLossPct`, `maxTrades`, `maxHoldMinutes`, `useKronosFilter`, `kronosMinProb`, `useTimeMachine`, `dailyTargetUSDT`, `dailyMaxLossUSDT`, `maxLossPerTradeUSDT`, `minRewardRisk` |
| open position | `entryPrice`, `quantity` (net of fee coin), `entryCost` (USDT incl. fee), `entryTime`, `peakPrice`, `safetyStopOrderId`, `safetyStopPrice` |
| crash recovery | `pendingClientOrderId`, `pendingReason` |
| results | `realizedPnL`, `dailyPnL`, `dailyFees`, `tradeCount` (today), `lastReset` (UTC date), `pausedReason` (`DAILY_TARGET`/`DAILY_LOSS`/`MAX_TRADES`), `pausedDay`, `cooldownUntil`, `consecutiveLosses`, `exitPrice` |
| display/debug | `lastPrice`, `indicatorValue`, `lastError`, `lastErrorAt`, `kronos` (Mixed), `lastRisk` (Mixed), `timeMachine` (Mixed) |
| lease | `lockOwner`, `lockUntil` |
Timestamps: `createdAt`, `updatedAt`.

**BotConfig** (`botconfigs`) — single document (`findOne()`): `tradingMode`, last form values (`symbol`, `tradeUSDT`,
`dailyTarget` = take-profit % (old name kept), `stopLoss` %, `strategy`, …) and defaults for daily limits (10 / 5 USDT).

**Trade** (`trades`) — append-only ledger: `symbol, mode, side (BUY|SELL|START|STOP|ERROR), strategy, price, entryPrice,
quantity, cost, fee (USDT), pnl (SELL only, after both fees), reason, orderId, clientOrderId, balanceBefore,
balanceAfter, note, createdAt, endedAt`. No indexes besides `_id`.

**EngineHeartbeat** (`engineheartbeats`) — `_id: 'engine'`, `owner, host, pid, beatAt, startedAt, symbols[]`. Online = beat < 30 s old.

## 4. Data consistency rules

- One document per symbol; never create a second engine path that writes `status`/position fields.
- Write `status: 'BUYING'|'SELLING'` + `pendingClientOrderId` **and save** before sending an order; on the next tick
  `reconcilePending()` looks the order up by `origClientOrderId`.
- PnL: `proceeds − exitFee − entryCost × (soldQty / quantity)`. Dust that cannot be sold stays in the wallet.
- Use `state.markModified('<mixedField>')` after changing `kronos`, `lastRisk`, `timeMachine`.
- No multi-document transactions are used; the lease (`findOneAndUpdate` with owner/expiry guard) is the concurrency control.
- Old records without `mode` are migrated once at engine start (`migrateLegacyStates`) — keep such fallbacks when adding fields.
- Naming: camelCase fields; `...USDT` suffix for USDT amounts, `...Pct` for percents. Keep it.
