# Email Authentication Setup Guide

## DNS Records for Email Deliverability

These DNS records must be added to your domain's DNS provider (Cloudflare, Namecheap, etc.)
to ensure emails sent from Mautic reach inboxes instead of spam folders.

### 1. SPF Record (Sender Policy Framework)

**Type:** TXT
**Host:** @ (or yourdomain.com)
**Value:**
```
v=spf1 include:_smtp.zoho.com include:mautic.yourdomain.com ~all
```

If using multiple sending domains, combine them:
```
v=spf1 include:_smtp.zoho.com ip4:YOUR_SERVER_IP ~all
```

**Verification:**
```bash
dig TXT yourdomain.com +short
# Should show: "v=spf1 include:_smtp.zoho.com ..."
```

### 2. DKIM Record (DomainKeys Identified Mail)

**Type:** TXT
**Host:** mautic._domainkey (or default._domainkey)
**Value:**
```
v=DKIM1; k=rsa; p=MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA...
```

**Generate DKIM key pair:**
```bash
# Generate private key
openssl genrsa -out mautic-dkim-private.pem 2048

# Extract public key
openssl rsa -in mautic-dkim-private.pem -pubout -out mautic-dkim-public.pem

# Format for DNS (remove headers, join lines)
cat mautic-dkim-public.pem | grep -v "PUBLIC KEY" | tr -d '\n'
```

**Configure in Mautic:**
1. Go to Settings -> Configuration -> Email Settings
2. Set "DKIM signer" to your domain
3. Set "DKIM private key" to the content of mautic-dkim-private.pem
4. Set "DKIM selector" to `mautic`

### 3. DMARC Record (Domain-based Message Authentication)

**Type:** TXT
**Host:** _dmarc
**Value:**
```
v=DMARC1; p=none; rua=mailto:dmarc-reports@yourdomain.com; ruf=mailto:dmarc-forensics@yourdomain.com; pct=100; adkim=r; aspf=r
```

**Progressive DMARC policy:**
- Start with `p=none` (monitor only)
- After 2 weeks, check reports and move to `p=quarantine`
- After 4 weeks with no issues, move to `p=reject`

**Strict DMARC (after validation):**
```
v=DMARC1; p=reject; rua=mailto:dmarc-reports@yourdomain.com; pct=100; adkim=s; aspf=s
```

### 4. Reverse DNS (PTR Record)

Contact your VPS provider (Hetzner, DigitalOcean, etc.) to set reverse DNS:
- **IP:** Your server IP
- **PTR:** mautic.yourdomain.com

### 5. BIMI Record (Optional - Brand Indicators)

**Type:** TXT
**Host:** default._bimi
**Value:**
```
v=BIMI1; l=https://yourdomain.com/logo.svg; a=https://yourdomain.com/bimi-cert.pem
```

## Verification Checklist

Run these checks before sending any campaign:

```bash
# SPF check
dig TXT yourdomain.com +short | grep spf

# DKIM check
dig TXT mautic._domainkey.yourdomain.com +short | grep DKIM

# DMARC check
dig TXT _dmarc.yourdomain.com +short | grep DMARC

# Full email test (send to these free checkers)
# - mail-tester.com (gives score out of 10)
# - mail-genius.com
# - GlockApps
```

## Mautic Email Configuration

In Mautic Settings -> Configuration -> Email Settings:

| Setting | Value |
|---------|-------|
| Mailer Transport | SMTP |
| SMTP Host | smtp.zoho.com |
| SMTP Port | 587 |
| SMTP Encryption | TLS |
| SMTP Username | noreply@yourdomain.com |
| SMTP Password | (your password) |
| From Email | noreply@yourdomain.com |
| From Name | Your Agency Name |
| Reply To Email | hello@yourdomain.com |
| DKIM Signer | yourdomain.com |
| DKIM Private Key | (paste private key) |
| DKIM Selector | mautic |

## Warm-up Schedule

New sending domains need gradual warm-up to build reputation:

| Week | Daily Volume | Notes |
|------|-------------|-------|
| 1 | 20-30 emails | Monitor bounce rate closely |
| 2 | 50-75 emails | Check spam folder placement |
| 3 | 100-150 emails | Review engagement metrics |
| 4+ | 200+ emails | Full campaign volume |
