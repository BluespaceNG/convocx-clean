/**
 * Meeting invite emails + .ics attachments for public bookings and
 * reschedules. Sends from the workspace's connected shared mailbox with the
 * assigned agent's display name on the From header, so the customer gets a
 * normal calendar invite they can add to their personal calendar.
 */
import type { Db } from './conversations';
import { config } from '../config';
import { logger } from '../config/logger';
import { decryptCredentials } from '../utils/crypto';
import { sendTransactionalEmail, type EmailChannelRow } from './emailIngest';

export interface InviteMeeting {
  id: string;
  title: string;
  scheduled_at: string | Date;
  duration_minutes: number;
  timezone: string;
  location?: string | null;
  notes?: string | null;
  assigned_to?: string | null;
  manage_token?: string;
  ics_sequence?: number;
}

export interface InviteBuildInput {
  meeting: InviteMeeting;
  method?: 'REQUEST' | 'CANCEL';
  agentName: string;
  agentEmail: string;
  attendeeName: string;
  attendeeEmail: string;
  rescheduleUrl: string;
  now?: Date;
}

function icsDate(value: string | Date): string {
  const d = value instanceof Date ? value : new Date(value);
  return d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

function foldIcsLine(line: string): string {
  if (line.length <= 75) return line;
  const chunks: string[] = [];
  let rest = line;
  while (rest.length > 75) {
    chunks.push(rest.slice(0, 75));
    rest = rest.slice(75);
  }
  chunks.push(rest);
  return chunks.map((chunk, i) => (i === 0 ? chunk : ` ${chunk}`)).join('\r\n');
}

export function buildMeetingIcs(input: InviteBuildInput): string {
  const start = new Date(input.meeting.scheduled_at);
  const end = new Date(start.getTime() + Math.max(5, Number(input.meeting.duration_minutes) || 30) * 60_000);
  const sequence = Math.max(0, Number(input.meeting.ics_sequence) || 0);
  const method = input.method ?? 'REQUEST';
  const status = method === 'CANCEL' ? 'CANCELLED' : 'CONFIRMED';
  const descriptionParts = [
    input.meeting.notes?.trim() || '',
    `Hosted by ${input.agentName}`,
    method === 'CANCEL' ? '' : `Reschedule or view details: ${input.rescheduleUrl}`,
  ].filter(Boolean);
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//ConvoCX//Growth Meetings//EN',
    'CALSCALE:GREGORIAN',
    `METHOD:${method}`,
    'BEGIN:VEVENT',
    `UID:${escapeIcsText(input.meeting.id)}@convocx`,
    `DTSTAMP:${icsDate(input.now ?? new Date())}`,
    `DTSTART:${icsDate(start)}`,
    `DTEND:${icsDate(end)}`,
    `SEQUENCE:${sequence}`,
    `STATUS:${status}`,
    `SUMMARY:${escapeIcsText(input.meeting.title || 'Meeting')}`,
    `DESCRIPTION:${escapeIcsText(descriptionParts.join('\n'))}`,
    input.meeting.location ? `LOCATION:${escapeIcsText(input.meeting.location)}` : '',
    `URL:${escapeIcsText(input.rescheduleUrl)}`,
    `ORGANIZER;CN=${escapeIcsText(input.agentName)}:mailto:${input.agentEmail}`,
    `ATTENDEE;CN=${escapeIcsText(input.attendeeName)};ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:${input.attendeeEmail}`,
    'BEGIN:VALARM',
    'TRIGGER:-PT15M',
    'ACTION:DISPLAY',
    `DESCRIPTION:${escapeIcsText(`Reminder: ${input.meeting.title || 'Meeting'}`)}`,
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ].filter(Boolean);
  return lines.map(foldIcsLine).join('\r\n') + '\r\n';
}

function compactIcsUtc(value: string | Date): string {
  const d = value instanceof Date ? value : new Date(value);
  return d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

/** Clickable add-to-calendar links for meeting confirmation emails. The .ics
 *  link is the same UID/sequence as the attachment, so re-importing updates
 *  the calendar entry instead of creating a duplicate. */
export function buildCalendarLinks(input: {
  meeting: InviteMeeting;
  bookingToken: string;
  frontendUrl?: string;
}): { google: string; outlook: string; ics: string; startIso: string; endIso: string } {
  const start = new Date(input.meeting.scheduled_at);
  const end = new Date(start.getTime() + Math.max(5, Number(input.meeting.duration_minutes) || 30) * 60_000);
  const title = input.meeting.title || 'Meeting';
  const details = [input.meeting.notes?.trim(), input.meeting.timezone ? `Time zone: ${input.meeting.timezone}` : '']
    .filter(Boolean).join('\n');
  const location = input.meeting.location?.trim() || '';
  const googleParams = new URLSearchParams({
    action: 'TEMPLATE',
    text: title,
    dates: `${compactIcsUtc(start)}/${compactIcsUtc(end)}`,
    details,
  });
  if (location) googleParams.set('location', location);
  const outlookParams = new URLSearchParams({
    path: '/calendar/action/compose',
    rru: 'addevent',
    subject: title,
    startdt: start.toISOString(),
    enddt: end.toISOString(),
    body: details,
  });
  if (location) outlookParams.set('location', location);
  const base = String(input.frontendUrl || config.frontendUrl || 'https://app.convocx.com').replace(/\/$/, '');
  const ics = `${base}/api/booking/${encodeURIComponent(input.bookingToken)}/meetings/${encodeURIComponent(input.meeting.id)}/ics?manage=${encodeURIComponent(input.meeting.manage_token ?? '')}`;
  return {
    google: `https://calendar.google.com/calendar/render?${googleParams.toString()}`,
    outlook: `https://outlook.live.com/calendar/0/deeplink/compose?${outlookParams.toString()}`,
    ics,
    startIso: start.toISOString(),
    endIso: end.toISOString(),
  };
}

export function formatMeetingWhen(iso: string | Date, timezone: string): string {
  const d = iso instanceof Date ? iso : new Date(iso);
  try {
    return new Intl.DateTimeFormat('en-US', {
      weekday: 'long', month: 'long', day: 'numeric', year: 'numeric',
      hour: 'numeric', minute: '2-digit', timeZone: timezone || 'UTC',
    }).format(d) + ` (${timezone || 'UTC'})`;
  } catch {
    return `${d.toUTCString()}`;
  }
}

export function bookingManageUrl(bookingToken: string, meeting: InviteMeeting): string {
  const base = String(config.frontendUrl || 'https://app.convocx.com').replace(/\/$/, '');
  return `${base}/#/book/${encodeURIComponent(bookingToken)}?meeting=${encodeURIComponent(meeting.id)}&manage=${encodeURIComponent(meeting.manage_token ?? '')}`;
}

export async function resolveMailbox(pg: Db, accountId: string, workspaceId: string | null): Promise<EmailChannelRow | null> {
  try {
    const { rows } = await pg.query<EmailChannelRow>(
      `SELECT id, name, credentials, account_id, workspace_id, NULL::uuid AS created_by, platform_metadata
       FROM channels
       WHERE account_id = $1 AND workspace_id IS NOT DISTINCT FROM $2::uuid
         AND platform = 'email' AND is_active = TRUE
       ORDER BY created_at ASC LIMIT 1`,
      [accountId, workspaceId],
    );
    return rows[0] ?? null;
  } catch {
    return null;
  }
}

export async function sendMeetingInviteEmail(
  pg: Db,
  opts: {
    accountId: string;
    workspaceId: string | null;
    bookingToken: string;
    meeting: InviteMeeting;
    attendeeName: string;
    attendeeEmail: string;
    method?: 'REQUEST' | 'CANCEL';
    rescheduled?: boolean;
    workspaceName?: string;
  },
): Promise<{ sent: boolean; reason?: string; rescheduleUrl: string; ics: string }> {
  const rescheduleUrl = bookingManageUrl(opts.bookingToken, opts.meeting);
  let agentName = 'Your host';
  let agentEmail = '';
  if (opts.meeting.assigned_to) {
    try {
      const agent = await pg.query<{ display_name: string | null; email: string }>(
        'SELECT display_name, email FROM users WHERE id = $1::uuid LIMIT 1',
        [opts.meeting.assigned_to],
      );
      if (agent.rows[0]) {
        agentName = (agent.rows[0].display_name || agent.rows[0].email || 'Your host').trim();
        agentEmail = agent.rows[0].email || '';
      }
    } catch {
      /* fall back to defaults */
    }
  }
  const ics = buildMeetingIcs({
    meeting: opts.meeting,
    method: opts.method ?? 'REQUEST',
    agentName,
    agentEmail: agentEmail || 'no-reply@convocx.com',
    attendeeName: opts.attendeeName,
    attendeeEmail: opts.attendeeEmail,
    rescheduleUrl,
  });

  const mailbox = await resolveMailbox(pg, opts.accountId, opts.workspaceId);
  if (!mailbox) return { sent: false, reason: 'NO_MAILBOX', rescheduleUrl, ics };
  try {
    let organizerEmail = agentEmail;
    try {
      const creds = decryptCredentials(mailbox.credentials) as Record<string, string>;
      organizerEmail = creds.email || organizerEmail;
    } catch {
      /* keep agent email */
    }
    const finalIcs = buildMeetingIcs({
      meeting: opts.meeting,
      method: opts.method ?? 'REQUEST',
      agentName,
      agentEmail: organizerEmail || agentEmail || 'no-reply@convocx.com',
      attendeeName: opts.attendeeName,
      attendeeEmail: opts.attendeeEmail,
      rescheduleUrl,
    });
    const when = formatMeetingWhen(opts.meeting.scheduled_at, opts.meeting.timezone);
    const calendarLinks = buildCalendarLinks({
      meeting: opts.meeting,
      bookingToken: opts.bookingToken,
    });
    const firstName = opts.attendeeName.trim().split(/\s+/)[0] || 'there';
    const subject = opts.rescheduled
      ? `Meeting rescheduled: ${opts.meeting.title}`
      : `Meeting confirmed: ${opts.meeting.title}`;
    const bodyLines = [
      `Hi ${firstName},`,
      '',
      opts.rescheduled
        ? `Your meeting has been moved to ${when}.`
        : `Your meeting is confirmed for ${when}.`,
      `Duration: ${Math.max(5, Number(opts.meeting.duration_minutes) || 30)} minutes`,
      opts.meeting.location ? `Location: ${opts.meeting.location}` : '',
      `Host: ${agentName}${opts.workspaceName ? `, ${opts.workspaceName}` : ''}`,
      '',
      'Add this meeting to your calendar:',
      `Google Calendar: ${calendarLinks.google}`,
      `Outlook Calendar: ${calendarLinks.outlook}`,
      `Apple or other calendar (.ics download): ${calendarLinks.ics}`,
      '',
      'The calendar invite is also attached to this email.',
      `Need a different time? You can change this booking here: ${rescheduleUrl}`,
      '',
      'Thanks,',
      agentName,
    ].filter((line, i, arr) => line !== '' || (i > 0 && arr[i - 1] !== ''));
    const result = await sendTransactionalEmail(mailbox, {
      to: opts.attendeeEmail,
      subject,
      body: bodyLines.join('\n'),
      senderName: agentName,
      attachments: [{ filename: 'meeting.ics', contentType: 'text/calendar; method=REQUEST; charset=UTF-8', data: Buffer.from(finalIcs, 'utf8') }],
    });
    await pg.query(
      'UPDATE outreach_meetings SET confirmation_sent_at = NOW(), updated_at = NOW() WHERE id = $1::uuid',
      [opts.meeting.id],
    ).catch(() => undefined);
    logger.info({ meetingId: opts.meeting.id, messageId: result.messageId, rescheduled: Boolean(opts.rescheduled) }, 'Meeting invite email sent');
    return { sent: true, rescheduleUrl, ics: finalIcs };
  } catch (err) {
    logger.warn({ err, meetingId: opts.meeting.id }, 'Meeting invite email failed; booking still succeeds');
    return { sent: false, reason: err instanceof Error ? err.message : 'EMAIL_FAILED', rescheduleUrl, ics };
  }
}
