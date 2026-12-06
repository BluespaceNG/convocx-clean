# Mautic Cold Outreach Infrastructure -- Architecture

## Overview

This document defines the email sending infrastructure for the agency's first cold outreach campaign (100 local service businesses, A/B tested). The architecture is built on the existing docker-compose stack with Mautic v5 as the core email platform.

## System Diagram

```
┌─────────────────────────────────────────────────────────────────────┐
│                        DNS Layer                                    │
│  SPF Record  ───┐                                                   │
│  DKIM Record ───┤──► Email Authentication (Deliverability)          │
│  DMARC Record ──┤                                                   │
│  Custom Domain ─┘                                                   │
└─────────────────────────────────────────────────────────────────────┘
                                    │
                                    ▼
┌─────────────────────────────────────────────────────────────────────┐
│                     SMTP Relay Layer                                │
│                                                                     │
│  Option A (Recommended): Amazon SES                                 │
│    - Cost: $0.10/1000 emails                                        │
│    - Deliverability: High (managed reputation)                      │
│    - Setup: Verify domain, request production access                │
│                                                                     │
│  Option B: Zoho Mail (existing)                                     │
│    - Cost: Included in existing plan                                │
│    - Deliverability: Medium (shared IP, daily limits)               │
│    - Risk: Account suspension for cold outreach volume              │
│                                                                     │
│  Option C: Stalwart (self-hosted)                                   │
│    - Cost: Infrastructure only                                      │
│    - Deliverability: Low initially (warmup required 4-6 weeks)      │
│    - Risk: IP blacklisting without proper warmup                    │
└─────────────────────────────────────────────────────────────────────┘
                                    │
                                    ▼
┌─────────────────────────────────────────────────────────────────────┐
│                     Mautic v5 (Core Platform)                       │
│                                                                     │
│  ┌─────────────┐  ┌──────────────┐  ┌──────────────────────────┐   │
│  │  Contacts   │──│  Segments    │──│  Campaigns (A/B Test)    │   │
│  │  (100)      │  │  (Tier A/B/C)│  │  Template A vs Template B│   │
│  └─────────────┘  └──────────────┘  └──────────────────────────┘   │
│         │                │                    │                     │
│         ▼                ▼                    ▼                     │
│  ┌─────────────┐  ┌──────────────┐  ┌──────────────────────────┐   │
│  │  Custom     │  │  Bounce      │  │  Email Templates          │   │
│  │  Fields     │  │  Handling    │  │  (with unsubscribe)       │   │
│  │  (tier,     │  │  (auto-tag)  │  │                           │   │
│  │   verified) │  │              │  │                           │   │
│  └─────────────┘  └──────────────┘  └──────────────────────────┘   │
└─────────────────────────────────────────────────────────────────────┘
      │                    │                    │
      ▼                    ▼                    ▼
┌─────────────┐  ┌──────────────┐  ┌──────────────────────────┐
│  n8n        │  │  Email       │  │  Tracking & Analytics    │
│  Workflow   │  │  Verification│  │  (Mautic built-in)       │
│             │  │  Pipeline    │  │  - Open rate              │
│  - Verify   │  │              │  │  - Click rate             │
│    emails   │  │  - Syntax    │  │  - Bounce rate            │
│  - Tag      │  │  - DNS/MX    │  │  - Unsubscribe rate       │
│    contacts │  │  - SMTP test │  │                           │
└─────────────┘  └──────────────┘  └──────────────────────────┘
```

## Component Responsibilities

### Mautic v5
- **Contact management**: Store and segment 100 prospects
- **Email sending**: Queue and dispatch cold outreach emails via SMTP
- **Campaign orchestration**: A/B test execution (Template A vs Template B)
- **Tracking**: Open tracking, click tracking, bounce handling
- **Compliance**: Unsubscribe management, contact preferences
- **Custom fields**: Tier (A/B/C), email_verified, company, industry, city

### n8n
- **Email verification workflow**: Validate prospect emails before import
- **Bounce processing**: Parse bounce notifications and update Mautic contacts
- **Follow-up scheduling**: Trigger follow-up emails based on response timing

### DNS (External)
- **SPF**: Authorize SMTP relay to send on behalf of domain
- **DKIM**: Cryptographic email signing for authentication
- **DMARC**: Policy for handling authentication failures
- **Custom sending domain**: Separate from primary business domain

### SMTP Relay (Amazon SES recommended)
- **Email delivery**: Actual transmission of emails to recipient mailboxes
- **Bounce/complaint handling**: Webhook notifications back to Mautic/n8n
- **Reputation management**: Dedicated IP pool, feedback loops

## Data Flow

1. **Prospect list** (BLU-8 document) → CSV export
2. **Email verification** (n8n workflow) → Filter invalid addresses
3. **Import to Mautic** → Contacts with custom fields (tier, verified, company, etc.)
4. **Segment creation** → Dynamic segments by tier (A, B, C)
5. **Campaign setup** → A/B test: Template A (25 contacts) vs Template B (25 contacts)
6. **Email dispatch** → Mautic queues emails → SMTP relay delivers
7. **Tracking** → Opens, clicks, bounces recorded in Mautic
8. **Follow-up** → n8n triggers follow-up sequence based on timing

## Failure Modes and Mitigations

| Failure Mode | Impact | Mitigation |
|---|---|---|
| SMTP relay blocked | No emails sent | Use Amazon SES with verified domain; fallback to Zoho |
| Emails land in spam | Low open rate | Proper SPF/DKIM/DMARC; warm up sending domain; personalize content |
| High bounce rate | Domain reputation damage | Verify emails before sending; remove hard bounces immediately |
| Mautic container crash | Campaign paused | Docker healthcheck auto-restarts; data persisted in volumes |
| Database corruption | Contact data loss | Daily backups via backup.sh; volume snapshots |
| DMARC reject policy | Emails rejected | Start with `p=none`, monitor, then move to `p=quarantine` |
| Spam complaints | SMTP suspension | Include unsubscribe link; honor opt-outs immediately |

## Tradeoff Analysis

### SMTP Relay Choice

| Criteria | Amazon SES | Zoho Mail | Stalwart (self-hosted) |
|---|---|---|---|
| Cost | $0.10/1000 | Included | Infrastructure only |
| Deliverability | High | Medium | Low (initially) |
| Setup complexity | Low | Low | High |
| Daily limits | 50K (sandbox: 200) | ~500 | None (but reputation limits) |
| Cold outreach friendly | Yes (with approval) | No (ToS risk) | Yes (with warmup) |
| Lock-in | Medium (AWS) | Low | None |

**Decision**: Amazon SES for cold outreach. It is purpose-built for high-volume sending, has the best deliverability, and is cost-effective. Zoho should NOT be used for cold outreach as it violates their ToS and risks the primary business email account.

### Self-hosted vs SaaS Email Verification

| Criteria | n8n + Free APIs | Paid service (ZeroBounce, etc.) |
|---|---|---|
| Cost | Free | $0.008-0.01/email |
| Accuracy | ~85% | ~98% |
| Setup | Moderate | Minimal |
| Privacy | Full control | Third-party access |

**Decision**: Use n8n with free verification (syntax + DNS MX check) for the initial 100 prospects. The cost of a paid service ($0.80-1.00 for 100 emails) is negligible, so recommend ZeroBounce or similar for production campaigns at scale.

## Security

- **No secrets in config**: All credentials via environment variables
- **Least privilege**: Mautic DB user has only SELECT/INSERT/UPDATE/DELETE on mautic database
- **TLS everywhere**: Traefik terminates TLS; internal traffic on Docker network
- **Unsubscribe compliance**: CAN-SPAM requires one-click unsubscribe; Mautic handles this natively
- **Data retention**: Prospect data should be purged after campaign completion if no engagement

## Rollback Plan

1. **Stop campaign**: Pause Mautic campaigns via UI or API
2. **Revert DNS**: Remove or change SPF/DKIM/DMARC records if needed
3. **Restore from backup**: `make backup` before any major changes; restore via `docker compose down -v && docker compose up -d` + DB restore
4. **Contact cleanup**: Export contacts before import; re-import from backup if needed

## Monitoring

- **Mautic dashboard**: Email sent, opened, clicked, bounced counts
- **Docker healthchecks**: All services have health checks in docker-compose.yml
- **SES dashboard**: Sending statistics, bounce/complaint rates
- **Alerting**: n8n workflow to send Slack/email alert if bounce rate > 5%
