# Unified bundle billing & seamless login (ConvoCX + AllPost/Mixpost)

Date: 2026-12-15 · Status: implemented (staging; prod via normal promotion)

## Hosts: AllPost bundle vs standalone ConvoCX

Bundle behavior is scoped by hostname (`ALLPOST_BUNDLE_HOSTS`, default
`inbox.allpost.co`; frontend mirror `src/brand/hostMode.ts`, backend
`src/services/deploymentMode.ts`):

| Host | Mode | Login | Billing | Brand |
|---|---|---|---|---|
| `inbox.allpost.co` | AllPost bundle (Mixpost) | AllPost SSO (button + silent resume) | Shared Mixpost plan (`ssoLinked` “Managed by AllPost” card) | AllPost × ConvoCX co-brand with the Chat Bubble logo |
| `app.convocx.com` | Standalone ConvoCX | ConvoCX email + password only | Local ConvoCX plans + Paystack checkout; Mixpost plan resolution ignored | ConvoCX only, Chat Bubble logo |
| `staging.convocx.com` | Staging for standalone ConvoCX | Same as `app.convocx.com` | Local plans + Paystack | ConvoCX only |

On standalone hosts the AllPost SSO start/callback endpoints return
“bundle only”, the login gate hides “Continue with AllPost” and never
auto-resumes, `/api/account` reports no AllPost link, the auth middleware
keeps the local plan tier, Billing hides the AllPost card, Channels skips
the borrow catalog, and the nav hides the AllPost back-link. The chat
widget footer reads “Powered by ConvoCX” on standalone and co-brands only
when served by `inbox.allpost.co`.

## One subscription, two apps

**AllPost (Mixpost) is the billing master for linked workspaces.** A
workspace linked via AllPost SSO (`sso_links.provider='allpost'` with a
`provider_workspace_id`) derives its ConvoCX tier from the linked
Mixpost workspace's plan (`mixpost_workspaces.generic_subscription_*` →
`mixpost_e_plans`):

| Mixpost plan (by enabled amount rank) | ConvoCX tier |
|---|---|
| rank 0 (cheapest, usually Free) | `starter` |
| rank 1 | `growth` |
| rank 2 | `business` |
| rank 3+ (most expensive) | `unlimited` |
| `generic_subscription_free = 1` (comped) | `unlimited` |

`MIXPOST_PLAN_MAP` (tier→plan-name, e.g. `growth:Creators,business:Team`)
overrides the ranking when set. Resolution lives in
`services/planResolution.ts`, cached 60s, applied in the auth middleware
so **every** enforcement point (channels, users, conversations, AI
credits, storage…) sees the bundle tier. A locally granted ConvoCX
`unlimited` comp always wins (admins can still comp partners directly in
ConvoCX). Any MySQL/lookup failure falls back to the local account plan —
billing outages never lock tenants out.

Reverse sync already existed: assigning a plan in ConvoCX →
Enterprise Console mirrors it to the linked Mixpost workspace
(`generic_subscription_plan_id` + free flag) when the least-privilege
writer login is configured (`MIXPOST_DB_WRITER_USER/PASSWORD`, UPDATE on
those two columns only). **Ops prerequisite:** provision that login on
CT112 and set the env vars on staging/prod; until then the mirror
reports `skipped` honestly and ConvoCX-side assignment still applies.

In-product surface (bundle host only): Billing shows a **“Managed by
AllPost”** card (current Mixpost plan + Open AllPost) for linked
workspaces. Standalone hosts always use the native Paystack checkout
(incl. plan discounts) and never resolve plans from Mixpost.

## Account creation

- **Bundle-first signup**: the ConvoCX signup screen offers
  **“Create an AllPost account”** (`https://app.allpost.co/in/register`)
  as the primary path — one identity, one subscription, inbox included.
- **Standalone signup** (local email/password → starter workspace)
  remains available underneath for inbox-only customers.
- After creating an AllPost account and signing in there, opening
  ConvoCX and choosing **Continue with AllPost** links the identities
  (`sso_links`) once.

## How seamless is login today?

- **First link**: one click on “Continue with AllPost” (OAuth2 + silent
  token link). After that, ConvoCX **auto-resumes silently** on later
  visits from the same browser (AllPost session cookie is re-verified
  server-side; no password prompt). Explicit logout opts out of
  auto-resume for that tab.
- **Cross-app navigation**: cookies cannot cross `allpost.co` ↔
  `convocx.com` (different registrable domains), so the seam is the
  redirect-with-ticket hand-off: AllPost → ConvoCX lands signed-in via
  `#sso=done&token=…`; ConvoCX → AllPost uses the bundle back-nav.
  Users never see two passwords or two account forms in the normal path.
- **Session expiry** (7-day JWT): the login gate offers the same
  one-click AllPost resume instead of a dead password form.
- **What remains ops-side**: (1) provision `MIXPOST_DB_WRITER_*` for
  reverse plan sync; (2) Paystack keys/plans for standalone billing;
  (3) Meta app (ConvoCX) permissions for native channel connects.

## What did NOT change

- Mixpost remains the publishing app and system of record for its
  workspaces/plans; ConvoCX remains the inbox. No data migration: the
  link is `sso_links.provider_workspace_id` → Mixpost workspace uuid.
- Standalone ConvoCX workspaces (no AllPost link) bill entirely inside
  ConvoCX via Paystack, unchanged.
