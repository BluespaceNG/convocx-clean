import { describe, it, expect, vi } from 'vitest';
import { recordOutreachReply } from './outreachReplies';

function makeDb(leadRow: Record<string, unknown> | null) {
  const calls: Array<{ sql: string; params: unknown[] }> = [];
  const pg = {
    query: vi.fn(async (sql: string, params: unknown[] = []) => {
      calls.push({ sql, params });
      if (sql.includes('FROM outreach_leads l') && sql.includes('LIMIT 1')) return { rows: leadRow ? [leadRow] : [] };
      return { rows: [] };
    }),
  };
  return { pg, calls };
}

describe('recordOutreachReply', () => {
  it('marks a hot reply, links the conversation and skips remaining drafts', async () => {
    const { pg, calls } = makeDb({
      id: 'lead-1', campaign_id: 'camp-1', contact_id: 'ct-1', contact_email: 'maya@example.com',
      conversation_id: 'conv-1', status: 'contacted', is_hot: false, company_name: 'Harbor Physio',
    });
    const res = await recordOutreachReply(pg as never, {
      accountId: 'acct-1', workspaceId: 'ws-1', channelId: 'ch-1', conversationId: 'conv-1',
      fromEmail: 'maya@example.com', subject: 'Re: Quick idea', body: 'Yes, Tuesday works — can you call me?', messageId: '<m1@x>',
    });
    expect(res).toEqual({ leadId: 'lead-1', status: 'replied', isHot: true });
    const update = calls.find((c) => c.sql.includes('UPDATE outreach_leads SET'));
    expect(update?.params[1]).toBe('replied');
    expect(update?.params[2]).toBe(true);
    const skip = calls.find((c) => c.sql.includes('UPDATE outreach_drafts SET status = \'skipped\''));
    expect(skip).toBeTruthy();
    const activity = calls.find((c) => c.sql.includes('INSERT INTO outreach_activities'));
    expect(activity?.params[4]).toBe('reply.received');
    expect(String(activity?.params[5])).toContain('Hot reply');
    expect(calls.some((c) => c.sql.includes('INSERT INTO outreach_suppressions'))).toBe(false);
  });

  it('treats an opt-out / not interested reply as unsubscribed, not hot', async () => {
    const { pg, calls } = makeDb({
      id: 'lead-2', campaign_id: 'camp-1', contact_id: null, contact_email: 'x@example.com',
      conversation_id: null, status: 'contacted', is_hot: true, company_name: 'Acme',
    });
    const res = await recordOutreachReply(pg as never, {
      accountId: 'acct-1', workspaceId: null, channelId: 'ch-1', conversationId: 'conv-2',
      fromEmail: 'x@example.com', subject: 'Re', body: 'Not interested, please unsubscribe me.',
    });
    expect(res).toEqual({ leadId: 'lead-2', status: 'unsubscribed', isHot: false });
    const activity = calls.find((c) => c.sql.includes('INSERT INTO outreach_activities'));
    expect(activity?.params[4]).toBe('reply.unsubscribed');
    const suppression = calls.find((c) => c.sql.includes('INSERT INTO outreach_suppressions'));
    expect(suppression).toBeTruthy();
    expect(suppression?.params).toEqual(expect.arrayContaining(['acct-1', null, 'x@example.com', 'example.com', 'reply_unsubscribed', 'inbound_reply']));
  });

  it('ignores inbound messages with no matching sent outreach lead', async () => {
    const { pg } = makeDb(null);
    const res = await recordOutreachReply(pg as never, {
      accountId: 'acct-1', workspaceId: 'ws-1', channelId: 'ch-1', conversationId: 'conv-x', fromEmail: 'stranger@example.com', body: 'hello',
    });
    expect(res).toBeNull();
  });

  it('marks a hard bounce as bounced, suppresses the address and skips follow-ups', async () => {
    const { pg, calls } = makeDb({
      id: 'lead-3', campaign_id: 'camp-1', contact_id: null, contact_email: 'maya@harborphysio.com',
      domain: 'harborphysio.com', conversation_id: 'conv-3', status: 'contacted', is_hot: false,
      company_name: 'Harbor Physio', bounced_at: null, bounce_type: null,
    });
    const res = await recordOutreachReply(pg as never, {
      accountId: 'acct-1', workspaceId: 'ws-1', channelId: 'ch-1', conversationId: 'conv-3',
      fromEmail: 'MAILER-DAEMON@mx.harborphysio.com', subject: 'Undelivered Mail Returned to Sender',
      body: 'Final-Recipient: rfc822; maya@harborphysio.com\nStatus: 5.1.1\nDiagnostic-Code: smtp; 550 5.1.1 User unknown',
    });
    expect(res).toEqual({ leadId: 'lead-3', status: 'bounced', isHot: false, bounceType: 'hard' });
    const leadUpdate = calls.find((c) => c.sql.includes('UPDATE outreach_leads SET') && c.sql.includes("status = 'bounced'"));
    expect(leadUpdate).toBeTruthy();
    expect(leadUpdate?.params[1]).toContain('Hard bounce');
    expect(calls.some((c) => c.sql.includes("UPDATE outreach_drafts SET status = 'skipped'"))).toBe(true);
    const suppression = calls.find((c) => c.sql.includes('INSERT INTO outreach_suppressions'));
    expect(suppression).toBeTruthy();
    expect(suppression?.params).toEqual(expect.arrayContaining(['acct-1', 'ws-1', 'maya@harborphysio.com', 'harborphysio.com', 'hard_bounce', 'inbound_bounce']));
    const activity = calls.find((c) => c.sql.includes('INSERT INTO outreach_activities'));
    expect(activity?.params[4]).toBe('bounce.hard');
    expect(calls.some((c) => c.sql.includes("type = $5") && c.params[4] === 'reply.received')).toBe(false);
  });

  it('logs a soft bounce without suppressing or stopping the sequence', async () => {
    const { pg, calls } = makeDb({
      id: 'lead-4', campaign_id: 'camp-1', contact_id: null, contact_email: 'sales@clinic.com',
      domain: 'clinic.com', conversation_id: null, status: 'contacted', is_hot: false,
      company_name: 'Clinic', bounced_at: null, bounce_type: null,
    });
    const res = await recordOutreachReply(pg as never, {
      accountId: 'acct-1', workspaceId: 'ws-1', channelId: 'ch-1', conversationId: 'conv-4',
      fromEmail: 'postmaster@clinic.com', subject: 'Delivery Status Notification (Delay)',
      body: 'Delivery to sales@clinic.com delayed.\nStatus: 4.2.2\nDiagnostic-Code: smtp; 452 Mailbox full, try again later',
    });
    expect(res).toEqual({ leadId: 'lead-4', status: 'bounced', isHot: false, bounceType: 'soft' });
    expect(calls.some((c) => c.sql.includes('UPDATE outreach_leads SET') && c.sql.includes("bounce_type = 'soft'"))).toBe(true);
    expect(calls.some((c) => c.sql.includes("UPDATE outreach_drafts SET status = 'skipped'"))).toBe(false);
    expect(calls.some((c) => c.sql.includes('INSERT INTO outreach_suppressions'))).toBe(false);
    expect(calls.find((c) => c.sql.includes('INSERT INTO outreach_activities'))?.params[4]).toBe('bounce.soft');
  });

  it('ignores bounce notifications for unknown recipients', async () => {
    const { pg, calls } = makeDb(null);
    const res = await recordOutreachReply(pg as never, {
      accountId: 'acct-1', workspaceId: 'ws-1', channelId: 'ch-1', conversationId: 'conv-5',
      fromEmail: 'MAILER-DAEMON@mx.example.com', subject: 'Undelivered Mail Returned to Sender',
      body: 'Final-Recipient: rfc822; unknown@other.example\nStatus: 5.1.1\n550 User unknown',
    });
    expect(res).toBeNull();
    expect(calls.some((c) => c.sql.includes('INSERT INTO outreach_suppressions'))).toBe(false);
    expect(calls.some((c) => c.sql.includes('INSERT INTO outreach_activities'))).toBe(false);
  });
});
