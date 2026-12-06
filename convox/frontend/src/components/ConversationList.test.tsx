import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { ConversationList } from './ConversationList';
import type { Conversation } from '../api/types';

function mockConversation(overrides: Partial<Conversation> = {}): Conversation {
  return {
    id: '1',
    channel_id: 'ch-1',
    channel_platform: 'whatsapp',
    external_id: 'ext-1',
    subject: 'Chat with Alice',
    status: 'open',
    priority: 'normal',
    assigned_to: null,
    participant_data: { name: 'Alice Johnson' },
    last_message_at: new Date(Date.now() - 5 * 60000).toISOString(),
    last_message_preview: 'Hi, I need help with my order',
    is_archived: false,
    is_starred: false,
    account_id: 'acc-1',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    ...overrides,
  };
}

describe('ConversationList', () => {
  it('renders search input', () => {
    render(
      <ConversationList
        conversations={[]}
        selectedId={null}
        onSelect={vi.fn()}
        onSearch={vi.fn()}
        filters={{}}
        onFiltersChange={vi.fn()}
        starredIds={new Set()}
        archivedIds={new Set()}
      />,
    );
    expect(screen.getByPlaceholderText('Search conversations...')).toBeInTheDocument();
  });

  it('renders conversation items', () => {
    const conversations = [mockConversation()];
    render(
      <ConversationList
        conversations={conversations}
        selectedId={null}
        onSelect={vi.fn()}
        onSearch={vi.fn()}
        filters={{}}
        onFiltersChange={vi.fn()}
        starredIds={new Set()}
        archivedIds={new Set()}
      />,
    );
    expect(screen.getByText('Alice Johnson')).toBeInTheDocument();
    expect(screen.getByText('Hi, I need help with my order')).toBeInTheDocument();
  });

  it('renders channel filter pills', () => {
    const conversations = [mockConversation()];
    render(
      <ConversationList
        conversations={conversations}
        selectedId={null}
        onSelect={vi.fn()}
        onSearch={vi.fn()}
        filters={{}}
        onFiltersChange={vi.fn()}
        starredIds={new Set()}
        archivedIds={new Set()}
      />,
    );
    expect(screen.getByRole('button', { name: 'Filter by WhatsApp' })).toBeInTheDocument();
  });

  it('renders status filter pills', () => {
    const conversations = [mockConversation()];
    render(
      <ConversationList
        conversations={conversations}
        selectedId={null}
        onSelect={vi.fn()}
        onSearch={vi.fn()}
        filters={{}}
        onFiltersChange={vi.fn()}
        starredIds={new Set()}
        archivedIds={new Set()}
      />,
    );
    expect(screen.getByText('Open')).toBeInTheDocument();
  });

  it('renders starred filter toggle', () => {
    render(
      <ConversationList
        conversations={[mockConversation()]}
        selectedId={null}
        onSelect={vi.fn()}
        onSearch={vi.fn()}
        filters={{}}
        onFiltersChange={vi.fn()}
        starredIds={new Set()}
        archivedIds={new Set()}
      />,
    );
    expect(screen.getByText('Starred')).toBeInTheDocument();
  });

  it('renders archived filter toggle', () => {
    render(
      <ConversationList
        conversations={[mockConversation()]}
        selectedId={null}
        onSelect={vi.fn()}
        onSearch={vi.fn()}
        filters={{}}
        onFiltersChange={vi.fn()}
        starredIds={new Set()}
        archivedIds={new Set()}
      />,
    );
    expect(screen.getByText('Archived')).toBeInTheDocument();
  });

  it('calls onFiltersChange when channel pill is clicked', () => {
    const onFiltersChange = vi.fn();
    render(
      <ConversationList
        conversations={[mockConversation()]}
        selectedId={null}
        onSelect={vi.fn()}
        onSearch={vi.fn()}
        filters={{}}
        onFiltersChange={onFiltersChange}
        starredIds={new Set()}
        archivedIds={new Set()}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Filter by WhatsApp' }));
    expect(onFiltersChange).toHaveBeenCalledWith({ channel: 'whatsapp' });
  });

  it('calls onFiltersChange when status pill is clicked', () => {
    const onFiltersChange = vi.fn();
    render(
      <ConversationList
        conversations={[mockConversation()]}
        selectedId={null}
        onSelect={vi.fn()}
        onSearch={vi.fn()}
        filters={{}}
        onFiltersChange={onFiltersChange}
        starredIds={new Set()}
        archivedIds={new Set()}
      />,
    );
    fireEvent.click(screen.getByText('Open'));
    expect(onFiltersChange).toHaveBeenCalledWith({ status: 'open' });
  });

  it('toggles off active channel filter', () => {
    const onFiltersChange = vi.fn();
    render(
      <ConversationList
        conversations={[mockConversation()]}
        selectedId={null}
        onSelect={vi.fn()}
        onSearch={vi.fn()}
        filters={{ channel: 'whatsapp' }}
        onFiltersChange={onFiltersChange}
        starredIds={new Set()}
        archivedIds={new Set()}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Filter by WhatsApp' }));
    expect(onFiltersChange).toHaveBeenCalledWith({ channel: null });
  });

  it('toggles off active status filter', () => {
    const onFiltersChange = vi.fn();
    render(
      <ConversationList
        conversations={[mockConversation()]}
        selectedId={null}
        onSelect={vi.fn()}
        onSearch={vi.fn()}
        filters={{ status: 'open' }}
        onFiltersChange={onFiltersChange}
        starredIds={new Set()}
        archivedIds={new Set()}
      />,
    );
    fireEvent.click(screen.getByText('Open'));
    expect(onFiltersChange).toHaveBeenCalledWith({ status: null });
  });

  it('toggles starred filter', () => {
    const onFiltersChange = vi.fn();
    render(
      <ConversationList
        conversations={[mockConversation()]}
        selectedId={null}
        onSelect={vi.fn()}
        onSearch={vi.fn()}
        filters={{}}
        onFiltersChange={onFiltersChange}
        starredIds={new Set()}
        archivedIds={new Set()}
      />,
    );
    fireEvent.click(screen.getByText('Starred'));
    expect(onFiltersChange).toHaveBeenCalledWith({ starred: true, archived: false });
  });

  it('toggles archived filter', () => {
    const onFiltersChange = vi.fn();
    render(
      <ConversationList
        conversations={[mockConversation()]}
        selectedId={null}
        onSelect={vi.fn()}
        onSearch={vi.fn()}
        filters={{}}
        onFiltersChange={onFiltersChange}
        starredIds={new Set()}
        archivedIds={new Set()}
      />,
    );
    fireEvent.click(screen.getByText('Archived'));
    expect(onFiltersChange).toHaveBeenCalledWith({ archived: true, starred: false });
  });

  it('shows Clear button with filter count when filters are active', () => {
    render(
      <ConversationList
        conversations={[mockConversation()]}
        selectedId={null}
        onSelect={vi.fn()}
        onSearch={vi.fn()}
        filters={{ channel: 'whatsapp', status: 'open' }}
        onFiltersChange={vi.fn()}
        starredIds={new Set()}
        archivedIds={new Set()}
      />,
    );
    expect(screen.getByText('Clear (2)')).toBeInTheDocument();
  });

  it('clears all filters when Clear is clicked', () => {
    const onFiltersChange = vi.fn();
    render(
      <ConversationList
        conversations={[mockConversation()]}
        selectedId={null}
        onSelect={vi.fn()}
        onSearch={vi.fn()}
        filters={{ channel: 'whatsapp' }}
        onFiltersChange={onFiltersChange}
        starredIds={new Set()}
        archivedIds={new Set()}
      />,
    );
    fireEvent.click(screen.getByText('Clear (1)'));
    expect(onFiltersChange).toHaveBeenCalledWith({});
  });

  it('does not show Clear button when no filters active', () => {
    render(
      <ConversationList
        conversations={[mockConversation()]}
        selectedId={null}
        onSelect={vi.fn()}
        onSearch={vi.fn()}
        filters={{}}
        onFiltersChange={vi.fn()}
        starredIds={new Set()}
        archivedIds={new Set()}
      />,
    );
    expect(screen.queryByText(/Clear/)).not.toBeInTheDocument();
  });

  it('filters conversations by channel client-side', () => {
    const conversations = [
      mockConversation({ id: '1', channel_platform: 'whatsapp', participant_data: { name: 'Alice Johnson' } }),
      mockConversation({ id: '2', channel_platform: 'email', participant_data: { name: 'Bob Smith' } }),
    ];
    render(
      <ConversationList
        conversations={conversations}
        selectedId={null}
        onSelect={vi.fn()}
        onSearch={vi.fn()}
        filters={{ channel: 'email' }}
        onFiltersChange={vi.fn()}
        starredIds={new Set()}
        archivedIds={new Set()}
      />,
    );
    expect(screen.queryByText('Alice Johnson')).not.toBeInTheDocument();
    expect(screen.getByText('Bob Smith')).toBeInTheDocument();
  });

  it('filters conversations by status client-side', () => {
    const conversations = [
      mockConversation({ id: '1', status: 'open' }),
      mockConversation({ id: '2', status: 'closed', participant_data: { name: 'Bob Smith' } }),
    ];
    render(
      <ConversationList
        conversations={conversations}
        selectedId={null}
        onSelect={vi.fn()}
        onSearch={vi.fn()}
        filters={{ status: 'closed' }}
        onFiltersChange={vi.fn()}
        starredIds={new Set()}
        archivedIds={new Set()}
      />,
    );
    expect(screen.queryByText('Alice Johnson')).not.toBeInTheDocument();
    expect(screen.getByText('Bob Smith')).toBeInTheDocument();
  });

  it('filters conversations by starred client-side', () => {
    const conversations = [
      mockConversation({ id: '1' }),
      mockConversation({ id: '2', participant_data: { name: 'Bob Smith' } }),
    ];
    render(
      <ConversationList
        conversations={conversations}
        selectedId={null}
        onSelect={vi.fn()}
        onSearch={vi.fn()}
        filters={{ starred: true }}
        onFiltersChange={vi.fn()}
        starredIds={new Set(['1'])}
        archivedIds={new Set()}
      />,
    );
    expect(screen.getByText('Alice Johnson')).toBeInTheDocument();
    expect(screen.queryByText('Bob Smith')).not.toBeInTheDocument();
  });

  it('filters conversations by archived client-side', () => {
    const conversations = [
      mockConversation({ id: '1' }),
      mockConversation({ id: '2', participant_data: { name: 'Bob Smith' } }),
    ];
    render(
      <ConversationList
        conversations={conversations}
        selectedId={null}
        onSelect={vi.fn()}
        onSearch={vi.fn()}
        filters={{ archived: true }}
        onFiltersChange={vi.fn()}
        starredIds={new Set()}
        archivedIds={new Set(['2'])}
      />,
    );
    expect(screen.queryByText('Alice Johnson')).not.toBeInTheDocument();
    expect(screen.getByText('Bob Smith')).toBeInTheDocument();
  });

  it('shows empty state when no conversations', () => {
    render(
      <ConversationList
        conversations={[]}
        selectedId={null}
        onSelect={vi.fn()}
        onSearch={vi.fn()}
        filters={{}}
        onFiltersChange={vi.fn()}
        starredIds={new Set()}
        archivedIds={new Set()}
      />,
    );
    expect(screen.getByText('No conversations yet')).toBeInTheDocument();
  });

  it('shows no-match message when filters exclude all conversations', () => {
    render(
      <ConversationList
        conversations={[mockConversation()]}
        selectedId={null}
        onSelect={vi.fn()}
        onSearch={vi.fn()}
        filters={{ channel: 'email' }}
        onFiltersChange={vi.fn()}
        starredIds={new Set()}
        archivedIds={new Set()}
      />,
    );
    expect(screen.getByText('No conversations match the active filters')).toBeInTheDocument();
  });

  it('highlights selected conversation', () => {
    const conversations = [mockConversation({ id: '1' }), mockConversation({ id: '2', participant_data: { name: 'Bob Smith' } })];
    render(
      <ConversationList
        conversations={conversations}
        selectedId="1"
        onSelect={vi.fn()}
        onSearch={vi.fn()}
        filters={{}}
        onFiltersChange={vi.fn()}
        starredIds={new Set()}
        archivedIds={new Set()}
      />,
    );
    const aliceBtn = screen.getByText('Alice Johnson').closest('button');
    const bobBtn = screen.getByText('Bob Smith').closest('button');
    expect(aliceBtn).toHaveClass('active');
    expect(bobBtn).not.toHaveClass('active');
  });

  it('calls onSelect when conversation is clicked', () => {
    const onSelect = vi.fn();
    render(
      <ConversationList
        conversations={[mockConversation()]}
        selectedId={null}
        onSelect={onSelect}
        onSearch={vi.fn()}
        filters={{}}
        onFiltersChange={vi.fn()}
        starredIds={new Set()}
        archivedIds={new Set()}
      />,
    );
    fireEvent.click(screen.getByText('Alice Johnson').closest('button')!);
    expect(onSelect).toHaveBeenCalledWith('1');
  });

  it('shows star icon next to starred conversations', () => {
    render(
      <ConversationList
        conversations={[mockConversation({ id: '1' })]}
        selectedId={null}
        onSelect={vi.fn()}
        onSearch={vi.fn()}
        filters={{}}
        onFiltersChange={vi.fn()}
        starredIds={new Set(['1'])}
        archivedIds={new Set()}
      />,
    );
    const stars = screen.getAllByText('\u2605');
    expect(stars.length).toBeGreaterThan(0);
  });

  it('shows closed badge for closed conversations', () => {
    render(
      <ConversationList
        conversations={[mockConversation({ status: 'closed' })]}
        selectedId={null}
        onSelect={vi.fn()}
        onSearch={vi.fn()}
        filters={{}}
        onFiltersChange={vi.fn()}
        starredIds={new Set()}
        archivedIds={new Set()}
      />,
    );
    const closedElements = screen.getAllByText('Closed');
    expect(closedElements.length).toBeGreaterThanOrEqual(1);
  });

  it('shows loading skeletons when loading and no conversations', () => {
    render(
      <ConversationList
        conversations={[]}
        selectedId={null}
        onSelect={vi.fn()}
        onSearch={vi.fn()}
        filters={{}}
        onFiltersChange={vi.fn()}
        starredIds={new Set()}
        archivedIds={new Set()}
        loading
      />,
    );
    expect(screen.queryByText('No conversations yet')).not.toBeInTheDocument();
  });

  it('shows error display with retry button', () => {
    const onRetry = vi.fn();
    render(
      <ConversationList
        conversations={[]}
        selectedId={null}
        onSelect={vi.fn()}
        onSearch={vi.fn()}
        filters={{}}
        onFiltersChange={vi.fn()}
        starredIds={new Set()}
        archivedIds={new Set()}
        error="Network error"
        onRetry={onRetry}
      />,
    );
    expect(screen.getByText('Network error')).toBeInTheDocument();
  });

  it('renders new conversation button in header', () => {
    render(
      <ConversationList
        conversations={[]}
        selectedId={null}
        onSelect={vi.fn()}
        onSearch={vi.fn()}
        filters={{}}
        onFiltersChange={vi.fn()}
        starredIds={new Set()}
        archivedIds={new Set()}
      />,
    );
    const btn = screen.getByRole('button', { name: 'New conversation' });
    expect(btn).toBeInTheDocument();
    expect(btn).toHaveClass('icon-btn', 'primary');
  });

  it('calls onCreateConversation when new conversation button is clicked', () => {
    const onCreateConversation = vi.fn();
    render(
      <ConversationList
        conversations={[]}
        selectedId={null}
        onSelect={vi.fn()}
        onSearch={vi.fn()}
        filters={{}}
        onFiltersChange={vi.fn()}
        starredIds={new Set()}
        archivedIds={new Set()}
        onCreateConversation={onCreateConversation}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'New conversation' }));
    expect(onCreateConversation).toHaveBeenCalledTimes(1);
  });
});
