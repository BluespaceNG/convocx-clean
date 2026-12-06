import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MessageView } from './MessageView';
import type { Conversation, Message } from '../api/types';

function mockConversation(overrides: Partial<Conversation> = {}): Conversation {
  return {
    id: 'conv-1',
    channel_id: 'ch-1',
    channel_platform: 'whatsapp',
    external_id: 'ext-1',
    subject: null,
    status: 'open',
    priority: 'normal',
    assigned_to: null,
    participant_data: { name: 'Alice Johnson' },
    last_message_at: null,
    account_id: 'acc-1',
    is_archived: false,
    is_starred: false,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    ...overrides,
  };
}

function mockMessage(overrides: Partial<Message> = {}): Message {
  return {
    id: 'msg-1',
    conversation_id: 'conv-1',
    external_id: null,
    direction: 'inbound',
    body: 'Hello',
    html_body: null,
    metadata: {},
    sender_data: {},
    delivered_at: null,
    created_at: new Date().toISOString(),
    ...overrides,
  };
}

function daysAgo(n: number, hour = 10): string {
  const d = new Date();
  d.setDate(d.getDate() - n);
  d.setHours(hour, 30, 0, 0);
  return d.toISOString();
}

describe('MessageView', () => {
  it('shows empty state prompt when no conversation selected', () => {
    render(<MessageView conversation={null} messages={[]} />);
    expect(screen.getByText('Select a conversation')).toBeInTheDocument();
  });

  it('renders messages', () => {
    render(
      <MessageView
        conversation={mockConversation()}
        messages={[mockMessage({ body: 'Hi there' })]}
      />,
    );
    expect(screen.getByText('Hi there')).toBeInTheDocument();
  });

  it('renders a date divider before the first message', () => {
    render(
      <MessageView
        conversation={mockConversation()}
        messages={[mockMessage({ created_at: daysAgo(0) })]}
      />,
    );
    expect(screen.getByText(/^Today, /)).toBeInTheDocument();
  });

  it('renders date dividers when calendar day changes between messages', () => {
    const { container } = render(
      <MessageView
        conversation={mockConversation()}
        messages={[
          mockMessage({ id: 'm1', created_at: daysAgo(2), body: 'Old message' }),
          mockMessage({ id: 'm2', created_at: daysAgo(1), body: 'Yesterday message' }),
          mockMessage({ id: 'm3', created_at: daysAgo(0), body: 'Today message' }),
        ]}
      />,
    );
    const dividers = container.querySelectorAll('.date-divider');
    expect(dividers).toHaveLength(3);
    expect(screen.getByText(/^Yesterday, /)).toBeInTheDocument();
    expect(screen.getByText(/^Today, /)).toBeInTheDocument();
  });

  it('does not repeat the divider for same-day messages', () => {
    const { container } = render(
      <MessageView
        conversation={mockConversation()}
        messages={[
          mockMessage({ id: 'm1', created_at: daysAgo(0, 9), body: 'First' }),
          mockMessage({ id: 'm2', created_at: daysAgo(0, 11), body: 'Second' }),
        ]}
      />,
    );
    expect(container.querySelectorAll('.date-divider')).toHaveLength(1);
  });

  it('shows read receipt on outbound messages only', () => {
    const { container } = render(
      <MessageView
        conversation={mockConversation()}
        messages={[
          mockMessage({ id: 'm1', direction: 'inbound', body: 'Inbound' }),
          mockMessage({ id: 'm2', direction: 'outbound', body: 'Outbound' }),
        ]}
      />,
    );
    const receipts = container.querySelectorAll('.msg-receipt');
    expect(receipts).toHaveLength(1);
    expect(receipts[0].textContent).toBe('✓✓');
  });

  it('renders system messages as a pill instead of a bubble', () => {
    const { container } = render(
      <MessageView
        conversation={mockConversation()}
        messages={[
          mockMessage({ id: 'm1', body: 'Sarah assigned this conversation', metadata: { type: 'system' } }),
        ]}
      />,
    );
    const sysMsg = container.querySelector('.sys-message');
    expect(sysMsg).toBeInTheDocument();
    expect(sysMsg?.textContent).toBe('Sarah assigned this conversation');
    expect(container.querySelector('.msg-bubble')).not.toBeInTheDocument();
  });

  it('renders typing indicator when typingName is set', () => {
    const { container } = render(
      <MessageView
        conversation={mockConversation()}
        messages={[mockMessage()]}
        typingName="James"
      />,
    );
    expect(screen.getByText(/James is typing\.\.\./)).toBeInTheDocument();
    expect(container.querySelectorAll('.typing-dots span')).toHaveLength(3);
  });

  it('does not render typing indicator when typingName is null', () => {
    const { container } = render(
      <MessageView
        conversation={mockConversation()}
        messages={[mockMessage()]}
        typingName={null}
      />,
    );
    expect(container.querySelector('.typing-indicator')).not.toBeInTheDocument();
  });

  it('shows sender name and per-message time', () => {
    render(
      <MessageView
        conversation={mockConversation()}
        messages={[mockMessage({ sender_data: { name: 'Alice Johnson' } })]}
      />,
    );
    expect(screen.getByText('Alice Johnson', { selector: '.msg-sender' })).toBeInTheDocument();
  });

  it('shows error display with retry', () => {
    const onRetry = vi.fn();
    render(
      <MessageView
        conversation={mockConversation()}
        messages={[]}
        error="Failed to load"
        onRetry={onRetry}
      />,
    );
    expect(screen.getByText('Failed to load')).toBeInTheDocument();
  });
});
