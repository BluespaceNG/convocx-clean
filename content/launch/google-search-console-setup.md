# ConvoCX — Google Search Console Setup Guide

## Overview

Set up Google Search Console for `convocx.com` to:
- Verify site ownership
- Submit sitemaps for indexing
- Monitor search performance
- Identify and fix indexing issues
- Track keyword rankings

---

## Step 1: Verify Site Ownership

### Option A: DNS TXT Record (Recommended)

1. Go to [Google Search Console](https://search.google.com/search-console)
2. Click **"Add Property"** → Choose **"URL prefix"**
3. Enter: `https://convocx.com`
4. Choose **DNS record** verification method
5. Copy the TXT record value (looks like `google-site-verification=...`)
6. Add to your DNS provider (e.g., Cloudflare, Namecheap):

```
Type: TXT
Host/Name: @ (or convocx.com)
Value: google-site-verification=XXXXXXXXXXXX
TTL: Auto or 3600
```

7. Wait 5-10 minutes for DNS propagation
8. Click **"Verify"** in Search Console

### Option B: HTML File Upload

1. Choose **"HTML file upload"** verification
2. Download the HTML file (e.g., `googleXXXX.html`)
3. Place it in the landing page static directory:
   ```bash
   # In the ConvoCX infra setup
   cp googleXXXX.html convox/docker/landing/
   ```
4. Verify it's accessible at `https://convocx.com/googleXXXX.html`
5. Click **"Verify"**

### Option C: HTML Meta Tag

1. Choose **"HTML tag"** verification
2. Copy the meta tag:
   ```html
   <meta name="google-site-verification" content="XXXXXX" />
   ```
3. Add to `convox/docker/landing/index.html` in the `<head>` section
4. Deploy the change
5. Click **"Verify"**

---

## Step 2: Submit Sitemaps

### Generate Sitemap

Create `sitemap.xml` at the root of `convocx.com`:

```xml
<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <!-- Main pages -->
  <url>
    <loc>https://convocx.com/</loc>
    <changefreq>weekly</changefreq>
    <priority>1.0</priority>
  </url>
  <url>
    <loc>https://convocx.com/pricing</loc>
    <changefreq>monthly</changefreq>
    <priority>0.9</priority>
  </url>
  <url>
    <loc>https://convocx.com/blog</loc>
    <changefreq>weekly</changefreq>
    <priority>0.8</priority>
  </url>
  <url>
    <loc>https://convocx.com/about</loc>
    <changefreq>monthly</changefreq>
    <priority>0.6</priority>
  </url>
  <url>
    <loc>https://convocx.com/privacy</loc>
    <changefreq>yearly</changefreq>
    <priority>0.3</priority>
  </url>
  <url>
    <loc>https://convocx.com/terms</loc>
    <changefreq>yearly</changefreq>
    <priority>0.3</priority>
  </url>
  
  <!-- Blog posts -->
  <url>
    <loc>https://convocx.com/blog/introducing-convocx</loc>
    <lastmod>2026-06-30</lastmod>
    <changefreq>monthly</changefreq>
    <priority>0.7</priority>
  </url>
  
  <!-- Docs pages -->
  <url>
    <loc>https://docs.convocx.com/</loc>
    <changefreq>weekly</changefreq>
    <priority>0.7</priority>
  </url>
  <url>
    <loc>https://docs.convocx.com/getting-started</loc>
    <changefreq>monthly</changefreq>
    <priority>0.6</priority>
  </url>
  <url>
    <loc>https://docs.convocx.com/channels/whatsapp</loc>
    <changefreq>monthly</changefreq>
    <priority>0.6</priority>
  </url>
  <url>
    <loc>https://docs.convocx.com/channels/telegram</loc>
    <changefreq>monthly</changefreq>
    <priority>0.6</priority>
  </url>
  <url>
    <loc>https://docs.convocx.com/channels/email</loc>
    <changefreq>monthly</changefreq>
    <priority>0.6</priority>
  </url>
</urlset>
```

### Place sitemap.xml

Add to `convox/docker/landing/` directory so it's served at `https://convocx.com/sitemap.xml`.

### Submit in Search Console

1. In Search Console, go to **"Sitemaps"** (left sidebar)
2. Under **"Add a new sitemap"**, enter: `sitemap.xml`
3. Click **"Submit"**
4. Status should show **"Success"** within a few minutes

### Also submit to Bing

1. Go to [Bing Webmaster Tools](https://www.bing.com/webmasters)
2. Add `https://convocx.com`
3. Import from Google Search Console (fastest) or verify via DNS
4. Submit the same sitemap URL

---

## Step 3: Set Up robots.txt

Create `robots.txt` at the root:

```txt
User-agent: *
Allow: /
Disallow: /app/
Disallow: /api/

Sitemap: https://convocx.com/sitemap.xml
```

Place it in `convox/docker/landing/robots.txt`. This:
- Allows crawling of the main website
- Blocks crawling of the SPA app (`/app/`) and API (`/api/`)
- Points crawlers to the sitemap

---

## Step 4: Check robots.txt in Search Console

1. Go to **"Settings"** → **"Robots.txt report"**
2. Confirm it's accessible at `https://convocx.com/robots.txt`
3. Fix any warnings

---

## Step 5: Request Indexing for Key Pages

After sitemap submission, manually request indexing for priority pages:

1. In Search Console, use the **"URL Inspection"** tool (top bar)
2. Enter each URL and click **"Request Indexing"**:

Priority URLs to request:
- `https://convocx.com/`
- `https://convocx.com/pricing`
- `https://convocx.com/blog/introducing-convocx`
- `https://convocx.com/about`
- `https://docs.convocx.com/`

---

## Step 6: Set Up Performance Monitoring

### Configure in Search Console

1. Go to **"Performance"** report
2. Set date range: Last 28 days
3. Monitor key metrics:
   - Total clicks
   - Total impressions
   - Average CTR
   - Average position
4. Filter by queries containing: `unified inbox`, `WhatsApp business inbox`, `ConvoCX`, `team messaging`, `multi channel inbox`

### Set Up Weekly Email Reports

1. In Performance report, click the **envelope icon** (top right)
2. Enable weekly email summaries
3. Review every Monday

### Key SEO Targets to Track

| Keyword | Target Position |
|---------|----------------|
| "unified messaging inbox" | Top 10 |
| "WhatsApp business inbox" | Top 20 |
| "multi channel customer communication" | Top 20 |
| "ConvoCX" | #1 |
| "unified inbox for teams" | Top 10 |
| "manage all messages one place" | Top 10 |
| "WhatsApp Telegram email inbox" | Top 10 |
| "alternative to Intercom" | Top 30 |
| "affordable unified inbox" | Top 10 |

---

## Step 7: Configure International Targeting (If Needed)

### For Nigeria-First Launch

1. Go to **"Settings"** → **"International targeting"**
2. If targeting Nigeria, no action needed unless you have country-specific subdirectories
3. Ensure hreflang tags are NOT set (single language, single country initially)

### For Future Multi-Country (e.g., .ng or /ng/ subdirectory)

When expanding to other countries, set up:
```html
<link rel="alternate" hreflang="en-ng" href="https://convocx.com/ng/" />
<link rel="alternate" hreflang="en-gh" href="https://convocx.com/gh/" />
<link rel="alternate" hreflang="en-ke" href="https://convocx.com/ke/" />
<link rel="alternate" hreflang="x-default" href="https://convocx.com/" />
```

---

## Step 8: Ongoing SEO Tasks

### Weekly
- Check Performance report for new queries and ranking changes
- Review Coverage report for new errors
- Submit new blog post URLs for indexing

### Monthly
- Review Core Web Vitals report
- Check mobile usability report
- Audit top queries and optimize underperforming pages
- Update sitemap with new content

### Quarterly
- Full SEO audit (use seo-audit skill)
- Competitor keyword gap analysis
- Backlink profile review (via Search Console → Links)
- Structured data validation

---

## Checklist

- [ ] Verify site ownership in Google Search Console (DNS method)
- [ ] Submit sitemap.xml
- [ ] Create and verify robots.txt
- [ ] Submit to Bing Webmaster Tools
- [ ] Request indexing for 5 priority URLs
- [ ] Set up weekly performance email reports
- [ ] Add `google-site-verification` meta tag to landing page (if using meta tag method)
- [ ] Add analytics tracking (GA4 or Plausible) to all pages
- [ ] Configure domain property (includes all subdomains: convocx.com, app.convocx.com, docs.convocx.com, blog.convocx.com)

---

## Required Access

| Service | Credentials Needed | Owner |
|---------|-------------------|-------|
| Google Search Console | Google account with site ownership | CTO / Dev lead |
| DNS provider (Cloudflare/Namecheap) | DNS record management access | DevOps |
| Website deployment | File upload / git push access | Dev |
| GA4 / Plausible | Analytics admin access | Marketing |
| Bing Webmaster Tools | Microsoft account | Marketing |
