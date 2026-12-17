import { describe, it, expect, beforeEach, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { Theme } from '@astryxdesign/core';
import { convocx } from '../theme/convocx';
import { ContactPanel } from './ContactPanel';

const mockContactForConversation = vi.fn();
const mockListMacros = vi.fn();
const mockListLabels = vi.fn();

vi.mock('./api', () => ({
  api: {
    contactForConversation: (...args: unknown[]) => mockContactForConversation(...args),
    listMacros: (...args: unknown[]) => mockListMacros(...args),
    listLabels: (...args: unknown[]) => mockListLabels(...args),
    updateContact: vi.fn(),
    listContacts: vi.fn().mockResolvedValue({ contacts: [] }),
  },
}));

function Harness({ children }: { children: React.ReactNode }) {
  return <Theme theme={convocx} mode="light">{children}</Theme>;
}

function conversationPayload(overrides: {
  social?: Record<string, string>;
  identities?: Array<Record<string, unknown>>;
  conversations?: Array<Record<string, unknown>>;
}) {
  return {
    contact: {
      id: 'ct-1',
      name: 'Ada Lovelace',
      email: 'ada@example.com',
      phone: null,
      avatar_url: null,
      channels: ['instagram'],
      identities: 1,
      conversations: 1,
      additional_attributes: { social: overrides.social ?? {}, location: 'Lagos, Lagos, Nigeria', geo: { countryCode: 'NG' } },
    },
    identities: overrides.identities ?? [],
    conversations: overrides.conversations ?? [],
    notes: [],
  };
}

describe('ContactPanel social profile links', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockListMacros.mockResolvedValue({ macros: [] });
    mockListLabels.mockResolvedValue({ labels: [] });
  });

  it('links the Instagram icon from the identity handle and never renders an unlinked website icon', async () => {
    mockContactForConversation.mockResolvedValue(conversationPayload({
      identities: [
        { channel_id: 'ch-ig', source_id: '25109162622060465', provider: 'instagram', channel_name: 'Instagram', channel_platform: 'instagram', handle: 'ada.lovelace' },
        { channel_id: 'ch-web', source_id: 'widget:abc123', provider: 'website', channel_name: 'Website', channel_platform: 'website', handle: null },
      ],
    }));
    render(<Harness><ContactPanel conversationId="conv-1" onGoConversation={() => {}} /></Harness>);
    const instagram = await screen.findByTestId('contact-social-instagram');
    expect(instagram.tagName).toBe('A');
    expect(instagram.getAttribute('href')).toBe('https://www.instagram.com/ada.lovelace');
    expect(screen.queryByTestId('contact-social-website')).toBeNull();
  });

  it('links the website icon to the customer website when stored on the contact', async () => {
    mockContactForConversation.mockResolvedValue(conversationPayload({
      social: {
        instagram: 'https://www.instagram.com/ada',
        website: 'https://ada.example.com',
      },
      identities: [
        { channel_id: 'ch-web', source_id: 'widget:abc123', provider: 'website', channel_name: 'Website', channel_platform: 'website', handle: null },
      ],
    }));
    render(<Harness><ContactPanel conversationId="conv-1" onGoConversation={() => {}} /></Harness>);
    const website = await screen.findByTestId('contact-social-website');
    expect(website.tagName).toBe('A');
    expect(website.getAttribute('href')).toBe('https://ada.example.com');
    expect(website.getAttribute('target')).toBe('_blank');
    const instagram = await screen.findByTestId('contact-social-instagram');
    expect(instagram.getAttribute('href')).toBe('https://www.instagram.com/ada');
    // Geo labels with repeated city/region segments are deduped.
    expect(screen.getByText(/Lagos, Nigeria/)).toBeTruthy();
    expect(screen.queryByText(/Lagos, Lagos/)).toBeNull();
  });

  it('opens conversation history by default, marks the current conversation and navigates to another', async () => {
    const onGoConversation = vi.fn();
    mockContactForConversation.mockResolvedValue(conversationPayload({
      conversations: [
        { id: 'conv-1', subject: 'Return request — order #A-1048', channel_name: 'Support WhatsApp', channel_platform: 'whatsapp', last_message_at: '2026-12-17T10:00:00Z', status: 'open' },
        { id: 'conv-2', subject: 'Bulk delivery quote', channel_name: 'Web chat', channel_platform: 'website', last_message_at: '2026-12-16T10:00:00Z', status: 'pending' },
      ],
    }));
    render(<Harness><ContactPanel conversationId="conv-1" onGoConversation={onGoConversation} /></Harness>);
    const current = await screen.findByTestId('contact-convo-conv-1');
    expect(current.getAttribute('aria-current')).toBe('true');
    expect(current.textContent).toContain('Current');
    expect(current.textContent).toContain('Return request');
    expect(screen.getByTestId('contact-history-toggle').getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByTestId('contact-convo-conv-2').textContent).toContain('Bulk delivery quote');
    fireEvent.click(screen.getByTestId('contact-convo-conv-2'));
    expect(onGoConversation).toHaveBeenCalledWith('conv-2');
  });
});
