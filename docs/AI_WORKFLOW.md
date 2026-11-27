# AI workflow

Every agent (Claude Code, Antigravity, Codex, Cursor, …) follows these five phases. They describe how work on this
repo has actually been done: audit first, fix with tests, verify on TESTNET, report honestly.

## Phase 1 — Understand
1. Read `AI_RULES.md`, then the docs it points to for your area.
2. Open the files you will touch **and** their callers (e.g. a change to `shouldSell` → read `engine.ts`
   `manageHolding()` and `tests/unit/strategy-risk.test.ts`).
3. Check git state first: `git status`, `git log -5`, `git fetch` — the owner sometimes edits the repo or `.env` himself.
4. For anything about money flow, trace it end to end: UI → `launchBot` → `/api/config` + `/api/start` → `BotState` →
   `engineTick` → Binance → `finalizeBuy/Sell` → `Trade`.
5. Before claiming a behaviour, find it in code. Don't rely on old summaries (`UPDATE_SUMMARY.md`, `info.md`,
   `newstrtegy.md` describe the OLD bot and contain claims that were never true).

## Phase 2 — Plan
- Break the task into steps; list files to change; note risks (money, auth, data migration, deploy).
- Look for something to reuse (`app/lib/*`, `app/bot/*`, component recipes in `docs/UI_UX_GUIDELINES.md`).
- If the request is ambiguous **and** a wrong guess could cost money or data, ask one short question. Otherwise pick
  the safe default and say which one you picked.
- For large tasks show the plan first. Write test settings down **before** running a backtest (see
  `kronos-service/results/PLAN-hourly-2026-11-12.md` — results folder is git-ignored) and never tune on the same data you report.

## Phase 3 — Implement
- Small, focused changes in the existing structure. No unrelated edits, no renames, no new deps without approval.
- Engine/order code: keep pre-save of BUYING/SELLING, lease, fees, mode isolation, risk gate (`AI_RULES.md` §D).
- New setting → `cleanSettings()` + model field + `/api/start` copy + UI (+ default in `BotConfig`).
- New UI → follow `docs/UI_UX_GUIDELINES.md`; start bots only through `launchBot()`.
- Files are mixed CRLF/LF on Windows; when patching with scripts, normalise line endings first.

## Phase 4 — Verify
Run what applies and read the output:
```bash
npm run typecheck
npm test                    # node:test + in-memory MongoDB; must stay green
npm run build               # when routes/UI/config/instrumentation changed
```
- Engine changes: add a case to `tests/unit/engine.test.ts` (the `FakeBinance` takes fees from the bought coin,
  truncates to step size, locks coins for stop orders — extend it rather than mocking around it).
- Behaviour you can see in a browser: run `npm run dev`, check the page at phone width, check the console.
- Live smoke test pattern (used before): start an in-memory MongoDB, run `next start` with `ENGINE_IN_WEB=true`,
  `DASHBOARD_PASSWORD=<throwaway>`, then curl `/api/health` (200), `/api/status` (401 without cookie), login, start a
  **TESTNET** bot and watch `[ENGINE …]` logs. Stop the bot and close any test position afterwards.
- Never test on a LIVE account. Never point tests at the owner's database.
- `npm run lint` is not set up (no ESLint config) — don't claim lint passed.

## Phase 5 — Report
End every task with:
1. What was implemented (plain English, short).
2. Files created/changed.
3. Key decisions and why.
4. What you ran and the real result (paste numbers; say what you could not run).
5. Open issues / limitations.
6. Anything that needs the owner's approval (merge to main, LIVE switch, env changes on Render/Vercel).

Reply in simple English. The owner speaks Urdu; his voice typing may show Hindi script — it is Urdu. Never answer in
Hindi/Devanagari; Roman Urdu phrases are fine.

## Git
- Work on a branch; `main` auto-deploys to Render (bot) and Vercel (dashboard).
- Commit/push only when asked, as `TulaibAhmedSidd <ahsidtullu@gmail.com>` (set in repo-local `git config`).
- Scan staged files for secrets before committing. No force-push.

## Tool notes
| tool | reads automatically | notes |
|---|---|---|
| Claude Code | `CLAUDE.md` (imports `AGENTS.md` + `AI_RULES.md`), `.claude/skills/*` | |
| Google Antigravity | `AGENTS.md`, `GEMINI.md`, `.agents/rules/*.md` (need `trigger:` front-matter), `.agents/skills/*` | only workspace root and parents, not subfolders; 24 KB per rule file |
| OpenAI Codex | `AGENTS.md` (root → cwd, nearest wins) | 32 KiB total default |
| Cursor | `AGENTS.md` (root + nested), `.cursor/rules/*.mdc` | no `.mdc` rules here on purpose — AGENTS.md is enough |
| Gemini CLI | `GEMINI.md` | |

The skill `crypto-trader` exists twice with identical content: `.agents/skills/crypto-trader/SKILL.md` (canonical,
Antigravity) and `.claude/skills/crypto-trader/SKILL.md` (Claude Code). Edit both; `npm test` fails if they differ.
