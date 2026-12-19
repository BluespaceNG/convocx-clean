# Paid provider & data-processing checklist

Status: internal review checklist (updated 2026-12-19). This is not legal
advice. Complete the open items before enabling paid providers for customers
or announcing them as launch features.

## Optional Growth providers

| Provider | What it is used for | Key storage | Commercial terms to confirm | Launch status |
|---|---|---|---|---|
| Hunter.io | Contact search/enrichment + optional mailbox-level Email Verifier | Workspace admin enters own key in Growth → Playbook; encrypted at rest with `ENCRYPTION_KEY`; never returned to the browser | Hunter subscription/credits are paid directly to Hunter; confirm DPA/subprocessor terms and whether embedded bring-your-own-key use is permitted under the plan | Integrated; live test needs a real Hunter key |
| Listclean | Optional mailbox-level verification only | Same per-workspace encrypted key model | Pay-as-you-go credits never expire per vendor; confirm DPA/privacy terms, embedded/BYO-key use, and reseller approval if ConvoCX markets it as a built-in bundle | Integrated; live test needs a real Listclean key; DPA/BYO confirmation open |
| Google Places (optional discovery) | Lead discovery in Growth import dialog | Server env `GOOGLE_PLACES_API_KEY` (optional); no customer key | Google Places API (New) terms and per-request billing apply; confirm billing account and permitted use before enabling | Integrated; disabled unless server key is set |
| UK Companies House | Free deep registry lookup for company matches + officers | Server env `COMPANIES_HOUSE_API_KEY` (optional); no customer key | Free developer API key; confirm API terms and rate limits | Integrated; live test needs a real key |
| CAC Nigeria / OpenCorporates / SEC EDGAR | Manual official search links from the lead dialog | No key, no data sent by ConvoCX | CAC/OpenCorporates may charge official or provider fees for certified extracts/premium data; SEC EDGAR is public | Links only; no automated scraping |

## Data processing notes

- **No automatic provider calls.** Hunter/Listclean calls only happen when an
  admin clicks Find more contacts, Check mailbox, or Verify mailbox. The
  provider receives the lead email/domain and the workspace's API key.
- **Opt-in per workspace.** Providers stay disabled until an admin saves and
  enables a key. Free syntax/placeholder/disposable/role/MX verification keeps
  working without any paid provider.
- **Key hygiene.** Keys are encrypted with `ENCRYPTION_KEY`, masked to the last
  four characters in status responses, and can be removed per provider without
  affecting the other provider's settings. Audit logs record provider
  configuration changes (without keys).
- **Privacy review (open).** Confirm whether customer email addresses may be
  sent to Hunter/Listclean in the launch regions, add both to the public
  subprocessor list/privacy policy if required, and sign DPAs where needed.
- **Listclean specific (open).** Listclean's terms restrict sublicensing or
  building a substantially competing API client without written approval.
  Confirm in writing that per-customer bring-your-own-key use inside ConvoCX is
  permitted. Until then, keep Listclean optional and do not resell Listclean
  credits.

## Launch checklist items

- [ ] Obtain real Hunter.io key and test deliverable/undeliverable/catch-all results.
- [ ] Obtain real Listclean key and run known valid/invalid/catch-all checks.
- [ ] Obtain free Companies House API key and verify live search + officers.
- [ ] Confirm Listclean BYO-key/embedded-use terms and DPA in writing.
- [ ] Confirm Hunter.io DPA/subprocessor terms.
- [ ] Add approved subprocessors to privacy policy / trust page if required.
- [ ] Rotate or clear any smoke-test provider keys after staging/production checks.
- [ ] Confirm no CAC/OpenCorporates scraping is enabled; links remain manual.
