# Questrix

Questrix ("Level up your real life.") is a gamified, mobile-first habit tracker built as an installable PWA. Users track daily habits, get push reminders, and earn points and streaks. Points buy avatar cosmetics, and users can share progress in a social feed.

The stack is Next.js 16 (App Router, TS strict), Tailwind 4, Supabase (Postgres, Auth, RLS, pg_cron), Vitest, pgTAP and Playwright, deployed on Vercel.

The single source of truth is [docs/BUILD_PLAN.md](docs/BUILD_PLAN.md), a copy of `QUESTRIX_BUILD_PLAN.md`. Keep it updated as decisions change, and record deviations in [docs/DECISIONS.md](docs/DECISIONS.md).

@AGENTS.md

## Commands

```bash
pnpm dev                 # dev server
pnpm lint                # eslint .
pnpm typecheck           # next typegen && tsc --noEmit
pnpm test                # vitest run (all *.test.ts[x] except tests/e2e)
pnpm test:e2e            # Playwright (from Phase 3)
pnpm format:check        # prettier
pnpm build
pnpm exec supabase start           # local Supabase (Docker required)
pnpm exec supabase db reset        # re-apply migrations + seed
pnpm exec supabase test db         # pgTAP tests in supabase/tests
pnpm exec supabase gen types typescript --local > lib/supabase/types.ts
```

## Non-negotiable rules

- **The server is authoritative for points, streaks and purchases.** The client never computes or writes a balance. All of that logic lives in SECURITY DEFINER Postgres functions that `set search_path = ''`, schema-qualify names and derive the user from `auth.uid()`.
- Every table has RLS and pgTAP tests for its policies.
- New internal SQL helpers called only from SECURITY DEFINER functions (triggers included) go in the `private` schema, not `public`. See DECISIONS H19 for the CHECK/DEFAULT and INVOKER caveats.
- Never commit secrets. Secrets go in `.env.local` and the host's env settings, and `.env.example` holds names only. The service-role key is used only in `import 'server-only'` files.
- Install the latest stable versions with `pnpm add`. Never invent versions. If the plan conflicts with current docs, follow the docs and record the deviation.

## GitHub workflow (plan §11)

For each phase:

1. Create a tracking issue (label `phase-N`, with its milestone).
2. List the phase's tasks as a checklist on the tracking issue. Since Phase 6 there's one PR per phase, not per task (DECISIONS § Workflow).

Then, starting from an up-to-date `main`:

4. Branch `phase-N/<slug>`.
5. Make Conventional Commits that reference the tracking issue (`refs #12`).
6. Run the `test-writer` subagent. Lint, typecheck, unit, db and build must all be green locally.
7. Open a draft PR from the template with `Closes #<tracking issue>`.
8. Run the `code-reviewer` subagent (plus `security-auditor` in Phases 2, 4, 6, 7 and 8) and post the review with `gh pr review --comment`.
9. Fix every Blocking and Should-fix item, then re-review.
10. Run `gh pr ready`, then wait for CI to go green.
11. **Ask the human before merging.** Then **rebase-merge** (`gh pr merge --rebase --delete-branch`), so each commit lands on `main`.

12. After the phase's last PR is merged, tag `v0.N.0` and create a release.

Small fixes outside a phase (follow-ups, bugs) follow steps 4–11 with a `type:*` label and a `chore/`, `fix/` or `test/` branch.

`main` is protected: it requires a PR, the `ci` and `db-tests` checks (plus `e2e` from Phase 3) and linear history.
