import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ingestWidgetMessage, getWidgetConfig, getWidgetConversationState } from './widget';

function mockPool(queryImpl: (...args: any[]) => any) {
  return { query: vi.fn().mockImplementation(queryImpl) } as any;
}

describe('ingestWidgetMessage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('calls the SECURITY DEFINER function with normalized payload', async () => {
    const pg = mockPool(() =>
      Promise.resolve({
        rows: [
          {
            conversation_id: 'conv-1',
            message_id: 'msg-1',
            workspace_id: 'ws-1',
            account_id: 'acc-1',
          },
        ],
      }),
    );

    const result = await ingestWidgetMessage(pg, {
      siteKey: 'sitekey-12345678',
      visitor: { name: 'Jane', email: 'jane@example.com', externalId: 'ext-9' },
      body: 'Hello',
    });

    expect(result.conversation_id).toBe('conv-1');
    expect(pg.query).toHaveBeenCalledTimes(1);
    const [sql, params] = pg.query.mock.calls[0];
    expect(sql).toContain('widget_ingest_message');
    expect(params[0]).toBe('sitekey-12345678');
    expect(params[1]).toBe('ext-9');
    expect(params[2]).toBe('Jane');
  });

  it('rejects when siteKey is missing', async () => {
    const pg = mockPool(() => Promise.resolve({ rows: [] }));
    await expect(
      ingestWidgetMessage(pg, { siteKey: '  ', body: 'hi' }),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it('throws 404 when the function returns no row (invalid key)', async () => {
    const pg = mockPool(() => Promise.resolve({ rows: [] }));
    await expect(
      ingestWidgetMessage(pg, { siteKey: 'sitekey-12345678', body: 'hi' }),
    ).rejects.toMatchObject({ statusCode: 404 });
  });
});

describe('getWidgetConfig', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('maps channel branding config', async () => {
    const pg = mockPool(() =>
      Promise.resolve({
        rows: [
          {
            channel_id: 'ch-1',
            channel_name: 'Acme Support',
            greeting: 'Hi!',
            primary_color: '#7c5cfc',
            is_active: true,
          },
        ],
      }),
    );

    const config = await getWidgetConfig(pg, 'sitekey-12345678');
    expect(config).toMatchObject({
      enabled: true,
      name: 'Acme Support',
      greeting: 'Hi!',
      primaryColor: '#7c5cfc',
      launcherIcon: 'chat',
      ai: { enabled: false, knowledgeBase: true, customerRecords: true },
    });
  });

  it('returns null when no channel matches', async () => {
    const pg = mockPool(() => Promise.resolve({ rows: [] }));
    expect(await getWidgetConfig(pg, 'nope')).toBeNull();
  });
});

describe('getWidgetConfig widget AI + launcher icon config', () => {
  it('exposes opted-in AI flags and configured launcher icon', async () => {
    const pg = mockPool(() => Promise.resolve({
      rows: [{
        channel_id: 'ch-1', channel_name: 'Acme', greeting: 'Hi', primary_color: '#111', is_active: true,
        platform_metadata: {
          launcherIcon: 'sparkles',
          ai: { enabled: true, knowledgeBase: false, customerRecords: true },
          preChat: { enabled: true, fields: [{ key: 'email', label: 'Work email', required: true }], customFields: [{ key: 'order_no', label: 'Order number', type: 'text', required: true }] },
        },
      }],
    }));
    const config = await getWidgetConfig(pg, 'sitekey-12345678');
    expect(config?.launcherIcon).toBe('sparkles');
    expect(config?.ai).toEqual({ enabled: true, knowledgeBase: false, customerRecords: true });
    expect(config?.preChat.fields.some((f) => f.key === 'order_no' && f.required)).toBe(true);
  });
});


describe('getWidgetConversationState CSAT state', () => {
  it('exposes CSAT availability/message and hides the raw survey link message', async () => {
    const pg = mockPool((sql: string) => {
      if (sql.includes('FROM conversations c')) {
        return Promise.resolve({ rows: [{ id: 'conv-1', status: 'resolved', metadata: {}, workspace_id: 'ws-1' }] });
      }
      if (sql.includes('FROM messages')) {
        return Promise.resolve({ rows: [
          { id: 'm1', direction: 'outbound', body: 'Hello', created_at: '2026-12-17T00:00:00Z', metadata: {} },
          { id: 'm2', direction: 'outbound', body: 'Rate this conversation: link', created_at: '2026-12-17T00:01:00Z', metadata: { csat: { survey: true } } },
        ] });
      }
      if (sql.includes('workspace_settings')) {
        return Promise.resolve({ rows: [{ value: JSON.stringify({ enabled: true, message: 'Rate us' }) }] });
      }
      if (sql.includes('csat_responses')) return Promise.resolve({ rows: [] });
      return Promise.resolve({ rows: [] });
    });
    const state = await getWidgetConversationState(pg, { cid: 'conv-1', sk: 'sitekey-12345678', purpose: 'widget-visitor' } as never);
    expect(state?.csatAvailable).toBe(true);
    expect(state?.csatSubmitted).toBe(false);
    expect(state?.csatMessage).toBe('Rate us');
    expect(state?.messages.map((m) => m.id)).toEqual(['m1']);
  });
});
