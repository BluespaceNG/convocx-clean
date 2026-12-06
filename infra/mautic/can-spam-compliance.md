# CAN-SPAM Compliance Guide

## Overview

The CAN-SPAM Act sets rules for commercial email. Non-compliance can result in fines of up to $51,744 per violating email. This guide ensures our cold outreach campaigns are compliant.

## CAN-SPAM Requirements Checklist

### 1. Don't Use False or Misleading Header Information
- **Requirement**: From name and email must accurately identify the sender
- **Implementation**:
  - From Name: Use real agency name (not "Marketing Team" or generic)
  - From Email: Use real domain (not spoofed)
  - Reply-To: Must go to a monitored inbox

### 2. Don't Use Deceptive Subject Lines
- **Requirement**: Subject line must reflect the email's content
- **Implementation**:
  - Avoid: "Re: Your inquiry" (if no inquiry was made)
  - Avoid: "URGENT" or "Action Required" for marketing emails
  - Use: Clear, honest subject lines like our Template A and B

### 3. Identify the Message as an Ad (if applicable)
- **Requirement**: If the email is an advertisement, it must be clearly identified
- **Implementation**:
  - Our emails are B2B outreach offering services, which may be considered commercial
  - Include a brief disclosure: "This is a commercial message from [Agency Name]"
  - Alternatively, frame as informational (audit offer) rather than direct sales

### 4. Tell Recipients Where You're Located
- **Requirement**: Include a valid physical postal address
- **Implementation**:

Add to email footer:
```
[Agency Name]
[Street Address]
[City, State ZIP]
[Country]
```

Or use a PO Box if no physical office:
```
[Agency Name]
PO Box XXXXX
[City, State ZIP]
```

### 5. Tell Recipients How to Opt Out of Future Emails
- **Requirement**: Include a clear, conspicuous unsubscribe mechanism
- **Implementation**:
  - Mautic provides `{unsubscribe_url}` token -- use in every email
  - Place in footer, clearly visible
  - Text: "If you do not wish to receive emails from us, [unsubscribe here]"
  - Link must work for at least 30 days after sending

### 6. Honor Opt-Out Requests Promptly
- **Requirement**: Process unsubscribe requests within 10 business days
- **Implementation**:
  - Mautic automatically handles unsubscribes
  - Contacts who unsubscribe are marked as `do_not_contact`
  - They are automatically excluded from future campaigns
  - Verify: Test unsubscribe link, confirm contact is removed from segments

### 7. Monitor What Others Do on Your Behalf
- **Requirement**: You are legally responsible for emails sent on your behalf
- **Implementation**:
  - If using n8n workflows to send emails, ensure they follow these rules
  - Regular audits of email content and sending practices
  - Keep records of opt-out requests and compliance actions

---

## Email Footer Template

Add this to ALL cold outreach emails:

```html
---
[Agency Name] | [Street Address or PO Box] | [City, State ZIP]

You are receiving this email because we identified your business as potentially
benefiting from marketing automation services.

If you do not wish to receive future emails,
<a href="{unsubscribe_url}">click here to unsubscribe</a>.

We will process your request within 10 business days.
```

---

## Mautic Configuration for Compliance

### Unsubscribe Page

Mautic provides a default unsubscribe page. Customize it:

1. Go to **Settings → Customize Unsubscribe Page**
2. Add your agency name and address
3. Optionally add a preference center (allow contacts to choose email frequency)

### Bounce Handling

1. Go to **Settings → Configuration → Email Settings**
2. Enable bounce handling
3. Configure bounce mailbox
4. Set rules:
   - Hard bounce → Immediately mark as `do_not_contact`
   - Soft bounce → Retry 3 times, then mark as `do_not_contact`
   - Complaint → Immediately mark as `do_not_contact`

### Contact Preferences

Create custom fields for preference management:
- `email_frequency`: `weekly`, `monthly`, `none`
- `content_preference`: `all`, `tips_only`, `none`
- `do_not_contact`: boolean (set to true on unsubscribe)

---

## Record Keeping

Maintain records of:
1. **Email sends**: Date, recipient, template used, campaign
2. **Opt-out requests**: Date, contact, action taken
3. **Bounce reports**: Date, contact, bounce type, action taken
4. **Complaints**: Date, contact, resolution

Mautic tracks most of this automatically. Export reports monthly for compliance records.

---

## International Considerations

If sending to contacts outside the US, additional regulations may apply:

### GDPR (European Union)
- Requires explicit consent before sending marketing emails
- Higher standards for data protection
- Right to be forgotten
- **Recommendation**: Do not send cold emails to EU contacts without consent

### CASL (Canada)
- Requires express or implied consent
- Similar to CAN-SPAM but stricter consent requirements
- **Recommendation**: Do not send cold emails to Canadian contacts without consent

### Anti-Spam Act (Australia)
- Requires consent before sending commercial emails
- **Recommendation**: Do not send cold emails to Australian contacts without consent

**For this campaign**: All 100 prospects are US-based (Texas), so CAN-SPAM applies.

---

## Compliance Audit Checklist

Before launching any campaign:

- [ ] From name and email are accurate and not misleading
- [ ] Subject lines are honest and not deceptive
- [ ] Physical address is included in email footer
- [ ] Unsubscribe link is present and functional
- [ ] Unsubscribe link uses Mautic `{unsubscribe_url}` token
- [ ] Bounce handling is configured
- [ ] Test unsubscribe: Click link, verify contact is removed
- [ ] Test email: Send to yourself, verify all compliance elements
- [ ] Records are being tracked in Mautic
- [ ] No EU/Canada/Australia contacts in the list (unless consent obtained)

---

## Penalties

| Violation | Penalty |
|---|---|
| Per violating email | Up to $51,744 |
| Aggravated violations (multiple) | Higher penalties |
| Criminal penalties (for certain violations) | Fines and imprisonment |

**Note**: These are maximum penalties. Actual fines depend on circumstances and enforcement.

---

## Resources

- [FTC CAN-SPAM Act: A Compliance Guide for Business](https://www.ftc.gov/business-guidance/resources/can-spam-act-compliance-guide-business)
- [FTC CAN-SPAM Act Full Text](https://www.ftc.gov/legal-library/browse/rules/can-spam-act)
- [Mautic Unsubscribe Documentation](https://docs.mautic.org/en/contacts/unsubscribe)
