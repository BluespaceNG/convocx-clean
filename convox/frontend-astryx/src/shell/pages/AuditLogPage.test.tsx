import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { Theme } from '@astryxdesign/core';
import { convocx } from '../../theme/convocx';
import { AuditLogPage } from './AuditLogPage';

function Harness({ children }: { children: React.ReactNode }) {
  return <Theme theme={convocx} mode="light">{children}</Theme>;
}

describe('AuditLogPage', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  const logs = [
    {
      id: 'log-1', actor_email: 'admin@example.com', actor_role: 'workspace_admin',
      action: 'contacts.create', entity_type: 'contacts', entity_id: 'ct-1',
      summary: 'POST /api/contacts', ip_address: '127.0.0.1',
      created_at: '2026-12-17T10:00:00Z',
      metadata: { method: 'POST', statusCode: 201, path: '/api/contacts' },
    },
  ];

  beforeEach(() => {
    fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith('/api/audit-logs')) {
        return new Response(JSON.stringify({ logs, total: 1, actions: ['contacts.create'], limit: 100, offset: 0 }), {
          status: 200, headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('lists audit events and expands request metadata', async () => {
    render(<Harness><AuditLogPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('audit-row-log-1')).toBeTruthy(), { timeout: 3000 });
    expect(screen.getAllByText('contacts.create').length).toBeGreaterThan(0);
    expect(screen.getByText('admin@example.com')).toBeTruthy();
    expect(screen.getByTestId('audit-total').textContent).toContain('1');
    fireEvent.click(screen.getByTestId('audit-details-log-1'));
    const meta = await screen.findByTestId('audit-metadata-log-1');
    expect(meta.textContent).toContain('statusCode');
    expect(meta.textContent).toContain('201');
  });

  it('applies search and action filters via the API query', async () => {
    render(<Harness><AuditLogPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('audit-row-log-1')).toBeTruthy(), { timeout: 3000 });
    fireEvent.change(screen.getByTestId('audit-search'), { target: { value: 'admin' } });
    fireEvent.change(screen.getByTestId('audit-action-filter'), { target: { value: 'contacts.create' } });
    fireEvent.click(screen.getByTestId('audit-apply'));
    await waitFor(() => {
      expect(fetchMock.mock.calls.some(([u]) => String(u).includes('search=admin') && String(u).includes('action=contacts.create'))).toBe(true);
    }, { timeout: 3000 });
  });
});
