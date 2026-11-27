---
trigger: glob
globs: "app/api/**/*.ts, app/models/**/*.ts, app/lib/**/*.ts, app/mongodb.js, middleware.ts"
---

Before editing routes, models or auth read `docs/API_AND_DATABASE.md` and `docs/SECURITY_AND_PERMISSIONS.md`.
- Route pattern: `connectDB()` → `req.json().catch(() => ({}))` → `app/lib/validate.ts` → `errorResponse(e)` in catch.
- New settings go through `cleanSettings()`; keep fallbacks for old Mongo documents; schema/API-contract changes need the owner's approval.
- Every route is behind `middleware.ts`; only `/login`, `/api/login`, `/api/health`, manifest and icons are public.
- Never print or commit secrets; never run destructive queries on the owner's database (use the in-memory MongoDB).
