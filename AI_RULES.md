# AI_RULES.md — the rulebook for every AI coding agent

This is the single source of truth for how to work on **botRate**. Tool entry files (`AGENTS.md`, `CLAUDE.md`,
`GEMINI.md`) only point here. If anything in another file contradicts this one, this file wins — except the
user's own words in chat, which always win.

Legend used in all docs: **[confirmed]** = written down by the user/earlier sessions or enforced in code/tests.
**[inferred]** = a pattern seen in the code but never stated as a rule; follow it unless told otherwise.

---

## A. Project identity

**What it is.** A Binance **Spot** trading bot with a mobile-friendly web dashboard ("AlgoTrader Pro"). The owner's
goal is roughly $10 profit per day; nothing in this repo guarantees that, and docs/UI must never promise it.
It trades **real money** when switched to LIVE. Treat every change to order logic as dangerous.

**Main technologies** (versions from `package.json` / lockfile):
- Next.js **14.2.35** App Router, React 18, TypeScript 5 (`strict: false`), Tailwind CSS 3.4
- MongoDB via Mongoose 9 (`app/mongodb.js`)
- `ccxt` 4.5 for Binance; `technicalindicators` for RSI/BB/EMA/ADX/MACD
- `tsx` runs TypeScript scripts/worker/tests; Node's built-in test runner (`node:test`) + `mongodb-memory-server`
- `kronos-service/`: Python 3.11 (uv) + PyTorch CPU + FastAPI, serving the Kronos forecasting model (MIT)

**High-level architecture** — see `docs/ARCHITECTURE.md` for diagrams.
```
Dashboard (app/page.tsx + app/components/*) → API routes (app/api/*) → MongoDB
                                                                       ↑↓
                                  Engine (app/bot/engine.ts) ── ccxt ──→ Binance Spot
                                            └── HTTP ──→ kronos-service (Python)
```
- The **engine is the only code that places orders** [confirmed]. API routes write flags/commands
  (`isRunning`, `command: 'SELL_NOW'`) that the engine executes.
- The engine runs inside the Render web server (`ENGINE_IN_WEB=true` → `instrumentation.ts`) or standalone
  (`npm run worker` → `worker/index.ts`). A Mongo lease per symbol ensures one engine per coin.

**Important modules**
| path | responsibility |
|---|---|
| `app/bot/engine.ts` | state machine IDLE→BUYING→HOLDING→SELLING→IDLE, lease, crash recovery, exchange safety stop, fee-aware PnL, daily limits, keep-alive |
| `app/bot/strategy.ts` | entry signals (`shouldBuy`), fee-aware exits (`shouldSell`), per-strategy timeframe/loop speed |
| `app/bot/risk.ts` | Risk Manager `checkEntry()` → PASS/BLOCK + position sizing; `ALLOW_LIVE_TRADING`, `MAX_TRADE_USDT` |
| `app/bot/timemachine.ts` | seeded Monte-Carlo replay of a trade from the coin's own history |
| `app/bot/kronos.ts` | HTTP client for `kronos-service`; `kronosSaysBuy()` entry rule |
| `app/bot/exchange.ts` | ccxt client per mode, env reading, precision, fees, closed candles, test override |
| `app/lib/validate.ts` | the ONLY place request input is validated (`cleanSymbol`, `cleanMode`, `cleanSettings`) |
| `middleware.ts` + `app/lib/authToken.ts` + `app/api/login` | dashboard password login |
| `app/models/*` | Mongoose models: `BotState`, `BotConfig`, `Trade`, `EngineHeartbeat` |
| `kronos-service/` | Python model server + walk-forward backtester |
| `.claude/skills/crypto-trader`, `.agents/skills/crypto-trader` | the trading-check skill (same file, two locations) |

---

## B. Core development principles

1. **Follow the existing architecture.** Orders only from the engine; validation only in `app/lib/validate.ts`;
   exchange access only via `getExchange(mode)`; fees only via `FEE_PCT` / `orderFees()`. [confirmed]
2. **Reuse before you write.** Check `app/lib/*`, `app/bot/*` and existing components first. Examples:
   start a bot from UI with `launchBot()` (`app/lib/launchBot.ts`); show engine status with `getEngineStatus()`.
3. **No new dependencies** unless the user agrees. The stack is deliberately small and runs on free tiers
   (Render free, MongoDB Atlas free, Hugging Face free CPU). [confirmed: "free tier first"]
4. **No drive-by refactors.** Change only what the task needs. Keep existing names and file layout.
5. **Backward compatible data.** Old Mongo documents must keep working (see `migrateLegacyStates()` and the
   fallbacks like `obj.mode || configMode` in `app/api/status/route.ts`). Never rename a stored field without a migration.
6. **Money logic is fee-aware and crash-safe.** Every exit threshold accounts for 2 × `FEE_PCT`; every order is
   preceded by a saved `BUYING`/`SELLING` state + `clientOrderId`. [confirmed, tested]
7. **Honest numbers.** Never show or write win rates, profits or "AI" claims that a backtest did not produce
   (unverified win-rate badges were removed for this reason). [confirmed]
8. **Simple English in UI copy and reports.** The owner reads English as a second language. [confirmed]

---

## C. Coding standards (as the code actually does it)

**Files & folders** [inferred unless noted]
- Route handlers: `app/api/<name>/route.ts`, kebab-case folder names (`clear-bots`). Each exports `runtime = 'nodejs'`;
  read-only/dynamic ones also `dynamic = 'force-dynamic'`.
- Bot logic: `app/bot/<area>.ts` (camelCase/lowercase file names). Shared server/client helpers: `app/lib/<name>.ts`.
- React components: `app/components/<PascalCase>.tsx`, one default-exported component per file, `"use client"`.
- Models: `app/models/<PascalCase>.ts`, export `default (mongoose.models.X || mongoose.model('X', schema))`.
- CLI scripts: `scripts/<name>.ts` run via `npm run <name>`; they `import '../worker/env'` first.
- Tests: `tests/unit/*.test.ts` (node:test + tsx). `tests/dashboard.spec.ts` is an old Playwright spec (see decisions).

**Imports** — use the `@/` alias inside `app/` (`import { checkEntry } from '@/app/bot/risk'`); scripts/worker/tests use
relative paths (`../app/bot/engine`). Dynamic `await import('ccxt')` inside `getExchange` keeps it out of client bundles.

**Types** — interfaces next to their owner (`IBotState` in `app/models/BotState.ts`, `RiskInput`/`RiskVerdict` in
`app/bot/risk.ts`). `strict` is off; `any` is used for ccxt objects. Don't flip `strict` on as a side task.

**API handlers** — pattern used by every new route:
```ts
export async function POST(req: Request) {
  try {
    await connectDB()
    const body = await req.json().catch(() => ({}))
    const symbol = cleanSymbol(body.symbol)          // validation helpers throw ValidationError
    ...
    return NextResponse.json({ ... })
  } catch (e) {
    return errorResponse(e)                          // 400 for ValidationError, 500 otherwise
  }
}
```

**Validation** — add new user-editable settings to `cleanSettings()` with min/max; never trust `body.*` directly.

**Error handling** — engine errors go through `setError(state, e)` (stored as `lastError`/`lastErrorAt`, shown on the
bot card); network-type errors after an order are re-thrown so the pending state is reconciled, not reverted
(`isUncertain()`). UI shows errors with `alert(message)` from the API's `{ error }` field.

**Logging** — `console.log/warn/error` with a bracket prefix: `[ENGINE BTC/USDT] ...`, `[API]`, `[WORKER]`. Never log
keys, secrets, full env, or Mongo URIs.

**Comments** — a short JSDoc block on top of each module/route explaining *why* (see `app/api/sell/route.ts`). No
commented-out code (the old engine's 280 commented lines were deleted on purpose).

**Database queries** — Mongoose; single global config via `BotConfig.findOne()`; per-coin state via
`BotState.findOne({ symbol })`; atomic lease via `findOneAndUpdate` with a guard. Use `markModified()` for `Mixed`
fields (`kronos`, `lastRisk`, `timeMachine`).

---

## D. Non-negotiable rules

Never do these unless the user asks in chat for that exact thing:
1. Place, cancel or simulate real orders on a LIVE account; start a LIVE bot; set `ALLOW_LIVE_TRADING=true`;
   raise `MAX_TRADE_USDT`, daily limits or risk defaults.
2. Read out, print, log, commit or paste any secret (`.env`, `.env.local`, API keys, Mongo URI, passwords). `.env*` is
   git-ignored (except `.env.example`) — keep it that way. Refer to variables by name only.
3. Send orders from anywhere except `app/bot/engine.ts`, or bypass `checkEntry()` before a buy.
4. Remove the BUYING/SELLING pre-save, the lease, the exchange safety stop, or fee handling.
5. Weaken auth: remove `middleware.ts` checks, make an API public (only `/login`, `/api/login`, `/api/health`, manifest
   and icons are public), or allow running in production without `DASHBOARD_PASSWORD`.
6. Destructive DB actions on the user's database (deleting collections/records, mass updates) — use the in-memory
   MongoDB from the tests instead.
7. Push to `main` (it auto-deploys to Render and Vercel) or force-push. Commit as `TulaibAhmedSidd <ahsidtullu@gmail.com>`
   (repo-local git config) only when the user asks you to commit/push. [confirmed]
8. Add claims of profits/win rates without a backtest; tune strategy parameters on the same data you report.

Ask first (explain the risk in one line): schema changes to stored fields, API contract changes used by the UI,
new dependencies, deployment config (`render.yaml`, `vercel.json`, `next.config.mjs`, `instrumentation*.ts`),
changing strategy defaults or presets, deleting features, anything touching `kronos-service` model code.

Full permission table: `docs/SECURITY_AND_PERMISSIONS.md`.

---

## E. Definition of done

A task is done only when **all** apply (report anything you could not do):
- [ ] The change is implemented and limited to the task.
- [ ] `npm run typecheck` passes.
- [ ] `npm test` passes (24+ tests). Engine changes add/extend a test in `tests/unit/engine.test.ts` using `FakeBinance`.
- [ ] `npm run build` passes when UI, routes, config or `instrumentation*` changed.
- [ ] Money paths re-checked: fees, crash recovery, mode (TESTNET/LIVE) isolation, risk gate.
- [ ] UI follows `docs/UI_UX_GUIDELINES.md`; works at phone width.
- [ ] No secrets in the diff (scan before any commit).
- [ ] Report: what changed, files, decisions, what was run and its real result, open issues, what needs approval.
      Never say a test/build passed unless you ran it and saw it pass. (`npm run lint` is defined but ESLint is not
      configured in this repo — say so instead of claiming lint passed.)

---

## Where to read next

| need | file |
|---|---|
| how pieces fit, where new code goes | `docs/ARCHITECTURE.md` |
| look & feel, component recipes | `docs/UI_UX_GUIDELINES.md` |
| what you may do alone vs ask | `docs/SECURITY_AND_PERMISSIONS.md` |
| endpoints, models, response shapes | `docs/API_AND_DATABASE.md` |
| step-by-step working method | `docs/AI_WORKFLOW.md` |
| pre-flight questions for a feature | `docs/FEATURE_CHECKLIST.md` |
| decisions, debt, don't-break list | `docs/PROJECT_DECISIONS.md` |
| original audit + fix status | `AUDIT-2026-11-12.md` |
| trading checks (status → Kronos → Time Machine → risk) | `.agents/skills/crypto-trader/SKILL.md` |
