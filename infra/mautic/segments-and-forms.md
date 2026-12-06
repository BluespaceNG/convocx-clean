# Mautic Segment Configuration
# Create these segments in Mautic admin UI at /s/segments/new

## Segment: Cost Calculator Leads
- **Name:** Cost Calculator Leads
- **Alias:** `cost_calculator`
- **Description:** Users who submitted the marketing stack cost calculator form
- **Filters:**
  - Field: `lead_source` | Operator: `equals` | Value: `cost_calculator`
  - OR Field: `tags` | Operator: `has` | Value: `cost_calculator`
- **Public:** No

## Segment: PDF Download Leads
- **Name:** PDF Download Leads
- **Alias:** `pdf_download`
- **Description:** Users who requested the open-source vs SaaS comparison guide
- **Filters:**
  - Field: `lead_source` | Operator: `equals` | Value: `comparison_pdf`
  - OR Field: `tags` | Operator: `has` | Value: `comparison_pdf`
- **Public:** No

## Segment: Website Visitors
- **Name:** Website Visitors
- **Alias:** `website`
- **Description:** General website contacts (contact form submissions, page views)
- **Filters:**
  - Field: `lead_source` | Operator: `equals` | Value: `website`
  - OR Field: `tags` | Operator: `has` | Value: `website`
  - OR Field: `lead_source` | Operator: `empty` | Value: ``
- **Public:** No

---

# Mautic Form Configuration

## Form: Cost Calculator Lead Capture
- **Name:** Cost Calculator Lead Capture
- **Description:** Embedded form on the cost calculator page
- **Submit action:** Post to webhook endpoint

### Form Fields
1. **First Name** (text, required)
2. **Email** (email, required)
3. **Phone** (tel)
4. **Company** (text)
5. **Company Size** (select: 1-10, 11-50, 51-200, 201-500, 500+)
6. **Email Volume** (hidden, set by calculator)
7. **Calculator Results** (hidden, JSON string)

### Submit Action
- **Type:** Webhook
- **Webhook URL:** `https://n8n.yourdomain.com/webhook/process-mautic-lead`
- **Method:** POST
- **Timeout:** 30s

---

# Mautic Webhooks (n8n Integration)

## Webhook: Lead Capture Pipeline
- **Name:** Lead Capture Pipeline
- **Webhook URL:** `https://n8n.yourdomain.com/webhook/process-mautic-lead`
- **Trigger:** Form Submit
- **Categories:** Lead Management

---

# Custom Fields to Create in Mautic

1. **lead_source** (text) — Identifies which lead magnet or form captured the contact
2. **calculator_results** (textarea) — JSON payload from cost calculator submission
3. **company_size** (select) — 1-10, 11-50, 51-200, 201-500, 500+
4. **email_volume** (select) — Monthly email volume tier
5. **lead_score** (number) — Computed lead score from n8n
6. **lead_tier** (select) — cold, lukewarm, warm, hot
7. **nurture_status** (select) — not_enrolled, enrolled, completed, unsubscribed
