import { describe, it, expect, vi } from 'vitest';
import { formatSenderAddress, resolveConversationSenderName, resolveUserDisplayName } from './senderIdentity';

describe('sender identity', () => {
  it('formats shared-mailbox sender with agent display name safely', () => {
    expect(formatSenderAddress('Ada Okafor', 'team@allpost.co')).toBe('"Ada Okafor" <team@allpost.co>');
    expect(formatSenderAddress('  Ada\r\n"Bad" <x> ', 'team@allpost.co')).toBe('"Ada Bad x" <team@allpost.co>');
    expect(formatSenderAddress('', 'team@allpost.co')).toBe('team@allpost.co');
    expect(formatSenderAddress('Ada', '')).toBe('');
  });

  it('resolves conversation assignee first, then lead/contact owner', async () => {
    const pg = { query: vi.fn().mockResolvedValueOnce({ rows: [{ sender_name: 'Tola Ade' }] }) };
    expect(await resolveConversationSenderName(pg as never, { accountId: 'acct-1', conversationId: '11111111-1111-4111-8111-111111111111' })).toBe('Tola Ade');
    expect(pg.query.mock.calls[0][0]).toContain('c.assigned_to');
    const failed = { query: vi.fn().mockRejectedValueOnce(new Error('db')) };
    expect(await resolveConversationSenderName(failed as never, { accountId: 'acct-1', conversationId: 'bad-id' })).toBeNull();
  });

  it('resolves a user display name with fallbacks', async () => {
    const pg = { query: vi.fn().mockResolvedValueOnce({ rows: [{ display_name: '', email: 'agent@example.com' }] }) };
    expect(await resolveUserDisplayName(pg as never, 'acct-1', '11111111-1111-4111-8111-111111111111')).toBe('agent@example.com');
    expect(await resolveUserDisplayName({ query: vi.fn() } as never, 'acct-1', 'not-a-uuid')).toBeNull();
  });
});
