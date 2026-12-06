# Mautic Cold Outreach Setup Guide

## Quick Start

### 1. Configure Email Sending

Edit `infra/.env` with your SMTP credentials:
```
SMTP_HOST=smtp.zoho.com
SMTP_PORT=587
SMTP_USER=noreply@yourdomain.com
SMTP_PASSWORD=your_password
MAILER_FROM=noreply@yourdomain.com
MAILER_FROM_NAME=Your Agency Name
```

### 2. Set Up DNS Authentication

Follow the guide in `email-auth-setup.md` to configure:
- SPF record
- DKIM record
- DMARC record
- Reverse DNS (PTR)

### 3. Start Mautic

```bash
cd infra
make up
```

Access Mautic at `https://mautic.yourdomain.com`

### 4. Configure Mautic

1. **Email Settings:** Settings -> Configuration -> Email Settings
   - Set SMTP credentials from .env
   - Configure DKIM signing
   - Test email sending

2. **Create Segments:**
   - Tier A - Cold Outreach
   - Tier A - Template A Group
   - Tier A - Template B Group
   - Tier B - Nurture
   - Tier C - Nurture

3. **Import Prospects:**
   ```bash
   ./scripts/import-prospects.sh prospects.csv http://localhost:8081 api_user api_password
   ```

4. **Create Campaign:**
   - Follow `ab-campaign-config.md` for campaign setup
   - Create email templates A and B
   - Set up follow-up sequence

5. **Verify Compliance:**
   - Review `can-spam-compliance.md` checklist
   - Ensure unsubscribe links in all templates
   - Add physical address to footer

### 5. Launch Campaign

1. Start with 25 Tier A prospects (Template A)
2. Wait 24 hours, then send Template B to next 25
3. Monitor open rates, reply rates
4. Send follow-ups per campaign schedule

## Monitoring

- **Mautic Dashboard:** Campaign performance, email stats
- **n8n Dashboard:** Workflow execution logs
- **DNS Tools:** mail-tester.com for deliverability score

## Troubleshooting

### Emails going to spam
1. Check SPF/DKIM/DMARC records
2. Verify reverse DNS is set
3. Reduce sending volume and warm up gradually
4. Test with mail-tester.com

### Contacts not importing
1. Verify CSV format matches expected columns
2. Check Mautic API credentials
3. Review Mautic logs: `docker compose logs mautic`
