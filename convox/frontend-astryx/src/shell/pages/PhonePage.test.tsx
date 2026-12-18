import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { Theme } from '@astryxdesign/core';
import { convocx } from '../../theme/convocx';
import { PhonePage } from './PhonePage';

const authState = vi.hoisted(() => ({
  user: { id: 'user-1', role: 'workspace_admin', permissions: ['qa.review', 'phone.manage'] } as { id: string; role: string; permissions: string[] },
}));
vi.mock('../../inbox/auth', () => ({ useAuth: () => ({ user: authState.user }) }));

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
    authState.user = { id: 'user-1', role: 'workspace_admin', permissions: ['qa.review', 'phone.manage'] };
    Object.defineProperty(URL, 'createObjectURL', { value: vi.fn(() => 'blob:mock-recording'), configurable: true });
    Object.defineProperty(URL, 'revokeObjectURL', { value: vi.fn(), configurable: true });
    fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
      if (url.startsWith('/api/phone/active-calls')) return json({ activeCalls: [] });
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
      if (url.startsWith('/api/phone/qa/scorecards') && (method === 'POST' || method === 'PATCH')) {
        const body = JSON.parse(String(init?.body ?? '{}'));
        return json({ scorecard: { ...scorecard, ...body, id: 'sc-1', criteria: body.criteria ?? scorecard.criteria } }, method === 'POST' ? 201 : 200);
      }
      if (url.startsWith('/api/phone/qa/scorecards')) return json({ scorecards: [scorecard] });
      if (url.startsWith('/api/phone/qa/aggregate')) {
        return json({
          days: 30, totalReviews: 3, avgScore: 84.5, pendingCalls: 1,
          agents: [{ agent_id: 'user-1', agent_name: 'Ada Agent', reviews: 3, avg_score: 84.5 }],
          criteria: [{ key: 'opening', label: 'Professional opening', avg_score: 16, avg_max: 20, count: 3 }],
          trend: [],
        });
      }
      if (url.startsWith('/api/phone/calls/call-1/recording')) return new Response(new Blob(['audio']), { status: 200, headers: { 'Content-Type': 'audio/wav' } });
      if (url === '/api/phone/calls/call-1/ai-review' && method === 'POST') {
        return json({
          mode: 'rules', flagged: false,
          review: {
            id: 'rev-ai', call_id: 'call-1', total_score: 84, status: 'completed', notes: 'Ada Agent handled the call with a clear opening and resolution.',
            review_source: 'ai', ai_confidence: 0.78, requires_human_review: false,
            review_reason: 'Ada Agent handled the call with a clear opening and resolution.',
            scorecard_name: 'Support Call Quality',
            criteria_reasons: [{ key: 'opening', label: 'Professional opening', score: 17, max: 20, reason: 'Opened with a greeting.' }],
          },
        }, 201);
      }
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
        return json({ call, recordings: [{ id: 'rec-1', status: 'ready', mime_type: 'audio/wav' }], transcript, summary: null, qaReviews: [] });
      }
      if (url.startsWith('/api/phone/calls?')) return json({ calls: [call], limit: 50, offset: 0 });
      if (url.startsWith('/api/phone/calls')) return json({ calls: [call], limit: 50, offset: 0 });
      return json({ error: 'Not found' }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('shows dashboard stats, call detail, saves transcript and moves QA review to the QA Reviews tab', async () => {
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
    // QA scoring lives on the QA Reviews tab, not inside the call log detail.
    expect(screen.queryByTestId('phone-qa-score-opening')).toBeNull();
    expect(screen.queryByTestId('phone-qa-submit')).toBeNull();
    expect(screen.getByTestId('phone-qa-empty').textContent).toContain('Open QA Reviews');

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

    fireEvent.click(screen.getByTestId('phone-open-qa-tab'));
    await waitFor(() => expect(screen.getByTestId('phone-qa-review-panel')).toBeTruthy(), { timeout: 3000 });
    await waitFor(() => expect(screen.getByTestId('qa-call-call-1')).toBeTruthy(), { timeout: 3000 });
    await waitFor(() => expect(screen.getByTestId('phone-qa-agg-avg').textContent).toBe('85%'), { timeout: 3000 });
    fireEvent.click(screen.getByTestId('phone-qa-period-7'));
    await waitFor(() => expect(fetchMock.mock.calls.some(([u]) => String(u) === '/api/phone/qa/aggregate?days=7')).toBe(true), { timeout: 3000 });
    fireEvent.click(screen.getByTestId('qa-call-call-1'));
    await waitFor(() => expect(screen.getByTestId('phone-qa-score-opening')).toBeTruthy(), { timeout: 3000 });
    // QA recording offers faster playback speeds.
    fireEvent.click(screen.getByTestId('phone-speed-1.5'));
    expect(screen.getByTestId('phone-speed-1.5').getAttribute('aria-pressed')).toBe('true');
    // AI QA review stores a score plus a reason per criterion.
    fireEvent.click(screen.getByTestId('phone-qa-ai-review'));
    await waitFor(() => expect(screen.getByTestId('phone-qa-detail-review-rev-ai').textContent).toContain('AI'), { timeout: 3000 });
    const aiCall = fetchMock.mock.calls.find(([u, i]) => String(u) === '/api/phone/calls/call-1/ai-review' && (i?.method ?? 'GET') === 'POST');
    expect(JSON.parse(String(aiCall![1]?.body))).toEqual({ scorecardId: 'sc-1' });
    expect(screen.getByTestId('phone-qa-detail-review-rev-ai').textContent).toContain('clear opening');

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
    await waitFor(() => expect(screen.getByTestId('phone-qa-detail-review-rev-1').textContent).toContain('77.78%'), { timeout: 3000 });
  }, 15000);

  it('lets admins edit the criteria and AI guidance for a scorecard', async () => {
    render(<Harness><PhonePage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('phone-tab-qa')).toBeTruthy(), { timeout: 3000 });
    fireEvent.click(screen.getByTestId('phone-tab-qa'));
    await waitFor(() => expect(screen.getByTestId('phone-scorecard-edit-sc-1')).toBeTruthy(), { timeout: 3000 });
    fireEvent.click(screen.getByTestId('phone-scorecard-edit-sc-1'));
    expect(await screen.findByTestId('phone-scorecard-criteria-editor')).toBeTruthy();
    fireEvent.change(screen.getByTestId('phone-scorecard-criterion-0-label'), { target: { value: 'Warm greeting' } });
    fireEvent.change(screen.getByTestId('phone-scorecard-criterion-0-max'), { target: { value: '15' } });
    fireEvent.change(screen.getByTestId('phone-scorecard-criterion-0-guidance'), { target: { value: 'Must give name and ask how to help.' } });
    fireEvent.click(screen.getByTestId('phone-scorecard-criterion-add'));
    fireEvent.change(screen.getByTestId('phone-scorecard-criterion-2-label'), { target: { value: 'Compliance check' } });
    fireEvent.change(screen.getByTestId('phone-scorecard-criterion-2-guidance'), { target: { value: 'Checks ID before sharing account details.' } });
    fireEvent.click(screen.getByTestId('phone-scorecard-save'));
    await waitFor(() => {
      const c = fetchMock.mock.calls.find(([u, i]) => String(u) === '/api/phone/qa/scorecards/sc-1' && (i?.method ?? 'GET') === 'PATCH');
      expect(c).toBeTruthy();
      const body = JSON.parse(String(c![1]?.body));
      expect(body.criteria[0]).toMatchObject({ key: 'opening', label: 'Warm greeting', max: 15, guidance: 'Must give name and ask how to help.' });
      expect(body.criteria[2]).toMatchObject({ label: 'Compliance check', guidance: 'Checks ID before sharing account details.' });
    }, { timeout: 3000 });
  });

  it('hides the dialpad for QA reviewers while keeping QA review tools', async () => {
    authState.user = { id: 'qa-1', role: 'qa_reviewer', permissions: [] };
    render(<Harness><PhonePage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('phone-tab-qa').textContent).toContain('QA Reviews'), { timeout: 3000 });
    expect(screen.queryByTestId('phone-dialpad-open')).toBeNull();
    expect(screen.queryByTestId('phone-add-number')).toBeNull();
    fireEvent.click(screen.getByTestId('phone-tab-qa'));
    await waitFor(() => expect(screen.getByTestId('phone-qa-tab')).toBeTruthy(), { timeout: 3000 });
    expect(screen.getByTestId('phone-qa-ai-batch')).toBeTruthy();
  });

  it('lets agents see only their own QA score and coaching note, with no scorecards or review form', async () => {
    authState.user = { id: 'user-1', role: 'agent', permissions: ['phone.view'] };
    const ownReview = {
      id: 'rev-agent', call_id: 'call-1', total_score: 88, notes: 'Clear explanation and warm close',
      scorecard_id: 'sc-secret', scorecard_name: 'Secret Scorecard', reviewer_name: 'Reviewer Secret', scores: [{ key: 'opening', score: 20, max: 20 }],
      contact_name: 'Ada Lovelace', created_at: '2026-12-17T10:10:00Z',
    };
    fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
      if (url.startsWith('/api/phone/active-calls')) return json({ activeCalls: [] });
      if (url.startsWith('/api/phone/dashboard')) return json({ provider: { provider: 'twilio', configured: true }, stats: { callsToday: 1, missedToday: 0, voicemailsToday: 0, minutesToday: 2, activeCalls: 0, totalCalls: 2, recordings: 1, qaPending: 0, avgQaScore: 88, completedReviews: 1 }, recentCalls: [call] });
      if (url.startsWith('/api/phone/numbers')) return json({ numbers: [], provider: { provider: 'twilio', configured: true } });
      if (url.startsWith('/api/phone/qa/scorecards')) return json({ error: 'QA access required' }, 403);
      if (url.startsWith('/api/phone/qa/reviews')) return json({ reviews: [ownReview] });
      if (url.startsWith('/api/phone/calls/call-1') && method === 'GET') return json({ call, recordings: [], transcript: null, summary: null, qaReviews: [{ id: 'rev-agent', total_score: 88, notes: 'Clear explanation and warm close', created_at: '2026-12-17T10:10:00Z' }] });
      if (url.startsWith('/api/phone/calls')) return json({ calls: [call], limit: 50, offset: 0 });
      return json({ error: 'Not found' }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<Harness><PhonePage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('phone-tab-qa').textContent).toContain('My QA'), { timeout: 3000 });
    fireEvent.click(screen.getByTestId('phone-tab-qa'));
    await waitFor(() => expect(screen.getByTestId('phone-my-qa-scores')).toBeTruthy(), { timeout: 3000 });
    await waitFor(() => expect(screen.getByTestId('phone-review-rev-agent').textContent).toContain('88%'), { timeout: 3000 });
    expect(screen.getByTestId('phone-review-rev-agent').textContent).toContain('Clear explanation and warm close');
    expect(screen.getByTestId('phone-qa-tab').textContent).not.toContain('Reviewer Secret');
    expect(screen.getByTestId('phone-qa-tab').textContent).not.toContain('Secret Scorecard');
    expect(screen.queryByTestId('phone-scorecard-sc-1')).toBeNull();
    expect(screen.queryByTestId('phone-qa-submit')).toBeNull();
    expect(screen.queryByTestId('phone-qa-scorecard')).toBeNull();
    expect(screen.queryByTestId('phone-add-number')).toBeNull();

    fireEvent.click(screen.getByTestId('phone-tab-calls'));
    await waitFor(() => expect(screen.getByTestId('phone-call-call-1')).toBeTruthy(), { timeout: 3000 });
    fireEvent.click(screen.getByTestId('phone-call-call-1'));
    await waitFor(() => expect(screen.getByTestId('phone-qa-review-rev-agent').textContent).toContain('88%'), { timeout: 3000 });
    expect(screen.getByTestId('phone-qa-review-rev-agent').textContent).toContain('Clear explanation and warm close');
    expect(screen.queryByTestId('phone-qa-score-opening')).toBeNull();
    expect(screen.queryByTestId('phone-qa-scorecards')).toBeNull();
    // Agents can cold-transfer their own live call, but cannot score QA.
    expect(screen.getByTestId('phone-transfer-btn')).toBeTruthy();
  });

  it('renders ongoing inbound/outbound calls with automatic historical business context', async () => {
    const activeInbound = {
      ...call, id: 'call-live-in', direction: 'inbound', status: 'in_progress', from_number: '+2348012345678',
      started_at: new Date().toISOString(), contact_name: 'Ada Lovelace', agent_name: 'Ada Agent', queue_name: 'Support',
      context: {
        contact: { id: 'ct-1', name: 'Ada Lovelace', email: 'ada@acme.co', phone: '+2348012345678', lifecycle_stage: 'customer', lead_source: 'Referral', owner_name: 'Sam Owner' },
        company: { id: 'co-1', name: 'Acme Corp', industry: 'Retail' },
        stats: { totalCalls: 7, missedCalls: 1, totalConversations: 12, openTasks: 2, avgQaScore: 88.5, lastCallAt: '2026-12-10T10:00:00Z' },
        recentCalls: [{ id: 'c0', direction: 'inbound', status: 'completed', started_at: '2026-12-10T10:00:00Z', agent_name: 'Ada Agent', summary: 'Followed up on the return.' }],
        recentConversations: [{ id: 'cv1', subject: 'Return request', status: 'open', channel_name: 'Support WhatsApp', last_message_at: '2026-12-11T09:00:00Z', last_message: 'Is my refund ready?' }],
        openTasks: [{ id: 't1', title: 'Send refund receipt', status: 'open', priority: 'high', due_at: '2026-12-18T09:00:00Z', assigned_name: 'Ada Agent' }],
        memories: [{ id: 'm1', kind: 'preference', content: 'Prefers WhatsApp updates', source: 'chat' }],
        recentRecords: [{ id: 'r1', provider: 'paystack', kind: 'payment', title: 'Payment succeeded', amount: 250000, currency: 'NGN', status: 'success', reference: 'PAY-1' }],
      },
    };
    const activeOutbound = {
      ...activeInbound, id: 'call-live-out', direction: 'outbound', status: 'ringing', to_number: '+2348099999999', contact_name: 'Bola Adeyemi', agent_name: 'Sam Agent',
      context: {
        contact: { id: 'ct-2', name: 'Bola Adeyemi', email: 'bola@beta.io', phone: '+2348099999999', lifecycle_stage: 'qualified' },
        company: null,
        stats: { totalCalls: 2, missedCalls: 0, totalConversations: 3, openTasks: 0, avgQaScore: null, lastCallAt: null },
        recentCalls: [], recentConversations: [], openTasks: [], memories: [], recentRecords: [],
      },
    };
    const baseImpl = fetchMock.getMockImplementation();
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).startsWith('/api/phone/active-calls')) {
        return new Response(JSON.stringify({ activeCalls: [activeInbound, activeOutbound] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return baseImpl ? baseImpl(input, init) : new Response('{}', { status: 404 });
    }));
    render(<Harness><PhonePage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('phone-active-call-call-live-in')).toBeTruthy(), { timeout: 3000 });
    expect(screen.getByTestId('phone-ongoing-count').textContent).toBe('2');
    const inbound = screen.getByTestId('phone-active-call-call-live-in');
    expect(inbound.textContent).toContain('Ada Lovelace');
    expect(inbound.textContent).toContain('Acme Corp');
    expect(inbound.textContent).toContain('Customer');
    expect(inbound.textContent).toContain('Prefers WhatsApp updates');
    expect(inbound.textContent).toContain('Send refund receipt');
    expect(inbound.textContent).toContain('Return request');
    expect(inbound.textContent).toContain('Is my refund ready?');
    expect(inbound.textContent).toContain('Payment succeeded');
    expect(inbound.textContent).toContain('PAY-1');
    expect(screen.getByTestId('phone-active-call-call-live-out').textContent).toContain('Bola Adeyemi');
    expect(screen.getByTestId('phone-active-call-call-live-out').textContent).toContain('Qualified');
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

  it('opens the dialpad, enters digits and starts a Cloudflare RealtimeKit outbound call', async () => {
    const base = fetchMock.getMockImplementation();
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === '/api/phone/realtimekit/dial') {
        return new Response(JSON.stringify({ mode: 'realtimekit', meetingId: 'meet-out-1', authToken: 'rtk-agent-token', to: '12' }), { status: 201, headers: { 'Content-Type': 'application/json' } });
      }
      return base ? base(input, init) : new Response('{}', { status: 404 });
    }));
    render(<Harness><PhonePage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('phone-dialpad-open')).toBeTruthy(), { timeout: 3000 });
    fireEvent.click(screen.getByTestId('phone-dialpad-open'));
    expect(await screen.findByTestId('phone-dialpad')).toBeTruthy();
    fireEvent.click(screen.getByTestId('phone-dialpad-key-1'));
    fireEvent.click(screen.getByTestId('phone-dialpad-key-2'));
    fireEvent.click(screen.getByTestId('phone-dialpad-key-3'));
    fireEvent.click(screen.getByTestId('phone-dialpad-backspace'));
    expect((screen.getByTestId('phone-dialpad-number') as HTMLInputElement).value).toBe('12');
    fireEvent.click(screen.getByTestId('phone-dialpad-mode-realtimekit'));
    fireEvent.change(screen.getByTestId('phone-dialpad-name'), { target: { value: 'Ada Lovelace' } });
    fireEvent.click(screen.getByTestId('phone-dialpad-call'));
    await waitFor(() => {
      const c = (globalThis.fetch as unknown as ReturnType<typeof vi.fn>).mock.calls.find(([u]) => String(u) === '/api/phone/realtimekit/dial');
      expect(c).toBeTruthy();
      expect(JSON.parse(String(c![1]?.body))).toEqual({ to: '12', name: 'Ada Lovelace' });
    }, { timeout: 3000 });
    // RealtimeKit join overlay opens with the agent auth token.
    expect(await screen.findByTestId('phone-rtk-join-dialog')).toBeTruthy();
    expect(screen.getByTestId('phone-rtk-join-dialog').querySelector('iframe')?.getAttribute('srcDoc')).toContain('rtk-agent-token');
  });
});
