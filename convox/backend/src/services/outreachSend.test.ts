import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockSendEmailReply = vi.fn();
const mockSendMessage = vi.fn();
vi.mock('./emailIngest', () => ({ sendEmailReply: (...args: unknown[]) => mockSendEmailReply(...args) }));
vi.mock('./conversations', () => ({ sendMessage: (...args: unknown[]) => mockSendMessage(...args) }));
vi.mock('../utils/crypto', () => ({ decryptCredentials: (c: unknown) => c }));
vi.mock('../config/logger', () => ({ logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }));

import { sendOutreachDraft, OutreachError } from './outreachAgent';

const lead = {
  id: 'lead-1', campaign_id: 'camp-1', account_id: 'acct-1', workspace_id: 'ws-1', contact_id: 'ct-1',
  conversation_id: null, company_name: 'Harbor Physio', domain: 'harborphysio.com', website_url: 'https://harborphysio.com',
  contact_name: 'Maya Chen', contact_title: 'Owner', contact_email: 'maya@harborphysio.com', location: 'Westfield', industry: 'Physio',
  source: 'import', source_ref: null, status: 'approved', score: 80, fit_reasons: [], research: {}, research_error: null,
  is_hot: false, approved_at: null, approved_by: null, replied_at: null, last_reply_at: null,
  last_activity_at: new Date().toISOString(), created_by: 'user-1', created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
  campaign_channel_id: null, campaign_name: 'Harbor campaign',
};
const draft = {
  id: 'draft-1', lead_id: 'lead-1', step: 1, kind: 'email', subject: 'Quick idea for Harbor Physio',
  body: 'Hi Maya, a specific idea.', status: 'approved', approved_at: null, sent_at: null, conversation_id: null, provider_message_id: null,
  created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
};

function makeDb(overrides: { lead?: Partial<typeof lead>; channel?: boolean; draft?: Partial<typeof draft> | null } = {}) {
  const leadRow = { ...lead, ...(overrides.lead ?? {}) };
  const draftRow = overrides.draft === null ? null : { ...draft, ...(overrides.draft ?? {}) };
  const calls: Array<{ sql: string; params: unknown[] }> = [];
  const pg = {
    query: vi.fn(async (sql: string, params: unknown[] = []) => {
      calls.push({ sql, params });
      if (sql.includes('FROM outreach_leads l JOIN outreach_campaigns c') && sql.includes('LIMIT 1')) return { rows: [leadRow] };
      if (sql.includes('FROM outreach_drafts WHERE') && sql.includes("status = 'approved'")) return { rows: draftRow ? [draftRow] : [] };
      if (sql.includes('COUNT(*) FILTER (WHERE status = \'approved\')')) {
        return { rows: [{ approved: 0, drafts: draftRow ? 1 : 0 }] };
      }
      if (sql.includes('SELECT * FROM outreach_drafts WHERE id')) return { rows: draftRow ? [draftRow] : [] };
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
    const convoUpdate = calls.find((c) => c.sql.includes('UPDATE conversations SET'));
    expect(convoUpdate?.params[1]).toBe('gmail-thread-1');
    expect(mockSendMessage).toHaveBeenCalledWith(pg, 'conv-out-1', 'acct-1', 'ws-1', { body: draft.body, direction: 'outbound' }, 'user-1');
    const channelSelect = calls.find((c) => c.sql.includes('FROM channels'));
    expect(channelSelect?.sql).not.toContain('created_by');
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
  });
});
