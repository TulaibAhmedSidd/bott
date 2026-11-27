# UI / UX guidelines

Everything here is taken from the existing screens (`app/page.tsx`, `app/components/*.tsx`, `app/login/page.tsx`).
There is **no component library and no design-token file**: styles are Tailwind utility classes written inline.
Reproduce the classes below exactly; do not invent new colours, fonts, shadows or animations.

## 1. What makes it recognisable

A **dark trading terminal** for one owner on a phone:
- Near-black zinc background (`bg-zinc-950`), slightly lighter translucent cards (`bg-zinc-900/60…/90`) with thin
  `border-zinc-800` borders and `rounded-xl` corners.
- **Orange → amber gradient** for the main action on every screen (`bg-gradient-to-r from-orange-500 to-amber-500 text-black font-bold/black`).
- Money is colour-coded everywhere: **emerald = profit / LIVE / pass**, **rose = loss / stop / danger**,
  **amber = TESTNET / warning / selected preset**, **sky/indigo = AI Desk (Kronos, Time Machine)**, **blue = wallet**.
- Tiny **UPPERCASE bold zinc-500 labels** (`text-[10px]`) above **bold `font-mono` numbers**.
- **Emoji as icons** (🔮 ⏳ 🛡 🚀 ⚡ 🔥 💼 🎯 🛑 ⚠️ 📈) — there is no icon library. Keep using emoji.
- Dense, information-rich cards; explanations in short plain-English sentences under the numbers.

## 2. Visual language

**Colour** (Tailwind palette, by usage count in the code)
| role | classes |
|---|---|
| page background | `bg-zinc-950` (set in `layout.tsx` on `<html>` and `<body>`; theme colour `#09090b`) |
| card / panel | `bg-zinc-900/60`, `bg-zinc-900/80`, `bg-zinc-900/90`; inner wells `bg-black/40`, `bg-black/60` |
| borders | `border-zinc-800` (default), `border-zinc-700` (inputs, emphasised), `border-zinc-800/60` (dividers) |
| text | `text-white` (values, headings), `text-zinc-300/400` (body), `text-zinc-500` (labels, hints) |
| primary action | `from-orange-500 to-amber-500` (hover `from-orange-600 to-amber-600`), text `text-black` |
| accent text | `text-orange-400` (section titles, strategy name), `text-amber-400` |
| profit / ok | `text-emerald-400`, boxes `bg-emerald-950/30 border-emerald-800` |
| loss / danger | `text-rose-400`, boxes `bg-rose-950/30…/50 border-rose-800`, buttons `bg-rose-500/10 border-rose-500/30` |
| warning / TESTNET | `text-amber-300/400`, boxes `bg-amber-950/30…/40 border-amber-800/900`, badge `bg-amber-500/20 border-amber-500/40` |
| AI Desk | `bg-indigo-600` (Ask Kronos), `bg-sky-700` (Time Machine), panels `border-indigo-900/60`, `border-sky-900/60` |
| info notes | `bg-sky-950/40 border-sky-800/50 text-sky-200` (paused-for-today notes) |

`globals.css` defines light/dark CSS variables, but the app is **always dark** (`className="dark bg-zinc-950"`).
Do not add a light theme unless asked.

**Typography**
- Font files Geist Sans/Mono are loaded as CSS variables, but Tailwind's `fontFamily` is not mapped to them, so text
  renders in the default sans stack; `font-mono` is used for all numbers, prices, symbols and tables. [inferred]
- Sizes: labels `text-[10px]`/`text-[11px]` (`uppercase tracking-wider font-bold`), body `text-xs`/`text-sm`,
  card titles `text-lg font-bold`, coin names `text-xl`–`text-2xl font-black`, page title `text-xl sm:text-2xl font-black`.
- Weights: `font-bold` everywhere, `font-black` for coin names and the main CTA, `font-semibold` for form labels.

**Shape, depth, spacing**
- Radius: `rounded-xl` for cards, panels, primary buttons; `rounded-lg` for inputs, small buttons, inner boxes;
  `rounded-full` for badges and status dots.
- Shadow: mostly none; selected/primary items use `shadow-lg`/`shadow-xl` with tinted shadows
  (`shadow-orange-950/40`, `shadow-amber-950/30`, `shadow-black/60`). Rings: `ring-1 ring-zinc-800` or `ring-amber-500/50`.
- Spacing: cards `p-4 sm:p-5` (forms `p-5 sm:p-6`), sections `space-y-6`, grids `gap-3`/`gap-4` (`sm:gap-6` for bot cards),
  inner rows `gap-1.5`/`gap-2`.
- Layout width: `max-w-7xl mx-auto px-4` for header, metrics and main; forms `max-w-2xl mx-auto`; login `max-w-sm`.

**Responsive** (mobile-first; the owner uses a phone and installs it as a PWA)
- Base = phone. Grids grow: `grid-cols-1 md:grid-cols-2 xl:grid-cols-3` (bot cards), `grid-cols-2 md:grid-cols-4`
  (metrics), `grid-cols-2 sm:grid-cols-4` (stat tiles).
- Header stacks: `flex flex-col sm:flex-row`. Hide secondary items on phones with `hidden sm:flex`.
- Inputs added in the new forms use `text-base sm:text-sm` so iOS does not zoom on focus — use this for every new input.
- Tables live in `overflow-x-auto`.

**Motion** — only `transition-all`/`transition-colors`, `hover:scale-105` on the mode toggle, `hover:scale-[1.01]
active:scale-[0.99]` on big CTAs, and `animate-pulse` on the green dot of a HOLDING bot. Nothing else.

## 3. Component recipes (copy these)

**Primary button (main action of a screen)** — `app/components/ConfigForm.tsx`
```tsx
<button disabled={busy} className="w-full bg-gradient-to-r from-orange-500 to-amber-500 hover:from-orange-600 hover:to-amber-600 text-black font-bold py-3 px-4 rounded-xl transition duration-200 shadow-lg shadow-orange-950/40 disabled:opacity-50">
  {busy ? "Starting…" : "🚀 Save & Launch Custom Bot"}
</button>
```
**Secondary/action buttons** — solid tinted: `py-3 rounded-xl font-bold bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50`
(AI Desk). **Danger small button**: `px-3 py-1 bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 border border-rose-500/30 rounded-lg text-xs font-bold`.
**Disabled big button**: `bg-zinc-900 text-zinc-600 border-zinc-800 cursor-not-allowed opacity-50` (manual sell when not holding).

**Input** — `bg-black/50 border border-zinc-700 focus:border-orange-500 rounded-lg px-3 py-2 text-white outline-none font-mono text-base sm:text-sm`
(+ `focus:ring-1 focus:ring-orange-500` in ConfigForm). Label above: `text-xs font-semibold text-zinc-400 uppercase tracking-wider`.
Hint below: `text-[10px] text-zinc-500`. Reuse `InputField` / `SelectField` / `Toggle` inside `ConfigForm.tsx` when extending that form.

**Select** — same as input plus `appearance-none`. Native `<select>`; no custom dropdown component exists.

**Checkbox toggle row** — `ConfigForm.tsx` `Toggle`: `flex items-start gap-3 bg-black/30 border border-zinc-800 rounded-lg p-3`, checkbox `w-4 h-4 accent-orange-500`, bold title + `text-[11px] text-zinc-400` hint.

**Card / panel** — `bg-zinc-900/60 border border-zinc-800 rounded-xl p-4` (info), `bg-zinc-900/70 border border-zinc-800 rounded-xl p-5 sm:p-6 shadow-xl` (form).
Bot card running vs stopped: `bg-zinc-900/90 border-zinc-800 shadow-xl shadow-black/60 ring-1 ring-zinc-800` vs `bg-zinc-950 border-zinc-900 opacity-60`.

**Stat tile** — `AiDeskTab.tsx` `Stat`: `bg-black/40 border border-zinc-800 rounded-lg p-2.5`, label `text-[10px] text-zinc-500 uppercase font-bold`, value `font-mono font-bold text-sm`. Metric bar cards in `page.tsx` are the larger version (`text-base sm:text-xl`).

**Selectable preset card** — `FastScalperTab.tsx` / `SafeStrategyTab.tsx`: selected `bg-amber-500/10 border-amber-500 ring-1 ring-amber-500/50 shadow-lg shadow-amber-950/30`, idle `bg-zinc-900/60 border-zinc-800 hover:border-zinc-700`, whole card clickable.

**Badges** — `text-[10px] font-bold px-2 py-0.5 rounded-full border` + colour pair (mode badge: LIVE `text-emerald-300 border-emerald-600 bg-emerald-950/50`, TESTNET `text-amber-300 border-amber-700 bg-amber-950/40`).

**Tabs** — segmented group in `page.tsx`: container `grid grid-cols-3 sm:flex bg-zinc-900/90 p-1.5 rounded-xl border border-zinc-800 gap-1`;
tab `px-3 py-2 rounded-lg text-xs font-bold flex items-center gap-1.5`; active = the tab's own gradient (orange/amber,
emerald, blue/indigo, indigo/sky) with dark or white text, inactive = coloured text + `hover:bg-zinc-800/50`. Each tab shows `emoji + short label`.

**Header** — sticky `border-b border-zinc-800/80 bg-zinc-900/80 backdrop-blur-md sticky top-0 z-50`: logo square
(`bg-gradient-to-tr from-orange-600 to-amber-500 rounded-xl`), title + tiny pill, balance boxes, TESTNET/LIVE toggle, Log out.

**Table** — trade ledger: `w-full text-xs font-mono text-left`, head `text-zinc-500 uppercase tracking-wider border-b border-zinc-800 bg-zinc-950/60`, rows `divide-y divide-zinc-800/60`, wrapper `overflow-x-auto`.

**Notices / banners** — full-width rounded box with tinted background: offline engine `bg-rose-950/50 border-rose-800 text-rose-200`, LIVE-off `bg-amber-950/40 border-amber-800 text-amber-200`, fee/break-even hint `text-amber-300 bg-amber-950/30 border-amber-900/40`.

**States**
- Loading (first load): centred panel `bg-zinc-900/40 border border-zinc-800 rounded-xl p-10 text-center text-zinc-500 text-sm` with `⏳ …` text (`WalletAssetsTab.tsx`). Buttons show a verb with `…` (`"Starting…"`, `"Replaying…"`, `"Syncing..."`) and `disabled`.
- No skeleton loaders exist — do not add them unless asked.
- Empty: same centred panel, `italic`, one sentence + links/buttons to where to start (bot list empty state in `page.tsx`).
- Error: per-bot `⚠️ lastError` box (`bg-rose-950/40 border-rose-800/50 text-rose-200`, shown for 30 min); request errors via `alert(error)`.
- Confirmations: native `confirm()` with clear consequences, LIVE/real-money steps start with `⚠️` and say "REAL MONEY". Two-step confirms are used where a second choice exists (stop → "also sell?").
- No toast system exists; don't add one silently.

## 4. Nudges for new screens

1. **Consistency over novelty.** Build a new tab as a new `app/components/<Name>Tab.tsx`, add one button to the tab bar
   and one `activeTab === 'XXX'` block — same pattern as `AiDeskTab`.
2. Reuse the recipes above; copy class strings instead of inventing variants. No new colours, gradients, fonts, shadows or animations.
3. Every money number: `font-mono`, 2 decimals for USDT (`toFixed(2)`), 3–4 for PnL; green if ≥ 0, rose if < 0; say "after fees" when it is.
4. Every screen that can start trading must show which account (TESTNET/LIVE) and must go through `launchBot()`.
5. Explain in one short plain-English line what a number means (see AI Desk explanations). Never claim profits/win rates without a backtest.
6. Phone first: test at 375 px width; touch targets at least `py-2`/`py-3`; no horizontal page scroll.
7. Use the existing loading / empty / error patterns; disable buttons while busy.
8. Accessibility: real `<button>`/`<label>`/`<input>` elements, visible focus (`focus:border-orange-500`), keep text contrast (no `text-zinc-600` for important info).
9. Never redesign an existing screen unless the owner asks.
