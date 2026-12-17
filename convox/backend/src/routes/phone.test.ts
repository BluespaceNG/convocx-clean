import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import express, { Express } from 'express';
import request from 'supertest';

vi.mock('../config', () => ({
  config: { jwt: { secret: 'test-secret-at-least-32-chars-long!!' }, encryptionKey: 'a'.repeat(64), frontendUrl: 'https://app.example.com' },
}));
vi.mock('../config/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));
const mockAuthMiddleware = vi.hoisted(() => vi.fn());
vi.mock('../middleware/auth', () => ({ authMiddleware: () => mockAuthMiddleware }));

const callAi = vi.hoisted(() => ({
  saveCallTranscript: vi.fn(),
  summarizeCall: vi.fn(),
  transcribeCallFromRecording: vi.fn(),
}));
vi.mock('../services/callAi', () => callAi);

function injectAuth(role = 'workspace_admin') {
  mockAuthMiddleware.mockImplementation((req: any, _res: any, next: any) => {
    req.auth = {
      userId: 'user-1', userEmail: 'a@b.co', accountId: 'acct-1', workspaceName: 'Test', workspaceId: 'ws-1',
      role, plan: { tier: 'business', status: 'active', level: 2 },
    };
    next();
  });
}

async function phoneApp(queryMock: ReturnType<typeof vi.fn>): Promise<Express> {
  const { phoneRouter, phoneWebhooksRouter } = await import('./phone');
  const app = express();
  app.use(express.json({ limit: '20mb' }));
  app.use(express.urlencoded({ extended: true }));
  app.locals.pg = { query: queryMock };
  app.use('/api/phone/webhooks', phoneWebhooksRouter);
  app.use('/api/phone', phoneRouter);
  return app;
}

const callRow = {
  id: 'call-1', account_id: 'acct-1', workspace_id: 'ws-1', phone_number_id: 'pn-1', provider: 'twilio',
  provider_call_id: 'CA123', direction: 'inbound', from_number: '+2348012345678', to_number: '+2348000000000',
  contact_id: 'ct-1', agent_id: 'user-1', queue_name: 'Main', status: 'in_progress',
  started_at: '2026-12-17T10:00:00Z', duration_seconds: 120, talk_seconds: 100, voicemail: false,
  recording_available: true, disposition: null, notes: null, metadata: {},
};

describe('phone webhooks', () => {
  beforeEach(() => {
    injectAuth();
    delete process.env.TWILIO_ACCOUNT_SID;
    delete process.env.TWILIO_AUTH_TOKEN;
    delete process.env.S3_FILER_URL;
    delete process.env.S3_BUCKET;
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('handles Twilio inbound voice: logs the call, links/creates contact and returns Dial TwiML', async () => {
    const queryMock = vi.fn(async (sql: string) => {
      if (sql.includes('FROM phone_numbers')) return { rows: [{ id: 'pn-1', account_id: 'acct-1', workspace_id: 'ws-1', phone_number: '+2348000000000', forwarding_to: '+2348099999999', config: { queueName: 'Support' } }] };
      if (sql.includes('SELECT id FROM calls WHERE provider')) return { rows: [] };
      if (sql.includes('FROM contacts')) return { rows: [{ id: 'ct-1' }] };
      if (sql.includes('INSERT INTO calls')) return { rows: [{ id: 'call-new' }] };
      return { rows: [] };
    });
    const app = await phoneApp(queryMock);
    const res = await request(app).post('/api/phone/webhooks/twilio/voice').type('form').send({
      To: '+2348000000000', From: '+2348012345678', CallSid: 'CA-new', CallStatus: 'ringing',
    });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/xml');
    expect(res.text).toContain('<Dial');
    expect(res.text).toContain('+2348099999999');
    expect(queryMock.mock.calls.some(([sql]) => String(sql).includes('INSERT INTO calls'))).toBe(true);
  });

  it('updates call status and stores recording callbacks', async () => {
    const queryMock = vi.fn(async (sql: string) => {
      if (sql.includes('SELECT id, account_id, workspace_id FROM calls WHERE id =')) return { rows: [{ id: 'call-1', account_id: 'acct-1', workspace_id: 'ws-1' }] };
      return { rows: [] };
    });
    const app = await phoneApp(queryMock);
    const status = await request(app).post('/api/phone/webhooks/twilio/status').type('form').send({
      CallSid: 'CA123', CallStatus: 'completed', CallDuration: '185',
    });
    expect(status.status).toBe(200);
    const statusSql = queryMock.mock.calls.find(([sql]) => String(sql).includes('UPDATE calls SET'))?.[0] as string;
    expect(statusSql).toContain('status = $2');

    const rec = await request(app).post('/api/phone/webhooks/twilio/recording?callId=call-1').type('form').send({
      CallSid: 'CA123', RecordingSid: 'RE123', RecordingUrl: 'https://api.twilio.com/rec', RecordingDuration: '120', RecordingStatus: 'completed',
    });
    expect(rec.status).toBe(200);
    expect(queryMock.mock.calls.some(([sql]) => String(sql).includes('INSERT INTO call_recordings'))).toBe(true);
  });
});

describe('phone management API', () => {
  beforeEach(() => {
    injectAuth();
    vi.clearAllMocks();
    delete process.env.TWILIO_ACCOUNT_SID;
    delete process.env.TWILIO_AUTH_TOKEN;
    delete process.env.S3_FILER_URL;
    delete process.env.S3_BUCKET;
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('returns dashboard stats + recent calls', async () => {
    const queryMock = vi.fn(async (sql: string) => {
      if (sql.includes('calls_today')) return { rows: [{ calls_today: 3, missed_today: 1, voicemails_today: 1, minutes_today: 4 }] };
      if (sql.includes('active_calls')) return { rows: [{ active_calls: 1, total_calls: 7, recordings: 4 }] };
      if (sql.includes('qa_pending')) return { rows: [{ qa_pending: 2, avg_qa_score: 86.5, completed_reviews: 2 }] };
      if (sql.includes('FROM calls c')) return { rows: [{ ...callRow, contact_name: 'Ada', agent_name: 'Agent' }] };
      return { rows: [] };
    });
    const app = await phoneApp(queryMock);
    const res = await request(app).get('/api/phone/dashboard');
    expect(res.status).toBe(200);
    expect(res.body.stats).toMatchObject({ callsToday: 3, activeCalls: 1, qaPending: 2, avgQaScore: 86.5 });
    expect(res.body.recentCalls).toHaveLength(1);
    expect(res.body.provider).toEqual({ provider: 'twilio', configured: false });
  });

  it('lists and creates phone numbers with webhook URLs', async () => {
    const queryMock = vi.fn(async (sql: string) => {
      if (sql.includes('SELECT id FROM phone_numbers')) return { rows: [] };
      if (sql.includes('INSERT INTO phone_numbers')) return { rows: [{ id: 'pn-1', provider: 'twilio', phone_number: '+2348000000000', status: 'active', forwarding_to: '+2348011111111' }] };
      if (sql.includes('FROM phone_numbers')) return { rows: [] };
      return { rows: [] };
    });
    const app = await phoneApp(queryMock);
    const list = await request(app).get('/api/phone/numbers');
    expect(list.status).toBe(200);
    expect(list.body.provider.configured).toBe(false);
    const created = await request(app).post('/api/phone/numbers').send({
      provider: 'twilio', phoneNumber: '+234 800 000 0000', forwardingTo: '+234 801 111 1111', friendlyName: 'Support',
    });
    expect(created.status).toBe(201);
    expect(created.body.number.phone_number).toBe('+2348000000000');
    expect(created.body.webhookUrls.voice).toContain('/api/phone/webhooks/twilio/voice');
    const insert = queryMock.mock.calls.find(([sql]) => String(sql).includes('INSERT INTO phone_numbers')) as unknown as [string, unknown[]];
    expect(insert[1][3]).toBe('+2348000000000');
    expect(insert[1][5]).toBe('+2348011111111');
  });

  it('uploads a recording and streams it back through the authenticated proxy', async () => {
    const dataUrl = `data:audio/wav;base64,${Buffer.from('RIFF-test-audio').toString('base64')}`;
    const recRow = { id: 'rec-1', call_id: 'call-1', provider: 'upload', url: dataUrl, mime_type: 'audio/wav', status: 'ready', created_at: '2026-12-17T10:01:00Z' };
    const queryMock = vi.fn(async (sql: string) => {
      if (sql.includes('SELECT id, account_id, workspace_id, agent_id FROM calls')) return { rows: [{ id: 'call-1', account_id: 'acct-1', workspace_id: 'ws-1', agent_id: 'user-1' }] };
      if (sql.includes('INSERT INTO call_recordings')) return { rows: [recRow] };
      if (sql.includes('SELECT id, agent_id FROM calls')) return { rows: [{ id: 'call-1', agent_id: 'user-1' }] };
      if (sql.includes('SELECT storage_key, url, mime_type FROM call_recordings')) return { rows: [{ storage_key: null, url: dataUrl, mime_type: 'audio/wav' }] };
      return { rows: [] };
    });
    const app = await phoneApp(queryMock);
    const upload = await request(app).post('/api/phone/calls/call-1/recording').send({
      dataBase64: Buffer.from('RIFF-test-audio').toString('base64'), mimeType: 'audio/wav', durationSeconds: 42,
    });
    expect(upload.status).toBe(201);
    expect(upload.body.recording.id).toBe('rec-1');
    const playback = await request(app).get('/api/phone/calls/call-1/recording').buffer(true);
    expect(playback.status).toBe(200);
    expect(playback.headers['content-type']).toContain('audio/wav');
  });

  it('saves a transcript, summarises and transcribes via callAi service', async () => {
    callAi.saveCallTranscript.mockResolvedValue({ id: 'tr-1', call_id: 'call-1', status: 'ready', transcript: 'Customer: hello', provider: 'manual' });
    callAi.summarizeCall.mockResolvedValue({ summary: { summary: 'Customer said hello', outcome: 'resolved', sentiment: 'positive', next_steps: [], mode: 'rules' }, memories: [{ id: 'mem-1', content: 'memory' }], mode: 'rules' });
    callAi.transcribeCallFromRecording.mockResolvedValue({ ok: true, transcript: { id: 'tr-1', transcript: 'transcribed' }, summary: { summary: 'transcribed summary' }, memories: [] });
    const queryMock = vi.fn(async (sql: string) => {
      if (sql.includes('FROM calls WHERE id =')) return { rows: [callRow] };
      return { rows: [] };
    });
    const app = await phoneApp(queryMock);
    const saved = await request(app).post('/api/phone/calls/call-1/transcript').send({ transcript: 'Customer: hello' });
    expect(saved.status).toBe(200);
    expect(saved.body.transcript.id).toBe('tr-1');
    expect(saved.body.summary.summary).toBe('Customer said hello');
    expect(callAi.saveCallTranscript).toHaveBeenCalled();

    const sum = await request(app).post('/api/phone/calls/call-1/summarize').send({});
    expect(sum.status).toBe(200);
    expect(sum.body.summary.outcome).toBe('resolved');

    const tr = await request(app).post('/api/phone/calls/call-1/transcribe').send({});
    expect(tr.status).toBe(200);
    expect(tr.body.transcript.transcript).toBe('transcribed');
  });

  it('returns 503 for outbound/transfer when telephony provider is not configured and validates roles', async () => {
    const queryMock = vi.fn(async () => ({ rows: [] }));
    const app = await phoneApp(queryMock);
    const outbound = await request(app).post('/api/phone/calls/outbound').send({ to: '+2348012345678' });
    expect(outbound.status).toBe(503);
    expect(outbound.body.code).toBe('PHONE_PROVIDER_NOT_CONFIGURED');

    injectAuth('agent');
    const agentTransfer = await request(app).post('/api/phone/calls/call-1/transfer').send({ target: '+2348011111111' });
    expect(agentTransfer.status).toBe(403);
  });

  it('redirects an active Twilio call on cold transfer when provider is configured', async () => {
    process.env.TWILIO_ACCOUNT_SID = 'AC123';
    process.env.TWILIO_AUTH_TOKEN = 'secret-token';
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ sid: 'CA123', status: 'in-progress' }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchMock);
    const queryMock = vi.fn(async (sql: string) => {
      if (sql.includes('SELECT id, provider_call_id, status, provider, metadata FROM calls')) return { rows: [{ id: 'call-1', provider_call_id: 'CA123', status: 'in_progress', provider: 'twilio', metadata: {} }] };
      if (sql.includes('UPDATE calls SET transferred_to')) return { rows: [{ ...callRow, transferred_to: '+2348011111111', transfer_mode: 'cold' }] };
      return { rows: [] };
    });
    const app = await phoneApp(queryMock);
    const res = await request(app).post('/api/phone/calls/call-1/transfer').send({ target: '+2348011111111' });
    expect(res.status).toBe(200);
    expect(res.body.transferred).toBe(true);
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('/Calls/CA123.json'), expect.objectContaining({ method: 'POST' }));
  });

  it('computes QA scorecard reviews and defaults to a seeded scorecard', async () => {
    const queryMock = vi.fn(async (sql: string) => {
      if (sql.includes('SELECT id FROM qa_scorecards')) return { rows: [{ id: 'sc-1' }] };
      if (sql.includes('SELECT * FROM qa_scorecards')) return { rows: [{ id: 'sc-1', name: 'Support Call Quality', criteria: [{ key: 'opening', label: 'Opening', max: 20 }, { key: 'resolution', label: 'Resolution', max: 20 }], active: true }] };
      if (sql.includes('SELECT id FROM calls')) return { rows: [{ id: 'call-1' }] };
      if (sql.includes('SELECT criteria FROM qa_scorecards')) return { rows: [{ criteria: [{ key: 'opening', label: 'Opening', max: 20 }, { key: 'resolution', label: 'Resolution', max: 20 }] }] };
      if (sql.includes('INSERT INTO qa_reviews')) return { rows: [{ id: 'rev-1', call_id: 'call-1', total_score: 75, notes: 'Good call' }] };
      return { rows: [] };
    });
    const app = await phoneApp(queryMock);
    const sc = await request(app).get('/api/phone/qa/scorecards');
    expect(sc.status).toBe(200);
    expect(sc.body.scorecards).toHaveLength(1);
    const review = await request(app).post('/api/phone/qa/reviews').send({
      callId: '33333333-3333-4333-8333-333333333333', scorecardId: '44444444-4444-4444-8444-444444444444',
      scores: [{ key: 'opening', score: 15, max: 20 }, { key: 'resolution', score: 15, max: 20 }], notes: 'Good call',
    });
    expect(review.status).toBe(201);
    const insert = queryMock.mock.calls.find(([sql]) => String(sql).includes('INSERT INTO qa_reviews')) as unknown as [string, unknown[]];
    expect(insert[1][6]).toBe(75);
  });
});
