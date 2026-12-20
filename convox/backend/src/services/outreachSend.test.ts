import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockSendEmailReply = vi.fn();
const mockSendMessage = vi.fn();
vi.mock('./emailIngest', () => ({ sendEmailReply: (...args: unknown[]) => mockSendEmailReply(...args) }));
vi.mock('./conversations', () => ({ sendMessage: (...args: unknown[]) => mockSendMessage(...args) }));
vi.mock('../utils/crypto', () => ({ decryptCredentials: (c: unknown) => c }));
vi.mock('../config/logger', () => ({ logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }));

import { sendOutreachDraft, OutreachError, appendComplianceFooter, findDisallowedClaim } from './outreachAgent';

const lead = {
  id: 'lead-1', campaign_id: 'camp-1', account_id: 'acct-1', workspace_id: 'ws-1', contact_id: 'ct-1',
  conversation_id: null, company_name: 'Harbor Physio', domain: 'harborphysio.com', website_url: 'https://harborphysio.com',
  contact_name: 'Maya Chen', contact_title: 'Owner', contact_email: 'maya@harborphysio.com', location: 'Westfield', industry: 'Physio',
  source: 'import', source_ref: null, status: 'approved', score: 80, fit_reasons: [], research: {}, research_error: null, email_status: 'valid',
  is_hot: false, approved_at: null, approved_by: null, replied_at: null, last_reply_at: null,
  last_activity_at: new Date().toISOString(), created_by: 'user-1', created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
  campaign_channel_id: null, campaign_name: 'Harbor campaign',
};
const draft = {
  id: 'draft-1', lead_id: 'lead-1', step: 1, kind: 'email', subject: 'Quick idea for Harbor Physio',
  body: 'Hi Maya, a specific idea.', status: 'approved', approved_at: null, sent_at: null, conversation_id: null, provider_message_id: null,
  created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
};

function makeDb(overrides: {
  lead?: Partial<typeof lead>;
  channel?: boolean;
  draft?: Partial<typeof draft> | null;
  playbook?: Record<string, unknown>;
  sentCount?: number;
  suppressed?: boolean;
  senderName?: string;
  rotation?: Array<Record<string, unknown>>;
  convo?: Record<string, unknown> | null;
} = {}) {
  const leadRow = { ...lead, ...(overrides.lead ?? {}) };
  const draftRow = overrides.draft === null ? null : { ...draft, ...(overrides.draft ?? {}) };
  const calls: Array<{ sql: string; params: unknown[] }> = [];
  const pg = {
    query: vi.fn(async (sql: string, params: unknown[] = []) => {
      calls.push({ sql, params });
      if (sql.includes('FROM outreach_leads l JOIN outreach_campaigns c') && sql.includes('LIMIT 1')) return { rows: [leadRow] };
      if (sql.includes('FROM outreach_booking_links')) return { rows: [{ id: 'bl-1', account_id: 'acct-1', workspace_id: 'ws-1', user_id: 'user-1', token: 'booktok-123456', timezone: 'UTC', avail_days: [1, 2, 3, 4, 5], window_start: '09:00', window_end: '17:00', slot_minutes: 30, active: true }] };
      if (sql.includes('SELECT display_name, email FROM users')) return { rows: overrides.senderName ? [{ display_name: overrides.senderName, email: 'agent@example.com' }] : [] };
      if (sql.includes('FROM workspace_settings')) return { rows: overrides.playbook ? [{ value: overrides.playbook }] : [] };
      if (sql.includes('FROM outreach_suppressions')) return { rows: overrides.suppressed ? [{ found: 1 }] : [] };
      if (sql.includes('FROM outreach_campaign_mailboxes m')) return { rows: overrides.rotation ?? [] };
      if (sql.includes("INTERVAL '24 hours'")) return { rows: [{ count: overrides.sentCount ?? 0 }] };
      if (sql.includes('FROM outreach_drafts WHERE') && sql.includes("status = 'approved'")) return { rows: draftRow ? [draftRow] : [] };
      if (sql.includes('COUNT(*) FILTER (WHERE status = \'approved\')')) {
        return { rows: [{ approved: 0, drafts: draftRow ? 1 : 0 }] };
      }
      if (sql.includes('SELECT * FROM outreach_drafts WHERE id')) return { rows: draftRow ? [draftRow] : [] };
      if (sql.includes('FROM conversations WHERE id') && overrides.convo) return { rows: [overrides.convo] };
      if (sql.includes('FROM channels')) {
        return overrides.channel === false ? { rows: [] } : { rows: [{
          id: 'ch-1', name: 'hello@harborphysio.com', platform: 'email',
          credentials: { refreshToken: 'rt', email: 'hello@harborphysio.com' },
          account_id: 'acct-1', workspace_id: 'ws-1', created_by: null, is_active: true, connection_status: 'connected',
        }] };
      }
      if (sql.includes('INSERT INTO conversations')) return { rows: [{ id: 'conv-out-1', external_id: null, subject: 'Quick idea for Harbor Physio' }] };
      if (sql.includes('UPDATE conversations SET')) return { rows: [] };
      if (sql.includes('UPDATE messages SET')) return { rows: [] };
      if (sql.includes('UPDATE outreach_drafts SET status = \'sent\'')) return { rows: [{ ...draftRow, status: 'sent', sent_at: new Date().toISOString(), conversation_id: 'conv-out-1', provider_message_id: 'gmail-msg-1' }] };
      if (sql.includes('UPDATE outreach_leads SET status = \'contacted\'')) return { rows: [{ ...leadRow, status: 'contacted', conversation_id: 'conv-out-1' }] };
      if (sql.includes('INSERT INTO outreach_activities')) return { rows: [] };
      return { rows: [] };
    }),
  };
  return { pg, calls };
}

describe('sendOutreachDraft', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSendEmailReply.mockResolvedValue({ gmailMessageId: 'gmail-msg-1', gmailThreadId: 'gmail-thread-1' });
    mockSendMessage.mockResolvedValue({ id: 'msg-1', conversation_id: 'conv-out-1' });
  });

  it('sends the first approved draft, stores thread context + outbound message, and marks lead contacted', async () => {
    const { pg, calls } = makeDb();
    const res = await sendOutreachDraft(pg as never, {
      accountId: 'acct-1', workspaceId: 'ws-1', userId: 'user-1', leadId: 'lead-1',
    });
    expect(res.lead.status).toBe('contacted');
    expect(res.draft.status).toBe('sent');
    expect(res.conversationId).toBe('conv-out-1');
    expect(mockSendEmailReply).toHaveBeenCalledTimes(1);
    const [, , convoArg, optsArg] = mockSendEmailReply.mock.calls[0];
    expect(convoArg).toMatchObject({ id: 'conv-out-1', external_id: null });
    expect(optsArg).toMatchObject({ to: 'maya@harborphysio.com', subject: 'Quick idea for Harbor Physio' });
    expect(optsArg.body).toContain(draft.body);
    expect(optsArg.body).toContain('reply "unsubscribe"');
    expect(optsArg.listUnsubscribe).toBe('<mailto:hello@harborphysio.com?subject=unsubscribe>');
    const convoUpdate = calls.find((c) => c.sql.includes('UPDATE conversations SET'));
    expect(convoUpdate?.params[1]).toBe('gmail-thread-1');
    expect(mockSendMessage).toHaveBeenCalledWith(
      pg, 'conv-out-1', 'acct-1', 'ws-1',
      { body: appendComplianceFooter(draft.body), direction: 'outbound' }, 'user-1',
    );
    const channelSelect = calls.find((c) => c.sql.includes('FROM channels'));
    expect(channelSelect?.sql).not.toContain('created_by');
  });

  it('rotates across campaign mailboxes, respecting warm-up caps and thread mailbox', async () => {
    const todayIso = new Date().toISOString();
    const mailboxes = [
      { channel_id: 'ch-a', id: 'ch-a', name: 'a@acme.com', platform: 'email', credentials: { refreshToken: 'rt', email: 'a@acme.com' }, account_id: 'acct-1', workspace_id: 'ws-1', is_active: true, connection_status: 'connected', warmup_enabled: true, warmup_started_at: todayIso, warmup_start_limit: 5, warmup_step: 5, warmup_max: 30, sent_last_24h: 3, last_sent_at: '2026-12-19T09:00:00Z' },
      { channel_id: 'ch-b', id: 'ch-b', name: 'b@acme.com', platform: 'email', credentials: { refreshToken: 'rt', email: 'b@acme.com' }, account_id: 'acct-1', workspace_id: 'ws-1', is_active: true, connection_status: 'connected', warmup_enabled: true, warmup_started_at: todayIso, warmup_start_limit: 5, warmup_step: 5, warmup_max: 30, sent_last_24h: 1, last_sent_at: '2026-12-19T10:00:00Z' },
    ];
    const { pg, calls } = makeDb({ rotation: mailboxes });
    await sendOutreachDraft(pg as never, { accountId: 'acct-1', workspaceId: 'ws-1', userId: 'user-1', leadId: 'lead-1' });
    expect(mockSendEmailReply.mock.calls[0][1]).toMatchObject({ id: 'ch-b' });
    const draftUpdate = calls.find((c) => c.sql.includes("UPDATE outreach_drafts SET status = 'sent'"));
    expect(draftUpdate?.params[3]).toBe('ch-b');

    // All warm-up caps hit -> 429 instead of sending over the ramp.
    const capped = makeDb({ rotation: mailboxes.map((m) => ({ ...m, sent_last_24h: 5 })) });
    await expect(sendOutreachDraft(capped.pg as never, { accountId: 'acct-1', workspaceId: 'ws-1', userId: 'user-1', leadId: 'lead-1' }))
      .rejects.toMatchObject({ status: 429, code: 'OUTREACH_MAILBOX_WARMUP_CAP' });

    // Follow-up in an existing conversation stays on the thread's mailbox.
    const threaded = makeDb({
      lead: { conversation_id: 'conv-existing' },
      convo: { id: 'conv-existing', external_id: 'thread-1', subject: 'Quick idea', channel_id: 'ch-a' },
      rotation: mailboxes,
    });
    await sendOutreachDraft(threaded.pg as never, { accountId: 'acct-1', workspaceId: 'ws-1', userId: 'user-1', leadId: 'lead-1' });
    expect(mockSendEmailReply.mock.calls.at(-1)?.[1]).toMatchObject({ id: 'ch-a' });
  });

  it('blocks sending before approval', async () => {
    const { pg } = makeDb({ lead: { status: 'qualified' } });
    await expect(sendOutreachDraft(pg as never, {
      accountId: 'acct-1', workspaceId: 'ws-1', userId: 'user-1', leadId: 'lead-1',
    })).rejects.toMatchObject({ status: 409, code: 'OUTREACH_NOT_APPROVED' });
    expect(mockSendEmailReply).not.toHaveBeenCalled();
  });

  it('requires a connected email mailbox', async () => {
    const { pg } = makeDb({ channel: false });
    await expect(sendOutreachDraft(pg as never, {
      accountId: 'acct-1', workspaceId: 'ws-1', userId: 'user-1', leadId: 'lead-1',
    })).rejects.toMatchObject({ status: 422, code: 'OUTREACH_MAILBOX_REQUIRED' });
  });

  it('blocks replying/unsubscribed leads and missing emails', async () => {
    const replied = makeDb({ lead: { status: 'replied' } });
    await expect(sendOutreachDraft(replied.pg as never, { accountId: 'acct-1', workspaceId: 'ws-1', userId: 'user-1', leadId: 'lead-1' }))
      .rejects.toBeInstanceOf(OutreachError);
    const noEmail = makeDb({ lead: { contact_email: null } });
    await expect(sendOutreachDraft(noEmail.pg as never, { accountId: 'acct-1', workspaceId: 'ws-1', userId: 'user-1', leadId: 'lead-1' }))
      .rejects.toMatchObject({ code: 'OUTREACH_EMAIL_MISSING' });
    const bounced = makeDb({ lead: { status: 'bounced' } });
    await expect(sendOutreachDraft(bounced.pg as never, { accountId: 'acct-1', workspaceId: 'ws-1', userId: 'user-1', leadId: 'lead-1' }))
      .rejects.toMatchObject({ code: 'OUTREACH_LEAD_CLOSED' });
    const paused = makeDb({ lead: { status: 'contacted', bounce_paused_at: new Date().toISOString() } });
    await expect(sendOutreachDraft(paused.pg as never, { accountId: 'acct-1', workspaceId: 'ws-1', userId: 'user-1', leadId: 'lead-1' }))
      .rejects.toMatchObject({ code: 'OUTREACH_LEAD_PAUSED' });
  });

  it('blocks recipients on the do-not-contact list before any send', async () => {
    const { pg } = makeDb({ suppressed: true });
    await expect(sendOutreachDraft(pg as never, { accountId: 'acct-1', workspaceId: 'ws-1', userId: 'user-1', leadId: 'lead-1' }))
      .rejects.toMatchObject({ status: 422, code: 'OUTREACH_SUPPRESSED' });
    expect(mockSendEmailReply).not.toHaveBeenCalled();
  });

  it('blocks drafts containing banned or high-risk scam claims', async () => {
    const custom = makeDb({ playbook: { bannedClaims: 'secret guarantee' }, draft: { body: 'This is a secret guarantee for you.' } });
    await expect(sendOutreachDraft(custom.pg as never, { accountId: 'acct-1', workspaceId: 'ws-1', userId: 'user-1', leadId: 'lead-1' }))
      .rejects.toMatchObject({ status: 422, code: 'OUTREACH_BANNED_CLAIM' });
    const scam = makeDb({ draft: { body: 'Guaranteed returns with a small wire transfer today.' } });
    await expect(sendOutreachDraft(scam.pg as never, { accountId: 'acct-1', workspaceId: 'ws-1', userId: 'user-1', leadId: 'lead-1' }))
      .rejects.toMatchObject({ status: 422, code: 'OUTREACH_BANNED_CLAIM' });
    expect(mockSendEmailReply).not.toHaveBeenCalled();
  });

  it('sends from the shared mailbox with the lead owner/agent display name', async () => {
    const { pg } = makeDb({ senderName: 'Ada Okafor', lead: { owner_id: '11111111-1111-4111-8111-111111111111' } });
    await sendOutreachDraft(pg as never, { accountId: 'acct-1', workspaceId: 'ws-1', userId: '22222222-2222-4222-8222-222222222222', leadId: 'lead-1' });
    const opts = mockSendEmailReply.mock.calls[0][3] as { senderName?: string };
    expect(opts.senderName).toBe('Ada Okafor');
  });

  it('replaces {{booking_link}} with the sender booking link before sending', async () => {
    process.env.APP_DOMAIN = 'staging.convocx.com';
    const { pg } = makeDb({ draft: { subject: 'Quick call?', body: 'Hi Maya, pick a time here: {{booking_link}}\n\nJordan' } });
    const res = await sendOutreachDraft(pg as never, { accountId: 'acct-1', workspaceId: 'ws-1', userId: 'user-1', leadId: 'lead-1' });
    expect(res.draft.status).toBe('sent');
    const opts = mockSendEmailReply.mock.calls[0][3] as { body: string };
    expect(opts.body).toContain('https://staging.convocx.com/#/book/booktok-123456');
    expect(opts.body).not.toContain('{{booking_link}}');
    delete process.env.APP_DOMAIN;
  });

  it('enforces the workspace rolling 24h daily send cap', async () => {
    const { pg } = makeDb({ playbook: { dailySendLimit: 2, aiMode: 'ai' }, sentCount: 2 });
    await expect(sendOutreachDraft(pg as never, { accountId: 'acct-1', workspaceId: 'ws-1', userId: 'user-1', leadId: 'lead-1' }))
      .rejects.toMatchObject({ status: 429, code: 'OUTREACH_DAILY_CAP' });
    expect(mockSendEmailReply).not.toHaveBeenCalled();
  });
});

describe('outreach compliance helpers', () => {
  it('adds a plain opt-out footer once and never duplicates it', () => {
    const once = appendComplianceFooter('Hi Maya, quick idea.');
    expect(once).toContain('reply "unsubscribe"');
    expect(appendComplianceFooter(once)).toBe(once);
    const already = 'Hi Maya, if not interested just reply and I will stop.';
    expect(appendComplianceFooter(already)).toBe(already);
  });

  it('flags custom banned phrases and baseline scam phrases', () => {
    expect(findDisallowedClaim('Quick idea', 'A guaranteed result for you.', { idealCustomer: '', offer: '', proofPoints: '', tone: '', cta: '', bannedClaims: 'world-class\nguaranteed', language: 'English', aiMode: 'ai', dailySendLimit: 30 })).toContain('playbook banned phrase');
    expect(findDisallowedClaim('Hello', 'Get rich quick with crypto investment doubling.')).toContain('get rich quick');
    expect(findDisallowedClaim('Quick idea for Harbor', 'A normal honest note.')).toBeNull();
  });

  it('flags Nigerian and African advance-fee / ritual-money scam patterns without blocking normal B2B copy', () => {
    const cases: Array<[string, string, string]> = [
      ['Contract alert', 'Your CBN contract payment is ready — send your account details.', 'CBN'],
      ['Urgent request', 'Please send your BVN and NIN to release the funds.', 'BVN'],
      ['Family matter', 'You are the next of kin to a late client with an estate claim.', 'next of kin'],
      ['Business proposal', 'This is a 419 deal worth $2.4m with an advance fee required.', '419'],
      ['Oil contract', 'Oil bloc allocation and government contract award available now.', 'oil bloc'],
      ['NNPC', 'NNPC payment approved for your contract.', 'NNPC'],
      ['Customs', 'Pay the customs clearance fee to release your consignment box.', 'customs clearance'],
      ['Wealth', 'Join our juju money ritual for instant wealth.', 'money ritual'],
      ['Doubling', 'Guaranteed money doubling and dollar doubling weekly.', 'doubling'],
      ['Investment', 'Our Ponzi platform doubles your funds every week.', 'Ponzi'],
      ['Cash move', 'We will move the funds in a bullion van to your bank.', 'bullion van'],
    ];
    for (const [subject, body, expected] of cases) {
      expect(findDisallowedClaim(subject, body), body).toContain(expected);
    }
    expect(findDisallowedClaim('Quick idea for Harbor', 'We help clinics answer every patient within 30 seconds and book more appointments.')).toBeNull();
    expect(findDisallowedClaim('Pricing', 'There is no processing fee or hidden charge for onboarding.')).toBeNull();
    expect(findDisallowedClaim('Compliance', 'Our security guide explains how to protect your BVN and NIN safely.')).toBeNull();
  });
});
