import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { Theme } from '@astryxdesign/core';
import { convocx } from '../../theme/convocx';
import { ContactsPage } from './ContactsPage';

function Harness({ children }: { children: React.ReactNode }) {
  return <Theme theme={convocx} mode="light">{children}</Theme>;
}

describe('ContactsPage contact preview layout', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
      if (url.startsWith('/api/contacts/duplicates')) return json({ duplicates: [] });
      if (url.startsWith('/api/contacts/ct-preview/integration-events')) return json({ events: [] });
      if (url.startsWith('/api/contacts/ct-preview')) {
        return json({
          contact: {
            id: 'ct-preview', name: 'Ada Lovelace', email: 'ada@example.com', phone: '+234 801 234 5678',
            company_id: 'co-1', company_role: 'staff',
            created_at: '2026-12-01T00:00:00Z', avatar_url: null,
            additional_attributes: {
              title: 'Head of Engineering', company: 'Analytical Engines', location: 'Lagos, Lagos, Nigeria',
              social: { website: 'ada.example.com', instagram: '@ada' },
            },
          },
          identities: [
            { channel_id: 'ch-1', source_id: 'ada@example.com', provider: 'email', channel_name: 'Support Email', channel_platform: 'email', handle: null },
          ],
          conversations: [
            { id: 'conv-1', subject: 'Order #1042', channel_name: 'Support Email', channel_platform: 'email', last_message_at: '2026-12-16T10:00:00Z', status: 'open' },
          ],
          notes: [
            { id: 'note-1', body: 'Prefers email follow-ups.', created_at: '2026-12-15T09:00:00Z' },
          ],
        });
      }
      if (url.startsWith('/api/contacts')) {
        return json({ contacts: [{ id: 'ct-preview', name: 'Ada Lovelace', email: 'ada@example.com', phone: null, channels: ['email'], identities: 1, conversations: 1 }] });
      }
      if (url.startsWith('/api/companies')) return json({ companies: [] });
      return json({ error: 'Not found' }, 404);
    }));
  });
  afterEach(() => vi.unstubAllGlobals());

  it('renders a structured hero, detail facts, channels, conversations and notes cards', async () => {
    render(<Harness><ContactsPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('contacts-row-ct-preview')).toBeTruthy(), { timeout: 3000 });
    fireEvent.click(screen.getByTestId('contacts-row-ct-preview'));
    await waitFor(() => expect(screen.getByTestId('contact-preview')).toBeTruthy(), { timeout: 3000 });

    expect(screen.getByTestId('contact-preview-hero').textContent).toContain('Ada Lovelace');
    expect(screen.getByTestId('contact-preview-hero').textContent).toContain('Head of Engineering · Analytical Engines');
    expect(screen.getByTestId('contact-details-card').textContent).toContain('Email');
    expect(screen.getByTestId('contact-details-card').textContent).toContain('Lagos, Nigeria');
    expect(screen.getByRole('link', { name: 'ada@example.com' }).getAttribute('href')).toBe('mailto:ada@example.com');
    expect(screen.getByRole('link', { name: '+234 801 234 5678' }).getAttribute('href')).toBe('tel:+234 801 234 5678');
    expect(screen.getByTestId('contact-social-website').getAttribute('href')).toBe('https://ada.example.com');
    expect(screen.getByTestId('contact-social-instagram').getAttribute('href')).toBe('https://instagram.com/ada');

    expect(screen.getByTestId('contact-channels-card').textContent).toContain('Email');
    expect(screen.getByTestId('contact-channels-card').textContent).toContain('Support Email');
    expect(screen.getByTestId('contact-conversations-card').textContent).toContain('Order #1042');
    expect(screen.getByTestId('contact-conversations-card').textContent).toContain('open');
    expect(screen.getByTestId('contact-notes-card').textContent).toContain('Prefers email follow-ups.');
    expect(screen.getByTestId('contacts-app-records').textContent).toContain('No connected-app records');
    expect(screen.getByTestId('contacts-edit')).toBeTruthy();
    expect(screen.getByTestId('contacts-merge')).toBeTruthy();
    expect(screen.getByTestId('contacts-delete')).toBeTruthy();
  });
});
