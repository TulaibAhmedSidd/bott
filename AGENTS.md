# AGENTS.md — entry point for every AI coding agent

Read automatically by OpenAI Codex, Google Antigravity, Cursor and other AGENTS.md-aware tools.
Claude Code loads it through `CLAUDE.md`.

**This is a real-money trading bot (Binance Spot). Mistakes cost money.**

## Read first
1. **`AI_RULES.md`** — the rulebook (project identity, principles, coding standards, non-negotiables, definition of done).
2. Then the doc for your task:
   `docs/ARCHITECTURE.md` · `docs/UI_UX_GUIDELINES.md` · `docs/SECURITY_AND_PERMISSIONS.md` ·
   `docs/API_AND_DATABASE.md` · `docs/AI_WORKFLOW.md` · `docs/FEATURE_CHECKLIST.md` · `docs/PROJECT_DECISIONS.md`.
3. Follow `docs/AI_WORKFLOW.md`: Understand → Plan → Implement → Verify → Report.

These project rules override your generic coding preferences. The owner's own words in chat override everything.

## What it is (short)
- Next.js 14 dashboard + API (`app/`), MongoDB (Mongoose), `ccxt` for Binance, Tailwind, TypeScript.
- **One engine** (`app/bot/engine.ts`) is the only code that places orders. It runs inside the web server on
  Render (`ENGINE_IN_WEB=true`, via `instrumentation.ts`) or standalone (`npm run worker`). A Mongo lease per
  symbol guarantees one engine per coin. API routes never send orders: they set flags/commands the engine reads.
- `kronos-service/` — Python server for the Kronos forecasting model + walk-forward backtester.
- Skill `crypto-trader` (status → Kronos → Time Machine → Risk → owner decides):
  `.agents/skills/crypto-trader/SKILL.md` (same file also in `.claude/skills/`).

## Hard rules (full list: AI_RULES.md §D)
1. Never place orders, start LIVE bots, set `ALLOW_LIVE_TRADING=true`, or raise `MAX_TRADE_USDT` / risk limits
   unless the owner explicitly asks in chat for that exact change.
2. Never read out, log, commit or paste secrets. `.env` and `.env.*` are git-ignored; keep it that way.
   Use `.env.example` for names.
3. Every order path must stay crash-safe: write `BUYING`/`SELLING` + `clientOrderId` to the DB **before**
   sending an order; reconcile on the next tick.
4. Every exit/target must be fee-aware (`FEE_PCT_PER_SIDE`, default 0.1%).
5. Run `npm run typecheck` and `npm test` (24+ tests incl. an end-to-end engine test with a fake Binance)
   before saying a change works. Engine changes need a test in `tests/unit/engine.test.ts`.
6. No claims of win rates or profits that a backtest did not produce.
7. Don't push to `main` (auto-deploys Render + Vercel) or commit unless asked; commit as
   `TulaibAhmedSidd <ahsidtullu@gmail.com>`.
8. Reply to the owner in simple English (he speaks Urdu; never write Hindi/Devanagari).

## Commands
```bash
npm run dev            # dashboard (set ENGINE_IN_WEB=true in .env.local to also run the engine)
npm run worker         # standalone engine + /health on $PORT
npm test               # unit + engine tests (in-memory MongoDB)
npm run typecheck
npm run build
npm run status         # read-only bot/engine status (needs MONGO_URI)
npm run timemachine -- BTC/USDT --target 1.2 --stop 0.8 --hold 120
npm run risk -- --usdt 20 --target 1.2 --stop 0.8
```
