# Mautic Form Integration Architecture

## Overview

All lead capture forms on the agency website submit directly to the Mautic Contacts API. This document defines the integration patterns, form field mappings, and error handling strategies.

## Architecture Decision: Direct API vs Mautic Forms

**Decision:** Use Mautic's REST API directly from the frontend, not embedded Mautic forms.

**Rationale:**
- Full control over form UX and validation
- No iframe or cross-origin limitations
- Can implement custom styling matching our WordPress theme
- Easier to add Tracardi tracking events alongside form submission
- Can implement progressive profiling (multi-step forms)

**Tradeoff:** Requires handling CORS and API authentication. Mitigated by proxying through WordPress or using Mautic's public form endpoints.

## Integration Pattern

```
┌─────────────┐     ┌──────────────┐     ┌─────────────┐     ┌──────────────┐
│  WordPress   │────▶│  Mautic API  │────▶│    n8n       │────▶│  Frappe CRM  │
│  Form (JS)   │     │  (Contacts)  │     │  Webhook     │     │  (Lead)      │
└─────────────┘     └──────────────┘     └─────────────┘     └──────────────┘
       │                    │                    │
       │                    │                    │
       ▼                    ▼                    ▼
┌─────────────┐     ┌──────────────┐     ┌──────────────┐
│  Tracardi   │     │  Mautic      │     │  Email       │
│  (Events)   │     │  (Scoring)   │     │  Notification│
└─────────────┘     └──────────────┘     └──────────────┘
```

## Form Field Mappings

### Standard Lead Capture Form (Contact Page, All Pages)

| Form Field | Mautic Field | Type | Required | Validation |
|---|---|---|---|---|
| First Name | `firstname` | text | Yes | Min 2 chars |
| Last Name | `lastname` | text | Yes | Min 2 chars |
| Email | `email` | email | Yes | RFC 5322 |
| Company | `company` | text | No | — |
| Phone | `phone` | tel | No | E.164 format |
| Message | `message` | textarea | No | Max 2000 chars |
| Lead Source | `lead_source` | hidden | Yes | Auto-set per page |
| UTM Campaign | `utm_campaign` | hidden | No | From URL params |
| UTM Source | `utm_source` | hidden | No | From URL params |
| UTM Medium | `utm_medium` | hidden | No | From URL params |

### Cost Calculator Form (Lead Magnet)

| Form Field | Mautic Field | Type | Required | Notes |
|---|---|---|---|---|
| First Name | `firstname` | text | Yes | — |
| Last Name | `lastname` | text | Yes | — |
| Email | `email` | email | Yes | — |
| Company | `company` | text | No | B2B signal |
| Current Monthly Spend | `current_spend` | select | Yes | `<₦750,000`, `₦750,000-₦1,500,000`, `₦1,500,000-₦3,750,000`, `₦3,750,000+` |
| Team Size | `team_size` | select | Yes | `1-5`, `6-20`, `21-50`, `50+` |
| Tools Used | `tools_used` | multi-select | No | Comma-separated |
| Budget Range | `budget_range` | select | No | For lead scoring |
| Timeline | `timeline` | select | No | `within_30_days`, `within_90_days`, `within_6_months`, `just_researching` |
| Lead Source | `lead_source` | hidden | Yes | `cost_calculator` |
| Calculator Results | `calculator_results` | textarea | Yes | JSON string of results |

### Comparison Guide Download Form (Lead Magnet)

| Form Field | Mautic Field | Type | Required | Notes |
|---|---|---|---|---|
| First Name | `firstname` | text | Yes | — |
| Email | `email` | email | Yes | — |
| Company | `company` | text | No | — |
| Role | `role` | select | No | `founder`, `marketing_manager`, `developer`, `other` |
| Lead Source | `lead_source` | hidden | Yes | `comparison_guide` |

## API Integration Details

### Mautic Contact Creation

```javascript
// POST /api/contacts/new
const mauticPayload = {
  firstname: formData.firstName,
  lastname: formData.lastName,
  email: formData.email,
  company: formData.company,
  phone: formData.phone,
  lead_source: formData.leadSource,
  utm_campaign: formData.utmCampaign,
  utm_source: formData.utmSource,
  utm_medium: formData.utmMedium,
  // Custom fields (must be created in Mautic first)
  current_spend: formData.currentSpend,
  team_size: formData.teamSize,
  tools_used: formData.toolsUsed,
  budget_range: formData.budgetRange,
  timeline: formData.timeline,
  calculator_results: formData.calculatorResults
};
```

### Error Handling Strategy

1. **Network Error:** Retry with exponential backoff (3 attempts max), then show fallback message with email alternative
2. **Validation Error (400):** Display field-level errors from Mautic response
3. **Duplicate Contact (409):** Update existing contact instead of creating new one
4. **Rate Limit (429):** Queue submission, retry after `Retry-After` header
5. **Server Error (5xx):** Queue submission, retry with backoff

### CORS Configuration

Mautic must be configured to accept requests from the WordPress domain:

```php
// In Mautic's local.php or .env
CORS_ALLOW_ORIGIN="https://yourdomain.com"
```

Alternatively, proxy through WordPress:

```php
// WordPress REST API endpoint
add_action('rest_api_init', function() {
  register_rest_route('agency/v1', '/submit-form', [
    'methods' => 'POST',
    'callback' => 'proxy_to_mautic',
    'permission_callback' => '__return_true',
  ]);
});
```

## Mautic Custom Fields Required

Create these custom fields in Mautic before deploying forms:

| Label | Alias | Type | Group |
|---|---|---|---|
| Lead Source | `lead_source` | text | Contact Info |
| Current Monthly Spend | `current_spend` | select | Lead Qualification |
| Team Size | `team_size` | select | Lead Qualification |
| Tools Currently Used | `tools_used` | textarea | Lead Qualification |
| Budget Range | `budget_range` | select | Lead Qualification |
| Timeline | `timeline` | select | Lead Qualification |
| Calculator Results | `calculator_results` | textarea | Lead Qualification |
| Role | `role` | select | Contact Info |

## Mautic Campaign Trigger

Configure Mautic to trigger the n8n webhook via campaign:

1. Create campaign: "Website Form Submission"
2. Trigger: "Contact form submitted" (any form)
3. Action: "Send webhook" → POST to `https://n8n.yourdomain.com/webhook/mautic-form-submission`
4. Payload: Include contact ID and all form fields

## Security Considerations

- **Honeypot field:** Add invisible `website` field to all forms to catch bots
- **Rate limiting:** Max 5 submissions per IP per hour
- **CSRF tokens:** Include token in all form submissions
- **Input sanitization:** Sanitize all fields before sending to Mautic
- **No secrets in frontend:** Use WordPress proxy for API calls, never expose Mautic API keys in client-side code
