# Lead-platform integrations — setup guide

ConvoCX captures leads from Facebook/Instagram Lead Ads, LinkedIn Lead Gen
Forms, Google Ads Lead Forms, TikTok Lead Generation and generic website/API
forms into the same CRM used by the inbox and Phone & QA.

## What happens when a lead arrives

1. The provider webhook is verified against this workspace's connection token
   (`/api/webhooks/integrations/<provider>/<token>`).
2. The payload is normalized (name, email, phone, company, job title, message,
   form name, campaign name).
3. The lead is matched to an existing contact by email/phone or created as a
   new contact with **lifecycle stage = Lead** and **lead source =
   provider · form · campaign**.
4. An automatic high-priority follow-up task is created, due in 24 hours
   (assigned to the admin who connected the provider when available).
5. The normalized lead is stored in `integration_events` (`lead.created`), so
   it appears in the contact timeline, the Connected app records card and the
   conversation **Business context** drawer.

## Supported providers

| Provider | Integration id | Payload support |
|---|---|---|
| Facebook Lead Ads | `facebook-leads` | Meta `leadgen` webhook (`entry[].changes[].value.leadgen_id`), Graph API field fetch when a page access token is provided, or direct `field_data` |
| Instagram Lead Ads | `instagram-leads` | Same Meta leadgen format with a dedicated webhook URL |
| LinkedIn Lead Gen Forms | `linkedin-leads` | Direct fields (`firstName`, `lastName`, `emailAddress`, `phoneNumber`, `companyName`, `formName`, `campaignName`) or `values` array |
| Google Ads Lead Forms | `google-ads` | `user_column_data` (`column_name` + `string_value`) payloads |
| TikTok Lead Generation | `tiktok-leads` | `answers` (`question` / `answer`) payloads |
| Website / API | `webhook-leads` | Any JSON body with `name`, `email`, `phone`, `company`, `message`, `formName`, `campaignName` (also accepts nested `lead`) |

## Connect in the app

1. Sign in as a Workspace Admin (or a role with `settings.manage`).
2. Open **Apps → Lead Generation**, choose a provider and click **Connect**.
3. Copy the workspace webhook URL shown in the dialog.
4. Optional: add credentials for extra verification/lead enrichment:
   - Facebook/Instagram: `Page access token` (fetch full lead data from Graph
     API) and `Webhook verify token` (defaults to the Meta webhook verify token
     / `FACEBOOK_LEADS_VERIFY_TOKEN`).
   - LinkedIn/TikTok/Custom: webhook secret (reserved for verification relays).
5. Click **Send test lead** in the provider dialog to create a demo lead,
   follow-up task and Business-context record end-to-end.

## Facebook Lead Ads (Meta) setup

1. In **Meta for Developers → your ConvoCX app → Webhooks**, add a **Page**
   subscription with callback URL:
   `https://<your-domain>/api/webhooks/integrations/facebook-leads/<workspace-token>`
   and verify token equal to the workspace verify token (or
   `FACEBOOK_LEADS_VERIFY_TOKEN` / `META_WEBHOOK_VERIFY_TOKEN`).
2. Subscribe to the **`leadgen`** field for the Page.
3. Generate a Page access token with `leads_retrieval` and
   `pages_manage_metadata` (optional but recommended so full field data is
   fetched; without it, direct `field_data` payloads still ingest).
4. Submit a test lead from Facebook's Lead Ads Testing Tool; it appears in CRM
   as a Lead with a follow-up task.

Instagram lead forms delivered through the same Meta app can use the
`instagram-leads` connection (same payload format, separate webhook URL).

## Generic website / API example

```bash
curl -X POST "https://app.convocx.com/api/webhooks/integrations/webhook-leads/<workspace-token>" \
  -H "Content-Type: application/json" \
  -d '{
    "name": "Ada Lead",
    "email": "ada@example.com",
    "phone": "+2348015550101",
    "company": "Acme Retail",
    "message": "Need a quote for 50 units",
    "formName": "Website contact form",
    "campaignName": "Q4 Retargeting"
  }'
```

## Troubleshooting

- **404 Unknown integration webhook token** — the connection is not connected
  yet or the URL was copied from another workspace/provider.
- **No contact created** — payloads need at least an email or phone.
- **Meta verification fails** — the `hub.verify_token` must match the
  workspace `verifyToken` (or the fallback `FACEBOOK_LEADS_VERIFY_TOKEN` /
  `META_WEBHOOK_VERIFY_TOKEN`).
- **Lead appears without a task** — check CRM task permissions/plan limits;
  the lead contact/event is still created.
