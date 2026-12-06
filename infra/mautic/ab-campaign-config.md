# Mautic A/B Campaign Configuration

## Campaign Structure

### Campaign: Cold Outreach Wave 1
**Goal:** Book 3+ meetings from 50 Tier A prospects
**Duration:** 2 weeks
**A/B Split:** 50/50 (25 Template A, 25 Template B)

### Segment Setup

Create these segments in Mautic:

1. **Tier A - Cold Outreach**
   - Filter: Tags contains `cold_outreach` AND Tags contains `tier_A`
   - Expected size: 50 contacts

2. **Tier A - Template A Group**
   - Filter: Tags contains `template_a`
   - Expected size: 25 contacts

3. **Tier A - Template B Group**
   - Filter: Tags contains `template_b`
   - Expected size: 25 contacts

4. **Tier B - Nurture**
   - Filter: Tags contains `tier_B`
   - Expected size: 30 contacts

5. **Tier C - Nurture**
   - Filter: Tags contains `tier_C`
   - Expected size: 20 contacts

### Email Templates

#### Template A (Problem-Aware)
**Subject Line:** Quick question about {company} online presence

**Body:**
```
Hi {contactfield=firstname},

I noticed {contactfield=company} while researching {contactfield=industry} businesses in {contactfield=city}. Your website looks great, but I also noticed you are not collecting emails or running automated follow-ups.

We help businesses like yours set up marketing automation that runs on open-source tools -- so you own your data and are not locked into expensive SaaS subscriptions.

Most of our clients see 2-3x more leads from their existing website within 60 days.

Would you be open to a free 15-minute audit of your current marketing setup? No pitch -- just actionable insights.

Best,
{userfield=firstname}

---
{unsubscribe_text}
{your_agency_name} | {your_website}
You received this because we believe our services could help your business. Reply to opt out.
```

#### Template B (Outcome-Focused)
**Subject Line:** {contactfield=company} could be getting 2x more leads from your website

**Body:**
```
Hi {contactfield=firstname},

Your competitors in {contactfield=industry} are using marketing automation to turn website visitors into paying customers on autopilot.

We help local service businesses set up:
- Automated lead capture and follow-up
- Customer retention campaigns that run themselves
- Marketing that costs less than your current SaaS subscriptions

All built on open-source tools you own and control.

Would you be open to a free 15-minute audit to see what you are missing? No pitch -- just actionable insights.

Best,
{userfield=firstname}

---
{unsubscribe_text}
{your_agency_name} | {your_website}
You received this because we believe our services could help your business. Reply to opt out.
```

### Campaign Flow

```
Start
  |
  v
[Wait: 1 day after import]
  |
  v
[Send Email (A/B based on tag)]
  |
  v
[Wait: 3 days]
  |
  +--- If opened ---+
  |                 |
  v                 v
[Wait: 2 days]   [Send Follow-up]
  |                 |
  v                 v
[Send Follow-up]  [Wait: 3 days]
  |                 |
  v                 v
[Wait: 3 days]    [Send Final Email]
  |                 |
  v                 v
[Send Final Email] [Remove from campaign]
  |
  v
[Remove from campaign]
```

### Follow-up Emails

#### Follow-up 1 (Day 4)
**Subject:** Re: {original_subject}

```
Hi {contactfield=firstname},

Just following up on my previous email. I know you are busy running {contactfield=company}, so I will keep this brief.

Are you currently tracking where your leads come from or following up with website visitors automatically?

If not, I would love to show you how we set this up for businesses like yours in 15 minutes.

Best,
{userfield=firstname}

---
{unsubscribe_text}
```

#### Final Email (Day 10)
**Subject:** Last try -- marketing automation for {contactfield=company}

```
Hi {contactfield=firstname},

This is my last email -- I do not want to clutter your inbox.

If you ever want to explore how open-source marketing automation could help {contactfield=company} get more leads from your existing website, I am here.

In the meantime, here is a free resource: [Link to blog post or lead magnet]

Best,
{userfield=firstname}

---
{unsubscribe_text}
```

### Tracking Metrics

Track these in Mautic dashboard:

| Metric | Template A | Template B | Winner |
|--------|-----------|-----------|--------|
| Open Rate | | | |
| Click Rate | | | |
| Reply Rate | | | |
| Meeting Booked | | | |

### Success Criteria

- **Open rate:** > 40% (cold email benchmark)
- **Reply rate:** > 5%
- **Meeting booked:** 3+ from 50 Tier A prospects
