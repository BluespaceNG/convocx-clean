import { describe, it, expect, vi } from 'vitest';
import {
  normalizeDomainValue,
  websiteUrlFromInput,
  isPrivateIp,
  extractSiteResearch,
  crawlWebsite,
  heuristicQualification,
  processOutreachLead,
} from './outreachAgent';

describe('outreach website helpers', () => {
  it('normalizes domains and rejects invalid input', () => {
    expect(normalizeDomainValue('https://www.Acme-Clinic.com/services?x=1')).toBe('acme-clinic.com');
    expect(normalizeDomainValue('acme.co.uk')).toBe('acme.co.uk');
    expect(normalizeDomainValue('not a domain')).toBeNull();
    expect(websiteUrlFromInput('acme.com')).toBe('https://acme.com/');
    expect(websiteUrlFromInput('ftp://acme.com')).toBeNull();
  });

  it('blocks private/local IPs', () => {
    expect(isPrivateIp('127.0.0.1')).toBe(true);
    expect(isPrivateIp('10.0.0.5')).toBe(true);
    expect(isPrivateIp('192.168.1.4')).toBe(true);
    expect(isPrivateIp('::1')).toBe(true);
    expect(isPrivateIp('93.184.216.34')).toBe(false);
  });

  it('strips unclosed style blocks and CSS leftovers from truncated HTML', () => {
    const css = '.VfPpkd-dgl2Hf-ppHlrf-sM5MNb{display:inline}.GY1Nfe{display:inline-flex;place-content:center}'.repeat(50);
    const html = `<html><head><style data-x="1">${css}</head><body><p>Evening physiotherapy appointments in Westfield for local patients.</p></body></html>`;
    const ex = extractSiteResearch(html, 'https://clinic.example/');
    expect(ex.text).toContain('Evening physiotherapy appointments');
    expect(ex.text).not.toContain('VfPpkd');
    expect(ex.text).not.toContain('display:inline');
  });

  it('decodes Cloudflare-protected and JSON-LD emails and finds LinkedIn links', async () => {
    const email = 'hello@clinic.example';
    const key = 0x5a;
    const cfHex = key.toString(16).padStart(2, '0') + [...email].map((c) => (c.charCodeAt(0) ^ key).toString(16).padStart(2, '0')).join('');
    const html = `<html><head><title>Clinic</title></head><body>
      <a href="/cdn-cgi/l/email-protection#${cfHex}">Email us</a>
      <script type="application/ld+json">{"@type":"Organization","email":"sales\\u0040clinic.example"}</script>
      <a href="https://www.linkedin.com/company/harbor-physio/">LinkedIn</a>
      <p>Evening physiotherapy appointments in Westfield for local patients.</p>
    </body></html>`;
    const ex = extractSiteResearch(html, 'https://clinic.example/');
    expect(ex.emails).toContain('hello@clinic.example');
    expect(ex.emails).toContain('sales@clinic.example');
    expect(ex.linkedinUrl).toContain('linkedin.com/company/harbor-physio');
  });

  it('extracts decision makers with names and roles from team/leadership page HTML', () => {
    const html = `<html><body>
      <section class="team">
        <div class="member"><h3>Ada Okafor</h3><p>Managing Director</p></div>
        <div class="member"><strong>Chidi Nwosu</strong><span>Founder & CEO</span></div>
        <div class="member"><h4>Tola Adeyemi - Practice Manager</h4></div>
      </section>
      <div class="testimonial-card"><h3>Kemi R.</h3><p>Operations Manager, Crest Consulting</p></div>
      <blockquote><p>Tunde A. - CEO, Apex Digital Solutions</p></blockquote>
      <blockquote>Great hosting uptime and support.</blockquote>
      <div><p>Jane Customer</p><p>Operations Manager, Crest Consulting</p></div>
    </body></html>`;
    const ex = extractSiteResearch(html, 'https://harborphysio.example/team');
    const names = (ex.decisionMakers ?? []).map((d) => d.name);
    expect(names).toContain('Ada Okafor');
    expect(names).toContain('Chidi Nwosu');
    expect(names).toContain('Tola Adeyemi');
    const ada = (ex.decisionMakers ?? []).find((d) => d.name === 'Ada Okafor');
    expect(ada?.title).toContain('Managing Director');
    expect(names).not.toContain('Kemi R.');
    expect(names).not.toContain('Tunde A.');
    expect(names).not.toContain('Jane Customer');
    const noisy = extractSiteResearch('<html><body><p>We are a certified VMware Partner and Solution Provider that offers infrastructure products for businesses globally.</p></body></html>', 'https://cloudflex.ng/');
    expect(noisy.decisionMakers ?? []).toEqual([]);
  });

  it('excludes testimonial/customer emails, placeholders and concatenated fake addresses from research emails', () => {
    const html = `<html><body>
      <div class="testimonial-card"><p>Jane Customer</p><p>jane@customer-company.com</p></div>
      <blockquote>Great service, contact me at buyer@another-customer.com</blockquote>
      <p>Need help? support@yourdomain.tld or hello@yourdomain.tld or you@yourcompany.com</p>
      <a href="mailto:emailhello@allpost.cosupport">Email</a>
      <a href="mailto:hello@allpost.co">Email us</a>
      <p>Alternatively support@allpost.co</p>
    </body></html>`;
    const ex = extractSiteResearch(html, 'https://allpost.co/');
    expect(ex.emails).toContain('hello@allpost.co');
    expect(ex.emails).toContain('support@allpost.co');
    expect(ex.emails).not.toContain('jane@customer-company.com');
    expect(ex.emails).not.toContain('buyer@another-customer.com');
    expect(ex.emails).not.toContain('support@yourdomain.tld');
    expect(ex.emails).not.toContain('you@yourcompany.com');
    expect(ex.emails).not.toContain('emailhello@allpost.cosupport');
  });

  it('keeps free consumer inboxes as legitimate business contacts and prefers company-domain emails first', () => {
    const onlyFree = extractSiteResearch('<html><body><p>Email us at hello@gmail.com</p></body></html>', 'https://clinic.example/');
    expect(onlyFree.emails).toEqual(['hello@gmail.com']);
    const mixed = extractSiteResearch('<html><body><p>hello@allpost.co</p><p>Backup: allpost@gmail.com</p><blockquote>Reviewer: fan@yahoo.com</blockquote></body></html>', 'https://allpost.co/');
    expect(mixed.emails[0]).toBe('hello@allpost.co');
    expect(mixed.emails).toContain('allpost@gmail.com');
    expect(mixed.emails).not.toContain('fan@yahoo.com');
  });

  it('probes a common contact path when no email is linked from the homepage', async () => {
    const fetched: string[] = [];
    const fetchImpl = vi.fn(async (input: string | URL) => {
      const url = String(input);
      fetched.push(url);
      if (url.endsWith('/contact')) {
        return new Response('<html><head><title>Contact</title></head><body><p>Email our team at office@brightsmile.example for appointments.</p></body></html>', { status: 200, headers: { 'content-type': 'text/html' } });
      }
      return new Response('<html><head><title>Brightsmile</title></head><body><h1>Brightsmile Dental</h1><p>Evening dental appointments and family care in Westfield.</p></body></html>', { status: 200, headers: { 'content-type': 'text/html' } });
    });
    const { research } = await crawlWebsite('https://brightsmile.example', {
      fetchImpl: fetchImpl as unknown as typeof fetch,
      lookupImpl: async () => [{ address: '93.184.216.34' }],
    });
    expect(fetched).toContain('https://brightsmile.example/contact');
    expect(research.emails).toContain('office@brightsmile.example');
  });

  it('extracts title, meta, headings, text and public emails from HTML', () => {
    const html = `<html><head><title>Harbor Physio — Clinic</title>
      <meta name="description" content="Evening physio appointments in Westfield">
      <script>var secret=1;</script></head>
      <body><h1>Harbor Physio</h1><h2>Book an appointment</h2>
      <p>Call us or email <a href="mailto:hello@harborphysio.com">hello@harborphysio.com</a>.</p>
      <p>Ignore noise@example.png</p></body></html>`;
    const ex = extractSiteResearch(html, 'https://harborphysio.com/');
    expect(ex.title).toContain('Harbor Physio');
    expect(ex.description).toContain('Evening physio');
    expect(ex.headings).toContain('Book an appointment');
    expect(ex.text).toContain('Book an appointment');
    expect(ex.emails).toEqual(['hello@harborphysio.com']);
    expect(ex.text).not.toContain('var secret');
  });

  it('crawls homepage + an internal about page using injected fetch/DNS', async () => {
    const fetched: string[] = [];
    const fetchImpl = vi.fn(async (input: string | URL) => {
      const url = String(input);
      fetched.push(url);
      if (url.endsWith('/about')) {
        return new Response('<title>About Harbor</title><meta name="description" content="Our team and services"><p>We help patients recover faster.</p>', {
          status: 200, headers: { 'content-type': 'text/html' },
        });
      }
      return new Response('<title>Harbor Physio</title><meta name="description" content="Evening clinic"><a href="/about">About</a><p>hello@harborphysio.com</p>', {
        status: 200, headers: { 'content-type': 'text/html' },
      });
    });
    const { research, extract } = await crawlWebsite('https://harborphysio.com', {
      fetchImpl: fetchImpl as unknown as typeof fetch,
      lookupImpl: async () => [{ address: '93.184.216.34' }],
    });
    expect(fetched).toEqual(['https://harborphysio.com/', 'https://harborphysio.com/about']);
    expect(research.title).toBe('Harbor Physio');
    expect(research.pages).toHaveLength(2);
    expect(research.textExcerpt).toContain('recover faster');
    expect(extract.emails).toContain('hello@harborphysio.com');
  });

  it('refuses private targets before fetching', async () => {
    const fetchImpl = vi.fn();
    await expect(crawlWebsite('http://127.0.0.1/admin', {
      fetchImpl: fetchImpl as unknown as typeof fetch,
      lookupImpl: async () => [{ address: '127.0.0.1' }],
    })).rejects.toThrow(/private/i);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe('heuristic qualification + drafts', () => {
  it('produces score, reasons and three editable drafts', () => {
    const result = heuristicQualification(
      { company_name: 'Harbor Physio', contact_name: 'Maya Chen', contact_email: 'maya@harborphysio.com', location: 'Westfield', industry: 'Physiotherapy' },
      { url: 'https://harborphysio.com', domain: 'harborphysio.com', title: 'Harbor Physio', description: 'Evening physiotherapy and booking', headings: ['Book an appointment'], textExcerpt: 'Evening appointments and sports therapy for local patients.' },
      { businessName: 'ConvoCX', mission: 'We help clinics answer every patient quickly.' },
      'Jordan',
    );
    expect(result.score).toBeGreaterThan(50);
    expect(result.reasons.length).toBeGreaterThanOrEqual(3);
    expect(result.drafts).toHaveLength(3);
    expect(result.drafts[0].body).toContain('Hi Maya');
    expect(result.drafts[0].body).toContain('Harbor Physio');
    expect(result.drafts[0].body).toContain('noticed the “Book an appointment” section');
    expect(result.drafts[0].body).toContain('enquiries turning into booked appointments');
    expect(result.drafts[0].body).not.toContain('I came across');
    expect(result.drafts[0].subject).toContain('Book an appointment');
    expect(result.drafts[2].body).toContain('not interested');
    expect(result.drafts[0].body).toContain('Jordan');
  });

  it('uses playbook offer, proof, CTA and language in template drafts', () => {
    const result = heuristicQualification(
      { company_name: 'Harbor Physio', contact_name: 'Maya Chen', contact_email: 'maya@harborphysio.com' },
      { url: 'https://harborphysio.com', title: 'Harbor Physio', description: 'Evening physiotherapy and booking', textExcerpt: 'Evening appointments and sports therapy.' },
      null,
      'Jordan',
      {
        idealCustomer: 'Physio clinics', offer: 'We help clinics answer every patient within 30 seconds.',
        proofPoints: 'Clinics reply 3x faster.\nNo new hardware.', tone: 'Warm', cta: 'Reply “demo” and I will send a 2-minute overview.',
        bannedClaims: 'guaranteed results', language: 'English', aiMode: 'ai', dailySendLimit: 30,
        qualifyThreshold: 35, firstEmailSubject: '', firstEmailBody: '',
      },
    );
    expect(result.drafts[0].body).toContain('answer every patient within 30 seconds');
    expect(result.drafts[0].body).toContain('Clinics reply 3x faster.');
    expect(result.drafts[0].body).toContain('Reply “demo”');
    expect(result.scoreBreakdown?.[0]).toEqual({ label: 'Base score', points: 42 });
    expect(result.scoreBreakdown?.reduce((sum, item) => sum + item.points, 42 - 42)).toBe(result.score);
  });

  it('renders the configured first email subject and body template with research placeholders', () => {
    const result = heuristicQualification(
      { company_name: 'Harbor Physio', contact_name: 'Maya Chen', contact_email: 'maya@harborphysio.com' },
      { url: 'https://harborphysio.com', title: 'Harbor Physio', description: 'Evening physiotherapy and booking', headings: ['Book an appointment'], textExcerpt: 'Evening appointments and sports therapy for local patients.' },
      null,
      'Jordan',
      {
        idealCustomer: 'Physio clinics', offer: 'We help clinics answer every patient within 30 seconds.',
        proofPoints: 'Clinics reply 3x faster.', tone: 'Warm', cta: 'Reply “demo” for a walkthrough.',
        bannedClaims: '', language: 'English', aiMode: 'ai', dailySendLimit: 30, qualifyThreshold: 35,
        firstEmailSubject: '{{company}} website note: {{finding}}',
        firstEmailBody: 'Hi {{first_name}},\n\nI noticed {{finding}} on {{company}}. {{offer}} {{cta}}\n\n{{sender}}',
      },
    );
    expect(result.drafts[0].subject).toContain('Harbor Physio website note');
    expect(result.drafts[0].subject).toContain('Book an appointment');
    expect(result.drafts[0].body).toContain('Hi Maya,');
    expect(result.drafts[0].body).toContain('answer every patient within 30 seconds');
    expect(result.drafts[0].body).toContain('Reply “demo”');
    expect(result.drafts[0].body).toContain('Jordan');
  });

  it('marks sign-in wall pages as limited research instead of citing sign-in CSS', async () => {
    const fetchImpl = vi.fn(async () => new Response(
      '<html><head><title>Sign in - Google Accounts</title><style>.VfPpkd{display:inline}</style></head><body><h1>Sign in</h1><p>Use your Google Account to continue to the service.</p></body></html>',
      { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } },
    ));
    const { research } = await crawlWebsite('https://gmail.com', {
      fetchImpl: fetchImpl as unknown as typeof fetch,
      lookupImpl: async () => [{ address: '93.184.216.34' }],
    });
    expect(research.note).toMatch(/sign-in/i);
    expect(research.textExcerpt || '').toBe('');
    expect(research.description || '').not.toMatch(/sign in/i);
    const draft = heuristicQualification(
      { company_name: 'Gmail', contact_name: 'Abigeal', contact_email: 'abigeal@example.com' },
      research, null, 'Jordan',
    );
    expect(draft.drafts[0].body).toContain('sign-in page');
    expect(draft.drafts[0].body).not.toContain('VfPpkd');
  });
});

describe('processOutreachLead fallback', () => {
  it('qualifies a lead without a website, links a CRM contact and stores three drafts', async () => {
    const queries: Array<{ sql: string; params: unknown[] }> = [];
    const lead = {
      id: 'lead-1', campaign_id: 'camp-1', account_id: 'acct-1', workspace_id: 'ws-1', contact_id: null, conversation_id: null,
      company_name: 'Harbor Physio', domain: null, website_url: null, contact_name: 'Maya Chen', contact_title: 'Owner',
      contact_email: 'maya@harborphysio.com', location: 'Westfield', industry: 'Physio', source: 'import', source_ref: 'Test',
      status: 'new', score: null, fit_reasons: [], research: {}, research_error: null, is_hot: false,
      approved_at: null, approved_by: null, replied_at: null, last_reply_at: null, last_activity_at: new Date().toISOString(),
      created_by: 'user-1', created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
      campaign_name: 'Harbor campaign', campaign_channel_id: null,
    };
    const draftsStored: Array<Record<string, unknown>> = [];
    const pg = {
      query: vi.fn(async (sql: string, params: unknown[] = []) => {
        queries.push({ sql, params });
        if (sql.includes('SELECT l.*, c.name AS campaign_name') && sql.includes('FROM outreach_leads l')) return { rows: [lead] };
        if (sql.includes('UPDATE outreach_leads SET') && sql.includes('fit_reasons')) {
          Object.assign(lead, { status: 'qualified', score: 59, contact_email: 'maya@harborphysio.com', last_activity_at: new Date().toISOString() });
          return { rows: [{ ...lead, fit_reasons: params[6], research: {} }] };
        }
        if (sql.includes('SELECT id FROM contacts')) return { rows: [] };
        if (sql.includes('INSERT INTO contacts')) return { rows: [{ id: 'ct-1' }] };
        if (sql.includes('UPDATE outreach_leads SET contact_id')) return { rows: [] };
        if (sql.includes('INSERT INTO outreach_drafts')) {
          const row = { id: `draft-${params[1]}`, lead_id: params[0], step: params[1], kind: params[2], subject: params[3], body: params[4], status: 'draft' };
          draftsStored.push(row);
          return { rows: [row] };
        }
        if (sql.includes('INSERT INTO outreach_activities')) return { rows: [] };
        if (sql.includes('ai_usage_ledger')) return { rows: [] };
        return { rows: [] };
      }),
    };
    const result = await processOutreachLead(pg as never, 'lead-1', {
      accountId: 'acct-1', workspaceId: 'ws-1', userId: 'user-1', campaignName: 'Harbor campaign', senderName: 'Jordan',
      apiKey: null, aiAllowed: false, brandVoice: null,
    });
    expect(result?.lead.status).toBe('qualified');
    expect(result?.drafts).toHaveLength(3);
    expect(result?.lead.contact_id).toBe('ct-1');
    expect(draftsStored.map((d) => d.step)).toEqual([1, 2, 3]);
    expect(queries.some((q) => q.sql.includes('lead.qualified'))).toBe(false);
    const activityInsert = queries.find((q) => q.sql.includes('INSERT INTO outreach_activities'));
    expect(activityInsert?.params[5]).toBe('lead.qualified');
  });

  it('applies variant B Email 1 subject, keeps the base A subject and labels the lead', async () => {
    const queries: Array<{ sql: string; params: unknown[] }> = [];
    const lead = {
      id: 'lead-4', campaign_id: 'camp-1', account_id: 'acct-1', workspace_id: 'ws-1', contact_id: null, conversation_id: null,
      company_name: 'Harbor Physio', domain: null, website_url: null, contact_name: 'Maya Chen', contact_title: 'Owner',
      contact_email: 'maya@harborphysio.com', location: 'Westfield', industry: 'Physio', source: 'import', source_ref: 'Test',
      status: 'new', score: null, fit_reasons: [], research: {}, research_error: null, is_hot: false,
      approved_at: null, approved_by: null, replied_at: null, last_reply_at: null, last_activity_at: new Date().toISOString(),
      created_by: 'user-1', created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
      campaign_name: 'Harbor campaign', campaign_channel_id: null,
      ab_test_enabled: true, ab_subject_b: 'Alt subject for {{company}}', ab_body_b: 'Hi {{first_name}}, alt body for {{company}}. {{booking_link}}', ab_followup_subject_b: 'Alt follow-up subject', ab_followup_body_b: 'Follow-up variant body for {{company}}', ab_followup2_subject_b: 'Alt follow-up 2 subject', ab_followup2_body_b: 'Follow-up 2 variant body for {{company}}', ab_split_percent: 50, ab_winner: null, ab_variant: null,
    };
    const storedDrafts: Array<Record<string, unknown>> = [];
    const pg = {
      query: vi.fn(async (sql: string, params: unknown[] = []) => {
        queries.push({ sql, params });
        if (sql.includes('SELECT l.*, c.name AS campaign_name') && sql.includes('FROM outreach_leads l')) return { rows: [lead] };
        if (sql.includes('UPDATE outreach_leads SET') && sql.includes('fit_reasons')) {
          Object.assign(lead, { status: 'qualified', score: 59, contact_email: 'maya@harborphysio.com' });
          return { rows: [{ ...lead, fit_reasons: params[6], research: {} }] };
        }
        if (sql.includes('UPDATE outreach_leads SET ab_variant')) { lead.ab_variant = String(params[1]); return { rows: [] }; }
        if (sql.includes('SELECT id FROM contacts')) return { rows: [] };
        if (sql.includes('INSERT INTO contacts')) return { rows: [{ id: 'ct-1' }] };
        if (sql.includes('UPDATE outreach_leads SET contact_id')) return { rows: [] };
        if (sql.includes('INSERT INTO outreach_drafts')) {
          const row = { id: `draft-${params[1]}`, lead_id: params[0], step: params[1], kind: params[2], subject: params[3], body: params[4], status: 'draft', ab_subject_a: params[5] };
          storedDrafts.push(row);
          return { rows: [row] };
        }
        return { rows: [] };
      }),
    };
    const result = await processOutreachLead(pg as never, 'lead-4', {
      accountId: 'acct-1', workspaceId: 'ws-1', userId: 'user-1', campaignName: 'Harbor campaign', senderName: 'Jordan',
      apiKey: null, aiAllowed: false, brandVoice: null,
    });
    expect(lead.ab_variant).toBe('B');
    const step1 = storedDrafts.find((d) => d.step === 1);
    expect(step1?.subject).toBe('Alt subject for {{company}}');
    expect(String(step1?.body)).toContain('Hi Maya, alt body for Harbor Physio.');
    expect(String(step1?.body)).toContain('{{booking_link}}');
    expect(step1?.ab_subject_a).toBeTruthy();
    expect(step1?.ab_subject_a).not.toBe('Alt subject for {{company}}');
    const step2 = storedDrafts.find((d) => d.step === 2);
    expect(step2?.subject).toBe('Alt follow-up subject');
    expect(String(step2?.body)).toContain('Follow-up variant body for Harbor Physio');
    const step3 = storedDrafts.find((d) => d.step === 3);
    expect(step3?.subject).toBe('Alt follow-up 2 subject');
    expect(String(step3?.body)).toContain('Follow-up 2 variant body for Harbor Physio');
    expect(result?.lead.ab_variant).toBe('B');
  });
});
