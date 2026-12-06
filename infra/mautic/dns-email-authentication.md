# DNS Configuration for Email Deliverability

## Overview

Proper DNS records are critical for cold email deliverability. Without SPF, DKIM, and DMARC, emails will land in spam or be rejected entirely.

**IMPORTANT**: Use a dedicated sending subdomain (e.g., `mail.yourdomain.com` or `outreach.yourdomain.com`) rather than your primary business domain. This isolates reputation risk -- if the sending domain gets flagged, your primary business email is unaffected.

## Prerequisites

1. A domain you control (e.g., `yourdomain.com`)
2. Access to your domain's DNS provider (Cloudflare, Namecheap, GoDaddy, etc.)
3. SMTP relay configured (Amazon SES recommended -- see below)

## Sending Domain Setup

Choose a subdomain for cold outreach:
```
outreach.yourdomain.com    # Recommended
# or
mail.yourdomain.com
```

All DNS records below should be created for this subdomain.

---

## 1. SPF Record (Sender Policy Framework)

SPF tells receiving mail servers which IPs/domains are authorized to send email on your behalf.

**Record Type**: `TXT`
**Host/Name**: `outreach` (or `@` if using apex domain)
**Value**:

### For Amazon SES:
```
v=spf1 include:amazonses.com ~all
```

### For Zoho Mail:
```
v=spf1 include:zoho.com ~all
```

### For Stalwart (self-hosted, with static IP):
```
v=spf1 ip4:YOUR.SERVER.IP.ADDRESS ~all
```

### Combined (if using multiple services):
```
v=spf1 include:amazonses.com include:zoho.com ~all
```

**Notes**:
- Use `~all` (softfail) initially, not `-all` (hardfail)
- Maximum 10 DNS lookups in SPF record
- Test with: `dig TXT outreach.yourdomain.com`

---

## 2. DKIM Record (DomainKeys Identified Mail)

DKIM adds a cryptographic signature to outgoing emails, proving they were not tampered with in transit.

### For Amazon SES:

1. Go to AWS SES Console → Verified Identities → Create Identity → Domain
2. Enter `outreach.yourdomain.com`
3. AWS generates 3 CNAME records for DKIM
4. Add all 3 CNAME records to your DNS

Example (values will differ):
```
Type: CNAME
Name: xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx.outreach._domainkey.yourdomain.com
Value: xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx.dkim.amazonses.com

Type: CNAME
Name: yyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyy.outreach._domainkey.yourdomain.com
Value: yyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyy.dkim.amazonses.com

Type: CNAME
Name: zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz.outreach._domainkey.yourdomain.com
Value: zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz.dkim.amazonses.com
```

### For Zoho Mail:

1. Go to Zoho Mail Admin Console → Domain Settings → DKIM
2. Generate DKIM keys for `outreach.yourdomain.com`
3. Add the TXT record provided by Zoho

Example:
```
Type: TXT
Name: zoho._domainkey.outreach.yourdomain.com
Value: v=DKIM1; k=rsa; p=MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQ...
```

### For Stalwart (self-hosted):

Generate DKIM keys on the server:
```bash
# Generate key pair
openssl genrsa -out dkim-private.pem 2048
openssl rsa -in dkim-private.pem -pubout -out dkim-public.pem

# Extract public key (remove headers, join lines)
cat dkim-public.pem | grep -v "BEGIN\|END" | tr -d '\n'
```

Add DNS record:
```
Type: TXT
Name: default._domainkey.outreach.yourdomain.com
Value: v=DKIM1; k=rsa; p=<PUBLIC_KEY_HERE>
```

**Test DKIM**:
```bash
dig TXT default._domainkey.outreach.yourdomain.com
```

---

## 3. DMARC Record (Domain-based Message Authentication, Reporting & Conformance)

DMARC tells receiving servers what to do when SPF or DKIM fails, and provides reporting.

**Record Type**: `TXT`
**Host/Name**: `_dmarc.outreach` (or `_dmarc` for apex)

### Phase 1: Monitoring (First 2 weeks)
```
v=DMARC1; p=none; rua=mailto:dmarc-reports@yourdomain.com; ruf=mailto:dmarc-forensics@yourdomain.com; pct=100
```

### Phase 2: Quarantine (After 2 weeks, if no legitimate failures)
```
v=DMARC1; p=quarantine; rua=mailto:dmarc-reports@yourdomain.com; ruf=mailto:dmarc-forensics@yourdomain.com; pct=100
```

### Phase 3: Reject (After 4 weeks, if confident)
```
v=DMARC1; p=reject; rua=mailto:dmarc-reports@yourdomain.com; ruf=mailto:dmarc-forensics@yourdomain.com; pct=100
```

**DMARC Tags Explained**:
- `p=none|quarantine|reject`: Policy for failed authentication
- `rua=`: Aggregate report destination (XML reports)
- `ruf=`: Forensic report destination (individual failed emails)
- `pct=`: Percentage of emails to apply policy to (100 = all)

**Test DMARC**:
```bash
dig TXT _dmarc.outreach.yourdomain.com
```

---

## 4. Reverse DNS (PTR Record)

For self-hosted email (Stalwart), you MUST have a PTR record matching your sending domain.

- Set via your hosting provider/VPS dashboard
- PTR record for `YOUR.SERVER.IP` should resolve to `outreach.yourdomain.com`
- Forward DNS for `outreach.yourdomain.com` should resolve back to `YOUR.SERVER.IP`

**Not needed for Amazon SES or Zoho** (they manage their own PTR records).

---

## 5. MX Record (Optional for sending-only subdomain)

If the subdomain is sending-only (no inbox needed), you can skip MX records. However, some receiving servers check for MX records as a spam signal.

**Minimal MX record**:
```
Type: MX
Name: outreach.yourdomain.com
Value: mail.yourdomain.com
Priority: 10
```

Or point to your primary domain's MX:
```
Type: MX
Name: outreach.yourdomain.com
Value: mx.zoho.com
Priority: 10
```

---

## Verification Checklist

After adding all DNS records, verify with these tools:

1. **SPF check**: `dig TXT outreach.yourdomain.com`
   - Should return: `v=spf1 include:... ~all`

2. **DKIM check**: `dig TXT default._domainkey.outreach.yourdomain.com`
   - Should return: `v=DKIM1; k=rsa; p=...`

3. **DMARC check**: `dig TXT _dmarc.outreach.yourdomain.com`
   - Should return: `v=DMARC1; p=none; ...`

4. **Online tools**:
   - [MXToolbox](https://mxtoolbox.com/SuperTool.aspx): Comprehensive DNS check
   - [Mail-Tester](https://www.mail-tester.com/): Send a test email and get a deliverability score
   - [Google Admin Toolbox](https://toolbox.googleapps.com/apps/checkmx/): Check SPF/DKIM/DMARC

5. **Send test email**:
   - Send from Mautic to a Gmail account
   - Check email headers for `Authentication-Results` showing SPF=pass, DKIM=pass, DMARC=pass

---

## DNS Propagation

DNS changes can take up to 48 hours to propagate globally. Most providers propagate within 5-30 minutes.

**Speed up propagation**: Set TTL to 300 (5 minutes) before making changes, then increase after confirmed.

---

## Rollback

To revert DNS changes:
1. Remove or modify the TXT/CNAME records in your DNS provider
2. For DMARC, change `p=reject` back to `p=none` first, then remove
3. Wait for TTL to expire (check current TTL with `dig`)
