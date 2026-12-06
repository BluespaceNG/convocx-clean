import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { NotFoundPage } from './NotFoundPage';

function renderPage() {
  return render(
    <MemoryRouter>
      <NotFoundPage />
    </MemoryRouter>,
  );
}

describe('NotFoundPage', () => {
  it('renders 404 heading', () => {
    renderPage();
    expect(screen.getByText('404')).toBeDefined();
  });

  it('renders page not found message', () => {
    renderPage();
    expect(screen.getByText('Page not found')).toBeDefined();
  });

  it('renders explanation text', () => {
    renderPage();
    expect(screen.getByText("The page you're looking for doesn't exist or has been moved.")).toBeDefined();
  });

  it('renders link back to home', () => {
    renderPage();
    const homeLink = screen.getByText('Back to Home');
    expect(homeLink).toBeDefined();
    expect(homeLink.getAttribute('href')).toBe('/');
  });

  it('renders link to dashboard', () => {
    renderPage();
    const dashLink = screen.getByText('Go to Dashboard');
    expect(dashLink).toBeDefined();
    expect(dashLink.getAttribute('href')).toBe('/dashboard');
  });

  it('renders ConvoCX brand text', () => {
    renderPage();
    expect(screen.getByText('Convo')).toBeDefined();
    expect(screen.getByText('CX')).toBeDefined();
  });
});
