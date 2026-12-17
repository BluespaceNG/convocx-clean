import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { Theme } from '@astryxdesign/core';
import { convocx } from '../../theme/convocx';
import { setCsvDownloadFallback } from '../../inbox/api';
import { ContactsPage } from './ContactsPage';
import { ReportsPage } from './ReportsPage';

function Harness({ children }: { children: React.ReactNode }) {
  return <Theme theme={convocx} mode="light">{children}</Theme>;
}

describe('CSV export buttons', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  let downloads: Array<{ filename: string; text: string }>;

  beforeEach(() => {
    downloads = [];
    localStorage.setItem('convox_token', 'test-token');
    setCsvDownloadFallback((text, filename) => downloads.push({ filename, text }));
    fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
      if (url.startsWith('/api/contacts/export')) {
        return new Response('name,email\r\nAda,ada@example.com\r\n', {
          status: 200,
          headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="contacts.csv"' },
        });
      }
      if (url.startsWith('/api/contacts/duplicates')) return json({ duplicates: [] });
      if (url.startsWith('/api/contacts')) return json({ contacts: [] });
      if (url.startsWith('/api/companies')) return json({ companies: [] });
      if (url.startsWith('/api/reports/summary')) {
        return json({
          total: 2, statusCounts: { open: 1, resolved: 1 }, channelCounts: { email: 2 },
          unassigned: 0, unread: 0, starred: 0, open: 1, resolved: 1, resolutionRate: 50,
          days: [{ label: 'Mon 16', iso: '2026-12-16', count: 1 }],
        });
      }
      if (url.startsWith('/api/conversations/export')) {
        return new Response('id,subject\r\nconv-1,Hello\r\n', {
          status: 200,
          headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="conversations.csv"' },
        });
      }
      if (url.startsWith('/api/csat')) return json({ total: 0, average: null, buckets: [0, 0, 0, 0, 0] });
      return json({ error: 'Not found' }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    setCsvDownloadFallback(null);
    localStorage.removeItem('convox_token');
    vi.unstubAllGlobals();
  });

  it('downloads contacts CSV from Contacts & CRM', async () => {
    render(<Harness><ContactsPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('contacts-export')).toBeTruthy(), { timeout: 3000 });
    fireEvent.click(screen.getByTestId('contacts-export'));
    await waitFor(() => expect(downloads.length).toBe(1), { timeout: 3000 });
    expect(downloads[0].filename).toBe('contacts.csv');
    expect(downloads[0].text).toContain('ada@example.com');
    const call = fetchMock.mock.calls.find(([u]) => String(u).startsWith('/api/contacts/export'));
    expect(call).toBeTruthy();
    expect((call![1] as RequestInit).headers).toMatchObject({ Authorization: 'Bearer test-token' });
  });

  it('downloads conversations CSV from Reports', async () => {
    localStorage.setItem('convox_token', 'test-token');
    render(<Harness><ReportsPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('reports-export-conversations')).toBeTruthy(), { timeout: 3000 });
    fireEvent.click(screen.getByTestId('reports-export-conversations'));
    await waitFor(() => expect(downloads.length).toBe(1), { timeout: 3000 });
    expect(downloads[0].filename).toBe('conversations.csv');
    expect(downloads[0].text).toContain('conv-1,Hello');
    const call = fetchMock.mock.calls.find(([u]) => String(u).startsWith('/api/conversations/export'));
    expect(String(call![0])).toContain('archived=false');
    localStorage.removeItem('convox_token');
  });
});
