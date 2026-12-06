import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { TeamPage } from './TeamPage';

const { useAuth } = vi.hoisted(() => ({
  useAuth: vi.fn(),
}));

vi.mock('../context/AuthContext', () => ({
  useAuth,
}));

const mockMembers = [
  {
    id: 'u-1',
    email: 'alice@acme.com',
    displayName: 'Alice',
    role: 'admin',
    avatarUrl: null,
    createdAt: '2026-01-01T00:00:00Z',
  },
  {
    id: 'u-2',
    email: 'bob@acme.com',
    displayName: 'Bob',
    role: 'agent',
    avatarUrl: null,
    createdAt: '2026-02-01T00:00:00Z',
  },
];

const mockInvites = [
  {
    id: 'inv-1',
    email: 'charlie@acme.com',
    role: 'agent',
    expiresAt: '2026-07-15T00:00:00Z',
    createdAt: '2026-06-15T00:00:00Z',
  },
];

const mockInvitesEmpty: { invites: typeof mockInvites } = { invites: [] };

function mockAuth(overrides: Record<string, any> = {}) {
  return {
    token: null,
    account: {
      accountId: 'acc-1',
      accountName: 'Acme Corp',
      userEmail: 'admin@acme.com',
      plan: { tier: 'growth', status: 'active' },
      limits: { channels: 5, users: 10 },
    },
    loading: false,
    error: null,
    plan: 'growth',
    planStatus: 'active',
    ...overrides,
  };
}

function mockMembersFetch() {
  return vi.fn()
    .mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: () => Promise.resolve({ members: mockMembers }),
    })
    .mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: () => Promise.resolve(mockInvitesEmpty),
    });
}

describe('TeamPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders page title', () => {
    useAuth.mockReturnValue(mockAuth({ token: 'tok-1' }));
    global.fetch = vi.fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ members: [] }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockInvitesEmpty),
      });

    render(
      <MemoryRouter>
        <TeamPage />
      </MemoryRouter>,
    );
    expect(screen.getByText('Team')).toBeDefined();
  });

  it('opens the Add Team Member modal with spec fields', async () => {
    useAuth.mockReturnValue(mockAuth({ token: 'tok-1' }));
    global.fetch = vi.fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ members: [] }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockInvitesEmpty),
      });

    render(
      <MemoryRouter>
        <TeamPage />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByText('Add Team Member'));

    expect(screen.getByRole('dialog')).toBeDefined();
    expect(screen.getByPlaceholderText('Jane Cooper')).toBeDefined();
    expect(screen.getByPlaceholderText('colleague@example.com')).toBeDefined();
    expect(screen.getByRole('option', { name: 'Agent' })).toBeDefined();
    expect(screen.getByRole('option', { name: 'Admin' })).toBeDefined();
    expect(screen.getByText('Invite Member')).toBeDefined();
    expect(screen.getByText('Cancel')).toBeDefined();
    expect(screen.getByText('Channel Permissions')).toBeDefined();
  });

  it('closes the modal on Cancel', async () => {
    useAuth.mockReturnValue(mockAuth({ token: 'tok-1' }));
    global.fetch = vi.fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ members: [] }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockInvitesEmpty),
      });

    render(
      <MemoryRouter>
        <TeamPage />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByText('Add Team Member'));
    expect(screen.getByRole('dialog')).toBeDefined();

    fireEvent.click(screen.getByText('Cancel'));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('shows empty members state', async () => {
    useAuth.mockReturnValue(mockAuth({ token: 'tok-1' }));
    global.fetch = vi.fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ members: [] }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockInvitesEmpty),
      });

    render(
      <MemoryRouter>
        <TeamPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('No team members yet')).toBeDefined();
    });
  });

  it('shows team members', async () => {
    useAuth.mockReturnValue(mockAuth({ token: 'tok-1' }));
    global.fetch = mockMembersFetch();

    render(
      <MemoryRouter>
        <TeamPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('Alice')).toBeDefined();
      expect(screen.getByText('Bob')).toBeDefined();
    });
    expect(screen.getByText('alice@acme.com')).toBeDefined();
    expect(screen.getByText('bob@acme.com')).toBeDefined();
  });

  it('opens the member details drawer from a row', async () => {
    useAuth.mockReturnValue(mockAuth({ token: 'tok-1' }));
    global.fetch = mockMembersFetch();

    render(
      <MemoryRouter>
        <TeamPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('Alice')).toBeDefined();
    });

    fireEvent.click(screen.getByLabelText('View details for Alice'));

    expect(screen.getByRole('dialog', { name: 'Alice' })).toBeDefined();
    expect(screen.getByText('Permissions')).toBeDefined();
    expect(screen.getByText('Deactivate')).toBeDefined();
    expect(screen.getByText('Save')).toBeDefined();
  });

  it('shows pending invites', async () => {
    useAuth.mockReturnValue(mockAuth({ token: 'tok-1' }));
    global.fetch = vi.fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ members: mockMembers }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ invites: mockInvites }),
      });

    render(
      <MemoryRouter>
        <TeamPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('Pending Invites (1)')).toBeDefined();
      expect(screen.getByText('charlie@acme.com')).toBeDefined();
    });
  });

  it('shows seat count in subtitle', async () => {
    useAuth.mockReturnValue(mockAuth({ token: 'tok-1' }));
    global.fetch = vi.fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ members: mockMembers }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ invites: mockInvites }),
      });

    render(
      <MemoryRouter>
        <TeamPage />
      </MemoryRouter>,
    );

    const subtitle = await screen.findByText(/seats used/);
    expect(subtitle.textContent).toMatch(/3\/10/);
  });
});
