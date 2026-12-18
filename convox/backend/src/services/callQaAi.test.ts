import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('./aiProvider', () => ({ resolveOpenAiKey: vi.fn(async () => '') }));
vi.mock('./planLimits', () => ({
  getPlanLimits: vi.fn(async () => ({ features: ['ai_assist'], aiCredits: Infinity })),
  hasPlanFeature: vi.fn(() => true),
}));
vi.mock('./aiUsageLedger', () => ({
  recordAiUsage: vi.fn(async () => undefined),
  usageFromOpenAi: vi.fn(() => ({ promptTokens: 0, completionTokens: 0, totalTokens: 0 })),
}));

import { aiReviewCall } from './callQaAi';

const callRow = {
  id: 'call-1', account_id: 'acct-1', workspace_id: 'ws-1', agent_id: 'user-1',
  from_number: '+2348012345678', to_number: '+2348000000000', direction: 'inbound', status: 'completed',
  started_at: '2026-12-17T10:00:00Z', duration_seconds: 125, agent_name: 'Ada Agent',
};

function makePg(transcript: string) {
  const calls: Array<{ sql: string; params: unknown[] }> = [];
  const pg = {
    query: vi.fn(async (sql: string, params: unknown[] = []) => {
      calls.push({ sql, params });
      if (sql.includes('FROM calls c LEFT JOIN users u')) return { rows: [callRow] };
      if (sql.includes('FROM call_transcripts')) return { rows: [{ transcript }] };
      if (sql.includes('FROM qa_scorecards')) return { rows: [{ id: 'sc-1', name: 'Support Call Quality', criteria: [
        { key: 'opening', label: 'Professional opening', max: 20 },
        { key: 'listening', label: 'Listening & empathy', max: 20 },
        { key: 'resolution', label: 'Issue resolution', max: 25 },
        { key: 'accuracy', label: 'Accuracy & compliance', max: 20 },
        { key: 'closing', label: 'Clear next steps / closing', max: 15 },
      ] }] };
      if (sql.includes('SELECT plan FROM accounts')) return { rows: [{ plan: 'unlimited' }] };
      if (sql.includes('INSERT INTO qa_reviews')) {
        return { rows: [{
          id: 'rev-ai', call_id: 'call-1', total_score: params[5], notes: params[6],
          status: 'completed', review_source: 'ai', ai_confidence: params[7],
          requires_human_review: params[8], review_reason: params[9],
          criteria_reasons: JSON.parse(String(params[10])), scores: JSON.parse(String(params[4])),
        }] };
      }
      return { rows: [] };
    }),
  };
  return { pg, calls };
}

describe('AI call QA review', () => {
  beforeEach(() => vi.clearAllMocks());

  it('scores a routine transcript, stores reasons per criterion and does not flag it', async () => {
    const { pg, calls } = makePg(
      'Agent: Hello, thank you for calling Harbor Physio, this is Ada. How can I help? Customer: My appointment was cancelled. Agent: I am sorry about that, I can fix it and book you a new slot tomorrow. Customer: Great. Agent: I have confirmed the new appointment and sent you an email. Anything else? Have a good day.',
    );
    const res = await aiReviewCall(pg as never, { accountId: 'acct-1', workspaceId: 'ws-1', callId: 'call-1', userId: 'user-1' });
    expect(res.ok).toBe(true);
    expect(res.mode).toBe('rules');
    expect(res.flagged).toBe(false);
    expect(res.review?.review_source).toBe('ai');
    const insert = calls.find((c) => c.sql.includes('INSERT INTO qa_reviews'));
    expect(insert).toBeTruthy();
    expect(insert?.params[6]).toContain('Ada Agent');
    expect(insert?.params[8]).toBe(false);
    const reasons = JSON.parse(String(insert?.params[10]));
    expect(reasons).toHaveLength(5);
    expect(reasons[0].reason).toContain('greeting');
  });

  it('flags sensitive or low-scoring calls for human re-review', async () => {
    const { pg } = makePg('Customer: I want a refund and I am angry about the charge. Agent: I can look into it.');
    const res = await aiReviewCall(pg as never, { accountId: 'acct-1', workspaceId: 'ws-1', callId: 'call-1', userId: 'user-1' });
    expect(res.ok).toBe(true);
    expect(res.flagged).toBe(true);
    expect(String(res.review?.review_reason)).toContain('Human review needed');
    expect(res.review?.requires_human_review).toBe(true);
  });

  it('returns 422 when there is no transcript yet', async () => {
    const { pg } = makePg('');
    const res = await aiReviewCall(pg as never, { accountId: 'acct-1', workspaceId: 'ws-1', callId: 'call-1', userId: 'user-1' });
    expect(res).toMatchObject({ ok: false, status: 422, code: 'TRANSCRIPT_REQUIRED' });
  });
});
