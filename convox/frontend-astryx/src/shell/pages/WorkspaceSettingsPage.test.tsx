import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { Theme } from '@astryxdesign/core';
import { convocx } from '../../theme/convocx';
import { clearWorkspaceAppearance } from '../../theme/appearance';
import { WorkspaceSettingsPage } from './WorkspaceSettingsPage';

function Harness({ children }: { children: React.ReactNode }) {
  return <Theme theme={convocx} mode="light">{children}</Theme>;
}

describe('WorkspaceSettingsPage runtime appearance + AI ledger', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  let lastPatch: Record<string, unknown> | null;

  beforeEach(() => {
    lastPatch = null;
    clearWorkspaceAppearance();
    fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
      if (url.startsWith('/api/settings/workspace') && method === 'PATCH') {
        lastPatch = JSON.parse(String(init?.body ?? '{}'));
        return json({ updated: true });
      }
      if (url.startsWith('/api/settings/workspace')) {
        return json({ appearance: { primaryColor: '#112233', accentColor: '#445566', radius: 'rounded', density: 'compact', defaultMode: 'dark' } });
      }
      if (url.startsWith('/api/account/limits')) {
        return json({ plan: 'growth', channels: { used: 1, limit: 5 }, conversationsPerDay: { used: 2, limit: 100 } });
      }
      if (url.startsWith('/api/ai/usage')) {
        return json({
          summary: { calls: 4, tokenCalls: 3, ruleCalls: 1, promptTokens: 1200, completionTokens: 300, totalTokens: 1500, creditsUsed: 3 },
          rows: [{
            id: 'row-1', feature: 'reply_suggest', mode: 'token', provider: 'openai', model: 'gpt-4o-mini',
            prompt_tokens: 400, completion_tokens: 100, total_tokens: 500, credits_used: 1,
            success: true, latency_ms: 250, created_at: '2026-12-17T10:00:00Z',
          }],
        });
      }
      return json({ error: 'Not found' }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    clearWorkspaceAppearance();
    window.location.hash = '';
  });

  it('loads, saves and resets runtime workspace appearance', async () => {
    window.location.hash = '#/workspace?section=appearance';
    render(<Harness><WorkspaceSettingsPage /></Harness>);
    await waitFor(() => expect((screen.getByTestId('appearance-primary-hex') as HTMLInputElement).value).toBe('#112233'), { timeout: 3000 });
    expect((screen.getByTestId('appearance-radius') as HTMLSelectElement).value).toBe('rounded');
    expect((screen.getByTestId('appearance-density') as HTMLSelectElement).value).toBe('compact');

    fireEvent.change(screen.getByTestId('appearance-primary-hex'), { target: { value: '#224466' } });
    fireEvent.change(screen.getByTestId('appearance-radius'), { target: { value: 'sharp' } });
    fireEvent.click(screen.getByTestId('appearance-save'));
    await waitFor(() => expect(lastPatch).toBeTruthy(), { timeout: 3000 });
    expect(lastPatch).toEqual({
      appearance: { primaryColor: '#224466', accentColor: '#445566', radius: 'sharp', density: 'compact', defaultMode: 'dark' },
    });
    expect(document.documentElement.style.getPropertyValue('--color-primary-500')).toBe('#224466');
    expect(document.documentElement.getAttribute('data-workspace-radius')).toBe('sharp');

    fireEvent.click(screen.getByTestId('appearance-reset'));
    await waitFor(() => expect(lastPatch).toEqual({ appearance: {} }), { timeout: 3000 });
    expect(document.documentElement.style.getPropertyValue('--color-primary-500')).toBe('');
  });

  it('shows and saves workspace feature toggles', async () => {    window.location.hash = '#/workspace?section=modules';
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
      if (url.startsWith('/api/settings/workspace') && method === 'PATCH') {
        lastPatch = JSON.parse(String(init?.body ?? '{}'));
        return json({ updated: true });
      }
      if (url.startsWith('/api/settings/workspace')) return json({ disabledModules: ['phone'] });
      return json({ error: 'Not found' }, 404);
    });
    render(<Harness><WorkspaceSettingsPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('ws-modules-list')).toBeTruthy(), { timeout: 3000 });
    expect((screen.getByTestId('ws-module-growth') as HTMLInputElement).checked).toBe(true);
    expect((screen.getByTestId('ws-module-phone') as HTMLInputElement).checked).toBe(false);
    fireEvent.click(screen.getByTestId('ws-module-growth'));
    fireEvent.click(screen.getByTestId('ws-module-phone'));
    fireEvent.click(screen.getByTestId('ws-modules-save'));
    await waitFor(() => expect(lastPatch).toEqual({ disabledModules: ['growth'] }), { timeout: 3000 });
  });

  it('shows an unlimited workspace without trial countdown or cancellation controls', async () => {
    window.location.hash = '#/workspace?section=subscription';
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
      if (url.startsWith('/api/account')) {
        return json({ accountId: 'acc-1', accountName: 'Meta Tester', plan: { tier: 'unlimited', status: 'active' }, limits: {}, trial: null });
      }
      return json({ error: 'Not found' }, 404);
    });
    render(<Harness><WorkspaceSettingsPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('ws-subscription-unlimited')).toBeTruthy(), { timeout: 3000 });
    expect(screen.getByTestId('ws-subscription-current').textContent).toContain('Enterprise Unlimited');
    expect(screen.queryByTestId('ws-subscription-downgrade')).toBeNull();
    expect(screen.queryByTestId('ws-subscription-cancel')).toBeNull();
  });

  it('shows the AI token-mode usage ledger in Usage', async () => {
    window.location.hash = '#/workspace?section=usage';
    render(<Harness><WorkspaceSettingsPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('ws-ai-usage-summary')).toBeTruthy(), { timeout: 3000 });
    expect(screen.getByTestId('ws-ai-usage-summary').textContent).toContain('1,500');
    expect(screen.getByTestId('ws-ai-usage-row').textContent).toContain('reply_suggest');
    expect(screen.getByTestId('ws-ai-usage-row').textContent).toContain('gpt-4o-mini');
  });
});
