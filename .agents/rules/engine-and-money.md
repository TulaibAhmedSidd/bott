---
trigger: glob
globs: "app/bot/**/*.ts, app/api/start/**, app/api/stop/**, app/api/sell/**, app/api/clear-bots/**, worker/**, instrumentation*.ts"
---

You are editing order/money code. Before changing anything read `docs/ARCHITECTURE.md` §5 and `AI_RULES.md` §D.
- Only `app/bot/engine.ts` sends orders; routes set `isRunning` / `command` only.
- Keep: BUYING/SELLING + clientOrderId saved before the order, `reconcilePending`, the lease, the Binance safety stop,
  fee-aware quantity/PnL (`FEE_PCT`, `orderFees`), per-bot `mode`, and `checkEntry()` before every buy.
- Never touch LIVE accounts; test with `FakeBinance` in `tests/unit/engine.test.ts` and on TESTNET.
- Run `npm run typecheck && npm test` and report the real result.
