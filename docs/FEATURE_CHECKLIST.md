# Feature checklist

Answer each line before you write code. A "yes" usually points to the doc or file to read.

**Reuse**
- [ ] Does something similar exist? (tabs in `app/components/`, helpers in `app/lib/`, bot logic in `app/bot/`)
- [ ] Can an existing helper do it? (`launchBot`, `getEngineStatus`, `cleanSettings`, `checkEntry`, `runTimeMachine`, `kronosForecast`)

**Money & engine**
- [ ] Does it change when/what the bot buys or sells? → only in `strategy.ts` / `engine.ts` / `risk.ts`, with an engine test.
- [ ] Are fees (2 × `FEE_PCT`) included in every threshold and number shown?
- [ ] Does it keep TESTNET and LIVE separate (uses the bot's `mode`, not the UI's)?
- [ ] Can a crash mid-way leave a double buy or a lost position? (pre-save + reconcile)
- [ ] Does every new buy path still go through `checkEntry()`?

**API & data**
- [ ] New endpoint? → `app/api/<name>/route.ts`, `errorResponse`, validation, add to `docs/API_AND_DATABASE.md`.
- [ ] Changes an existing request/response the UI uses? → ask first.
- [ ] New stored field? → model + default/fallback for old docs + `cleanSettings` + `/api/start` copy. Schema change → ask first.
- [ ] New env var? → `.env.example` (name only), `render.yaml` if needed, docs. Never commit values.

**Security**
- [ ] Is the route covered by `middleware.ts` (it is, unless added to `PUBLIC`)? Should it really be public?
- [ ] Any secret reachable from client code or logs?
- [ ] New dependency? → ask first; free-tier hosting must still work (Render free 512 MB).

**UI**
- [ ] Uses the recipes in `docs/UI_UX_GUIDELINES.md` (colours, cards, buttons, labels, emoji icons)?
- [ ] Loading, empty and error states, disabled buttons while busy?
- [ ] Works at 375 px width; inputs `text-base sm:text-sm`?
- [ ] Shows the account (TESTNET/LIVE) wherever it can trade? Real-money steps confirmed with `⚠️ … REAL MONEY`?
- [ ] No unproven claims (win rates, "guaranteed", "$10/day")?

**Done**
- [ ] `npm run typecheck`, `npm test`, `npm run build` (when relevant) actually run and passed.
- [ ] Docs updated if structure, endpoints, models or rules changed.
- [ ] Report written per `docs/AI_WORKFLOW.md` Phase 5.
