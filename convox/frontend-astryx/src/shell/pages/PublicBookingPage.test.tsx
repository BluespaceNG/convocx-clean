import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { Theme } from '@astryxdesign/core';
import { convocx } from '../../theme/convocx';
import { PublicBookingPage } from './PublicBookingPage';

function Harness({ children }: { children: React.ReactNode }) {
  return <Theme theme={convocx} mode="light">{children}</Theme>;
}

const info = {
  agentName: 'Ada Agent',
  workspaceName: 'Brightsmile Clinic',
  timezone: 'Africa/Lagos',
  slotMinutes: 30,
  openDays: [1, 2, 3, 4, 5],
  windowStart: '09:00',
  windowEnd: '11:00',
  days: [
    { date: '2026-12-21', label: 'Mon, Dec 21', slots: [{ start: '2026-12-21T08:00:00.000Z', label: '09:00' }, { start: '2026-12-21T08:30:00.000Z', label: '09:30' }] },
    { date: '2026-12-22', label: 'Tue, Dec 22', slots: [{ start: '2026-12-22T09:00:00.000Z', label: '10:00' }] },
  ],
};

describe('PublicBookingPage', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => vi.unstubAllGlobals());

  it('loads slots, picks a time, submits the booking and shows confirmation', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => info })
      .mockResolvedValueOnce({
        ok: true, status: 201,
        json: async () => ({
          meeting: {
            id: 'meet-1', title: 'Meeting with Ada Okafor', scheduled_at: '2026-12-21T08:00:00.000Z',
            duration_minutes: 30, timezone: 'Africa/Lagos', agentName: 'Ada Agent', workspaceName: 'Brightsmile Clinic',
          },
        }),
      })
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => info });
    vi.stubGlobal('fetch', fetchMock);
    render(<Harness><PublicBookingPage token="tok-1234567890abcdef" /></Harness>);
    await waitFor(() => expect(screen.getByTestId('public-booking-page')).toBeTruthy());
    expect(screen.getByText(/Book a time with Ada Agent/)).toBeTruthy();
    fireEvent.click(screen.getByTestId('booking-slot-2026-12-21T08:00:00.000Z'));
    expect(screen.getByTestId('public-booking-selected').textContent).toContain('Mon, Dec 21');
    fireEvent.change(screen.getByTestId('booking-name'), { target: { value: 'Ada Okafor' } });
    fireEvent.change(screen.getByTestId('booking-email'), { target: { value: 'ada@example.com' } });
    fireEvent.change(screen.getByTestId('booking-company'), { target: { value: 'Brightsmile' } });
    fireEvent.click(screen.getByTestId('public-booking-submit'));
    await waitFor(() => expect(screen.getByTestId('public-booking-confirmed')).toBeTruthy());
    expect(screen.getByTestId('public-booking-confirmed').textContent).toContain('You’re all set, Ada');
    expect(screen.getByTestId('public-booking-confirmed').textContent).toContain('Brightsmile Clinic');
    const post = fetchMock.mock.calls[1];
    expect(String(post[0])).toContain('/api/booking/tok-1234567890abcdef');
    const payload = JSON.parse(String((post[1] as RequestInit).body));
    expect(payload).toMatchObject({ scheduledAt: '2026-12-21T08:00:00.000Z', name: 'Ada Okafor', email: 'ada@example.com', company: 'Brightsmile' });
  });

  it('shows unavailable state when the link is inactive', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce({ ok: false, status: 404, json: async () => ({ error: 'This booking link is unavailable.' }) }));
    render(<Harness><PublicBookingPage token="tok-unavailable-12345" /></Harness>);
    await waitFor(() => expect(screen.getByTestId('public-booking-unavailable')).toBeTruthy());
    expect(screen.getByTestId('public-booking-unavailable').textContent).toContain('unavailable');
  });
});
