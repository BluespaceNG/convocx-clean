import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';

const { mockPost } = vi.hoisted(() => ({
  mockPost: vi.fn(),
}));

const { mockLogin } = vi.hoisted(() => ({
  mockLogin: vi.fn(),
}));

vi.mock('../api/client', () => ({
  post: mockPost,
}));

vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({ login: mockLogin }),
}));

import { RegisterPage } from './RegisterPage';

function renderPage() {
  return render(
    <MemoryRouter>
      <RegisterPage />
    </MemoryRouter>,
  );
}

describe('RegisterPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders the registration form', () => {
    renderPage();
    expect(screen.getByText('Convo')).toBeDefined();
    expect(screen.getByLabelText('Company or Team Name')).toBeDefined();
    expect(screen.getByLabelText('Your Name')).toBeDefined();
    expect(screen.getByLabelText('Email')).toBeDefined();
    expect(screen.getByLabelText('Password')).toBeDefined();
    expect(screen.getByLabelText('Confirm Password')).toBeDefined();
    expect(screen.getByText('Create Account')).toBeDefined();
  });

  it('renders tagline about free plan', () => {
    renderPage();
    expect(screen.getByText('Start with a free Starter plan. No credit card required.')).toBeDefined();
  });

  it('renders sign-in link for existing users', () => {
    renderPage();
    expect(screen.getByText('Sign in')).toBeDefined();
  });

  it('shows error when passwords do not match', async () => {
    const user = userEvent.setup();
    renderPage();

    await user.type(screen.getByLabelText('Company or Team Name'), 'Acme');
    await user.type(screen.getByLabelText('Email'), 'a@b.com');
    await user.type(screen.getByLabelText('Password'), 'password123');
    await user.type(screen.getByLabelText('Confirm Password'), 'different');
    await user.click(screen.getByText('Create Account'));

    await waitFor(() => {
      const errorBanner = screen.getByRole('alert');
      expect(errorBanner.className).toContain('show');
      expect(errorBanner.textContent).toContain('Passwords do not match');
    });
  });

  it('shows error when password too short', async () => {
    const user = userEvent.setup();
    renderPage();

    await user.type(screen.getByLabelText('Company or Team Name'), 'Acme');
    await user.type(screen.getByLabelText('Email'), 'a@b.com');
    await user.type(screen.getByLabelText('Password'), 'short');
    await user.type(screen.getByLabelText('Confirm Password'), 'short');
    await user.click(screen.getByText('Create Account'));

    await waitFor(() => {
      const errorBanner = screen.getByRole('alert');
      expect(errorBanner.className).toContain('show');
      expect(errorBanner.textContent).toContain('at least 8 characters');
    });
  });

  it('submits registration with valid data', async () => {
    mockPost.mockResolvedValue({
      token: 'jwt-token',
      user: { id: '1', email: 'a@b.com', displayName: 'Jane', role: 'admin' },
      account: { id: '1', name: 'Acme', plan: 'starter', planStatus: 'active', limits: { channels: 1, conversationsPerDay: 100, users: 1, features: [] } },
    });
    const user = userEvent.setup();
    renderPage();

    await user.type(screen.getByLabelText('Company or Team Name'), 'Acme');
    await user.type(screen.getByLabelText('Your Name'), 'Jane');
    await user.type(screen.getByLabelText('Email'), 'jane@acme.com');
    await user.type(screen.getByLabelText('Password'), 'password123');
    await user.type(screen.getByLabelText('Confirm Password'), 'password123');
    await user.click(screen.getByText('Create Account'));

    await waitFor(() => {
      expect(mockPost).toHaveBeenCalledWith('/auth/register', {
        accountName: 'Acme',
        email: 'jane@acme.com',
        password: 'password123',
        displayName: 'Jane',
      });
      expect(mockLogin).toHaveBeenCalledWith('jwt-token');
    });
  });

  it('uses accountName as displayName when displayName empty', async () => {
    mockPost.mockResolvedValue({
      token: 'jwt-token',
      user: { id: '1', email: 'a@b.com', displayName: 'Acme', role: 'admin' },
      account: { id: '1', name: 'Acme', plan: 'starter', planStatus: 'active', limits: { channels: 1, conversationsPerDay: 100, users: 1, features: [] } },
    });
    const user = userEvent.setup();
    renderPage();

    await user.type(screen.getByLabelText('Company or Team Name'), 'Acme');
    await user.type(screen.getByLabelText('Email'), 'a@acme.com');
    await user.type(screen.getByLabelText('Password'), 'password123');
    await user.type(screen.getByLabelText('Confirm Password'), 'password123');
    await user.click(screen.getByText('Create Account'));

    await waitFor(() => {
      expect(mockPost).toHaveBeenCalledWith('/auth/register', expect.objectContaining({
        displayName: 'Acme',
      }));
    });
  });

  it('shows loading state during submission', async () => {
    mockPost.mockImplementation(() => new Promise(() => {}));
    const user = userEvent.setup();
    renderPage();

    await user.type(screen.getByLabelText('Company or Team Name'), 'Acme');
    await user.type(screen.getByLabelText('Email'), 'a@b.com');
    await user.type(screen.getByLabelText('Password'), 'password123');
    await user.type(screen.getByLabelText('Confirm Password'), 'password123');
    await user.click(screen.getByText('Create Account'));

    await waitFor(() => {
      expect(screen.getByText('Creating account...')).toBeDefined();
    });

    const btn = screen.getByText('Creating account...').closest('button');
    expect((btn as HTMLButtonElement).disabled).toBe(true);
  });

  it('shows API error message on server failure', async () => {
    mockPost.mockRejectedValue(new Error('Email already registered'));
    const user = userEvent.setup();
    renderPage();

    await user.type(screen.getByLabelText('Company or Team Name'), 'Acme');
    await user.type(screen.getByLabelText('Email'), 'a@b.com');
    await user.type(screen.getByLabelText('Password'), 'password123');
    await user.type(screen.getByLabelText('Confirm Password'), 'password123');
    await user.click(screen.getByText('Create Account'));

    await waitFor(() => {
      const errorBanner = screen.getByRole('alert');
      expect(errorBanner.className).toContain('show');
      expect(errorBanner.textContent).toContain('Email already registered');
    });
  });

  it('shows generic error when API error has no message', async () => {
    mockPost.mockRejectedValue(new Error());
    const user = userEvent.setup();
    renderPage();

    await user.type(screen.getByLabelText('Company or Team Name'), 'Acme');
    await user.type(screen.getByLabelText('Email'), 'a@b.com');
    await user.type(screen.getByLabelText('Password'), 'password123');
    await user.type(screen.getByLabelText('Confirm Password'), 'password123');
    await user.click(screen.getByText('Create Account'));

    await waitFor(() => {
      const errorBanner = screen.getByRole('alert');
      expect(errorBanner.className).toContain('show');
      expect(errorBanner.textContent).toContain('Registration failed');
    });
  });
});
