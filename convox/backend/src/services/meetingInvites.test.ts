import { describe, it, expect, vi } from 'vitest';
import { buildCalendarLinks, buildMeetingIcs, formatMeetingWhen, resolveMailbox } from './meetingInvites';

const meeting = {
  id: '11111111-1111-4111-8111-111111111111',
  title: 'Meeting with Ada Okafor',
  scheduled_at: '2026-12-21T08:00:00.000Z',
  duration_minutes: 30,
  timezone: 'Africa/Lagos',
  location: 'Call +2348012345678',
  notes: 'Discuss the follow-up plan',
  manage_token: '22222222-2222-4222-8222-222222222222',
  ics_sequence: 2,
};

describe('meeting invite .ics', () => {
  it('builds a valid REQUEST invite with UID, sequence, attendee and organizer', () => {
    const ics = buildMeetingIcs({
      meeting,
      agentName: 'Ada Agent',
      agentEmail: 'agent@example.com',
      attendeeName: 'Ada Okafor',
      attendeeEmail: 'ada@example.com',
      rescheduleUrl: 'https://app.convocx.com/#/book/tok?meeting=1&manage=2',
    });
    const unfolded = ics.replace(/\r\n /g, '');
    expect(ics).toContain('BEGIN:VCALENDAR\r\n');
    expect(ics).toContain('METHOD:REQUEST');
    expect(ics).toContain('BEGIN:VEVENT');
    expect(unfolded).toContain(`UID:${meeting.id}@convocx`);
    expect(unfolded).toContain('DTSTART:20261221T080000Z');
    expect(unfolded).toContain('DTEND:20261221T083000Z');
    expect(unfolded).toContain('SEQUENCE:2');
    expect(unfolded).toContain('STATUS:CONFIRMED');
    expect(unfolded).toContain('SUMMARY:Meeting with Ada Okafor');
    expect(unfolded).toContain('ORGANIZER;CN=Ada Agent:mailto:agent@example.com');
    expect(unfolded).toContain('ATTENDEE;CN=Ada Okafor;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:ada@example.com');
    expect(unfolded).toContain('DESCRIPTION:Discuss the follow-up plan\\nHosted by Ada Agent');
    expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true);
  });

  it('uses CANCEL method and escaped text for cancelled meetings', () => {
    const ics = buildMeetingIcs({
      meeting: { ...meeting, title: 'Review, plan; and next steps' },
      method: 'CANCEL',
      agentName: 'Ada Agent',
      agentEmail: 'agent@example.com',
      attendeeName: 'Ada Okafor',
      attendeeEmail: 'ada@example.com',
      rescheduleUrl: 'https://app.convocx.com/#/book/tok',
    });
    expect(ics).toContain('METHOD:CANCEL');
    expect(ics).toContain('STATUS:CANCELLED');
    expect(ics).toContain('SUMMARY:Review\\, plan\\; and next steps');
  });

  it('formats the meeting time in the meeting timezone', () => {
    const text = formatMeetingWhen('2026-12-21T08:00:00.000Z', 'Africa/Lagos');
    expect(text).toContain('December 21, 2026');
    expect(text).toContain('9:00 AM');
    expect(text).toContain('Africa/Lagos');
  });

  it('resolves the workspace email mailbox using only real channels columns', async () => {
    const pg = { query: vi.fn().mockResolvedValueOnce({ rows: [{ id: 'ch-1', name: 'Shared', credentials: {}, account_id: 'acct-1', workspace_id: 'ws-1', created_by: null }] }) };
    const mailbox = await resolveMailbox(pg as never, 'acct-1', 'ws-1');
    expect(mailbox?.id).toBe('ch-1');
    const sql = String(pg.query.mock.calls[0][0]);
    expect(sql).toContain('NULL::uuid AS created_by');
    expect(sql).not.toContain('workspace_id, created_by');
    expect(sql).toContain('platform = \'email\'');
    const failing = { query: vi.fn().mockRejectedValueOnce(new Error('column does not exist')) };
    expect(await resolveMailbox(failing as never, 'acct-1', 'ws-1')).toBeNull();
  });
});

describe('meeting email calendar links', () => {
  it('builds Google, Outlook and .ics download links for the booking', () => {
    const links = buildCalendarLinks({
      meeting,
      bookingToken: 'tok-1234567890',
      frontendUrl: 'https://app.convocx.com',
    });
    expect(links.google).toContain('https://calendar.google.com/calendar/render?');
    expect(links.google).toContain('dates=20261221T080000Z%2F20261221T083000Z');
    expect(links.google).toContain('text=Meeting+with+Ada+Okafor');
    expect(links.outlook).toContain('https://outlook.live.com/calendar/0/deeplink/compose?');
    expect(links.outlook).toContain('startdt=2026-12-21T08%3A00%3A00.000Z');
    expect(links.outlook).toContain('enddt=2026-12-21T08%3A30%3A00.000Z');
    expect(links.ics).toBe('https://app.convocx.com/api/booking/tok-1234567890/meetings/11111111-1111-4111-8111-111111111111/ics?manage=22222222-2222-4222-8222-222222222222');
  });
});
