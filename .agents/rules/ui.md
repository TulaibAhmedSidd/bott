---
trigger: glob
globs: "app/**/*.tsx, app/globals.css, tailwind.config.ts"
---

Before editing UI read `docs/UI_UX_GUIDELINES.md`.
- Always-dark zinc theme, inline Tailwind, emoji icons; copy the class recipes there — no new colours, gradients, shadows or animations.
- Main action = orange→amber gradient button; emerald profit, rose loss, amber TESTNET/warning, sky/indigo AI Desk.
- Numbers `font-mono`; labels `text-[10px] uppercase font-bold text-zinc-500`; inputs `text-base sm:text-sm`.
- Phone first (375 px). Loading / empty / error patterns as documented. Start bots only via `launchBot()`.
- Never redesign an existing screen unless asked; never show unproven profit/win-rate claims.
