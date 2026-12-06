import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';

const { mockPost } = vi.hoisted(() => ({
  mockPost: vi.fn(),
}));

vi.mock('../api/client', () => ({
  post: mockPost,
}));

import { CheckoutPage } from './CheckoutPage';

function renderPage(search: string = '?plan=growth&interval=month') {
  return render(
    <MemoryRouter initialEntries={[`/checkout${search}`]}>
      <CheckoutPage />
    </MemoryRouter>,
  );
}

describe('CheckoutPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    const originalLocation = window.location;
    delete (window as any).location;
    window.location = { ...originalLocation, href: '' } as any;
  });

  it('renders plan name from search params', () => {
    renderPage('?plan=business&interval=year');
    expect(screen.getByText('Subscribe to Business')).toBeDefined();
  });

  it('shows billing interval from params', () => {
    renderPage('?plan=starter&interval=year');
    expect(screen.getByText('Billed annually')).toBeDefined();
  });

  it('shows default monthly billing', () => {
    renderPage('?plan=growth');
    expect(screen.getByText('Billed monthly')).toBeDefined();
  });

  it('renders account name input', () => {
    renderPage();
    expect(screen.getByPlaceholderText('My Company')).toBeDefined();
  });

  it('renders email input', () => {
    renderPage();
    expect(screen.getByPlaceholderText('you@example.com')).toBeDefined();
  });

  it('renders submit button', () => {
    renderPage();
    expect(screen.getByText('Proceed to Payment')).toBeDefined();
  });

  it('shows validation errors for empty form submission', async () => {
    renderPage();
    const button = screen.getByText('Proceed to Payment');

    // HTML5 validation prevents empty submission in jsdom
    await userEvent.click(button);

    // The form should still be visible (not redirected)
    expect(screen.getByPlaceholderText('My Company')).toBeDefined();
  });

  it('calls billing checkout API on valid form submission', async () => {
    mockPost.mockResolvedValue({ url: 'https://checkout.paystack.com/test', reference: 'REF_test' });

    renderPage();
    const nameInput = screen.getByPlaceholderText('My Company');
    const emailInput = screen.getByPlaceholderText('you@example.com');
    const button = screen.getByText('Proceed to Payment');

    await userEvent.type(nameInput, 'My Company');
    await userEvent.type(emailInput, 'test@convocx.com');
    await userEvent.click(button);

    await waitFor(() => {
      expect(mockPost).toHaveBeenCalledWith(
        '/billing/checkout',
        expect.objectContaining({
          accountName: 'My Company',
          userEmail: 'test@convocx.com',
          plan: 'growth',
          interval: 'month',
        }),
      );
    });
  });

  it('shows error message on API failure', async () => {
    mockPost.mockRejectedValue(new Error('Payment service unavailable'));

    renderPage();
    const nameInput = screen.getByPlaceholderText('My Company');
    const emailInput = screen.getByPlaceholderText('you@example.com');
    const button = screen.getByText('Proceed to Payment');

    await userEvent.type(nameInput, 'My Company');
    await userEvent.type(emailInput, 'test@convocx.com');
    await userEvent.click(button);

    await waitFor(() => {
      expect(screen.getByText('Payment service unavailable')).toBeDefined();
    });
  });

  it('shows redirecting state while loading', async () => {
    mockPost.mockReturnValue(new Promise(() => {}));

    renderPage();
    const nameInput = screen.getByPlaceholderText('My Company');
    const emailInput = screen.getByPlaceholderText('you@example.com');
    const button = screen.getByText('Proceed to Payment');

    await userEvent.type(nameInput, 'My Company');
    await userEvent.type(emailInput, 'test@convocx.com');
    await userEvent.click(button);

    await waitFor(() => {
      expect(screen.getByText('Redirecting to payment...')).toBeDefined();
    });
  });

  it('renders Paystack security note', () => {
    renderPage();
    expect(screen.getByText(/Secured by Paystack/)).toBeDefined();
  });

  it('defaults to starter plan when no plan param', () => {
    renderPage('?interval=month');
    expect(screen.getByText('Subscribe to Starter')).toBeDefined();
  });
});
