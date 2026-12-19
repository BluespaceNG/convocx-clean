/**
 * Quick meeting booking / rescheduling dialog used from the inbox conversation
 * and from a live call on Phone & QA. Shows the current agent's real calendar:
 * open slots, non-working days, leave/blocks, and only existing meetings for
 * the customer being handled. If that customer already has a meeting with this
 * agent, the dialog opens in reschedule mode instead of creating a duplicate.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button, useToast } from '@astryxdesign/core';
import { api, ApiError } from './api';
import { useAuth } from './auth';
import type { AgentBookingAvailability, AgentBookingBlock, AgentBookingMeeting, PublicBookingSlot } from './types';

function timeInZone(iso: string, timezone: string): string {
  try {
    return new Intl.DateTimeFormat([], { hour: 'numeric', minute: '2-digit', timeZone: timezone }).format(new Date(iso));
  } catch {
    return new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  }
}

function dayKeyInZone(iso: string, timezone: string): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: timezone }).formatToParts(new Date(iso));
    const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
    return `${get('year')}-${get('month')}-${get('day')}`;
  } catch {
    return new Date(iso).toISOString().slice(0, 10);
  }
}

function dayLabelInZone(iso: string, timezone: string): string {
  try {
    return new Intl.DateTimeFormat([], { weekday: 'short', month: 'short', day: 'numeric', timeZone: timezone }).format(new Date(iso));
  } catch {
    return new Date(iso).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
  }
}

function fullWhen(iso: string, timezone: string): string {
  try {
    return new Intl.DateTimeFormat([], {
      weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: timezone,
    }).format(new Date(iso));
  } catch {
    return new Date(iso).toLocaleString();
  }
}

interface CalendarDay {
  date: string;
  label: string;
  slots: PublicBookingSlot[];
  meetings: AgentBookingMeeting[];
  blocks: AgentBookingBlock[];
  isWorkingDay: boolean;
  status: string;
  windowStart?: string;
  windowEnd?: string;
}

export interface BookMeetingDialogProps {
  open: boolean;
  onClose: () => void;
  conversationId?: string | null;
  contactId?: string | null;
  leadId?: string | null;
  defaultTitle?: string;
  defaultNotes?: string;
  onBooked?: (meeting: Record<string, unknown>) => void;
}

export function BookMeetingDialog({
  open, onClose, conversationId, contactId, leadId, defaultTitle, defaultNotes, onBooked,
}: BookMeetingDialogProps) {
  const toast = useToast();
  const { user } = useAuth();
  const [availability, setAvailability] = useState<AgentBookingAvailability | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedSlot, setSelectedSlot] = useState<{ start: string; label: string; dayLabel: string } | null>(null);
  const [duration, setDuration] = useState(30);
  const [title, setTitle] = useState(defaultTitle ?? '');
  const [notes, setNotes] = useState(defaultNotes ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [rescheduleTarget, setRescheduleTarget] = useState<AgentBookingMeeting | null>(null);

  const loadAvailability = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await api.getBookingAvailability({
        userId: user?.id,
        leadId: leadId || undefined,
        contactId: contactId || undefined,
        conversationId: conversationId || undefined,
      });
      setAvailability(res.availability);
      const existing = res.availability.meetings ?? [];
      if (existing.length > 0) {
        // Same customer already has a meeting with this agent: reschedule that
        // meeting instead of showing a new-booking form.
        const target = existing[0];
        setRescheduleTarget(target);
        setDuration(Math.max(5, Math.min(240, Number(target.duration_minutes) || 30)));
        setSelectedSlot(null);
      } else {
        setRescheduleTarget(null);
        const preferredDuration = res.availability.slotMinutes || 30;
        setDuration(preferredDuration);
        const day = res.availability.calendarDays
          ? [...res.availability.calendarDays].sort((a, b) => a.date.localeCompare(b.date)).find((d) => d.slots.length > 0)
          : res.availability.days.find((d) => d.slots.length > 0);
        const first = day?.slots[0] ?? null;
        setSelectedSlot(first ? { start: first.start, label: first.label, dayLabel: day?.label ?? '' } : null);
      }
    } catch (err: unknown) {
      setLoadError(err instanceof Error ? err.message : 'Could not load the agent calendar');
      setAvailability(null);
      setSelectedSlot(null);
    } finally {
      setLoading(false);
    }
  }, [user?.id, leadId, contactId, conversationId]);

  useEffect(() => {
    if (!open) return;
    setTitle(defaultTitle ?? '');
    setNotes(defaultNotes ?? '');
    setError(null);
    setSuccess(null);
    setRescheduleTarget(null);
    setSelectedSlot(null);
    setDuration(30);
    void loadAvailability();
  }, [open, defaultTitle, defaultNotes, loadAvailability]);

  const calendarDays = useMemo<CalendarDay[]>(() => {
    if (!availability) return [];
    const tz = availability.timezone || 'UTC';
    const byDate = new Map<string, CalendarDay>();
    if (availability.calendarDays?.length) {
      for (const d of availability.calendarDays) {
        byDate.set(d.date, {
          date: d.date, label: d.label, slots: [...d.slots], meetings: [], blocks: [...(d.blocks ?? [])],
          isWorkingDay: d.isWorkingDay !== false, status: d.status || (d.slots.length ? 'open' : 'full'),
          windowStart: d.windowStart || availability.windowStart, windowEnd: d.windowEnd || availability.windowEnd,
        });
      }
    } else {
      for (const d of availability.days) {
        byDate.set(d.date, {
          date: d.date, label: d.label, slots: [...d.slots], meetings: [], blocks: [],
          isWorkingDay: true, status: d.slots.length ? 'open' : 'full',
          windowStart: availability.windowStart, windowEnd: availability.windowEnd,
        });
      }
    }
    const ensureDay = (iso: string): CalendarDay => {
      const date = dayKeyInZone(iso, tz);
      let day = byDate.get(date);
      if (!day) {
        day = {
          date, label: dayLabelInZone(iso, tz), slots: [], meetings: [], blocks: [],
          isWorkingDay: false, status: 'non_working',
          windowStart: availability.windowStart, windowEnd: availability.windowEnd,
        };
        byDate.set(date, day);
      }
      return day;
    };
    for (const m of availability.meetings ?? []) ensureDay(m.scheduled_at).meetings.push(m);
    if (!availability.calendarDays?.length) {
      for (const b of availability.blocks ?? []) ensureDay(b.start_at).blocks.push(b);
    }
    for (const day of byDate.values()) {
      day.meetings.sort((a, b) => new Date(a.scheduled_at).getTime() - new Date(b.scheduled_at).getTime());
      day.slots.sort((a, b) => new Date(a.start).getTime() - new Date(b.start).getTime());
    }
    return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
  }, [availability]);

  if (!open) return null;

  const startReschedule = (meeting: AgentBookingMeeting) => {
    setRescheduleTarget(meeting);
    setSelectedSlot(null);
    setDuration(Math.max(5, Math.min(240, Number(meeting.duration_minutes) || 30)));
    setError(null);
    setSuccess(null);
  };

  const submit = async () => {
    setError(null);
    setSuccess(null);
    if (!availability) { setError('Load the agent calendar first.'); return; }
    if (!selectedSlot) { setError('Pick an available time slot from the calendar first.'); return; }
    const date = new Date(selectedSlot.start);
    if (Number.isNaN(date.getTime()) || date.getTime() <= Date.now()) {
      setError('Choose a future time slot from the calendar.');
      return;
    }
    setBusy(true);
    try {
      if (rescheduleTarget) {
        const res = await api.updateMeeting(rescheduleTarget.id, {
          scheduledAt: selectedSlot.start,
          durationMinutes: Math.max(5, Math.min(240, Number(duration) || rescheduleTarget.duration_minutes || 30)),
        });
        const meeting = res.meeting as unknown as Record<string, unknown>;
        const label = fullWhen(selectedSlot.start, availability.timezone);
        setSuccess(`Meeting rescheduled to ${label}`);
        toast({ body: `Meeting rescheduled to ${label}` });
        onBooked?.(meeting);
        await loadAvailability();
        return;
      }
      const res = await api.createMeeting({
        scheduledAt: selectedSlot.start,
        durationMinutes: Math.max(5, Math.min(240, Number(duration) || availability.slotMinutes || 30)),
        title: title.trim() || undefined,
        notes: notes.trim() || undefined,
        conversationId: conversationId || undefined,
        contactId: contactId || undefined,
        leadId: leadId || undefined,
        assignedTo: user?.id || undefined,
        timezone: availability.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
      });
      const meeting = res.meeting as unknown as Record<string, unknown>;
      const label = fullWhen(selectedSlot.start, availability.timezone);
      setSuccess(`Meeting booked for ${label}`);
      toast({ body: `Meeting booked for ${label}` });
      onBooked?.(meeting);
      await loadAvailability();
    } catch (err: unknown) {
      const body = err instanceof ApiError && err.body && typeof err.body === 'object' ? err.body as Record<string, unknown> : null;
      if (err instanceof ApiError && err.status === 409 && body?.code === 'MEETING_CUSTOMER_ALREADY_BOOKED' && body?.existingMeeting) {
        const existing = body.existingMeeting as AgentBookingMeeting;
        setRescheduleTarget(existing);
        setDuration(Math.max(5, Math.min(240, Number(existing.duration_minutes) || 30)));
        setSelectedSlot(null);
        setError(`${err.message} Pick a new time above to reschedule it.`);
      } else {
        const msg = err instanceof Error ? err.message : 'Could not book meeting';
        setError(msg);
        toast({ body: msg, type: 'error' });
        if (err instanceof ApiError && err.status === 409) {
          await loadAvailability();
          setError(msg);
        }
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="ccx-bookmeeting__overlay" role="dialog" aria-modal="true" aria-label="Book meeting" data-testid="book-meeting-dialog">
      <div className="ccx-bookmeeting__panel">
        <div className="ccx-bookmeeting__head">
          <div>
            <strong>{rescheduleTarget ? 'Reschedule this customer’s meeting' : 'Book a meeting'}</strong>
            <span>
              {availability
                ? `${availability.agentName}'s calendar · ${availability.timezone}. Open slots are selectable; non-working days and leave blocks are marked unavailable.`
                : 'Loading the agent calendar and open times.'}
            </span>
          </div>
          <button type="button" className="ccx-bookmeeting__close" onClick={onClose} aria-label="Close" data-testid="book-meeting-close">×</button>
        </div>

        {loading ? (
          <div className="ccx-bookmeeting__state" data-testid="book-meeting-loading">Loading open times…</div>
        ) : loadError ? (
          <div className="ccx-bookmeeting__state ccx-bookmeeting__state--error" role="alert" data-testid="book-meeting-load-error">
            {loadError}
            <Button label="Retry" variant="ghost" size="sm" onClick={() => void loadAvailability()} data-testid="book-meeting-retry" />
          </div>
        ) : availability ? (
          <div className="ccx-bookmeeting__grid">
            <section className="ccx-bookmeeting__calendar" aria-label="Agent calendar availability" data-testid="book-meeting-calendar">
              {calendarDays.length === 0 ? (
                <div className="ccx-bookmeeting__state" data-testid="book-meeting-no-slots">
                  No calendar days available. Update the agent’s availability in Growth → Calendar.
                </div>
              ) : calendarDays.map((day) => (
                <div
                  key={day.date}
                  className={`ccx-bookmeeting__day${!day.isWorkingDay || day.status === 'blocked' ? ' is-blocked' : ''}`}
                  data-testid={`book-meeting-day-${day.date}`}
                  data-day-status={day.status}
                >
                  <div className="ccx-bookmeeting__day-head">
                    <h4>{day.label}</h4>
                    {day.windowStart && day.windowEnd && (
                      <span>{day.windowStart}-{day.windowEnd} {availability.timezone}</span>
                    )}
                  </div>
                  {day.slots.length > 0 && (
                    <div className="ccx-bookmeeting__slots">
                      {day.slots.map((slot) => (
                        <button
                          key={slot.start}
                          type="button"
                          className={`ccx-bookmeeting__slot${selectedSlot?.start === slot.start ? ' is-active' : ''}`}
                          aria-pressed={selectedSlot?.start === slot.start}
                          onClick={() => { setSelectedSlot({ start: slot.start, label: slot.label, dayLabel: day.label }); setError(null); setSuccess(null); }}
                          data-testid={`book-meeting-slot-${slot.start}`}
                        >
                          {slot.label}
                        </button>
                      ))}
                    </div>
                  )}
                  {day.meetings.map((m) => (
                    <div
                      key={m.id}
                      className={`ccx-bookmeeting__booked${rescheduleTarget?.id === m.id ? ' is-target' : ''}`}
                      data-testid={`book-meeting-existing-${m.id}`}
                    >
                      <span>
                        <strong>Booked {timeInZone(m.scheduled_at, m.timezone || availability.timezone)}</strong>
                        {' · '}{m.title}
                      </span>
                      <button
                        type="button"
                        className="ccx-bookmeeting__reschedule-btn"
                        onClick={() => startReschedule(m)}
                        data-testid={`book-meeting-reschedule-${m.id}`}
                      >
                        {rescheduleTarget?.id === m.id ? 'Rescheduling' : 'Reschedule'}
                      </button>
                    </div>
                  ))}
                  {day.blocks.map((b) => (
                    <div key={b.id} className="ccx-bookmeeting__blocked" data-testid={`book-meeting-blocked-${b.id}`}>
                      Blocked · {b.title} · {timeInZone(b.start_at, availability.timezone)}-{timeInZone(b.end_at, availability.timezone)}
                    </div>
                  ))}
                  {day.status === 'non_working' && (
                    <div className="ccx-bookmeeting__day-empty" data-testid={`book-meeting-day-closed-${day.date}`}>Not a working day</div>
                  )}
                  {day.isWorkingDay && day.slots.length === 0 && day.blocks.length === 0 && (
                    <div className="ccx-bookmeeting__day-empty" data-testid={`book-meeting-day-full-${day.date}`}>No open times (booked or outside working hours)</div>
                  )}
                  {day.isWorkingDay && day.slots.length === 0 && day.blocks.length > 0 && (
                    <div className="ccx-bookmeeting__day-empty" data-testid={`book-meeting-day-blocked-${day.date}`}>Unavailable due to calendar block</div>
                  )}
                </div>
              ))}
            </section>

            <section className="ccx-bookmeeting__form">
              {rescheduleTarget && (
                <div className="ccx-bookmeeting__banner" data-testid="book-meeting-reschedule-banner">
                  <strong>This customer already has a meeting with this agent: {rescheduleTarget.title}</strong>
                  <span>
                    Currently {fullWhen(rescheduleTarget.scheduled_at, rescheduleTarget.timezone || availability.timezone)}.
                    Pick a new open slot on the left to reschedule this same meeting. A second meeting cannot be booked for this customer with the same agent.
                  </span>
                </div>
              )}
              <div className="ccx-bookmeeting__selected" data-testid="book-meeting-selected">
                {selectedSlot ? (
                  <><strong>{selectedSlot.dayLabel}</strong><span>{fullWhen(selectedSlot.start, availability.timezone)}</span></>
                ) : (
                  <span>{rescheduleTarget ? 'Pick a new open time slot to reschedule the existing meeting.' : 'Pick an open time slot from the calendar.'}</span>
                )}
              </div>
              {!rescheduleTarget && (
                <>
                  <label className="ccx-bookmeeting__field">
                    <span>Title (optional)</span>
                    <input type="text" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Follow-up call with Ada" data-testid="book-meeting-title" />
                  </label>
                  <label className="ccx-bookmeeting__field">
                    <span>Notes for the meeting (optional)</span>
                    <textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="What to cover on the call" data-testid="book-meeting-notes" />
                  </label>
                </>
              )}
              {rescheduleTarget && (
                <div className="ccx-bookmeeting__row">
                  <label className="ccx-bookmeeting__field">
                    <span>Duration (minutes)</span>
                    <input type="number" min={5} max={240} value={duration} onChange={(e) => setDuration(Math.max(5, Math.min(240, Number(e.target.value) || 30)))} data-testid="book-meeting-duration" />
                  </label>
                </div>
              )}
              {error && <p className="ccx-bookmeeting__error" role="alert" data-testid="book-meeting-error">{error}</p>}
              {success && <p className="ccx-bookmeeting__success" data-testid="book-meeting-success">{success}</p>}
              <div className="ccx-bookmeeting__actions">
                <Button label="Close" variant="ghost" onClick={onClose} data-testid="book-meeting-cancel" />
                <Button
                  label={busy ? (rescheduleTarget ? 'Rescheduling…' : 'Booking…') : rescheduleTarget ? 'Reschedule meeting' : 'Book meeting'}
                  variant="primary"
                  isDisabled={busy || !selectedSlot}
                  onClick={() => void submit()}
                  data-testid="book-meeting-submit"
                />
              </div>
              <p className="ccx-bookmeeting__hint">
                Only this customer’s meeting with the selected agent appears here. Other bookings, leave blocks and non-working days simply make slots unavailable.
              </p>
            </section>
          </div>
        ) : (
          <div className="ccx-bookmeeting__state" data-testid="book-meeting-unavailable">Calendar unavailable. Close and try again.</div>
        )}
      </div>
    </div>
  );
}
