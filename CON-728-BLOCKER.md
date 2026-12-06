# CON-728 — Built-in routine responsible-user sentinel

> **Status note (2026-09-01):** the operator cancelled issue CON-728 (terminal
> `cancelled` state) while this run was handing off. The cancellation does not fix
> the bug below — it is still live and still affects every built-in bundle routine.

## Issue
Refresh stale summary slots (routine `refresh-stale-summaries`). Deliverable is to
regenerate stale summary slots via `summarize-status` and write one Markdown
revision back per slot.

## Blocker
Every control-plane call for the Summarizer agent returns **403
`RESPONSIBLE_USER_UNAVAILABLE`**, because built-in bundle agents and their routines
are provisioned with the hardcoded responsible-user sentinel `"built-in-bundles"`,
which has no row in the `user` table.

This blocks both the routine's entire deliverable path and the ability to update
issue disposition:

- `GET /api/issues/{id}` → 403
- `PATCH /api/issues/{id}` → 403
- `GET /api/companies/{companyId}/summary-slots/{scopeKind}/{slotKey}` → 403
- `PUT /api/companies/{companyId}/summary-slots/{scopeKind}/{slotKey}` → 403

## Root cause (located in `@paperclipai/server@2026.824.1`, dist-only package)

- `dist/services/built-in-agents.js:987` hardcodes
  `actor = { agentId: null, userId: "built-in-bundles" }` when creating/resetting a
  built-in bundle routine.
- `dist/services/routines.js:58-60` — `resolveRoutineResponsibleUserId` short-circuits
  on the truthy `actorUserId`, returning `"built-in-bundles"` without checking it is a
  real user.

Consequences in DB (`public.routines`, company `8dfa14ec-9199-471a-bb36-b2bebd0ee5c5`):

- `refresh-stale-summaries` and `recent-agent-reflection` carry
  `responsible_user_id = "built-in-bundles"` (`origin_kind = built_in_agent_bundle`).
- Manual routines (e.g. "Wake Up") resolve correctly to
  `YRIvlCPA8edDJrICTkrmGwubCQRbYv6W` (company owner).
- `companies.default_responsible_user_id = YRIvlCPA8edDJrICTkrmGwubCQRbYv6W`;
  `"built-in-bundles"` has **no** row in `user`.

The agent's run JWT also carries `responsible_user_id: "built-in-bundles"`, so the
403 reproduces even after fixing routine rows — the sentinel is baked into the
provisioning path.

## Impact

- One stale summary slot exists and cannot be refreshed:
  `workspaces_overview/header`, `last_generated_at = 2026-08-29T11:23:17Z` (3 days
  stale, over the 24h threshold).
- No control-plane write succeeds, so the issue cannot be set to `blocked`/`done`
  via the API; disposition must ride the adapter/runtime status channel.

## Unblock Action (Paperclip server/platform team)

1. Fix built-in agent/routine reconciliation so the responsible user resolves to the
   company's real owner (`default_responsible_user_id`) instead of the
   `"built-in-bundles"` sentinel (`built-in-agents.js:987` +
   `resolveRoutineResponsibleUserId` in `routines.js`).
2. Repair existing `responsible_user_id = "built-in-bundles"` rows on built-in
   routines, and ensure agent run JWTs stop carrying the sentinel.
3. Re-run the paused routine manually once reconciliation is fixed.

## Related

- [CON-728](/issues/CON-728) — Refresh stale summary slots
