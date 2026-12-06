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

import { LoginPage } from './LoginPage';

function renderPage() {
  return render(
    <MemoryRouter>
      <LoginPage />
    </MemoryRouter>,
  );
}

describe('LoginPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders the login form with heading', () => {
    renderPage();
    expect(screen.getByText('Convo')).toBeDefined();
    expect(screen.getByLabelText('Email address')).toBeDefined();
    expect(screen.getByLabelText('Password')).toBeDefined();
    expect(screen.getByText('Sign in')).toBeDefined();
  });

  it('renders tagline', () => {
    renderPage();
    expect(screen.getByText('Every conversation, one inbox.')).toBeDefined();
  });

  it('renders sign-up link', () => {
    renderPage();
    expect(screen.getByText('Sign up')).toBeDefined();
  });

  it('renders forgot password link', () => {
    renderPage();
    expect(screen.getByText('Forgot password?')).toBeDefined();
  });

  it('renders Google, Microsoft and OIDC social buttons', () => {
    renderPage();
    const googleBtn = screen.getByLabelText('Sign in with Google');
    const msBtn = screen.getByLabelText('Sign in with Microsoft');
    const oidcBtn = screen.getByLabelText('Sign in with OIDC');
    expect(googleBtn).toBeDefined();
    expect(msBtn).toBeDefined();
    expect(oidcBtn).toBeDefined();
  });

  it('error banner is hidden initially', () => {
    renderPage();
    const errorBanner = screen.getByRole('alert');
    expect(errorBanner.className).not.toContain('show');
  });

  it('shows error banner when post fails', async () => {
    mockPost.mockRejectedValue(new Error('Invalid email or password'));
    const user = userEvent.setup();
    renderPage();

    await user.type(screen.getByLabelText('Email address'), 'test@test.com');
    await user.type(screen.getByLabelText('Password'), 'wrong');
    await user.click(screen.getByText('Sign in'));

    await waitFor(() => {
      const errorBanner = screen.getByRole('alert');
      expect(errorBanner.className).toContain('show');
    });
  });

  it('calls login and post on successful submit', async () => {
    mockPost.mockResolvedValue({
      token: 'jwt-token',
      user: { id: '1', email: 'a@b.com', displayName: 'A', role: 'admin' },
      account: { id: '1', name: 'Test', plan: 'starter', planStatus: 'active', limits: { channels: 1, conversationsPerDay: 100, users: 1, features: [] } },
    });
    const user = userEvent.setup();
    renderPage();

    await user.type(screen.getByLabelText('Email address'), 'a@b.com');
    await user.type(screen.getByLabelText('Password'), 'password123');
    await user.click(screen.getByText('Sign in'));

    await waitFor(() => {
      expect(mockPost).toHaveBeenCalledWith('/auth/login', { email: 'a@b.com', password: 'password123' });
      expect(mockLogin).toHaveBeenCalledWith('jwt-token');
    });
  });

  it('toggles password visibility', async () => {
    const user = userEvent.setup();
    renderPage();

    const passwordInput = screen.getByLabelText('Password') as HTMLInputElement;
    expect(passwordInput.type).toBe('password');

    await user.click(screen.getByLabelText('Show password'));
    expect(passwordInput.type).toBe('text');

    await user.click(screen.getByLabelText('Hide password'));
    expect(passwordInput.type).toBe('password');
  });

  it('disables submit button while loading', async () => {
    mockPost.mockImplementation(() => new Promise(() => {}));
    const user = userEvent.setup();
    renderPage();

    await user.type(screen.getByLabelText('Email address'), 'a@b.com');
    await user.type(screen.getByLabelText('Password'), 'password123');
    await user.click(screen.getByText('Sign in'));

    await waitFor(() => {
      expect(screen.getByText('Signing in...')).toBeDefined();
    });

    const btn = screen.getByText('Signing in...').closest('button');
    expect(btn).toBeDefined();
    expect((btn as HTMLButtonElement).disabled).toBe(true);
  });

  it('sets aria-invalid on inputs when error exists', async () => {
    mockPost.mockRejectedValue(new Error('Invalid email or password'));
    const user = userEvent.setup();
    renderPage();

    await user.type(screen.getByLabelText('Email address'), 'test@test.com');
    await user.type(screen.getByLabelText('Password'), 'wrong');
    await user.click(screen.getByText('Sign in'));

    await waitFor(() => {
      expect(screen.getByLabelText('Email address').getAttribute('aria-invalid')).toBe('true');
      expect(screen.getByLabelText('Password').getAttribute('aria-invalid')).toBe('true');
    });
  });
});
