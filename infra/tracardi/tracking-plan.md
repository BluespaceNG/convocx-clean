# Tracardi CDP Tracking Plan

## Overview

Tracardi tracks user behavior across all website pages and lead magnet interactions. This document defines the event schema, profile traits, and integration points.

## Architecture Decision: Tracardi vs Server-Side Only

**Decision:** Use Tracardi as the primary CDP with both client-side (page views, interactions) and server-side (form submissions, lead scoring) event ingestion.

**Rationale:**
- Client-side tracking captures full user journey (page views, scrolls, clicks)
- Server-side tracking ensures reliability for critical events (form submissions)
- Tracardi unifies both into a single customer profile
- Enables real-time personalization and segmentation

## Event Schema

### Page View Events

```json
{
  "type": "page_view",
  "source": { "id": "website", "name": "Agency Website" },
  "profile": {
    "id": "{{ tracardi_profile_id }}",
    "traits": {
      "email": "{{ user_email_if_known }}",
      "utm_source": "{{ url_param_utm_source }}",
      "utm_medium": "{{ url_param_utm_medium }}",
      "utm_campaign": "{{ url_param_utm_campaign }}"
    }
  },
  "properties": {
    "page_url": "{{ current_url }}",
    "page_title": "{{ document_title }}",
    "page_path": "{{ pathname }}",
    "referrer": "{{ document_referrer }}",
    "screen_width": {{ window.innerWidth }},
    "device_type": "{{ mobile|tablet|desktop }}"
  }
}
```

### Form Interaction Events

```json
{
  "type": "form_interaction",
  "source": { "id": "website-forms", "name": "Website Lead Forms" },
  "profile": { "id": "{{ tracardi_profile_id }}" },
  "properties": {
    "form_id": "{{ form_element_id }}",
    "form_type": "{{ contact|calculator|comparison_download }}",
    "action": "{{ started|field_focus|field_blur|abandoned|submitted }}",
    "fields_completed": {{ count }},
    "fields_total": {{ total_count }},
    "time_on_form_seconds": {{ duration }}
  }
}
```

### Lead Submitted Event

```json
{
  "type": "lead_submitted",
  "source": { "id": "website-forms", "name": "Website Lead Forms" },
  "profile": {
    "id": "{{ tracardi_profile_id }}",
    "traits": {
      "email": "{{ submitted_email }}",
      "name": "{{ submitted_name }}",
      "company": "{{ submitted_company }}"
    }
  },
  "properties": {
    "form_type": "{{ contact|calculator|comparison_download }}",
    "lead_source": "{{ lead_source_value }}",
    "lead_score": {{ calculated_score }},
    "lead_tier": "{{ hot|warm|cold }}",
    "budget_range": "{{ budget_range }}",
    "timeline": "{{ timeline }}",
    "mautic_contact_id": "{{ mautic_id }}",
    "frappe_lead_id": "{{ frappe_id }}"
  }
}
```

### Lead Magnet Events

```json
{
  "type": "lead_magnet_interaction",
  "source": { "id": "website", "name": "Agency Website" },
  "profile": { "id": "{{ tracardi_profile_id }}" },
  "properties": {
    "magnet_type": "{{ cost_calculator|comparison_guide }}",
    "action": "{{ viewed|interacted|calculated|downloaded|shared }}",
    "calculator_inputs": {
      "current_spend": "{{ value }}",
      "team_size": "{{ value }}",
      "tools_used": ["{{ list }}"]
    },
    "calculator_results": {
      "current_annual_cost": {{ amount }},
      "open_source_annual_cost": {{ amount }},
      "three_year_savings": {{ amount }},
      "savings_percentage": {{ percent }}
    }
  }
}
```

### Content Engagement Events

```json
{
  "type": "content_engagement",
  "source": { "id": "website", "name": "Agency Website" },
  "profile": { "id": "{{ tracardi_profile_id }}" },
  "properties": {
    "content_type": "{{ blog|case_study|pricing|service_page }}",
    "content_id": "{{ slug_or_id }}",
    "action": "{{ scroll_25|scroll_50|scroll_75|scroll_100|cta_click|time_30s|time_60s }}",
    "time_on_page_seconds": {{ duration }}
  }
}
```

## Profile Traits

Traits that accumulate on the customer profile over time:

| Trait | Type | Source | Description |
|---|---|---|---|
| `email` | string | Form submission | Primary identifier |
| `name` | string | Form submission | Full name |
| `company` | string | Form submission | Company name |
| `lead_score` | number | n8n workflow | Computed lead score |
| `lead_tier` | string | n8n workflow | hot/warm/cold |
| `lead_source` | string | Form hidden field | Which lead magnet |
| `budget_range` | string | Form submission | Budget indicator |
| `timeline` | string | Form submission | Purchase timeline |
| `pages_visited` | array | Page view events | List of page paths |
| `forms_submitted` | array | Form events | List of form IDs |
| `content_interests` | array | Content events | Topics engaged with |
| `first_seen` | timestamp | First page view | Profile creation time |
| `last_seen` | timestamp | Latest event | Last activity time |
| `total_visits` | number | Page view count | Visit counter |

## Tracardi Resources to Configure

### 1. Event Types

Create these event types in Tracardi:
- `page_view`
- `form_interaction`
- `lead_submitted`
- `lead_magnet_interaction`
- `content_engagement`

### 2. Profiles

- Default profile type: `website_visitor`
- Merge rule: merge profiles by email when `lead_submitted` event fires
- Profile lifetime: 365 days of inactivity before archival

### 3. Segments

| Segment | Rule | Use Case |
|---|---|---|
| Calculator Users | `lead_source == "cost_calculator"` | Targeted follow-up |
| Comparison Researchers | `lead_source == "comparison_guide"` | Nurture sequence |
| Hot Leads | `lead_tier == "hot"` | Priority sales outreach |
| Abandoned Forms | `form_interaction.action == "abandoned"` | Retargeting |
| Repeat Visitors | `total_visits >= 3` | Loyalty messaging |

### 4. Journeys (Tracardi Flows)

**Journey 1: Lead Magnet Follow-Up**
```
Trigger: lead_submitted event
  → Wait 1 hour
  → Check: lead_tier == "hot"?
    → Yes: Send "Priority Consultation" email
    → No: Send "Thank You + Resources" email
  → Wait 2 days
  → Check: opened email?
    → Yes: Add to nurture sequence
    → No: Send follow-up with different subject
```

**Journey 2: Form Abandonment Recovery**
```
Trigger: form_interaction with action "abandoned"
  → Wait 30 minutes
  → Check: lead_submitted within 30 min?
    → Yes: End journey
    → No: Send "Did you forget something?" email
```

## Integration with n8n

n8n sends server-side events to Tracardi after processing form submissions:

```
POST https://tracardi.yourdomain.com/event
Headers:
  Content-Type: application/json
  X-Tracardi-Token: {{ TRACARDI_API_TOKEN }}
Body: { event payload as defined above }
```

## Implementation Status

### Code Implementation (BLU-141)

The following files implement Tracardi CDP tracking:

**WordPress Theme (bluespace):**
- `wp-content/themes/bluespace/inc/enqueue.php` — Injects `TRACARDI_API_URL` via `wp_localize_script`, adds Tracardi bootstrap to `<head>` via `bluespace_tracardi_bootstrap()` at priority 0. Define `TRACARDI_API_URL` constant in `wp-config.php`.
- `wp-content/themes/bluespace/assets/js/analytics.js` — Enhanced client-side tracker with all event types, UTM parsing, scroll depth tracking, PDF link tracking, CTA click tracking, and custom event listeners for form submissions, calculator steps, and conversions.

**Standalone Landing Pages:**
- `content/shared/tracardi-tracker.js` — Reusable Tracardi bootstrap and tracker for non-WordPress pages. Reads `window.TRACARDI_API_URL` (set via `<meta>` tag or inline script). Tracks page views, scroll depth, PDF downloads. Exports `window.tracardiHelpers` for inline page scripts.
- `content/lead-magnets/calculator/index.html` — Includes shared tracker, tracks `calculator_interaction` at each step (tools_selected, results_viewed, lead_form_shown), and tracks `form_submit` + `conversion` on lead capture.
- `content/lead-magnets/comparison/index.html` — Includes shared tracker, tracks `form_submit`, `pdf_download`, and `conversion` on guide download.
- `content/lead-magnets/thank-you/index.html` — Includes shared tracker, tracks `lead_magnet_interaction` (thank_you_page_viewed) and `conversion`.

**S3 Deployment:**
- `infra/sync-content-to-s3.js` — Updated `STATIC_DIRS` to include `content/lead-magnets/` and `content/shared/` directories. Added proper MIME types for `.html` and `.js` content.

### Event Types Implemented

| Event | WordPress | Calculator | Comparison | Thank-You |
|---|---|---|---|---|
| `page_view` | ✅ `analytics.js` init | ✅ Shared tracker auto | ✅ Shared tracker auto | ✅ Shared tracker auto |
| `form_submit` | ✅ Custom event listener | ✅ `submitLead()` | ✅ `submitLead()` | — |
| `pdf_download` | ✅ PDF link click listener | — | ✅ `submitLead()` | — |
| `calculator_interaction` | ✅ Custom event listener | ✅ Step tracking | — | — |
| `conversion` | ✅ Custom event listener | ✅ `submitLead()` | ✅ `submitLead()` | ✅ DOMContentLoaded |
| `content_engagement` | ✅ Scroll depth (25/50/75/100) | ✅ Shared tracker auto | ✅ Shared tracker auto | ✅ Shared tracker auto |
| `cta_click` | ✅ All `.btn` elements | — | — | — |

### Event Properties

All events include base properties: `page_url`, `page_path`, `page_title`, `referrer`. When UTM parameters are present in the URL, `utm_params` (object with source/medium/campaign/term/content) is attached. Additional type-specific properties per schemas above.

### Configuration Required (Post-Code)

1. **Tracardi Platform Setup:** Configure event source with CORS for your domain, create event types (`page_view`, `form_submit`, `pdf_download`, `calculator_interaction`, `conversion`, `content_engagement`, `cta_click`), set up merge rules to match profiles by email.
2. **WordPress Config:** Define `TRACARDI_API_URL` constant in `wp-config.php` pointing to your Tracardi API endpoint (e.g., `https://tracardi.yourdomain.com`).
3. **Standalone Pages:** Set `TRACARDI_API_URL` via inline script or `<meta name="tracardi-api-url">` tag (current fallback: `https://tracardi.bluespace.technology` — update for production).
4. **Dashboards:** Create Tracardi dashboards for funnel: visit → interact → convert.
5. **E2E Testing:** Verify events appear in Tracardi event stream using browser dev tools (POST to `/event` endpoint).

## Privacy & Compliance

- **Consent:** Tracardi tracking only after cookie consent (GDPR)
- **Data retention:** 365 days for profile data, 90 days for raw events
- **Anonymization:** IP addresses hashed before storage
- **Right to deletion:** Profile deletion API endpoint available
- **No PII in events:** Email stored in profile traits, not event properties
