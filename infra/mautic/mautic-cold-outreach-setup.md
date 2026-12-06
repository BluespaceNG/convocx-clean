# Mautic Configuration Guide for Cold Outreach

## Prerequisites

- Mautic v5 running via docker-compose
- SMTP relay configured (Amazon SES recommended)
- DNS records set up (SPF, DKIM, DMARC) -- see [DNS Guide](dns-email-authentication.md)
- Admin access to Mautic UI

---

## Step 1: Initial Mautic Setup

### 1.1 Access Mautic
Navigate to `https://mautic.yourdomain.com` and complete the initial setup wizard:
- Create admin account
- Set site URL to `https://mautic.yourdomain.com`
- Configure timezone to match your business hours

### 1.2 Configure Email Settings

Go to **Settings → Configuration → Email Settings**:

| Setting | Value |
|---|---|
| Mailer Transport | `Amazon SES` (or `SMTP` for Zoho/Stalwart) |
| SMTP Host | `email-smtp.us-east-1.amazonaws.com` (SES) or `smtp.zoho.com` (Zoho) |
| SMTP Port | `587` (TLS) or `465` (SSL) |
| SMTP Username | SES SMTP credentials or Zoho email |
| SMTP Password | SES SMTP password or Zoho app password |
| From Email | `noreply@outreach.yourdomain.com` |
| From Name | Your Agency Name |

### 1.3 Test Email Configuration

Go to **Settings → Configuration → Email Settings → Test Connection**:
- Send a test email to your own address
- Verify it arrives in inbox (not spam)
- Check email headers for SPF=pass, DKIM=pass, DMARC=pass

---

## Step 2: Create Custom Fields

Go to **Settings → Custom Fields → Contact**:

| Label | Alias | Type | Group | Required |
|---|---|---|---|---|
| Prospect Tier | `prospect_tier` | select | Segmentation | No |
| Email Verified | `email_verified` | boolean | Segmentation | No |
| Company | `company` | text | Contact Info | No |
| Industry | `industry` | text | Contact Info | No |
| City | `city` | text | Contact Info | No |
| Website | `prospect_website` | url | Contact Info | No |
| LinkedIn | `linkedin_url` | url | Contact Info | No |
| Campaign Group | `campaign_group` | select | Campaign | No |
| Notes | `prospect_notes` | textarea | Contact Info | No |

**Select field options**:
- `prospect_tier`: `A`, `B`, `C`
- `campaign_group`: `template_a`, `template_b`, `not_targeted`

---

## Step 3: Import Prospects

### 3.1 Prepare CSV

Use the generated prospect CSV (see [Prospect Import CSV](prospect-import.csv)). Ensure columns match Mautic field aliases:

```csv
email,firstname,lastname,company,industry,city,prospect_tier,email_verified,prospect_website,linkedin_url,campaign_group
john@aceplumbing.com,John,Smith,Ace Plumbing Co,Plumbing,Austin TX,A,true,aceplumbing.com,linkedin.com/in/johnsmith-ace,template_a
```

### 3.2 Import via Mautic UI

1. Go to **Contacts → Import**
2. Upload the CSV file
3. Map columns to Mautic fields
4. Set import mode to **Create new contacts** (not update)
5. Start import
6. Verify import completed successfully

### 3.3 Verify Import

- Go to **Contacts** and verify 100 contacts exist
- Filter by `prospect_tier` to confirm segmentation
- Spot-check a few contacts for data accuracy

---

## Step 4: Create Segments

Go to **Segments → New**:

### Segment 1: Tier A Prospects
- **Name**: `Tier A - High Fit`
- **Filters**:
  - `prospect_tier` = `A`
  - `email_verified` = `true`

### Segment 2: Tier B Prospects
- **Name**: `Tier B - Medium Fit`
- **Filters**:
  - `prospect_tier` = `B`
  - `email_verified` = `true`

### Segment 3: Tier C Prospects
- **Name**: `Tier C - Lower Fit`
- **Filters**:
  - `prospect_tier` = `C`
  - `email_verified` = `true`

### Segment 4: A/B Test Group A
- **Name**: `A/B Test - Template A`
- **Filters**:
  - `campaign_group` = `template_a`
  - `email_verified` = `true`

### Segment 5: A/B Test Group B
- **Name**: `A/B Test - Template B`
- **Filters**:
  - `campaign_group` = `template_b`
  - `email_verified` = `true`

---

## Step 5: Create Email Templates

Go to **Emails → New → Template Email**:

### Template A: Problem-Aware

- **Name**: `Cold Outreach - Template A (Problem-Aware)`
- **Subject**: `Quick question about {company} online presence`
- **Body**:

```html
Hi {firstname},

I noticed {company} while researching {industry} businesses in {city}. Your website looks great, but I also noticed you are not collecting emails or running automated follow-ups.

We help businesses like yours set up marketing automation that runs on open-source tools -- so you own your data and are not locked into expensive SaaS subscriptions.

Most of our clients see 2-3x more leads from their existing website within 60 days.

Would you be open to a free 15-minute audit of your current marketing setup? No pitch -- just actionable insights.

Best,
[Your Name]
[Agency Name]

---
You are receiving this email because we identified {company} as a local business that could benefit from marketing automation.
<a href="{unsubscribe_url}">Unsubscribe</a> if you do not wish to receive these emails.
```

### Template B: Outcome-Focused

- **Name**: `Cold Outreach - Template B (Outcome-Focused)`
- **Subject**: `{company} could be getting 2x more leads from your website`
- **Body**:

```html
Hi {firstname},

Your competitors in {industry} are using marketing automation to turn website visitors into paying customers on autopilot.

We help local service businesses set up:
- Automated lead capture and follow-up
- Customer retention campaigns that run themselves
- Marketing that costs less than your current SaaS subscriptions

All built on open-source tools you own and control.

Would you be open to a free 15-minute audit to see what you are missing? No pitch -- just actionable insights.

Best,
[Your Name]
[Agency Name]

---
You are receiving this email because we identified {company} as a local business that could benefit from marketing automation.
<a href="{unsubscribe_url}">Unsubscribe</a> if you do not wish to receive these emails.
```

**Important**: The `{unsubscribe_url}` token is required for CAN-SPAM compliance. Mautic provides this automatically.

---

## Step 6: Create A/B Test Campaign

Go to **Campaigns → New**:

### Campaign: First Wave A/B Test

- **Name**: `Cold Outreach - First Wave A/B Test`
- **Publish Date**: Set to launch date

#### Campaign Structure:

```
[Start]
    │
    ▼
[Add to Segment: A/B Test - Template A] ──► [Send Email: Template A]
                                                    │
                                                    ▼
                                            [Wait: 4 days]
                                                    │
                                                    ▼
                                    [Decision: Opened email?]
                                    /                    \
                              Yes /                      \ No
                                  /                        \
                                 ▼                          ▼
                          [Tag: engaged]            [Send Follow-up 1]
                                                          │
                                                          ▼
                                                  [Wait: 4 days]
                                                          │
                                                          ▼
                                                  [Decision: Opened?]
                                                  /              \
                                            Yes /                \ No
                                                /                  \
                                               ▼                    ▼
                                        [Tag: engaged]      [Send Follow-up 2]
```

#### Campaign Events:

1. **Trigger**: Contact is added to segment `A/B Test - Template A`
2. **Action**: Send email `Cold Outreach - Template A (Problem-Aware)`
3. **Wait**: 4 days
4. **Decision**: Contact opened email?
   - Yes → Add tag `engaged`
   - No → Send follow-up email (create follow-up email template)
5. **Wait**: 4 days (after follow-up)
6. **Decision**: Contact opened follow-up?
   - Yes → Add tag `engaged`
   - No → Send final follow-up email

**Repeat the same campaign structure for Template B**, assigning contacts from the `A/B Test - Template B` segment.

---

## Step 7: Configure Bounce Handling

Go to **Settings → Configuration → Email Settings**:

- **Bounce Handling**: Enable
- **Bounce Mailbox**: Configure a dedicated bounce mailbox (e.g., `bounces@outreach.yourdomain.com`)
- **Monitored Inbox**: Set up IMAP access to bounce mailbox

### Bounce Processing Rules:

| Bounce Type | Action |
|---|---|
| Hard bounce | Mark contact as `email_verified = false`, remove from campaign |
| Soft bounce | Retry up to 3 times, then treat as hard bounce |
| Complaint | Immediately unsubscribe contact, mark as `do_not_contact` |

---

## Step 8: Enable Tracking

Go to **Settings → Configuration → Tracking Settings**:

- **Track emails**: Enabled
- **Track hits**: Enabled
- **Track contact IP addresses**: Enabled (for geo-location)
- **Do not track internal IPs**: Add your office IP range

### Tracking Pixel

Mautic automatically adds a tracking pixel to all emails. Verify it works:
1. Send a test email to yourself
2. Open the email
3. Check the contact record in Mautic -- should show "Email opened" event

---

## Step 9: Launch Campaign

### Pre-Launch Checklist:

- [ ] DNS records verified (SPF, DKIM, DMARC)
- [ ] SMTP connection tested
- [ ] 100 prospects imported and verified
- [ ] Segments populated correctly
- [ ] Email templates reviewed and tested
- [ ] Campaign configured with correct segments
- [ ] Unsubscribe links working
- [ ] Bounce handling configured
- [ ] Tracking enabled

### Launch:

1. Go to **Campaigns → Cold Outreach - First Wave A/B Test**
2. Click **Publish**
3. Monitor the campaign dashboard for:
   - Emails sent count
   - Open rate
   - Click rate
   - Bounce rate

### Post-Launch Monitoring:

- Check campaign dashboard daily for first week
- Monitor bounce rate -- if > 5%, pause and investigate
- Track unsubscribe rate -- if > 2%, review email content
- Review A/B test results after 7 days

---

## Step 10: Analyze Results

After 7-14 days:

1. Go to **Campaigns → [Campaign Name] → View Results**
2. Compare Template A vs Template B:
   - Open rate
   - Click rate
   - Reply rate (manual tracking)
   - Unsubscribe rate
3. Determine winner based on reply rate (primary metric)
4. Apply winning template to remaining prospects

### Reporting Dashboard:

Create a custom dashboard in Mautic:
- **Emails sent**: Total count
- **Open rate**: Percentage
- **Bounce rate**: Percentage (alert if > 5%)
- **Unsubscribe rate**: Percentage (alert if > 2%)
- **Engaged contacts**: Count of contacts with `engaged` tag
