import { describe, it, expect } from 'vitest';
import { deriveAuditAction } from './auditLog';

describe('audit action derivation', () => {
  it('maps common mutating routes to stable action names', () => {
    expect(deriveAuditAction('POST', '/api/contacts')).toMatchObject({ action: 'contacts.create', entityType: 'contacts', entityId: null });
    expect(deriveAuditAction('PATCH', '/api/contacts/123e4567-e89b-12d3-a456-426614174000')).toMatchObject({
      action: 'contacts.update', entityId: '123e4567-e89b-12d3-a456-426614174000', cleanPath: '/api/contacts/:id',
    });
    expect(deriveAuditAction('DELETE', '/api/companies/123e4567-e89b-12d3-a456-426614174000/contacts')).toMatchObject({
      action: 'companies.remove_contacts',
    });
    expect(deriveAuditAction('PATCH', '/api/settings/workspace')).toMatchObject({ action: 'settings.update' });
    expect(deriveAuditAction('POST', '/api/conversations/abc/messages')).toMatchObject({ action: 'conversations.message_sent' });
  });
});
