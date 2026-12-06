import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { InboxPage } from './InboxPage';
import type { Conversation, Message } from '../api/types';

const mocks = vi.hoisted(() => ({
  useAuth: vi.fn(),
  useMediaQuery: vi.fn(),
  useConversations: vi.fn(),
  useMessages: vi.fn(),
  useConversationFlags: vi.fn(),
  useWebSocket: vi.fn(),
  useUnsavedChanges: vi.fn(),
}));

vi.mock('../context/AuthContext', () => ({ useAuth: mocks.useAuth }));
vi.mock('../hooks/useMediaQuery', () => ({ useMediaQuery: mocks.useMediaQuery }));
vi.mock('../hooks/useConversations', () => ({
  useConversations: mocks.useConversations,
  useMessages: mocks.useMessages,
}));
vi.mock('../hooks/useConversationFlags', () => ({
  useConversationFlags: mocks.useConversationFlags,
}));
vi.mock('../hooks/useWebSocket', () => ({ useWebSocket: mocks.useWebSocket }));
vi.mock('../hooks/useUnsavedChanges', () => ({
  useUnsavedChanges: mocks.useUnsavedChanges,
}));

function conversation(overrides: Partial<Conversation> & { participant_data?: Record<string, unknown> } = {}): Conversation {
  const { participant_data: pdOverride, ...rest } = overrides;
  return {
    id: 'c1',
    channel_id: 'ch-1',
    channel_platform: 'whatsapp',
    external_id: 'ext-1',
    subject: null,
    status: 'open',
    priority: 'normal',
    assigned_to: null,
    participant_data: { name: 'Alice Johnson', ...pdOverride },
    last_message_at: new Date(Date.now() - 60000).toISOString(),
    last_message_preview: 'Hi there',
    is_archived: false,
    is_starred: false,
    account_id: 'acc-1',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    ...rest,
  };
}

function message(overrides: Partial<Message> = {}): Message {
  return {
    id: 'm1',
    conversation_id: 'c1',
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

function mockDesktop() {
  mocks.useAuth.mockReturnValue({ token: 'tok', account: null, loading: false, error: null, plan: null, planStatus: null });
  mocks.useMediaQuery.mockReturnValue(false);
}

function mockMobile() {
  mocks.useAuth.mockReturnValue({ token: 'tok', account: null, loading: false, error: null, plan: null, planStatus: null });
  mocks.useMediaQuery.mockImplementation((q: string) => q === '(max-width: 767px)');
}

function defaultConversationsReturn() {
  return { conversations: [], total: 0, loading: false, error: null, fetchConversations: vi.fn(), retryConversations: vi.fn() };
}

function defaultMessagesReturn() {
  return { messages: [], loading: false, error: null, fetchMessages: vi.fn(), retryMessages: vi.fn(), sendMessage: vi.fn(), addMessage: vi.fn(), updateConversation: vi.fn() };
}

function defaultFlagsReturn() {
  return { starredIds: new Set<string>(), archivedIds: new Set<string>(), toggleStarred: vi.fn(), toggleArchived: vi.fn() };
}

function defaultWsReturn() {
  return { connected: false, onMessage: vi.fn(() => vi.fn()), onConversationUpdate: vi.fn(() => vi.fn()) };
}

describe('InboxPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.useConversations.mockReturnValue(defaultConversationsReturn());
    mocks.useMessages.mockReturnValue(defaultMessagesReturn());
    mocks.useConversationFlags.mockReturnValue(defaultFlagsReturn());
    mocks.useWebSocket.mockReturnValue(defaultWsReturn());
    mocks.useUnsavedChanges.mockReturnValue({ confirmLeave: vi.fn() });
  });

  describe('desktop layout', () => {
    beforeEach(() => {
      mockDesktop();
    });

    it('renders three-column layout with ConversationList and MessageView', () => {
      mocks.useConversations.mockReturnValue({
        ...defaultConversationsReturn(),
        conversations: [conversation()],
      });

      render(
        <MemoryRouter>
          <InboxPage />
        </MemoryRouter>,
      );

      const names = screen.getAllByText('Alice Johnson');
      expect(names.length).toBeGreaterThanOrEqual(1);
      expect(names[0]).toBeInTheDocument();
      expect(screen.getByPlaceholderText(/search/i)).toBeInTheDocument();
    });

    it('shows ContactPanel when a conversation is selected and desktop', async () => {
      mocks.useConversations.mockReturnValue({
        ...defaultConversationsReturn(),
        conversations: [conversation()],
      });
      mocks.useMessages.mockReturnValue({
        ...defaultMessagesReturn(),
        messages: [message()],
      });
      mocks.useMediaQuery.mockImplementation((q: string) => q === '(min-width: 1024px)');

      render(
        <MemoryRouter>
          <InboxPage />
        </MemoryRouter>,
      );

      await waitFor(() => {
        expect(screen.getByText('Contact')).toBeInTheDocument();
      });
    });

    it('does not show ContactPanel when no conversation is selected', () => {
      render(
        <MemoryRouter>
          <InboxPage />
        </MemoryRouter>,
      );

      expect(screen.queryByText('Contact')).not.toBeInTheDocument();
    });

    it('renders MessageComposer when a conversation is selected', () => {
      mocks.useConversations.mockReturnValue({
        ...defaultConversationsReturn(),
        conversations: [conversation()],
      });

      render(
        <MemoryRouter>
          <InboxPage />
        </MemoryRouter>,
      );

      expect(screen.getByPlaceholderText(/message/i)).toBeInTheDocument();
    });

    it('does not render MessageComposer when no conversation is selected', () => {
      render(
        <MemoryRouter>
          <InboxPage />
        </MemoryRouter>,
      );

      expect(screen.queryByPlaceholderText(/message/i)).not.toBeInTheDocument();
    });

    it('disables composer when WebSocket is disconnected and token exists', () => {
      mocks.useConversations.mockReturnValue({
        ...defaultConversationsReturn(),
        conversations: [conversation()],
      });
      mocks.useWebSocket.mockReturnValue({
        ...defaultWsReturn(),
        connected: false,
      });

      render(
        <MemoryRouter>
          <InboxPage />
        </MemoryRouter>,
      );

      const textarea = screen.getByPlaceholderText(/message/i);
      expect(textarea).toBeDisabled();
    });

    it('enables composer when WebSocket is connected', () => {
      mocks.useConversations.mockReturnValue({
        ...defaultConversationsReturn(),
        conversations: [conversation()],
      });
      mocks.useWebSocket.mockReturnValue({
        ...defaultWsReturn(),
        connected: true,
      });

      render(
        <MemoryRouter>
          <InboxPage />
        </MemoryRouter>,
      );

      const textarea = screen.getByPlaceholderText(/message/i);
      expect(textarea).not.toBeDisabled();
    });

    it('auto-selects first conversation on load', async () => {
      const c1 = conversation({ id: 'first', participant_data: { name: 'First Chat' } });
      const c2 = conversation({ id: 'second', participant_data: { name: 'Second Chat' } });
      const fetchMessages = vi.fn();

      mocks.useConversations.mockReturnValue({
        ...defaultConversationsReturn(),
        conversations: [c1, c2],
      });
      mocks.useMessages.mockReturnValue({
        ...defaultMessagesReturn(),
        fetchMessages,
      });

      render(
        <MemoryRouter>
          <InboxPage />
        </MemoryRouter>,
      );

      await waitFor(() => {
        expect(fetchMessages).toHaveBeenCalled();
      });
    });

    it('tracks draft state via useUnsavedChanges', () => {
      mocks.useConversations.mockReturnValue({
        ...defaultConversationsReturn(),
        conversations: [conversation()],
      });

      render(
        <MemoryRouter>
          <InboxPage />
        </MemoryRouter>,
      );

      expect(mocks.useUnsavedChanges).toHaveBeenCalledWith(false);
    });
  });

  describe('mobile layout', () => {
    beforeEach(() => {
      mockMobile();
    });

    it('renders only ConversationList when no conversation selected', () => {
      mocks.useConversations.mockReturnValue({
        ...defaultConversationsReturn(),
        conversations: [conversation()],
      });

      render(
        <MemoryRouter>
          <InboxPage />
        </MemoryRouter>,
      );

      expect(screen.getByPlaceholderText(/search/i)).toBeInTheDocument();
      expect(screen.queryByPlaceholderText(/message/i)).not.toBeInTheDocument();
      expect(screen.queryByText('Contact')).not.toBeInTheDocument();
    });

    it('renders thread with message composer when conversation selected on mobile', async () => {
      mocks.useConversations.mockReturnValue({
        ...defaultConversationsReturn(),
        conversations: [conversation()],
      });
      mocks.useMessages.mockReturnValue({
        ...defaultMessagesReturn(),
        messages: [message()],
      });

      render(
        <MemoryRouter>
          <InboxPage />
        </MemoryRouter>,
      );

      const convItem = screen.getByText('Alice Johnson');
      await userEvent.click(convItem);

      await waitFor(() => {
        expect(screen.getByPlaceholderText(/message/i)).toBeInTheDocument();
      });
    });
  });

  describe('message error state', () => {
    it('shows error with try-again button when messages fail to load', () => {
      mockDesktop();
      mocks.useConversations.mockReturnValue({
        ...defaultConversationsReturn(),
        conversations: [conversation()],
      });
      mocks.useMessages.mockReturnValue({
        ...defaultMessagesReturn(),
        error: 'Failed to load messages',
      });

      render(
        <MemoryRouter>
          <InboxPage />
        </MemoryRouter>,
      );

      expect(screen.getByText(/failed to load messages/i)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    });
  });

  describe('empty and idle states', () => {
    beforeEach(() => {
      mockDesktop();
    });

    it('shows empty state when no conversations exist', () => {
      render(
        <MemoryRouter>
          <InboxPage />
        </MemoryRouter>,
      );

      expect(screen.getByText(/no conversations yet/i)).toBeInTheDocument();
    });

    it('shows empty message state when conversation has no messages', () => {
      mocks.useConversations.mockReturnValue({
        ...defaultConversationsReturn(),
        conversations: [conversation()],
      });

      render(
        <MemoryRouter>
          <InboxPage />
        </MemoryRouter>,
      );

      expect(screen.getByText(/no messages yet/i)).toBeInTheDocument();
    });

    it('shows search input', () => {
      mocks.useConversations.mockReturnValue({
        ...defaultConversationsReturn(),
        conversations: [conversation()],
      });

      render(
        <MemoryRouter>
          <InboxPage />
        </MemoryRouter>,
      );

      expect(screen.getByPlaceholderText(/search/i)).toBeInTheDocument();
    });
  });

  describe('star and archive flags', () => {
    beforeEach(() => {
      mockDesktop();
    });

    it('renders conversations with star and archive flags applied', () => {
      const starred = new Set(['id-star']);
      const archived = new Set(['id-arch']);
      mocks.useConversations.mockReturnValue({
        ...defaultConversationsReturn(),
        conversations: [
          conversation({ id: 'id-star', participant_data: { name: 'Star Chat' } }),
          conversation({ id: 'id-arch', participant_data: { name: 'Arch Chat' }, is_archived: true }),
        ],
      });
      mocks.useConversationFlags.mockReturnValue({
        ...defaultFlagsReturn(),
        starredIds: starred,
        archivedIds: archived,
      });

      render(
        <MemoryRouter>
          <InboxPage />
        </MemoryRouter>,
      );

      const starNames = screen.getAllByText('Star Chat');
      expect(starNames.length).toBeGreaterThanOrEqual(1);
      const archNames = screen.getAllByText('Arch Chat');
      expect(archNames.length).toBeGreaterThanOrEqual(1);
    });
  });
});
