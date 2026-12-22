import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { Theme } from '@astryxdesign/core';
import { convocx } from '../theme/convocx';
import { ConversationThread } from './ConversationThread';
import type { Conversation, Message } from './types';

function Harness({ children }: { children: React.ReactNode }) {
  return <Theme theme={convocx} mode="light">{children}</Theme>;
}

const now = new Date();
const yesterday = new Date(now.getTime() - 24 * 60 * 60 * 1000);

const conversation = {
  id: 'conv-fold', channel_id: null, channel_name: 'Web chat', channel_platform: 'website',
  external_id: 'w1', subject: null, status: 'open', priority: 'normal', assigned_to: null,
  participant_data: { name: 'Jane Visitor', email: 'jane@example.com' },
  last_message_at: now.toISOString(), last_message_preview: 'Today message',
  account_id: 'acc-1', is_archived: false, is_starred: false, unread_count: 0,
  created_at: yesterday.toISOString(), updated_at: now.toISOString(),
} as unknown as Conversation;

const messages = [
  {
    id: 'm-old', conversation_id: 'conv-fold', external_id: null, direction: 'inbound',
    body: 'Yesterday message', html_body: null, metadata: {}, sender_data: { name: 'Jane Visitor' },
    is_private: false, delivered_at: null, created_at: yesterday.toISOString(),
  },
  {
    id: 'm-new', conversation_id: 'conv-fold', external_id: null, direction: 'inbound',
    body: 'Today message', html_body: null, metadata: {}, sender_data: { name: 'Jane Visitor' },
    is_private: false, delivered_at: null, created_at: now.toISOString(),
  },
] as unknown as Message[];

function renderThread() {
  return render(
    <Harness>
      <ConversationThread
        conversation={conversation}
        messages={messages}
        loading={false}
        sending={false}
        onSend={() => {}}
        canSend
        privateNote={false}
        onPrivateNoteChange={() => {}}
      />
    </Harness>,
  );
}

describe('ConversationThread folding', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ data: [], total: 0 }), {
      status: 200, headers: { 'Content-Type': 'application/json' },
    })));
  });
  afterEach(() => vi.unstubAllGlobals());

  it('groups messages by day and folds/unfolds day groups', async () => {
    renderThread();
    await waitFor(() => expect(screen.getByText('Today message')).toBeTruthy(), { timeout: 3000 });
    expect(screen.getByText('Yesterday message')).toBeTruthy();
    expect(screen.getByTestId('thread-fold-bar')).toBeTruthy();
    expect(screen.getByTestId('thread-collapse-all')).toBeTruthy();

    const todayToggle = screen.getByTestId('thread-day-toggle-Today');
    expect(todayToggle.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(todayToggle);
    expect(todayToggle.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByText('Today message')).toBeNull();
    expect(screen.getByText('Yesterday message')).toBeTruthy();
    expect(screen.getByTestId('thread-expand-all')).toBeTruthy();
  });

  it('collapses and expands all days from the fold bar', async () => {
    renderThread();
    await waitFor(() => expect(screen.getByTestId('thread-collapse-all')).toBeTruthy(), { timeout: 3000 });
    fireEvent.click(screen.getByTestId('thread-collapse-all'));
    expect(screen.queryByText('Today message')).toBeNull();
    expect(screen.queryByText('Yesterday message')).toBeNull();
    fireEvent.click(screen.getByTestId('thread-expand-all'));
    expect(screen.getByText('Today message')).toBeTruthy();
    expect(screen.getByText('Yesterday message')).toBeTruthy();
  });
});

describe('ConversationThread mobile header', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ data: [], total: 0 }), {
      status: 200, headers: { 'Content-Type': 'application/json' },
    })));
  });
  afterEach(() => vi.unstubAllGlobals());

  it('books a meeting from the conversation toolbar using the open-slot calendar', async () => {
    const slotDate = new Date(Date.now() + 2 * 86_400_000);
    slotDate.setUTCHours(10, 0, 0, 0);
    while (slotDate.getUTCDay() === 0 || slotDate.getUTCDay() === 6) slotDate.setUTCDate(slotDate.getUTCDate() + 1);
    const slotIso = slotDate.toISOString();
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
      if (url.startsWith('/api/outreach/booking-availability') && method === 'GET') {
        return json({ availability: {
          userId: 'agent-1', agentName: 'Ada Agent', workspaceName: 'Acme', timezone: 'UTC',
          slotMinutes: 30, openDays: [1, 2, 3, 4, 5], windowStart: '09:00', windowEnd: '17:00',
          days: [{ date: slotIso.slice(0, 10), label: 'Mon, Jan 4', slots: [{ start: slotIso, label: '10:00' }] }],
          meetings: [], blocks: [],
        } });
      }
      if (url === '/api/outreach/meetings' && method === 'POST') {
        const body = JSON.parse(String(init?.body ?? '{}'));
        expect(body.conversationId).toBe('conv-fold');
        expect(body.scheduledAt).toBe(slotIso);
        return json({ meeting: { id: 'meet-new', title: body.title, scheduled_at: body.scheduledAt, status: 'scheduled' } }, 201);
      }
      if (url.startsWith('/api/')) return json({ data: [], total: 0 });
      return json({ error: 'Not found' }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
    renderThread();
    await waitFor(() => expect(screen.getByTestId('thread-book-meeting')).toBeTruthy(), { timeout: 3000 });
    fireEvent.click(screen.getByTestId('thread-book-meeting'));
    expect(await screen.findByTestId('book-meeting-dialog')).toBeTruthy();
    expect(screen.queryByTestId('book-meeting-when')).toBeNull();
    fireEvent.click(await screen.findByTestId(`book-meeting-slot-${slotIso}`));
    fireEvent.change(screen.getByTestId('book-meeting-title'), { target: { value: 'Follow-up with Jane' } });
    fireEvent.click(screen.getByTestId('book-meeting-submit'));
    await waitFor(() => expect(screen.getByTestId('book-meeting-success').textContent).toContain('Meeting booked'), { timeout: 3000 });
    expect(fetchMock.mock.calls.some(([u, i]) => String(u) === '/api/outreach/meetings' && (i?.method ?? 'GET') === 'POST')).toBe(true);
  });

  it('renders email bodies inside a newline-preserving body wrapper', async () => {
    const multiline = [{ ...(messages[1] as unknown as Record<string, unknown>), id: 'm-multi', body: 'Hi Jordan,\n\nThat is cool.\nSend me your calendar.' }] as unknown as Message[];
    render(
      <Harness>
        <ConversationThread
          conversation={conversation}
          messages={multiline}
          loading={false}
          sending={false}
          onSend={() => {}}
          canSend
          privateNote={false}
          onPrivateNoteChange={() => {}}
        />
      </Harness>,
    );
    await waitFor(() => expect(document.querySelector('.ccx-msg__body')).toBeTruthy(), { timeout: 3000 });
    expect(document.querySelector('.ccx-msg__body')?.textContent).toBe('Hi Jordan,\n\nThat is cool.\nSend me your calendar.');
  });

  it('renders a compact icon back button with accessible name and the Profile toggle', () => {
    const onBack = vi.fn();
    const onToggleDetails = vi.fn();
    render(
      <Harness>
        <ConversationThread
          conversation={conversation}
          messages={messages}
          loading={false}
          sending={false}
          onSend={() => {}}
          onBack={onBack}
          onToggleDetails={onToggleDetails}
          canSend
          privateNote={false}
          onPrivateNoteChange={() => {}}
        />
      </Harness>,
    );
    const back = screen.getByRole('button', { name: 'Back to inbox' });
    expect(back.className).toContain('ccx-thread__back-btn');
    fireEvent.click(back);
    expect(onBack).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId('thread-profile-toggle'));
    expect(onToggleDetails).toHaveBeenCalledTimes(1);
  });
});

describe('ConversationThread Cloudflare RealtimeKit call requests', () => {
  function websiteConvoWithRequest() {
    const convo = { ...conversation, id: 'conv-rtk', channel_platform: 'website', channel_name: 'Website widget' } as unknown as Conversation;
    const requestMsg = {
      id: 'm-req', conversation_id: 'conv-rtk', external_id: 'callrequest:cr-1', direction: 'inbound',
      body: '📞 Customer requested a voice/video call',
      metadata: { callRequest: { callRequestId: 'cr-1', status: 'ringing', meetingId: 'meet-1' } },
      sender_data: { name: 'Jane Visitor' }, is_private: false, delivered_at: null, created_at: now.toISOString(),
    } as unknown as Message;
    return { convo, requestMsg };
  }

  it('shows an incoming call request and answers with RealtimeKit join', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).includes('/api/conversations/conv-rtk/video')) {
        return new Response(JSON.stringify({ meetingId: 'meet-1', authToken: 'rtk-token-1' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response(JSON.stringify({ data: [], total: 0 }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    });
    vi.stubGlobal('fetch', fetchMock);
    const { convo, requestMsg } = websiteConvoWithRequest();
    render(
      <Harness>
        <ConversationThread conversation={convo} messages={[requestMsg]} loading={false} sending={false} onSend={() => {}} canSend privateNote={false} onPrivateNoteChange={() => {}} />
      </Harness>,
    );
    expect(await screen.findByTestId('thread-incoming-rtk-call')).toBeTruthy();
    expect(screen.getByTestId('thread-incoming-rtk-call').textContent).toContain('Incoming RealtimeKit call request');
    fireEvent.click(screen.getByTestId('thread-rtk-answer'));
    await waitFor(() => expect(screen.getByTestId('thread-video-dialog')).toBeTruthy(), { timeout: 3000 });
    expect(screen.getByTestId('thread-video-dialog').querySelector('iframe')?.getAttribute('srcDoc')).toContain('rtk-token-1');
    expect(screen.queryByTestId('thread-incoming-rtk-call')).toBeNull();
  });

  it('declines an incoming call request through the API', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
      if (String(input).includes('/api/conversations/conv-rtk/call-request')) {
        return new Response(JSON.stringify({ ok: true, action: 'decline', updated: 1 }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response(JSON.stringify({ data: [], total: 0 }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    });
    vi.stubGlobal('fetch', fetchMock);
    const { convo, requestMsg } = websiteConvoWithRequest();
    render(
      <Harness>
        <ConversationThread conversation={convo} messages={[requestMsg]} loading={false} sending={false} onSend={() => {}} canSend privateNote={false} onPrivateNoteChange={() => {}} />
      </Harness>,
    );
    fireEvent.click(await screen.findByTestId('thread-rtk-decline'));
    await waitFor(() => {
      const call = fetchMock.mock.calls.find(([u]) => String(u).includes('/api/conversations/conv-rtk/call-request'));
      expect(call).toBeTruthy();
      expect(JSON.parse(String((call![1] as RequestInit | undefined)?.body))).toEqual({ action: 'decline' });
    });
    await waitFor(() => expect(screen.queryByTestId('thread-incoming-rtk-call')).toBeNull());
  });
});

describe('ConversationThread WhatsApp calling UI', () => {
  it('answers an incoming call, shows the live call dock with mute and ends it', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/calls/action')) return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      if (url.includes('/templates')) return new Response(JSON.stringify({ templates: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      if (url.includes('/integration-events')) return new Response(JSON.stringify({ events: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      return new Response(JSON.stringify({ data: [], total: 0 }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    });
    vi.stubGlobal('fetch', fetchMock);
    const waConvo = {
      ...conversation,
      id: 'conv-wa', channel_id: 'ch-wa', channel_platform: 'whatsapp', channel_name: 'Support WhatsApp',
      participant_data: { name: 'Ada Lovelace', phone: '+2348005559999' },
    } as unknown as Conversation;
    const callMsg = {
      id: 'm-call', conversation_id: 'conv-wa', external_id: 'call:wa-1', direction: 'inbound',
      body: '📞 Incoming voice call',
      metadata: { call: { callId: 'wa-1', status: 'ringing', direction: 'inbound', from: '+2348005559999' } },
      sender_data: { name: 'Ada Lovelace' }, is_private: false, delivered_at: null, created_at: now.toISOString(),
    } as unknown as Message;
    render(
      <Harness>
        <ConversationThread
          conversation={waConvo}
          messages={[callMsg]}
          loading={false}
          sending={false}
          onSend={() => {}}
          canSend
          privateNote={false}
          onPrivateNoteChange={() => {}}
        />
      </Harness>,
    );
    expect(await screen.findByTestId('composer-call-banner')).toBeTruthy();
    expect(screen.getByTestId('composer-call-banner').textContent).toContain('Incoming WhatsApp voice call');
    fireEvent.click(screen.getByTestId('composer-call-answer'));
    await waitFor(() => {
      const call = fetchMock.mock.calls.find(([u]) => String(u).includes('/api/channels/oauth/whatsapp/ch-wa/calls/action'));
      expect(call).toBeTruthy();
      expect(JSON.parse(String((call![1] as RequestInit | undefined)?.body))).toEqual({ callId: 'wa-1', action: 'answer' });
    });
    await waitFor(() => expect(screen.getByTestId('thread-call-dock')).toBeTruthy());
    expect(screen.getByTestId('thread-call-dock').textContent).toContain('Ongoing');
    expect(screen.getByTestId('thread-call-timer').textContent).toMatch(/\d\d:\d\d/);
    fireEvent.click(screen.getByTestId('thread-call-mute'));
    await waitFor(() => {
      const call = fetchMock.mock.calls.find(([u, i]) => String(u).includes('/calls/action') && JSON.parse(String(i?.body ?? '{}')).action === 'mute');
      expect(call).toBeTruthy();
    });
    expect(screen.getByTestId('thread-call-dock').textContent).toContain('muted');
    fireEvent.click(screen.getByTestId('thread-call-end'));
    await waitFor(() => {
      const call = fetchMock.mock.calls.find(([u, i]) => String(u).includes('/calls/action') && JSON.parse(String(i?.body ?? '{}')).action === 'terminate');
      expect(call).toBeTruthy();
    });
    await waitFor(() => expect(screen.queryByTestId('thread-call-dock')).toBeNull());
  });
});


describe('ConversationThread quoting', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ data: [], total: 0 }), {
      status: 200, headers: { 'Content-Type': 'application/json' },
    })));
  });
  afterEach(() => vi.unstubAllGlobals());

  it('quotes a selected message in the composer and sends replyTo metadata', async () => {
    const onSend = vi.fn();
    render(
      <Harness>
        <ConversationThread
          conversation={conversation}
          messages={messages}
          loading={false}
          sending={false}
          onSend={onSend}
          canSend
          privateNote={false}
          onPrivateNoteChange={() => {}}
        />
      </Harness>,
    );
    await waitFor(() => expect(screen.getByTestId('msg-quote-btn-m-new')).toBeTruthy(), { timeout: 3000 });
    fireEvent.click(screen.getByTestId('msg-quote-btn-m-new'));
    expect(screen.getByTestId('composer-quote-preview').textContent).toContain('Today message');
    expect(screen.getByTestId('composer-quote-preview').textContent).toContain('Jane Visitor');
    fireEvent.change(screen.getByTestId('composer-input'), { target: { value: 'Quoted answer' } });
    fireEvent.click(screen.getByTestId('composer-send'));
    expect(onSend).toHaveBeenCalledWith('Quoted answer', expect.objectContaining({
      replyTo: expect.objectContaining({ messageId: 'm-new', snippet: 'Today message', author: 'Jane Visitor', direction: 'inbound' }),
    }));
    expect(screen.queryByTestId('composer-quote-preview')).toBeNull();
  });
});
