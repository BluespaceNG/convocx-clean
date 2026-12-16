# WhatsApp voice calling (`whatsapp_business_calling`) — how to enable

Date: 2026-12-15. The ConvoCX code side is already built (initiate/answer/
reject/mute/unmute/terminate endpoints, `calls` webhook parsing, in-thread
call button + incoming-call banner). Calling is gated entirely by Meta
approvals and WABA configuration — three things only the Meta app admin can do:

## 1. Get the permission approved on the ConvoCX Meta app

App: **ConvoCX** (`706052871166759`, the dedicated app behind staging/prod).

1. [Meta for Developers](https://developers.facebook.com) → ConvoCX app →
   **App Review → Permissions and features** → find
   **`whatsapp_business_calling`** → **Request Advanced Access**.
2. Meta requires: Business Verification complete (**done**), app in Live mode
   (**done**), 2FA on the app admin, and a use-case explanation + screen
   recording showing where calling is triggered (record: inbox thread →
   call button → call connects; and an inbound call being answered).
3. While reviewing, also confirm `whatsapp_business_messaging` stays approved.

## 2. Add the scope to the Embedded Signup configuration + system token

The permission also has to be *granted to the token* used for calls:

- **Embedded Signup config** (the config behind `WHATSAPP_CONFIG_ID`):
  Facebook Login for Business → Configurations → edit → Features →
  enable **WhatsApp calling** (`whatsapp_business_calling` scope) so stores
  connecting natively grant it.
- **System user token** (used for the Meta Tester/native channels): add the
  `whatsapp_business_calling` scope to the system user's token in Business
  Settings → System Users → Generate token (it currently carries only
  `whatsapp_business_management` + `whatsapp_business_messaging`).

## 3. Enable calling on the phone number (WhatsApp Manager)

Per WABA/phone number:

1. [WhatsApp Manager](https://business.facebook.com/wa/manage/home/) →
   **Phone numbers** → select the number → **Calling** tab.
2. Accept the **WhatsApp Business Calling terms**, enable calling, and set
   the calling display name/profile if prompted.

Meta restricts business-initiated calls (the customer must have interacted
first / specific entry points), so expect some `initiate` calls to be
rejected by Meta with a verbatim error — ConvoCX surfaces Meta's message in
the thread rather than hiding it.

## 4. Subscribe the webhook to `calls`

In the ConvoCX app → **WhatsApp → Configuration → Webhook**:
subscribe field **`calls`** (in addition to `messages`) pointing at
`https://staging.convocx.com/api/webhooks/whatsapp` (and the prod equivalent
on the prod app). ConvoCX already parses `field=calls` state transitions
(ringing → ongoing → ended) into call message rows in the thread.

## 5. Test

1. Use a **native** (non-borrowed) WhatsApp channel — borrowed Mixpost
   channels carry no token in ConvoCX and cannot call by design.
2. Open a WhatsApp conversation in the inbox → call button → the far phone
   should ring; answering/rejecting from the banner drives the same
   `…/calls/action` endpoints.

## Plan gate — WhatsApp calling is a separate billed add-on

WhatsApp voice calling is gated by its own plan feature **`whatsapp_calls`**
(separate from inbox video calls which use `voice_calls`). It is **off by
default on every plan** so it can be sold/enabled as a separate add-on:

- Super admin → **Enterprise Console → Plans → Plan features**: select the
  plan, tick **WhatsApp calling (separate billing)**, save. Or apply a
  per-workspace feature override (`accounts.limits_override.features`).
- Until enabled, `POST /api/channels/oauth/whatsapp/:channelId/calls` and
  `/calls/action` return `402 FEATURE_NOT_INCLUDED` with `feature:
  "whatsapp_calls"`; the inbox composer shows that upgrade message.

## Blockers that are NOT code

- The Meta Tester WABA (`1744323107250401` as supplied) still doesn't resolve
  for the system token (needs Manage-WhatsApp-account granted on the correct
  WABA + the real WABA ID backfilled on the channel) — calling inherits
  whatever messaging token scope the channel has.
- Calling availability varies by country/number eligibility; Meta decides.
