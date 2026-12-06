import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { ContactPanel } from './ContactPanel';
import type { Conversation } from '../api/types';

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
    participant_data: { name: 'James Miller', email: 'james@example.com' },
    last_message_at: null,
    account_id: 'acc-1',
    is_archived: false,
    is_starred: false,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    ...overrides,
  };
}

describe('ContactPanel', () => {
  it('renders nothing without a conversation', () => {
    const { container } = render(<ContactPanel conversation={null} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('renders contact details', () => {
    render(<ContactPanel conversation={mockConversation()} />);
    expect(screen.getByText('James Miller')).toBeInTheDocument();
    expect(screen.getByText('james@example.com')).toBeInTheDocument();
  });

  it('renders default CRM tags', () => {
    render(<ContactPanel conversation={mockConversation()} />);
    expect(screen.getByText('CRM Tags')).toBeInTheDocument();
    expect(screen.getByText('VIP')).toBeInTheDocument();
    expect(screen.getByText('Potential Upsell')).toBeInTheDocument();
    expect(screen.getByText('Marketing')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add tag' })).toBeInTheDocument();
  });

  it('renders provided CRM tags instead of defaults', () => {
    render(
      <ContactPanel
        conversation={mockConversation()}
        tags={[{ label: 'Enterprise', color: 'primary' }]}
      />,
    );
    expect(screen.getByText('Enterprise')).toBeInTheDocument();
    expect(screen.queryByText('VIP')).not.toBeInTheDocument();
  });

  it('renders default activity timeline events', () => {
    render(<ContactPanel conversation={mockConversation()} />);
    expect(screen.getByText('Recent Events')).toBeInTheDocument();
    expect(screen.getByText('Ticket #2401 Resolved')).toBeInTheDocument();
    expect(screen.getByText('Plan Upgraded to Pro')).toBeInTheDocument();
    expect(screen.getByText(/Feb 15 · Agent Mike/)).toBeInTheDocument();
  });

  it('renders provided timeline events instead of defaults', () => {
    render(
      <ContactPanel
        conversation={mockConversation()}
        events={[{ title: 'Note added', time: 'Mar 1', actor: 'Agent Jane' }]}
      />,
    );
    expect(screen.getByText('Note added')).toBeInTheDocument();
    expect(screen.getByText(/Mar 1 · Agent Jane/)).toBeInTheDocument();
    expect(screen.queryByText('Ticket #2401 Resolved')).not.toBeInTheDocument();
  });

  it('renders View Full Profile button and calls onViewProfile', () => {
    const onViewProfile = vi.fn();
    render(
      <ContactPanel conversation={mockConversation()} onViewProfile={onViewProfile} />,
    );
    const btn = screen.getByRole('button', { name: /View Full Profile/ });
    expect(btn).toBeInTheDocument();
    fireEvent.click(btn);
    expect(onViewProfile).toHaveBeenCalledTimes(1);
  });
});
