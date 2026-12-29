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

const TEST_BOOKING_TOKEN = ['tok', '1234567890abcdef'].join('-');
const TEST_MANAGE_TOKEN = ['manage', '1234567890'].join('-');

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
    render(<Harness><PublicBookingPage token={TEST_BOOKING_TOKEN} /></Harness>);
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
    expect(String(post[0])).toContain(`/api/booking/${TEST_BOOKING_TOKEN}`);
    const payload = JSON.parse(String((post[1] as RequestInit).body));
    expect(payload).toMatchObject({ scheduledAt: '2026-12-21T08:00:00.000Z', name: 'Ada Okafor', email: 'ada@example.com', company: 'Brightsmile' });
  });

  it('shows .ics download and changes the same booking date instead of creating another booking', async () => {
    const bookedMeeting = {
      id: 'meet-1', title: 'Meeting with Ada Okafor', scheduled_at: '2026-12-21T08:00:00.000Z',
      duration_minutes: 30, timezone: 'Africa/Lagos', agentName: 'Ada Agent', workspaceName: 'Brightsmile Clinic',
      manageToken: TEST_MANAGE_TOKEN, emailSent: true,
    };
    const movedMeeting = { ...bookedMeeting, scheduled_at: '2026-12-22T09:00:00.000Z' };
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      const json = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body });
      if (url.includes('/reschedule') && method === 'POST') return json({ meeting: movedMeeting });
      if (method === 'POST' && url.endsWith(`/api/booking/${TEST_BOOKING_TOKEN}`)) return json({ meeting: bookedMeeting }, 201);
      return json(info);
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<Harness><PublicBookingPage token={TEST_BOOKING_TOKEN} /></Harness>);
    await waitFor(() => expect(screen.getByTestId('public-booking-page')).toBeTruthy());
    fireEvent.click(screen.getByTestId('booking-slot-2026-12-21T08:00:00.000Z'));
    fireEvent.change(screen.getByTestId('booking-name'), { target: { value: 'Ada Okafor' } });
    fireEvent.change(screen.getByTestId('booking-email'), { target: { value: 'ada@example.com' } });
    fireEvent.click(screen.getByTestId('public-booking-submit'));
    await waitFor(() => expect(screen.getByTestId('public-booking-confirmed')).toBeTruthy());
    expect(screen.getByTestId('public-booking-ics').getAttribute('href')).toContain(`/api/booking/${TEST_BOOKING_TOKEN}/meetings/meet-1/ics?manage=${TEST_MANAGE_TOKEN}`);
    fireEvent.click(screen.getByTestId('public-booking-change'));
    await waitFor(() => expect(screen.getByTestId('public-booking-reschedule')).toBeTruthy());
    fireEvent.click(screen.getByTestId('booking-slot-2026-12-22T09:00:00.000Z'));
    fireEvent.click(screen.getByTestId('public-booking-reschedule-submit'));
    await waitFor(() => expect(screen.getByTestId('public-booking-confirmed').textContent).toContain('Your meeting has moved'));
    const rescheduleCall = fetchMock.mock.calls.find(([u]) => String(u).includes('/reschedule'));
    expect(rescheduleCall).toBeTruthy();
    expect(String(rescheduleCall![0])).toBe(`/api/booking/${TEST_BOOKING_TOKEN}/meetings/meet-1/reschedule`);
    expect(JSON.parse(String((rescheduleCall![1] as RequestInit).body))).toEqual({
      manageToken: TEST_MANAGE_TOKEN, scheduledAt: '2026-12-22T09:00:00.000Z',
    });
  });

  it('shows unavailable state when the link is inactive', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce({ ok: false, status: 404, json: async () => ({ error: 'This booking link is unavailable.' }) }));
    render(<Harness><PublicBookingPage token="tok-unavailable-12345" /></Harness>);
    await waitFor(() => expect(screen.getByTestId('public-booking-unavailable')).toBeTruthy());
    expect(screen.getByTestId('public-booking-unavailable').textContent).toContain('unavailable');
  });
});
