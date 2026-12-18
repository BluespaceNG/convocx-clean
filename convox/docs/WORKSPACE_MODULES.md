# Workspace feature toggles (module visibility)

Workspace admins can hide optional ConvoCX modules so a workspace stays
focused on the tools it uses. On the AllPost bundle host (`inbox.allpost.co`)
the platform can also disable modules for every bundle workspace via an
environment variable.

## What can be disabled

Open **Workspace Settings → Features** (admin-only) and uncheck modules:

| Module key | Hides |
|---|---|
| `growth` | Growth Agent page + `/api/outreach/*` |
| `phone` | Phone & QA page + `/api/phone/*` (provider webhooks stay available) |
| `ai` | AI hub, Brand Voice + `/api/ai/*` |
| `campaigns` | Campaigns page + `/api/campaigns/*` |
| `automations` | Automations page + `/api/automations/*` |
| `webhooks` | Outgoing webhooks page + `/api/webhooks-out/*` |
| `knowledge` | Knowledge Base page + `/api/knowledge/*` |
| `templates` | Message Templates + `/api/templates/*` |
| `labels` | Tags & Labels + `/api/labels/*` |
| `tasks` | Tasks + `/api/crm/tasks/*` |
| `reports` | Reports & CSAT + `/api/reports/*` |
| `audit` | Audit Log + `/api/audit-logs/*` |
| `apps` | Apps page + `/api/integrations/*` |

Core pages (Inbox, Contacts, Channels, Settings/Workspace, Billing, Help)
cannot be disabled.

## Behaviour

- Disabled modules disappear from the sidebar and mobile tabs.
- Direct hash links to a disabled module fall back to Inbox.
- Disabled module APIs return `403 { "code": "MODULE_DISABLED", "module": "..." }`.
- The setting is stored in `workspace_settings.key = 'disabledModules'` as a
  JSON array, validated against the allowed keys; only workspace admins,
  super admins, or roles with `settings.manage` can update it.
- `/api/auth/me` returns the effective list as `disabledModules` so the shell
  and route guard update immediately after saving (`refreshUser`).

## AllPost bundle host switches

Set `ALLPOST_DISABLED_MODULES` on the backend container (comma-separated module
keys) to disable modules for all workspaces served on the bundle host:

```env
ALLPOST_DISABLED_MODULES=growth,phone,ai,campaigns,automations,webhooks,knowledge,templates,audit
```

The effective list is the union of the workspace setting and the bundle-host
list (bundle applies only when the request host matches
`ALLPOST_BUNDLE_HOSTS`, default `inbox.allpost.co`). Standalone ConvoCX hosts
(`app.convocx.com`, `staging.convocx.com`) keep all workspace modules
available. This is useful for packaging the AllPost bundle as a lean
enterprise inbox without Growth/QA/AI surfaces.

## Tests

- Backend: `workspaceSettings.test.ts` (validation/admin gate),
  `workspaceModules.test.ts` (normalization/effective merge).
- Frontend: `WorkspaceSettingsPage.test.tsx` (Features save),
  `navigation.test.ts` (nav filtering).
