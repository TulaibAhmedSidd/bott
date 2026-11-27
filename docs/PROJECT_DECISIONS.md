# Project decisions, conventions and technical debt

Do not silently change anything in section 1. If a task needs to, say so and ask.

## 1. Confirmed decisions (made by the owner or recorded during the 2026-11-12 rebuild)

| # | decision | why | where |
|---|---|---|---|
| D1 | The engine is the only code that sends orders; routes only set flags/commands | old manual sell traded on the wrong account | `app/bot/engine.ts`, `app/api/sell` |
| D2 | Each bot stores its own `mode`; LIVE needs `ALLOW_LIVE_TRADING=true` on the server | old worker defaulted to LIVE | `BotState.mode`, `risk.ts` |
| D3 | BUYING/SELLING + `clientOrderId` saved before every order; reconcile on next tick | crash/timeout caused double buys or lost positions | `openPosition`, `reconcilePending` |
| D4 | Sell quantity = bought − fee coin, capped by free balance; PnL after both fees | fee taken from the coin made every sell (and stop-loss) fail | `finalizeBuy/Sell`, `orderFees` |
| D5 | A real STOP_LOSS_LIMIT on Binance after every buy, `SAFETY_STOP_EXTRA_PCT` below the bot's stop | no protection if the server dies | `placeSafetyStop` |
| D6 | Mongo lease per symbol (120 s) | dashboard server + worker double-traded | `acquireLease` |
| D7 | Daily target / daily max loss pause new buys until the next UTC day (defaults 10 / 5 USDT) | owner's "$10 a day" goal; there was no loss limit | `applyDailyLimits`, `checkEntry` |
| D8 | "Stop" = no new buys; open coins keep being managed; delete never removes holding bots | stop/delete used to orphan coins | `/api/stop`, `/api/clear-bots` |
| D9 | One free Render web service runs dashboard + engine (`ENGINE_IN_WEB=true`) with self keep-alive; Vercel is dashboard-only | owner deploys on Render and wants 24/7; serverless can't loop | `instrumentation*.ts`, `render.yaml` |
| D10 | Single dashboard password, no user accounts | one owner | `middleware.ts` |
| D11 | Secrets only in `.env.local` / host dashboards; `.env*` git-ignored | real keys were placed in the tracked `.env` | `.gitignore` |
| D12 | Free tier first: Render free, Atlas free, Hugging Face free CPU for Kronos | owner's budget | — |
| D13 | Kronos runs as a separate Python service (`kronos-service/`), called over HTTP | model is PyTorch; bot is Node | `app/bot/kronos.ts` |
| D14 | Day-trader-skill ideas (Time Machine, Risk Manager, sizing) were ported to crypto, not copied (that skill targets US stocks) | — | `timemachine.ts`, `risk.ts` |
| D15 | No unverified win-rate/profit claims in UI or docs | misleading to someone risking money | `SafeStrategyTab.tsx` |
| D16 | Git: commit as `TulaibAhmedSidd <ahsidtullu@gmail.com>`; `main` deploys; merge only on the owner's word | owner's account / auto-deploy | repo-local git config |
| D17 | Fast scalper presets raised to ≥ 0.6 % targets; targets below 0.3 % rejected | 0.2 % round-trip fee made old presets lose | `FastScalperTab.tsx`, `validate.ts` |
| D18 | Strategies use closed candles only | forming candle made signals repaint | `closedCandles` |
| D19 | Rules live in `AI_RULES.md` + `AGENTS.md`, not in tool-only files | owner switches between Claude Code and Antigravity | this docs set |

## 2. Inferred conventions (seen in code, never stated — follow unless told otherwise)
- Inline Tailwind, no component library, emoji icons, always-dark zinc theme (`docs/UI_UX_GUIDELINES.md`).
- React state only; polling instead of websockets; native `confirm()`/`alert()` for dialogs.
- Bracket-prefixed console logs (`[ENGINE SYMBOL]`); JSDoc header on routes/modules.
- camelCase fields with `USDT`/`Pct` suffixes; `BotConfig.dailyTarget` actually means take-profit % (legacy name).

## 3. Known technical debt and limitations
- **Kronos not yet useful in production:** the `KRONOS_AI` defaults (15 m candles, +1.2 % / −0.8 %, 2 h) tested as useless
  (2 trades in 30 days). Hourly + 24 h + 2 % / 1.5 % beat the no-model baseline in two separate 60-day periods
  (+4.08 % and +6.39 % vs −12.1 % and −18.2 %, ~12 trades each) but its probabilities are overconfident (0.8 predicted →
  14–33 % real). Defaults not switched yet; no Kronos service deployed (`KRONOS_URL` unset on Render). Backtest JSON/logs
  are in `kronos-service/results/` (git-ignored, local only).
- `kronos-service/Dockerfile` was written but never built (Docker wasn't running).
- `tests/dashboard.spec.ts` is a stale Playwright spec: `@playwright/test` is not in `package.json`, it expects no login
  and the old default tab. `npm test` does not run it.
- `npm run lint` exists but no ESLint config; `tsconfig` has `strict: false`.
- `/api/signals`: EMA-50 is computed on 40 candles (always empty → falls back to last close), uses the forming candle,
  and shows fixed TP/SL (+0.8 % / −0.6 %). Treat its scores as rough.
- `/api/trades` ignores the `?mode` query the UI sends; ledger mixes accounts (each trade has `mode`).
- Unsold dust remains after each sell (amount below step size).
- `AUTO_COMPOUND_10PCT` risks 20 % to make 10 % (needs > 67 % wins); kept because the owner chose it; risk warns.
- `CompoundingDayTab` defaults the trade size to the whole free balance (`Math.floor(availableUsdt)`); `MAX_TRADE_USDT` caps it.
- Login rate limit and all caches are in-memory per instance (reset on restart).
- `Trade` has no index on `createdAt`; fine at current size.
- Geist fonts are loaded but not mapped in Tailwind; `globals.css` light-theme variables unused; `border-zinc-850` in
  `WalletAssetsTab.tsx` is not a real Tailwind class.
- Old docs `info.md`, `UPDATE_SUMMARY.md`, `newstrtegy.md` describe the pre-rebuild bot and include claims that were
  never true; `AUDIT-2026-11-12.md` is the accurate history.
- Render free instances restart sometimes; the engine recovers, and the exchange stop protects open coins meanwhile.

## 4. Possible future improvements (not approved — ask before doing)
- Switch `KRONOS_AI` defaults to the tested hourly setup; deploy `kronos-service` (mini) to a free HF Space; run on TESTNET for weeks.
- Out-of-sample backtests for ETH/SOL; a Node backtester for the non-Kronos strategies with fees.
- Replace `alert`/`confirm` with a small shared dialog; extract shared UI pieces (Stat, Badge, Card).
- Fix the debt items above (signals EMA, trades mode filter, Playwright setup, ESLint).
- Sweep dust into the next sell when the wallet holds only bot-owned coins.
