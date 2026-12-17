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
