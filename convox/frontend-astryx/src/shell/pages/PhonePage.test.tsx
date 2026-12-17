import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { Theme } from '@astryxdesign/core';
import { convocx } from '../../theme/convocx';
import { PhonePage } from './PhonePage';

function Harness({ children }: { children: React.ReactNode }) {
  return <Theme theme={convocx} mode="light">{children}</Theme>;
}

const call = {
  id: 'call-1', account_id: 'acct-1', workspace_id: 'ws-1', provider: 'twilio', provider_call_id: 'CA123',
  direction: 'inbound', from_number: '+2348012345678', to_number: '+2348000000000', contact_id: 'ct-1',
  contact_name: 'Ada Lovelace', contact_email: 'ada@example.com', agent_id: 'user-1', agent_name: 'Ada Agent',
  status: 'completed', started_at: '2026-12-17T10:00:00Z', duration_seconds: 125, talk_seconds: 120,
  recording_available: true, voicemail: false, has_transcript: false, has_summary: false, qa_review: null,
};
const scorecard = {
  id: 'sc-1', name: 'Support Call Quality', description: 'Default scorecard', active: true,
  criteria: [
    { key: 'opening', label: 'Professional opening', max: 20 },
    { key: 'resolution', label: 'Issue resolution', max: 25 },
  ],
};
const transcript = { id: 'tr-1', call_id: 'call-1', status: 'ready', transcript: 'Customer: My order is late', provider: 'manual' };
const summary = { id: 'sum-1', call_id: 'call-1', summary: 'Customer reported a late order; agent promised an update.', outcome: 'follow_up', sentiment: 'neutral', next_steps: ['Send tracking update'], mode: 'rules' };

describe('PhonePage', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
      if (url.startsWith('/api/phone/dashboard')) {
        return json({
          provider: { provider: 'twilio', configured: true },
          stats: { callsToday: 3, missedToday: 1, voicemailsToday: 1, minutesToday: 4, activeCalls: 1, totalCalls: 7, recordings: 4, qaPending: 2, avgQaScore: 86.5, completedReviews: 2 },
          recentCalls: [call],
        });
      }
      if (url.startsWith('/api/phone/numbers') && method === 'POST') {
        const body = JSON.parse(String(init?.body ?? '{}'));
        return json({ number: { id: 'pn-new', ...body, status: 'active', webhookUrls: { voice: 'https://x/api/phone/webhooks/twilio/voice' } }, webhookUrls: { voice: 'https://x/api/phone/webhooks/twilio/voice' } }, 201);
      }
      if (url.startsWith('/api/phone/numbers')) {
        return json({
          numbers: [{ id: 'pn-1', provider: 'twilio', phone_number: '+2348000000000', friendly_name: 'Support', status: 'active', forwarding_to: '+2348011111111', webhookUrls: { voice: 'https://x/api/phone/webhooks/twilio/voice' } }],
          provider: { provider: 'twilio', configured: true },
        });
      }
      if (url.startsWith('/api/phone/qa/scorecards')) return json({ scorecards: [scorecard] });
      if (url.startsWith('/api/phone/qa/reviews') && method === 'POST') {
        const body = JSON.parse(String(init?.body ?? '{}'));
        return json({ review: { id: 'rev-1', call_id: body.callId, scorecard_id: body.scorecardId, scores: body.scores, total_score: 77.78, status: 'completed', notes: body.notes, scorecard_name: 'Support Call Quality', reviewer_name: 'Admin' } }, 201);
      }
      if (url.startsWith('/api/phone/qa/reviews')) return json({ reviews: [] });
      if (url.startsWith('/api/phone/calls/call-1/transcript') && method === 'POST') {
        const body = JSON.parse(String(init?.body ?? '{}'));
        return json({ transcript: { ...transcript, transcript: body.transcript }, summary, memories: [] });
      }
      if (url.startsWith('/api/phone/calls/call-1/summarize') && method === 'POST') return json({ summary, memories: [], mode: 'rules' });
      if (url.startsWith('/api/phone/calls/call-1/transfer') && method === 'POST') return json({ error: 'Telephony provider is not configured', code: 'PHONE_PROVIDER_NOT_CONFIGURED' }, 503);
      if (url.startsWith('/api/phone/calls/call-1') && method === 'GET') {
        return json({ call, recordings: [{ id: 'rec-1', status: 'ready', mime_type: 'audio/wav' }], transcript: null, summary: null, qaReviews: [] });
      }
      if (url.startsWith('/api/phone/calls?')) return json({ calls: [call], limit: 50, offset: 0 });
      if (url.startsWith('/api/phone/calls')) return json({ calls: [call], limit: 50, offset: 0 });
      return json({ error: 'Not found' }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('shows dashboard stats, call detail, saves transcript, summarises and submits QA review', async () => {
    render(<Harness><PhonePage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('phone-stat-calls-today').textContent).toBe('3'), { timeout: 3000 });
    expect(screen.getByTestId('phone-stat-qa-score').textContent).toBe('86.5%');
    expect(screen.getByTestId('phone-number-pn-1').textContent).toContain('+2348000000000');
    expect(screen.getByTestId('phone-recent-call-call-1').textContent).toContain('Ada Lovelace');

    fireEvent.click(screen.getByTestId('phone-tab-calls'));
    await waitFor(() => expect(screen.getByTestId('phone-call-call-1')).toBeTruthy(), { timeout: 3000 });
    fireEvent.click(screen.getByTestId('phone-call-call-1'));
    await waitFor(() => expect(screen.getByTestId('phone-transcript-input')).toBeTruthy(), { timeout: 3000 });
    expect(screen.getByTestId('phone-call-detail').textContent).toContain('Ada Lovelace');
    expect(screen.getByTestId('phone-recording-load')).toBeTruthy();
    expect(screen.getByTestId('phone-transfer-btn')).toBeTruthy();

    fireEvent.change(screen.getByTestId('phone-transcript-input'), { target: { value: 'Customer: My order is late' } });
    fireEvent.click(screen.getByTestId('phone-transcript-save'));
    await waitFor(() => {
      const c = fetchMock.mock.calls.find(([u, i]) => String(u) === '/api/phone/calls/call-1/transcript' && (i?.method ?? 'GET') === 'POST');
      expect(c).toBeTruthy();
      expect(JSON.parse(String(c![1]?.body))).toEqual({ transcript: 'Customer: My order is late', autoSummarize: true });
    }, { timeout: 3000 });
    await waitFor(() => expect(screen.getByTestId('phone-summary').textContent).toContain('Customer reported a late order'), { timeout: 3000 });

    fireEvent.click(screen.getByTestId('phone-summarize-btn'));
    await waitFor(() => expect(fetchMock.mock.calls.some(([u, i]) => String(u) === '/api/phone/calls/call-1/summarize' && (i?.method ?? 'GET') === 'POST')).toBe(true), { timeout: 3000 });

    fireEvent.change(screen.getByTestId('phone-qa-score-opening'), { target: { value: '15' } });
    fireEvent.change(screen.getByTestId('phone-qa-score-resolution'), { target: { value: '20' } });
    fireEvent.change(screen.getByTestId('phone-qa-notes'), { target: { value: 'Great empathy' } });
    fireEvent.click(screen.getByTestId('phone-qa-submit'));
    await waitFor(() => {
      const c = fetchMock.mock.calls.find(([u, i]) => String(u) === '/api/phone/qa/reviews' && (i?.method ?? 'GET') === 'POST');
      expect(c).toBeTruthy();
      expect(JSON.parse(String(c![1]?.body))).toMatchObject({
        callId: 'call-1', scorecardId: 'sc-1', notes: 'Great empathy',
        scores: [{ key: 'opening', label: 'Professional opening', score: 15, max: 20 }, { key: 'resolution', label: 'Issue resolution', score: 20, max: 25 }],
      });
    }, { timeout: 3000 });
    await waitFor(() => expect(screen.getByTestId('phone-qa-review-rev-1').textContent).toContain('77.78%'), { timeout: 3000 });
  });

  it('adds a business number and shows the QA queue and scorecards', async () => {
    render(<Harness><PhonePage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('phone-business-card')).toBeTruthy(), { timeout: 3000 });
    fireEvent.click(screen.getByTestId('phone-add-number'));
    await waitFor(() => expect(screen.getByTestId('phone-number-value')).toBeTruthy());
    fireEvent.change(screen.getByTestId('phone-number-value'), { target: { value: '+234 800 222 3333' } });
    fireEvent.change(screen.getByTestId('phone-number-forwarding'), { target: { value: '+234 801 444 5555' } });
    fireEvent.click(screen.getByTestId('phone-number-save'));
    await waitFor(() => {
      const c = fetchMock.mock.calls.find(([u, i]) => String(u) === '/api/phone/numbers' && (i?.method ?? 'GET') === 'POST');
      expect(c).toBeTruthy();
      expect(JSON.parse(String(c![1]?.body))).toMatchObject({ provider: 'twilio', phoneNumber: '+234 800 222 3333', forwardingTo: '+234 801 444 5555' });
    }, { timeout: 3000 });

    fireEvent.click(screen.getByTestId('phone-tab-qa'));
    await waitFor(() => expect(screen.getByTestId('qa-call-call-1')).toBeTruthy(), { timeout: 3000 });
    expect(screen.getByTestId('phone-scorecard-sc-1').textContent).toContain('Support Call Quality');
    expect(screen.getByTestId('phone-scorecard-sc-1').textContent).toContain('Professional opening');
    expect(screen.getByTestId('phone-qa-tab').textContent).toContain('QA review queue');
  });
});
