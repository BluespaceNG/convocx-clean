# ConvoCX — One-Week GTM Plan

**Status:** Proposed  
**Author:** Product Lead  
**Date:** 2026-07-11  
**Target:** Full public launch in 7 days

---

## Executive Summary

ConvoCX is already live at convocx.com. The codebase is solid (218 tests, clean CI/CD, Dockerized deployment with automated rollback). We have pre-written launch content across blog, social, email sequences, and 40+ directory submissions. The remaining work is narrow: wrap 4 engineering fixes, activate the pre-built launch content, and execute a coordinated rollout.

**Legal position on open-source:** ConvoCX code is ISC-licensed (permissive, owned by Bluespace Technology). Portal (AGPL-3.0) runs as a separate Docker container behind a REST API boundary — no code linkage, no modification, no copyleft trigger. This is the industry-standard network-boundary separation pattern. No legal exposure.

---

## Day-by-Day Execution

### Day 1 (Saturday, Jul 12) — Engineering Wrap-Up

**Objective:** Close all remaining SEV-1 and SEV-2 items. Push commits. Verify deployment.

| # | Action | Owner | Effort |
|---|--------|-------|--------|
| 1 | Add rate limiting middleware (S1) — 5/min login, 3/min register, 100/min general | Founding Engineer | 1h |
| 2 | Add JWT_SECRET startup validation (S2) — reject empty secret in production | Founding Engineer | 30m |
| 3 | Add backend Docker healthcheck (S6) — `curl /api/health/live` probe | DevOps Engineer | 15m |
| 4 | Add Prometheus app metrics (S7) — request duration, error rates, WS connections | Founding Engineer | 2h |
| 5 | Push all local commits to GitHub (`git push origin main`) | Product Lead | 5m |
| 6 | Run CI pipeline on `main` — verify green | DevOps Engineer | wait |
| 7 | Deploy to staging — smoke test auth, inbox, channels, billing | QA Engineer | 30m |
| 8 | Deploy to production | DevOps Engineer | 15m |

**Evening checkpoint:** All SEV-1 resolved. Production running latest.

---

### Day 2 (Sunday, Jul 13) — Infrastructure & Verification

**Objective:** Verify production stability, close pre-flight checklist, prepare directory submissions.

| # | Action | Owner | Effort |
|---|--------|-------|--------|
| 1 | Verify blog URL (convocx.com/blog or subdomain) | Product Lead | 10m |
| 2 | Verify app URL (app.convocx.com) | Product Lead | 10m |
| 3 | Verify sitemap.xml at convocx.com/sitemap.xml | Product Lead | 5m |
| 4 | Verify robots.txt at convocx.com/robots.txt | Product Lead | 5m |
| 5 | Add Google site verification tag (DNS TXT or meta tag) | Product Lead | 15m |
| 6 | Submit sitemap to Google Search Console | Product Lead | 10m |
| 7 | Publish llms.txt at convocx.com/llms.txt | Product Lead | 10m |
| 8 | Publish llms-full.txt at convocx.com/llms-full.txt | Product Lead | 10m |
| 9 | Verify analytics (GA4/Plausible) firing on landing page | Product Lead | 15m |
| 10 | Set up social profiles: Twitter @convocx, LinkedIn /company/convocx | Product Lead | 20m |
| 11 | Set up Mautic/ConvertKit welcome email automation (4-sequence) | Growth Lead | 1h |
| 12 | Prepare directory submission materials (logos, screenshots, blurbs) | Product Lead | 30m |
| 13 | Publish launch blog post (pre-written, 4 title options) | Product Lead | 20m |

**Evening checkpoint:** Production verified. Directory materials ready. Email automation live.

---

### Day 3 (Monday, Jul 14) — Directory Blitz, Round 1

**Objective:** Execute high-impact directory submissions. These drive backlinks, domain authority, and discovery.

| # | Submission | URL | Priority |
|---|-----------|-----|----------|
| 1 | BetaList | betalist.com/submit | High |
| 2 | AlternativeTo | alternativeto.net | High |
| 3 | SaaSHub | saashub.com | High |
| 4 | Indie Hackers | indiehackers.com | High |
| 5 | Product Hunt | producthunt.com/ship | High |
| 6 | TAAFT | theresanaiforthat.com | Medium |
| 7 | Futurepedia | futurepedia.io | Medium |
| 8 | G2 | g2.com | Medium |
| 9 | Capterra | capterra.com | Medium |
| 10 | SaaSworthy | saasworthy.com | Medium |

Plus 30+ additional directories from the full submission list.

**Start of day:** Begin with Product Hunt "Ship" listing (upcoming) — this takes longest to set up and should go first.

---

### Day 4 (Tuesday, Jul 15) — Content Activation

**Objective:** Publish all social content. Engage communities. Finish directory submissions.

| # | Action | Owner | Effort |
|---|--------|-------|--------|
| 1 | Publish 7-tweet Twitter/X thread (pre-written) | Social Lead | 15m |
| 2 | Publish LinkedIn founder post | Social Lead | 15m |
| 3 | Publish LinkedIn company page post | Social Lead | 10m |
| 4 | Post in relevant Reddit communities (r/SaaS, r/startups, r/Nigeria) | Social Lead | 30m |
| 5 | Post in WhatsApp/Telegram communities (Nigerian tech, African startups) | Community Lead | 30m |
| 6 | Complete remaining directory submissions (Round 2+) | Product Lead | 2h |
| 7 | Reach out to 5 Nigerian tech bloggers/influencers for coverage | Growth Lead | 1h |

---

### Day 5 (Wednesday, Jul 16) — Launch Day

**Objective:** Coordinated launch across all channels. Hacker News Show HN.

| Time (WAT) | Action | Owner |
|------------|--------|-------|
| 8:00 AM | Post Hacker News Show HN (pre-written) | Product Lead |
| 8:30 AM | Monitor HN for comments — reply to every question within 15 min | Product Lead |
| 9:00 AM | Cross-post launch to r/SaaS, r/SideProject, r/Entrepreneur | Social Lead |
| 10:00 AM | Send launch announcement to email list / early access users | Growth Lead |
| 12:00 PM | Tweet from @convocx — pin launch thread | Social Lead |
| 2:00 PM | Post LinkedIn company announcement | Social Lead |
| 4:00 PM | Post in Nigerian tech Slack/Discord communities | Community Lead |
| 6:00 PM | End-of-day metrics check: signups, traffic, HN position | Product Lead |

**Full-day priority:** HN Show HN is the highest-leverage single action. It can drive 5K-50K visits if it hits the front page. Monitor and engage continuously.

---

### Days 6-7 (Thu-Fri, Jul 17-18) — Post-Launch

**Objective:** Monitor, respond, iterate. Fix anything that breaks.

| # | Action | Owner |
|---|--------|-------|
| 1 | Monitor production: errors, latency, signup flow, billing | DevOps + Founding Engineer |
| 2 | Respond to all social comments, HN comments, Reddit threads | Product Lead |
| 3 | Send Day-2 welcome email (feature highlights) | Growth Lead (automated) |
| 4 | Check Google Search Console for indexing status | Product Lead |
| 5 | Track directory approvals (BetaList, Product Hunt, etc.) | Product Lead |
| 6 | Collect launch metrics: traffic sources, signups, conversion rate | Product Lead |
| 7 | Triage any user-reported bugs | Founding Engineer |
| 8 | If HN front page: prepare follow-up post with lessons learned | Product Lead |

---

## Risk Register

| Risk | Likelihood | Impact | Mitigation |
|------|-----------|--------|------------|
| HN post flops (no front page) | Medium | Traffic loss | Have Reddit + LinkedIn + directories as fallback channels |
| Paystack webhook failures | Low | Billing broken | Webhook HMAC verified, retry logic in place, monitor webhook endpoint |
| Portal API issues under load | Low | Channel messages delayed | Keep-alive configured, separate container, S11 scaling limit documented |
| Registration bug surfaces | Low | Lost signups | DB transactions in place (CON-68), error handler catches failures |
| Site goes down under HN traffic | Low | Missed launch window | Cloudflare Tunnel + Traefik handle DDoS, healthcheck restarts hung containers |
| Directory rejection (BetaList/PH) | Medium | Reduced backlinks | Submit to all 40+ directories, some will approve |

---

## Success Metrics (7-Day Target)

| Metric | Target |
|--------|--------|
| New signups | 100+ |
| Channels connected (active users) | 30+ |
| Blog post views | 500+ |
| HN upvotes | 20+ (front page target) |
| Directory approvals | 15+ |
| Social impressions (Twitter + LinkedIn) | 10K+ |
| Production uptime | 99.9% |
| Support tickets raised | <5 |
| Critical bugs found | 0 |

---

## What's NOT in Scope

These are intentionally deferred to post-launch:

- SEV-3 items: Pin cloudflared tag, Redis password hardening, frontend error forwarding, `no-explicit-any` cleanup
- QA-P3 to P6: Cookie consent, password reset flow, account deletion, icon refactor
- Multi-currency billing (Stripe integration)
- Refresh token rotation
- API versioning (`/api/v1` prefix)
- Redis pub/sub scaling (S11 — fine for <100 concurrent)
- PgBouncer / database connection pooling

---

## Open-Source Legal Position

**ConvoCX codebase:** ISC License — permissive. Use, copy, modify, distribute freely. Owned by Bluespace Technology.

**Portal dependency:** AGPL-3.0, running as a separate Docker container. Communicates exclusively via REST API (HTTP). No Portal source code is modified, linked, or embedded in ConvoCX. Portal maintains its own PostgreSQL and Redis databases, isolated from ConvoCX databases.

This is the industry-standard network-boundary separation pattern used by thousands of SaaS products. The AGPL's copyleft provisions trigger on code linkage/modification — neither occurs here. ConvoCX has no AGPL obligations.

**Documentation:** `convox/THIRD_PARTY_LICENSES.md` documents Portal's AGPL status and the isolation boundary. This file should remain public and accessible.

**Recommendation:** No changes needed. The current architecture is legally sound. Continue to keep Portal in its own container with no code modification.

---

## Immediate Next Action

The highest-priority unlocked action is fixing the 2 remaining SEV-1 blockers (rate limiting + JWT_SECRET guard). Combined effort is 1.5 hours. Once these are resolved, the path to launch is clear — everything else is content activation and distribution execution.

**Decision needed:** Approve this plan so I can create child issues for the Day 1 engineering work (SEV-1 fixes → Founding Engineer, SEV-2 fixes → DevOps/Founding Engineer, push commits → Product Lead).
