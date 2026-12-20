# Paid provider & data-processing checklist

Status: internal review checklist (updated 2026-12-19). This is not legal
advice. Complete the open items before enabling paid providers for customers
or announcing them as launch features.

## Optional Growth providers

| Provider | What it is used for | Key storage | Commercial terms to confirm | Launch status |
|---|---|---|---|---|
| Hunter.io | Contact search/enrichment + optional mailbox-level Email Verifier | Workspace admin enters own key in Growth → Playbook; encrypted at rest with `ENCRYPTION_KEY`; never returned to the browser | Hunter subscription/credits are paid directly to Hunter; confirm DPA/subprocessor terms and whether embedded bring-your-own-key use is permitted under the plan | Integrated; live test needs a real Hunter key |
| Listclean | Optional mailbox-level verification only | Same per-workspace encrypted key model | Pay-as-you-go credits never expire per vendor; confirm DPA/privacy terms, embedded/BYO-key use, and reseller approval if ConvoCX markets it as a built-in bundle | Integrated; live test needs a real Listclean key; DPA/BYO confirmation open |
| Google Places (optional discovery) | Local business discovery in Growth import dialog | Workspace admin encrypted key in Growth Playbook, or optional server env fallback `GOOGLE_PLACES_API_KEY` | Google Places API (New) terms and per-request billing apply; confirm billing account before enabling | Integrated; workspace admin key or server fallback |
| Foursquare Places (optional discovery) | Local business discovery | Workspace admin encrypted key, or optional server fallback `FOURSQUARE_API_KEY` | Foursquare Places terms and plan usage/billing apply | Integrated; workspace admin key or server fallback |
| Apollo.io (optional discovery) | B2B organization discovery | Workspace admin encrypted key, or optional server fallback `APOLLO_API_KEY` | Apollo paid plan/API credits; confirm data/outreach terms and opt-out compliance | Integrated; workspace admin key or server fallback |
| Brave Search (optional discovery) | Web-first business website discovery | Workspace admin encrypted key, or optional server fallback `BRAVE_SEARCH_API_KEY` | Brave Search API query pricing/terms apply; verify each site before outreach | Integrated; workspace admin key or server fallback |
| UK Companies House | Company discovery (Advanced Search) + deep registry lookup for company matches/officers | Workspace admin encrypted key for discovery, or optional server env fallback `COMPANIES_HOUSE_API_KEY` | Free public data; confirm API terms and rate limits. Discovery returns registered companies only with no website/email | Integrated; workspace admin key or server fallback |
| CAC Nigeria / OpenCorporates / SEC EDGAR | Manual official search links from the lead dialog | No key, no data sent by ConvoCX | CAC/OpenCorporates may charge official or provider fees for certified extracts/premium data; SEC EDGAR is public | Links only; no automated scraping |

## Data processing notes

- **Platform fallback keys.** Super admin can save encrypted platform keys in Admin Console → Discovery providers. They are used only after a workspace key and only when the workspace plan includes `managed_discovery`; usage is metered monthly per workspace in `discovery_usage` (Growth 100, Business 500, Unlimited unlimited, overridable with `discoverySearches`) and audit logged. Environment keys are last-resort fallback.
- **No automatic provider calls.** Hunter/Listclean/discovery provider calls
  only happen when an admin clicks a search/check button. Discovery providers
  receive the workspace's query/location and API key; contact providers
  receive the lead email/domain.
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
