import { describe, it, expect } from 'vitest';
import { buildMeetingIcs, formatMeetingWhen } from './meetingInvites';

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
});
