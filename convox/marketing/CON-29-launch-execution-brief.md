# ConvoCX Launch Day Execution Brief

**Issue:** [CON-29](/CON/issues/CON-29) Execute Launch Day Directory Submissions & Social Posts
**Parent:** [CON-24](/CON/issues/CON-24) Launch Distribution & Promotion
**Date:** Launch Day
**Status:** Ready for execution

---

## Critical Pre-Flight Check

**BLOCKER WARNING:** The convocx.com website is a single-page SPA. `/pricing`, `/about`, `/privacy`, `/terms`, and `/blog` all redirect to the same landing page. Many directories require dedicated URLs for these pages. You will be rejected or flagged as incomplete if:

- Pricing page URL returns the homepage content
- Privacy policy URL doesn't exist as a separate page
- No dedicated blog post page for the launch announcement

**Recommended immediate action:** Create a [CON-xx] child issue for the Designer & Frontend Lead to deploy proper `/pricing`, `/privacy`, `/terms`, and `/blog/introducing-convocx` pages. These can be simple pages — even static HTML in the docker/landing directory.

**Minimum viable pages needed before submissions:**
1. `https://convocx.com/pricing` — dedicated pricing page (not homepage anchor)
2. `https://convocx.com/privacy` — privacy policy page
3. `https://convocx.com/terms` — terms of service page
4. `https://convocx.com/blog/introducing-convocx` — launch blog post

---

## Part 1: Social Media Posts (Ready to Copy-Paste)

### Schedule

| Time (WAT) | Platform | Action |
|-------------|----------|--------|
| 8:00 AM | Twitter/X | Launch thread (7 tweets) |
| 8:30 AM | LinkedIn (founder) | Long-form launch post |
| 9:00 AM | LinkedIn (company page) | Company announcement + repost |
| 9:30 AM | Hacker News | Show HN post |
| 10:00 AM | Reddit r/SaaS | Launch announcement |
| 10:30 AM | WhatsApp groups | Short announcement |
| 11:00 AM | Telegram groups | Long announcement |
| 12:00 PM | Reddit r/startups | Monthly share thread |
| 2:00 PM | Indie Hackers | Maker story + product page |
| 5:00 PM | Twitter/X | Reply to comments, engage |

---

### Twitter/X — Launch Thread (7 tweets)

**Tweet 1 (Hook):**
```
We got tired of switching between 5 apps to reply to customers.

So we built ConvoCX — one inbox for WhatsApp, Telegram, email, and social DMs.

🧵 Here's what we built and why:
```

**Tweet 2 (The Problem):**
```
The problem:
- WhatsApp messages here
- Instagram DMs there
- Emails in another tab
- Twitter DMs somewhere else

If you run a business, you're context-switching all day. Messages get missed. Customers get ignored.

The tools that solve this (Intercom, Zendesk) cost $50-150/seat/month.
```

**Tweet 3 (The Solution):**
```
ConvoCX is the middle ground:

✅ Multi-channel — WhatsApp, Telegram, email, social
✅ Affordable — free Starter plan, $29/mo for small teams
✅ Quick setup — connect a channel in 30 seconds
✅ You own your data

Built on a battle-tested open-source channel engine.
```

**Tweet 4 (Features):**
```
What you get:

📥 Unified inbox — every message in one place
👥 Team collaboration — assign, note, resolve
⚡ Real-time sync — messages appear instantly
🔄 Canned responses — save & reuse common replies
📊 Analytics — response times, channel metrics

No per-seat pricing. No hidden fees.
```

**Tweet 5 (Pricing):**
```
Pricing:

🆓 Starter — Free (1 channel, 1 user)
📈 Growth — $29/mo (5 channels, 5 users)
🏢 Business — $99/mo (Unlimited everything)

No credit card for the free plan. Cancel anytime.

For teams that don't need an enterprise contract to talk to customers.
```

**Tweet 6 (Credibility):**
```
Under the hood: Portal handles the channels. We built the dashboard, billing, onboarding, and API layer on top.

Built by @BluespaceNG — open-source marketing infrastructure for African businesses.

AGPL-safe architecture. REST API boundary. You own your data.
```

**Tweet 7 (CTA):**
```
Try ConvoCX free:

🔗 convocx.com

Connect your first channel in 30 seconds. Reply to every message from one place. Never miss a customer conversation again.

RT if you know someone still switching tabs to reply to customers 🙏
```

---

### LinkedIn — Founder/Personal Post

**Headline:** We Built the Unified Inbox Teams Deserve — Meet ConvoCX

```
If your team talks to customers across WhatsApp, Telegram, email, and social media, you know the drill: five tabs open, messages everywhere, and something always falls through.

The tools that solve this problem — Intercom, Zendesk — are built for enterprises. $50-150 per seat per month. That's not sustainable for a small business or agency.

So we built ConvoCX.

What it is: A unified messaging inbox that brings WhatsApp, Telegram, email, Facebook, Instagram, and Twitter/X messages into one place.

Why it's different:
→ Multi-channel from day one — not just WhatsApp
→ Free Starter plan — no credit card, no time limit
→ $29/mo for small teams — not $50/seat
→ Connect a channel in 30 seconds — no dev team needed
→ Self-hosted, open-source DNA — built on Portal
→ You own your data — no vendor lock-in

Who it's for: Small businesses, agencies, e-commerce shops, support teams, and solopreneurs managing customer conversations across multiple channels.

The tech: Portal handles the channel connectivity (WhatsApp Business API, Telegram Bot API, Meta Graph API, email IMAP/SMTP). We built the dashboard, billing, onboarding, and API layer on top. AGPL-safe architecture with a REST API boundary.

Pricing:
- Starter: Free (1 channel, 1 user)
- Growth: $29/mo (5 channels, 5 users)
- Business: $99/mo (Unlimited)

Try it free → convocx.com

Built by the team at Bluespace Technology. We build open-source marketing infrastructure for African businesses.

I'd love your feedback. What messaging channels does your team use most?
```

---

### LinkedIn — Company Page Post

**Headline:** Meet ConvoCX — The Unified Inbox Built for Teams, Not Enterprises

```
Bluespace Technology ships a new product: ConvoCX.

One inbox. Every channel. WhatsApp, Telegram, email, and social DMs — all in one place. Free Starter plan. Connect a channel in 30 seconds. No credit card required.

Try it at convocx.com
```

---

### Hacker News — Show HN

**Title:** Show HN: ConvoCX — One inbox for WhatsApp, Telegram, email, and social DMs

```
We built ConvoCX to solve a problem our marketing agency clients kept complaining about: managing customer conversations across 5+ messaging apps.

It's a unified inbox — connect your WhatsApp, Telegram, email, Facebook, Instagram, and Twitter/X accounts, and all messages appear in one dashboard. Reply from any channel without switching tabs.

Under the hood: Portal (AGPL, open-source) handles the channel connectors. We run it as a separate microservice behind a REST API boundary and built our own dashboard, billing, and onboarding on top. Proprietary TypeScript + React frontend, Express API, PostgreSQL.

Pricing: Free (1 channel), $29/mo (5 channels, 5 users), $99/mo (unlimited). No per-seat pricing.

We're targeting small businesses and agencies in Africa first (Nigeria, via Paystack billing), expanding globally.

Would love feedback — especially on the AGPL API boundary architecture, onboarding experience, and what channels we should prioritize next.
```

---

### Reddit — r/SaaS Post

**Title:** We built ConvoCX — one inbox for WhatsApp, Telegram, email, and social DMs (free plan, no CC required)

```
What: ConvoCX is a unified inbox that connects WhatsApp, Telegram, email, Facebook, Instagram, and Twitter/X into a single dashboard. Reply to every customer message from one place.

Why: We're a marketing agency and our clients kept telling us they're drowning in messaging apps. The tools that solve this (Intercom, Zendesk) cost $50-150/seat/month. There was no affordable middle ground.

Tech stack: Portal (open-source, AGPL) handles the channel connectivity behind a REST API boundary. We built the dashboard, billing, and onboarding layer as a proprietary TypeScript/React app.

Pricing:
- Free (1 channel, 1 user)
- $29/mo (5 channels, 5 users)
- $99/mo (Unlimited)

Try it: https://convocx.com

Would love feedback from this community — especially on pricing, onboarding flow, and which channels we should add next.
```

---

### Reddit — r/SideProject Post

**Title:** I built ConvoCX — a unified inbox for WhatsApp, Telegram, email, and social DMs

```
My agency clients kept complaining about jumping between 5+ apps to reply to customers. The tools that solve this (Intercom, Zendesk) are $50-150/seat.

So I built ConvoCX — one inbox for WhatsApp, Telegram, email, FB, IG, and Twitter/X.

Tech: Portal (open-source) handles channels behind a REST API boundary. Custom React + Express dashboard on top. PostgreSQL + Redis. Docker Compose deploy.

Pricing: Free (1 channel) / $29/mo (5 channels) / $99/mo (unlimited)
Try it: convocx.com

What channels would you add next? SMS? Slack? Line?
```

---

### WhatsApp Groups — Short Announcement

```
🚀 We just launched ConvoCX — one inbox for WhatsApp, Telegram, email, and social DMs.

Connect your channels, see all messages in one place, reply without switching tabs.

Free plan available: convocx.com
```

### Telegram Groups — Long Announcement

```
Hey everyone! 👋

We just shipped something we've been working on: ConvoCX — a unified messaging inbox for teams.

If you manage customer conversations across WhatsApp, Telegram, email, Instagram, and Twitter, ConvoCX brings them all into one place. No more switching between 5 apps to reply to one customer.

What it does:
- Connect WhatsApp, Telegram, email, and social DMs
- See every message in one unified inbox
- Reply from any channel without switching
- Assign conversations to team members
- Real-time sync across your team

Pricing:
- Free Starter plan (1 channel, 1 user)
- Growth: $29/mo (5 channels, 5 users)
- Business: $99/mo (Unlimited)

Try it free: convocx.com

Built by Bluespace Technology, powered by Portal. We'd love your feedback!
```

---

## Part 2: Directory Submission Execution Guide

### Pre-submission Checklist

- [ ] **Accounts ready:** Create accounts on all target directories before submission day. Many have email verification flows.
- [ ] **Assets ready:**
  - [ ] Logo PNG (200x200px, transparent bg) — use `https://convocx.com/logo.svg`
  - [ ] 5 screenshots (1280x800px): inbox view, channel connection flow, team collaboration, settings, analytics
  - [ ] Demo video/GIF (60-90 seconds) — screen recording of connecting a channel and replying
  - [ ] Founder name, role, Twitter, LinkedIn (for PH maker profile)
  - [ ] Support email: hello@convocx.com
  - [ ] Social proof / user counts (if any)
- [ ] **Copy ready:** Use variant descriptions from the submission tracker CSV (`convox/marketing/CON-29-submission-tracker.csv`)
- [ ] **Pricing page live** on `/pricing` (BLOCKER — currently missing)
- [ ] **Privacy policy live** on `/privacy` (BLOCKER — currently missing)
- [ ] **Blog post live** on `/blog/introducing-convocx` (BLOCKER — currently missing)

### Round 1 — Launch Day (5 submissions + Product Hunt Ship)

| # | Directory | URL | Time Est. |
|---|-----------|-----|-----------|
| 1 | Product Hunt (Ship/Upcoming) | producthunt.com/ship | 15 min |
| 2 | BetaList | betalist.com/submit | 10 min |
| 3 | AlternativeTo | alternativeto.net/software/_/add/ | 10 min |
| 4 | SaaSHub | saashub.com/submit | 10 min |
| 5 | Indie Hackers | indiehackers.com | 15 min |

### Round 2 — Week 1 (16 submissions)

G2, Capterra, SaaSworthy, GetApp, TrustRadius, F6S, Stackshare, DevHunt, Peerlist, Wellfound, Crunchbase, PitchWall, Launching Next, StartupBuffer, Uneed, 10words

### Round 3 — Week 2 (10 submissions)

TAAFT, Futurepedia, Toolify, AI Tools Directory, TopAI.tools, Insiderapps, SideProjectors, Business Software, SaaS Invaders, Fazier

### Per-Submission Workflow

1. Open the tracker CSV, find the directory row
2. Create account / login
3. Copy the pre-filled short and long descriptions from the tracker
4. Upload logo and screenshots
5. Select categories and tags from the tracker
6. Paste the product URL (https://convocx.com) and any sub-page URLs
7. Submit
8. Log the submission date in the tracker CSV
9. Once approved: verify backlink with `curl -sIL <listing-url> | grep -i rel=`

---

## Part 3: Product Hunt Preparation

### PH Ship (Upcoming) Listing

1. Go to https://producthunt.com/ship
2. Create "Upcoming" page with:
   - **Name:** ConvoCX
   - **Tagline:** One inbox for every customer conversation
   - **Website:** https://convocx.com
   - **Categories:** Customer Service, SaaS, Messaging, Productivity
   - **Short description:** Connect WhatsApp, Telegram, email, and social DMs — reply from one place. Free Starter plan. No credit card required.
   - **Topics:** messaging, customer-support, whatsapp, telegram, saas

### PH Launch Day Preparation

**3-week warm-up (start ASAP):**
- Day -21 to -14: Upvote + comment on 3 launches/day, follow 100+ active makers
- Day -14: Create PH Ship (Upcoming) page, drive traffic for notify subscribers
- Day -7: Draft launch-day assets

**Launch day assets to prepare:**
- **Tagline (60 chars max):** "One inbox for every customer conversation"
- **Description (260 chars max):** "ConvoCX is the unified inbox for teams that talk to customers. Connect WhatsApp, Telegram, email, Facebook, Instagram, and Twitter/X — reply from one place. Free Starter plan with no credit card. Growth from $29/mo."
- **Gallery images:** 5 images at 1270x760px — (1) unified inbox view, (2) channel connection flow, (3) team collaboration, (4) analytics dashboard, (5) onboarding wizard
- **Demo GIF/video:** 60-90 seconds, show connect → message arrives → reply
- **First comment (you post this immediately):** 

```
Hey Product Hunt! 👋

I'm [founder name], founder of ConvoCX. I built this because our agency clients in Nigeria were drowning in messaging apps — WhatsApp here, Telegram there, email somewhere else, Instagram DMs buried.

The tools that solve this (Intercom, Zendesk) cost $50-150/seat/month. Small teams can't afford that. So we built the middle ground.

ConvoCX connects WhatsApp, Telegram, email, Facebook, Instagram, and Twitter/X into one inbox. Built on an open-source channel engine (open source, 25k+ GitHub stars) with a proprietary React dashboard. AGPL-safe architecture.

**What to try first:**
1. Sign up (no credit card) — convocx.com
2. Connect a channel — takes 30 seconds
3. Send a test message — it appears instantly in your inbox
4. Try team collaboration — assign a conversation, leave an internal note

**Pricing:**
- Starter: Free (1 channel, 1 user)
- Growth: $29/mo (5 channels, 5 users)
- Business: $99/mo (unlimited)

This is v0.1.0 — we're shipping fast. SMS, Slack, and Line are next on the roadmap. We'll be posting updates here.

I'd love your honest feedback — what channels do you need? What would make onboarding better? Drop it in the comments.
```

**Launch rules:**
- Launch Tuesday/Wednesday/Thursday at 12:01 AM Pacific Time
- Never ask for upvotes — ask for feedback
- Reply to every comment within 30 minutes
- Share link to: Twitter/X thread, LinkedIn post, email list, Slack/Discord communities
- Don't message strangers asking for support

---

## Part 4: Technical Setup Tasks

These require server/DNS access — delegate to Founding Engineer or DevOps.

### Google Search Console Setup

1. The `google-site-verification` meta tag exists in index.html but contains placeholder `GSC_VERIFICATION_TOKEN`
2. Option A (recommended): Go to [Google Search Console](https://search.google.com/search-console) → Add Property → URL prefix → `https://convocx.com` → DNS TXT record verification
3. After verification, submit `/sitemap.xml` in the Sitemaps section
4. Request indexing for: `https://convocx.com/`, `https://convocx.com/pricing`, `https://convocx.com/blog`

### Bing Webmaster Tools

1. Go to [Bing Webmaster Tools](https://www.bing.com/webmasters)
2. Add `https://convocx.com`
3. Import from Google Search Console (fastest method)
4. Submit sitemap

### llms.txt

Already exists at `convox/docker/landing/llms.txt` and `llms-full.txt`. Verify accessible:
- `https://convocx.com/llms.txt` (should return the file content directly, not the SPA)
- If the SPA routing catches these, add a rewrite exception in nginx.conf for `.txt` files

### Welcome Email Automation (Mautic/ConvertKit)

Deferred to a child issue — this needs email platform access and sequence design. See [CON-24](/CON/issues/CON-24) for the original sequence specifications.

---

## Part 5: Tracker File

The populated submission tracker is at:
`convox/marketing/CON-29-submission-tracker.csv`

It contains 42 rows with:
- Directory name and submission URL
- Pre-filled short descriptions (200 chars)
- Pre-filled long descriptions (per directory type variant)
- Recommended tags and categories
- Submission notes and tips

Update the `Status` and `Live URL` columns as you complete each submission.

---

## Done Criteria

- [ ] All 5 Round 1 directories submitted
- [ ] All 7 tweets posted on launch day
- [ ] LinkedIn founder post published
- [ ] LinkedIn company page post published
- [ ] Hacker News Show HN posted
- [ ] Reddit r/SaaS and r/SideProject posts published
- [ ] WhatsApp and Telegram community announcements sent
- [ ] Product Hunt Ship (Upcoming) listing created
- [ ] GSC verification completed
- [ ] Sitemap submitted to GSC and Bing
- [ ] Submission tracker CSV updated with dates and statuses

---

## Dependencies & Blockers

| Blocker | Owner | Action Needed |
|---------|-------|---------------|
| No dedicated `/pricing` page | Designer & Frontend Lead | Deploy a pricing page at convocx.com/pricing |
| No `/privacy` and `/terms` pages | Designer & Frontend Lead | Deploy policy pages |
| No `/blog/introducing-convocx` page | Growth Marketer + Frontend Lead | Create and deploy launch blog post |
| GSC verification token placeholder | Founding Engineer / DevOps | Replace with real token or use DNS method |
| Demo video/GIF not created | Growth Marketer / Designer | Record 60-90s product demo |
| Product screenshots not prepared | Growth Marketer / QA | Capture 5 screenshots at 1280x800px |

---

## Files Created

| File | Purpose |
|------|---------|
| `convox/marketing/CON-29-submission-tracker.csv` | Populated directory submission tracker with pre-filled copy |
| `convox/marketing/CON-29-launch-execution-brief.md` | This document — step-by-step launch execution guide |
