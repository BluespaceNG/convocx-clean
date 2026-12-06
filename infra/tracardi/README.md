# Tracardi CDP Platform Configuration

This directory contains configuration files and automation scripts for the Tracardi Customer Data Platform (CDP) used for tracking website visitor behavior across the Bluespace agency website and lead magnet landing pages.

## Architecture

```
Client-Side (analytics.js / tracardi-tracker.js)
  └── POST /event ──► Tracardi API ──► Elasticsearch
       page_view                          │
       form_submit                        ├── Profiles (merge by email)
       content_engagement                 ├── Segments
       cta_click                          ├── Dashboards
       pdf_download                       └── Event Types
       calculator_interaction
       conversion
```

## Event Types

The tracker code sends these 7 event types:

| Event | Source | Description |
|---|---|---|
| `page_view` | Both | Page loaded by visitor |
| `form_submit` | Both | Form submitted (contact, calculator, comparison) |
| `content_engagement` | Both | Scroll depth (25/50/75/100) |
| `cta_click` | WordPress | Button/link click |
| `pdf_download` | Both | PDF resource download |
| `calculator_interaction` | Both | Cost calculator steps |
| `conversion` | Both | Lead captured or goal completed |

## Files

- `event-source-config.json` — Event source definitions (reference for manual config)
- `profile-schema.json` — Lead profile trait schema (reference)
- `tracking-plan.md` — Full tracking plan documentation
- `scripts/bootstrap-tracardi.sh` — Automated setup script
- `scripts/configure-dashboards.sh` — Dashboard creation script
- `scripts/test-tracardi-e2e.sh` — End-to-end validation tests

## Prerequisites

1. Docker stack running: `docker compose up -d tracardi tracardi-es tracardi-redis`
2. First-time GUI setup completed at http://localhost:8787
3. `jq` installed: `apt install jq` or `brew install jq`

## Quick Start

```bash
# 1. Bootstrap platform config
export TRACARDI_API_URL=http://localhost:8181
bash scripts/bootstrap-tracardi.sh

# 2. Create dashboards
bash scripts/configure-dashboards.sh

# 3. Run E2E tests
bash scripts/test-tracardi-e2e.sh
```

## Profiles

- **Merge rule:** Merge profiles by `email` trait when `form_submit` event fires
- **TTL:** Profiles archived after 365 days of inactivity
- **Traits:** email, name, company, lead_score, lead_tier, utm params, visit count

## Segments

| Segment | Rule | Status |
|---|---|---|
| Calculator Users | `lead_source == 'cost_calculator'` | Active |
| Comparison Researchers | `lead_source == 'comparison_guide'` | Active |
| Hot Leads | `lead_tier == 'hot'` | Active |
| Abandoned Forms | Requires new `form_interaction` tracking code | Future |
| Repeat Visitors | `total_visits >= 3` | Active |

## Dashboards

- **Lead Magnet Funnel:** Visit → Interact → Convert (30-day funnel)
- **Real-Time Event Stream:** Live event viewer (auto-refresh 10s)
- **Lead Performance:** Source breakdown, tier distribution, score gauge
- **Segment Overview:** Segment sizes and growth over time

## Tokens

The bootstrap script generates two auth tokens for webhook event sources:

- `TRACARDI_FORM_TOKEN` — For form submission webhook events (n8n)
- `TRACARDI_N8N_TOKEN` — For lead scoring events (n8n)

These are written to `../../.env` and should be kept secure.

## Rollback

1. Deactivate event sources in Tracardi GUI
2. Delete event types (if no historical data needed)
3. Remove profile type to clear schema

## See Also

- [Deployment Runbook](../deployment-runbook.md)
- [Tracking Plan](tracking-plan.md)
- [Event Source Config](event-source-config.json)
- [docker-compose.yml](../docker-compose.yml)
