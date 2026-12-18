import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { Theme } from '@astryxdesign/core';
import { convocx } from '../theme/convocx';
import { BookMeetingDialog } from './BookMeetingDialog';

vi.mock('./auth', () => ({ useAuth: () => ({ user: { id: '11111111-1111-4111-8111-111111111111', displayName: 'Ada Agent' } }) }));

function Harness({ children }: { children: React.ReactNode }) {
  return <Theme theme={convocx} mode="light">{children}</Theme>;
}

const slot = '2026-12-21T11:00:00.000Z';
const existing = {
  id: 'meet-existing', title: 'Existing call', scheduled_at: '2026-12-21T10:00:00.000Z',
  duration_minutes: 30, timezone: 'UTC', status: 'scheduled',
};
function availability(meetings: unknown[] = [existing]) {
  return {
    availability: {
      userId: '11111111-1111-4111-8111-111111111111', agentName: 'Ada Agent', workspaceName: 'Acme', timezone: 'UTC',
      slotMinutes: 30, openDays: [1, 2, 3, 4, 5], windowStart: '09:00', windowEnd: '17:00',
      days: [{ date: '2026-12-21', label: 'Mon, Dec 21', slots: [{ start: slot, label: '11:00 AM' }] }],
      meetings, blocks: [{ id: 'blk-1', title: 'Team training', kind: 'training', start_at: '2026-12-21T14:00:00.000Z', end_at: '2026-12-21T15:00:00.000Z' }],
    },
  };
}

describe('BookMeetingDialog calendar + reschedule', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
      if (url.startsWith('/api/outreach/booking-availability') && method === 'GET') return json(availability());
      if (url === '/api/outreach/meetings/meet-existing' && method === 'PATCH') {
        const body = JSON.parse(String(init?.body ?? '{}'));
        return json({ meeting: { ...existing, scheduled_at: body.scheduledAt, duration_minutes: body.durationMinutes } });
      }
      if (url === '/api/outreach/meetings' && method === 'POST') {
        return json({ error: 'This agent already has a meeting at that time (Existing call). Reschedule the existing meeting instead of creating a second one.', code: 'MEETING_TIME_CONFLICT', existingMeeting: existing }, 409);
      }
      return json({ error: 'Not found' }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('shows available slots, booked meetings and blocks, and reschedules the existing meeting', async () => {
    render(<Harness><BookMeetingDialog open onClose={() => {}} conversationId="conv-1" defaultTitle="Follow-up with Jane" /></Harness>);
    expect(await screen.findByTestId(`book-meeting-slot-${slot}`)).toBeTruthy();
    expect(screen.queryByTestId('book-meeting-when')).toBeNull();
    expect(screen.getByTestId('book-meeting-existing-meet-existing').textContent).toContain('Existing call');
    expect(screen.getByTestId('book-meeting-blocked-blk-1').textContent).toContain('Team training');
    fireEvent.click(screen.getByTestId('book-meeting-reschedule-meet-existing'));
    expect(screen.getByTestId('book-meeting-reschedule-banner').textContent).toContain('Existing meeting selected');
    fireEvent.click(screen.getByTestId(`book-meeting-slot-${slot}`));
    fireEvent.click(screen.getByTestId('book-meeting-submit'));
    await waitFor(() => expect(screen.getByTestId('book-meeting-success').textContent).toContain('Meeting rescheduled'), { timeout: 3000 });
    const patch = fetchMock.mock.calls.find(([u, i]) => String(u) === '/api/outreach/meetings/meet-existing' && (i?.method ?? 'GET') === 'PATCH');
    expect(JSON.parse(String(patch![1]?.body))).toMatchObject({ scheduledAt: slot, durationMinutes: 30 });
  });

  it('switches to reschedule mode with the existing meeting when the backend rejects a duplicate slot', async () => {
    render(<Harness><BookMeetingDialog open onClose={() => {}} conversationId="conv-1" /></Harness>);
    expect(await screen.findByTestId(`book-meeting-slot-${slot}`)).toBeTruthy();
    fireEvent.click(screen.getByTestId('book-meeting-submit'));
    await waitFor(() => expect(screen.getByTestId('book-meeting-reschedule-banner').textContent).toContain('Existing call'), { timeout: 3000 });
    expect(screen.getByTestId('book-meeting-error').textContent).toContain('Reschedule the existing meeting');
    expect(screen.getByTestId('book-meeting-submit').textContent).toContain('Reschedule meeting');
  });
});
