# PWABuilder report card — inbox.allpost.co (2026-12-15)

Source: `https://pwabuilder.com/reportcard?site=https://inbox.allpost.co`
Analysis status at audit: **Completed, `canPackage: true`** ("store ready").
54 capability checks: 38 Passed · **15 Failed (the action items below)** ·
1 Skipped (`ShortcutIconTypesAreValid` — fixed as a bonus, see #16).

## Implemented (9 of 15)

| # | PWABuilder item | What shipped |
|---|---|---|
| 1 | Launch Handler (`launch_handler`) | `"client_mode": ["auto","focus-existing"]` — relaunching focuses the existing inbox window instead of spawning duplicates. |
| 2 | Protocol Handlers (`protocol_handlers`) | `web+convocx` scheme → `/#/inbox`. Other apps/pages can deep-link into the inbox. |
| 3 | Share Target (`share_target`) | Manifest `share_target` (GET, title/text/url) → static `/share-target.html` → redirects to `/#/inbox?shared=…` → AppShell opens **New conversation** prefilled with the shared text (`initialBody`). |
| 4 | Edge Side Panel (`edge_side_panel`) | `{"preferred_width": 400}` — inbox can be pinned from Edge's sidebar. |
| 5 | Scope Extensions (`scope_extensions`) | Added `app.convocx.com`, `staging.convocx.com`, `inbox.allpost.co` (`{"type":"origin","origin":…}`) so navigating between bundle hosts stays in-app (no address-bar ejection), **plus** `/.well-known/web-app-origin-association` naming each origin's app id — the association file Chrome/PWABuilder require before honouring the extension (without it the check stays Failed). |
| 6 | Narrow screenshot (`HasNarrowScreenshot`) | Real 390×844 device capture of the signed-in inbox (`/screenshots/convocx-mobile.png`, 780×1688 @2x), `form_factor: "narrow"` in the manifest. |
| 7 | Periodic Sync | SW `periodicsync` listener (tag `convox-inbox`, refreshes the app-shell cache) + registration in `index.html` — only when the `periodic-background-sync` permission is already `granted` (no surprise prompts). |
| 8 | Background Sync | SW `sync` listener (tag `convox-sync`) + `reg.sync.register('convox-sync')` after SW registration. Revalidates the shell when connectivity returns. |
| 9 | Push Notifications | Full stack: VAPID keys (env `VAPID_*`, compose passthrough staging+prod), `push_subscriptions` table (migration 044), `/api/push/vapid-public-key|subscribe|unsubscribe`, SW `push` + `notificationclick` handlers, opt-in UI in **Notifications → Browser push notifications**, and notify-on-inbound hooks in the Meta/WhatsApp/email/widget/Telegram ingest paths (respecting the existing `newConversation` pref; dead endpoints pruned on 404/410). |

Bonus fix — **Shortcut icon types (was Skipped):** shortcut icons now declare
`"type": "image/png"`, matching the actual files.

## Skipped — with reasons (6 of 15)

| # | PWABuilder item | Why we deliberately don't add it |
|---|---|---|
| 10 | File Handlers (`file_handlers`) | ConvoCX is a messaging inbox, not a file viewer/editor. Declaring file types would hijack OS "open with" associations for files the app can't meaningfully open. |
| 11 | Related Applications (`related_applications`) | There is no native ConvoCX app (iOS/Android) to point at. An empty/fake entry would mislead install prompts; `prefer_related_applications: false` already states the web app is the product. Revisit if a native app ships. |
| 12 | IARC Rating (`iarc_rating_id`) | Requires completing the external IARC questionnaire to obtain a real certification code; a fabricated value would be false metadata. Add the genuine ID when/if store packaging needs it. |
| 13 | Widgets (`widgets`) | Windows adaptive-card widgets need a widget definition/template plus a data feed endpoint, and only surface in Edge/Windows. For an agent inbox, **push notifications** (#9) deliver the same "glanceable alert" value on every platform; widgets are a poor ROI today. |
| 14 | Tabbed Display (`tabbed` in `display_override`) | Tabbed mode turns the PWA into a multi-document tabbed app. ConvoCX is a hash-routed single-window SPA; forcing tabbed semantics would fight the router and the `launch_handler` focus-existing behaviour we just added. |
| 15 | Note Taking (`note_taking`) | The member registers the app *as a note-taking app* with the OS. ConvoCX has private notes, but it is a communications inbox — claiming note-taker integrations (e.g. "New note" OS actions) would be semantically wrong and surface ConvoCX in unrelated pickers. |

## Ops prerequisites (push)

1. Set `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` / `VAPID_SUBJECT` in the
   server env files (staging `.env.staging`, prod `.env.production`).
   Generate with `npx web-push generate-vapid-keys`. The public key is safe
   to share; treat the private key like any other secret.
2. Migration `044_push_subscriptions.sql` applies on next backend boot.
3. Until the env values are set, the subscribe endpoint honestly returns
   `503 PUSH_NOT_CONFIGURED` and the Notifications UI explains why — no
   fake "enabled" state.

## Verification

- `npx tsc --noEmit` clean (frontend + backend).
- Frontend: `pwa.test.ts` (manifest feature fields, narrow screenshot,
  shortcut icon types, SW sync/push handlers), `pushSubscribe.test.ts`
  (base64url key conversion), compose `initialBody` prefill test.
- Backend: `push.test.ts` (VAPID env gating).
- Re-run after deploy: **all 9 implemented items flip to Passed** (Scope
  Extensions needed the well-known association files — completed in a
  follow-up), **plus the shortcut-icon fix**. The only remaining failures
  are items 10–15 above, by design.
