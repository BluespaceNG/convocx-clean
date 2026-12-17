import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Pool } from 'pg';

vi.mock('../config/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() } }));
vi.mock('./aiProvider', () => ({ resolveOpenAiKey: vi.fn(async () => '') }));
vi.mock('./planLimits', () => ({ getPlanLimits: vi.fn(async () => ({ features: [] })), hasPlanFeature: vi.fn(() => false) }));
vi.mock('./aiCredits', () => ({ consumeAiCredit: vi.fn(async () => 'ok') }));
vi.mock('./aiUsageLedger', () => ({
  recordAiUsage: vi.fn(async () => undefined),
  usageFromOpenAi: vi.fn(() => ({ promptTokens: 0, completionTokens: 0, totalTokens: 0 })),
}));
vi.mock('./aiMemory', () => ({ extractMemoriesFromText: vi.fn(async () => ({ memories: [{ id: 'mem-1', content: 'Prefers email' }], mode: 'rules' })) }));
vi.mock('./objectStore', () => ({ getAttachment: vi.fn() }));
vi.mock('./telephony', () => ({ fetchTwilioRecording: vi.fn() }));

import { summarizeCall, saveCallTranscript } from './callAi';
import { extractMemoriesFromText } from './aiMemory';

const call = {
  id: 'call-1', account_id: 'acct-1', workspace_id: 'ws-1', contact_id: 'ct-1', agent_id: 'user-1',
  direction: 'inbound', status: 'completed', from_number: '+2348012345678', to_number: '+2348000000000',
  started_at: '2026-12-17T10:00:00Z', ended_at: '2026-12-17T10:02:00Z', duration_seconds: 120, talk_seconds: 120,
  voicemail: false, recording_available: true, disposition: null, notes: null, metadata: {},
};

describe('call AI summaries', () => {
  beforeEach(() => vi.clearAllMocks());

  it('saves transcript upsert', async () => {
    const query = vi.fn(async () => ({ rows: [{ id: 'tr-1', call_id: 'call-1', status: 'ready', transcript: 'Customer: hello', provider: 'manual' }] }));
    const tr = await saveCallTranscript({ query } as unknown as Pool, call, { transcript: ' Customer: hello ' });
    expect(tr.id).toBe('tr-1');
    const [sql, params] = query.mock.calls[0] as unknown as [string, unknown[]];
    expect(sql).toContain('INSERT INTO call_transcripts');
    expect(sql).toContain('ON CONFLICT (call_id) DO UPDATE');
    expect(params[5]).toBe('Customer: hello');
  });

  it('summarises with rules fallback, creates a follow-up task and extracts memories', async () => {
    const query = vi.fn(async (sql: string) => {
      if (sql.includes('FROM calls WHERE id =')) return { rows: [call] };
      if (sql.includes('FROM call_transcripts')) return { rows: [{ transcript: 'Customer: My invoice is wrong. Agent: I will send a corrected invoice tomorrow. Customer: Thanks, that works.' }] };
      if (sql.includes('SELECT id, follow_up_task_id FROM call_summaries')) return { rows: [] };
      if (sql.includes('INSERT INTO crm_tasks')) return { rows: [{ id: 'task-1' }] };
      if (sql.includes('INSERT INTO call_summaries')) return { rows: [{ id: 'sum-1', call_id: 'call-1', summary: 'Customer had an invoice issue.', outcome: 'follow_up', sentiment: 'neutral', next_steps: ['send corrected invoice'], follow_up_task_id: 'task-1', mode: 'rules' }] };
      return { rows: [] };
    });
    const res = await summarizeCall({ query } as unknown as Pool, { accountId: 'acct-1', workspaceId: 'ws-1', callId: 'call-1', userId: 'user-1' });
    expect(res).toBeTruthy();
    expect(res?.mode).toBe('rules');
    expect(res?.followUpTaskId).toBe('task-1');
    expect(res?.summary.outcome).toBe('follow_up');
    expect(query.mock.calls.some(([sql]) => String(sql).includes('INSERT INTO crm_tasks'))).toBe(true);
    expect(extractMemoriesFromText).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ source: 'call', callId: 'call-1', contactId: 'ct-1' }), expect.stringContaining('Call summary'));
  });

  it('returns null when transcript does not exist', async () => {
    const query = vi.fn(async (sql: string) => {
      if (sql.includes('FROM calls WHERE id =')) return { rows: [call] };
      if (sql.includes('FROM call_transcripts')) return { rows: [] };
      return { rows: [] };
    });
    const res = await summarizeCall({ query } as unknown as Pool, { accountId: 'acct-1', workspaceId: 'ws-1', callId: 'call-1' });
    expect(res).toBeNull();
  });
});
