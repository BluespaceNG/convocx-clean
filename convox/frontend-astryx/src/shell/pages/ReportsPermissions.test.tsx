import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { Theme } from '@astryxdesign/core';
import { convocx } from '../../theme/convocx';
import { ReportsPage } from './ReportsPage';

const auth = vi.hoisted(() => ({
  user: { id: 'u1', role: 'workspace_admin', permissions: [] as string[], csatVisibleToAgents: false } as { id: string; role: string; permissions: string[]; csatVisibleToAgents?: boolean },
}));
vi.mock('../../inbox/auth', () => ({ useAuth: () => ({ user: auth.user }) }));

const apiMock = vi.hoisted(() => ({
  reportsSummary: vi.fn(),
  csatSummary: vi.fn(),
  listConversations: vi.fn(),
  workspaceSettings: vi.fn(),
  updateWorkspaceSettings: vi.fn(),
  exportConversationsCsv: vi.fn(),
}));
vi.mock('../../inbox/api', () => ({ api: apiMock }));

function Harness({ children }: { children: React.ReactNode }) {
  return <Theme theme={convocx} mode="light">{children}</Theme>;
}

describe('Reports + CSAT role visibility', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    auth.user = { id: 'u1', role: 'workspace_admin', permissions: [], csatVisibleToAgents: false };
    apiMock.reportsSummary.mockResolvedValue({
      total: 2, statusCounts: { open: 1, resolved: 1 }, channelCounts: { email: 2 },
      unassigned: 0, unread: 0, starred: 0, open: 1, resolved: 1, resolutionRate: 50,
      days: [{ label: 'Mon 16', iso: '2026-12-16', count: 2 }],
      byAgent: [{ agent_id: 'u1', agent_name: 'Ada', total: 2, open: 1, resolved: 1, resolution_rate: 50 }],
      byTeam: [{ team_id: 't1', team_name: 'Support', total: 2, open: 1, resolved: 1, resolution_rate: 50 }],
    });
    apiMock.csatSummary.mockResolvedValue({ total: 1, average: 4, buckets: [0, 0, 0, 1, 0] });
    apiMock.listConversations.mockResolvedValue({ data: [] });
    apiMock.workspaceSettings.mockResolvedValue({});
  });

  it('shows CSAT to admins and reviewers in Reports', async () => {
    render(<Harness><ReportsPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('reports-performance')).toBeTruthy(), { timeout: 3000 });
    expect(screen.getByTestId('reports-csat')).toBeTruthy();
    await waitFor(() => expect(screen.getByTestId('csat-stats')).toBeTruthy(), { timeout: 3000 });
  });

  it('hides CSAT from agents', async () => {
    auth.user = { id: 'u2', role: 'agent', permissions: [], csatVisibleToAgents: false };
    render(<Harness><ReportsPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('reports-performance')).toBeTruthy(), { timeout: 3000 });
    expect(screen.queryByTestId('reports-csat')).toBeNull();
    expect(screen.queryByTestId('csat-stats')).toBeNull();
  });

  it('shows CSAT to agents only when the workspace toggle is enabled', async () => {
    auth.user = { id: 'u2', role: 'agent', permissions: [], csatVisibleToAgents: true };
    render(<Harness><ReportsPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('reports-performance')).toBeTruthy(), { timeout: 3000 });
    expect(screen.getByTestId('reports-csat')).toBeTruthy();
    await waitFor(() => expect(screen.getByTestId('csat-stats')).toBeTruthy(), { timeout: 3000 });
    expect(screen.queryByTestId('csat-message-input')).toBeNull();
    expect(screen.queryByTestId('csat-visible-agents-toggle')).toBeNull();
  });

  it('gives QA reviewers the CSAT report without conversation analytics or config controls', async () => {
    auth.user = { id: 'u3', role: 'qa_reviewer', permissions: [], csatVisibleToAgents: false };
    render(<Harness><ReportsPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('reports-qa-csat')).toBeTruthy(), { timeout: 3000 });
    await waitFor(() => expect(screen.getByTestId('csat-stats')).toBeTruthy(), { timeout: 3000 });
    expect(screen.queryByTestId('reports-cards')).toBeNull();
    expect(screen.queryByTestId('reports-performance')).toBeNull();
    expect(screen.queryByTestId('csat-message-input')).toBeNull();
    expect(apiMock.reportsSummary).not.toHaveBeenCalled();
  });
});
