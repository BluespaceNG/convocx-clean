import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ingestWidgetMessage, getWidgetConfig } from './widget';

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
    });
  });

  it('returns null when no channel matches', async () => {
    const pg = mockPool(() => Promise.resolve({ rows: [] }));
    expect(await getWidgetConfig(pg, 'nope')).toBeNull();
  });
});