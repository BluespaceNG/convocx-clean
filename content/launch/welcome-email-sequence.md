# ConvoCX — Welcome Email Sequence

4-email automated sequence for new signups. Triggers on account creation.

**Platform:** Mautic (self-hosted via Bluespace infra) or ConvertKit (fallback)
**Sender:** ConvoCX <hello@convocx.com>
**Reply-to:** hello@convocx.com

---

## Email 1: Welcome / Onboarding (Sent immediately on signup)

**Subject:** Welcome to ConvoCX — let's get your first channel connected 🚀

**Preview text:** Connect WhatsApp, Telegram, or email in 30 seconds.

---

Hey {{contact.firstname}},

Welcome to ConvoCX. Your unified inbox is ready.

You just took the first step toward one inbox for every customer conversation. No more switching between apps. No more missed messages.

**Here's what to do next (takes 30 seconds):**

1. Go to your dashboard: [app.convocx.com](https://app.convocx.com)
2. Click **"Connect a Channel"**
3. Choose WhatsApp, Telegram, or Email
4. Follow the 2-step setup

Once connected, your messages will start flowing into your inbox immediately.

**Your plan:** Starter (Free) — 1 channel, 1 user, 50 conversations/day. No credit card. No time limit.

If you need more channels or team members, upgrade anytime:
- Growth — ₦7,900/mo (5 channels, 5 users)
- Business — ₦19,500/mo (Unlimited everything)

Need help? Reply to this email or hit us up on WhatsApp. We're real people and we reply fast.

— Team ConvoCX

P.S. Built by Bluespace Technology. Open-source DNA. You own your data.

---

## Email 2: Feature Highlights (Sent 24 hours after signup)

**Subject:** Your inbox just got smarter — here's what you can do

**Preview text:** Assign conversations, use canned responses, and more.

---

Hey {{contact.firstname}},

You've connected your first channel — nice. Now let's make sure you're getting the most out of ConvoCX.

**Three things you should try today:**

**1. Assign conversations to team members**
Got a team? Click any conversation, hit "Assign," and route it to the right person. Internal notes stay private — your customer never sees them.

**2. Save canned responses**
Reply to the same question 10 times a day? Save it once. Type `/` in the reply composer, pick your saved response, and hit send. (Available on Growth plan and above.)

**3. Check your channel health**
Green dot = connected and syncing. Yellow = reconnecting. Red = disconnected. Tap to fix — usually takes 10 seconds.

**Your stats so far:**
- {{contact.channels_connected}} channel(s) connected
- {{contact.messages_received}} messages received

Keep going. Every channel you connect means fewer tabs to switch between.

— Team ConvoCX

---

## Email 3: Social Proof + Use Case (Sent 3 days after signup)

**Subject:** How agencies use ConvoCX to manage 5+ client inboxes

**Preview text:** Real teams. Real results. One inbox.

---

Hey {{contact.firstname}},

Teams like yours are already using ConvoCX to simplify their customer conversations. Here's how:

**Agencies** connect their clients' WhatsApp, Instagram, and email — then manage everything from one ConvoCX inbox. No more logging into 10 different accounts every morning.

**E-commerce shops** handle pre-sale questions on Instagram DMs, post-sale support on WhatsApp, and order updates via email — all from one place. Response times dropped by 40%.

**Support teams** use canned responses and conversation assignment to handle 3x more conversations without hiring.

**Solopreneurs** finally have one place to see every message — WhatsApp, Telegram, email, and social DMs. No app switching. No missed conversations.

**Your inbox is ready to do the same.**

[Open ConvoCX →](https://app.convocx.com)

Got a story to share? We'd love to feature you. Just reply to this email.

— Team ConvoCX

---

## Email 4: Upgrade + Feedback (Sent 7 days after signup)

**Subject:** How's ConvoCX working for you? (And what's next)

**Preview text:** Tell us what you think — and see what's coming.

---

Hey {{contact.firstname}},

It's been a week since you joined ConvoCX. We'd love to hear how it's going.

**Two questions (honest answers only):**

1. What's working well?
2. What's missing or broken?

Reply to this email. We read every response and use your feedback to decide what to build next.

**Here's what's coming:**

- **Mobile apps** (iOS and Android) — reply on the go
- **SMS and Slack channels** — more ways to connect
- **Advanced analytics** — response times, team performance, channel metrics
- **API access** — integrate ConvoCX with your existing tools

**Need more channels or team seats?**

Upgrade your plan anytime:
- Growth (₦7,900/mo) — 5 channels, 5 users, analytics, canned responses
- Business (₦19,500/mo) — Unlimited everything, custom branding, priority support

[Upgrade your plan →](https://app.convocx.com/billing)

Thanks for being an early user. You're helping us build something great.

— Team ConvoCX

P.S. Know someone still switching tabs to reply to customers? [Tell them about ConvoCX](https://convocx.com).

---

## Sequence Settings

| Setting | Value |
|---------|-------|
| Platform | Mautic (preferred) or ConvertKit |
| Trigger | User registration (`account.created` event) |
| From name | ConvoCX |
| From email | hello@convocx.com |
| Reply-to | hello@convocx.com |
| Email 1 delay | Immediate (0 min) |
| Email 2 delay | 24 hours |
| Email 3 delay | 72 hours |
| Email 4 delay | 168 hours (7 days) |
| Unsubscribe | One-click in footer |
| Tracking | Open rates, click rates, conversion to paid |

## Personalization Tokens Required

| Token | Source | Description |
|-------|--------|-------------|
| `{{contact.firstname}}` | Registration form | User's first name |
| `{{contact.channels_connected}}` | Account API | Number of active channels |
| `{{contact.messages_received}}` | Account API | Total message count |
| `{{contact.plan}}` | Account API | Current plan name |

## Mautic Segment Setup

```json
{
  "name": "ConvoCX — Welcome Sequence",
  "alias": "convocx_welcome",
  "filters": [
    {
      "field": "account_created",
      "operator": "after",
      "value": "-30 days"
    },
    {
      "field": "email_sequence_welcome",
      "operator": "neq",
      "value": "completed"
    }
  ]
}
```

## Conversion Goals

| Email | Primary Goal | Secondary Goal |
|-------|-------------|----------------|
| 1: Welcome | Connect first channel | Visit dashboard |
| 2: Features | Use canned responses | Assign a conversation |
| 3: Social proof | Engage with product | Share their story |
| 4: Feedback | Reply with feedback | Upgrade to Growth |
