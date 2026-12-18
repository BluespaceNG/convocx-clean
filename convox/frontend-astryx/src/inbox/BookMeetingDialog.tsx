/**
 * Quick meeting booking dialog used from the inbox conversation and from a
 * live call on Phone & QA. Creates a Growth calendar meeting linked to the
 * conversation and/or contact, assigned to the current user by default.
 */
import { useEffect, useState } from 'react';
import { Button, useToast } from '@astryxdesign/core';
import { api } from './api';

function roundNextHour(): string {
  const d = new Date(Date.now() + 60 * 60_000);
  d.setMinutes(0, 0, 0);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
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
  const [when, setWhen] = useState(roundNextHour);
  const [duration, setDuration] = useState(30);
  const [title, setTitle] = useState(defaultTitle ?? '');
  const [notes, setNotes] = useState(defaultNotes ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setWhen(roundNextHour());
    setDuration(30);
    setTitle(defaultTitle ?? '');
    setNotes(defaultNotes ?? '');
    setError(null);
    setSuccess(null);
  }, [open, defaultTitle, defaultNotes]);

  if (!open) return null;

  const submit = async () => {
    setError(null);
    setSuccess(null);
    if (!when) { setError('Choose a date and time.'); return; }
    const date = new Date(when);
    if (Number.isNaN(date.getTime())) { setError('Choose a valid date and time.'); return; }
    if (date.getTime() <= Date.now()) { setError('Meeting time must be in the future.'); return; }
    setBusy(true);
    try {
      const res = await api.createMeeting({
        scheduledAt: date.toISOString(),
        durationMinutes: Math.max(5, Math.min(240, Number(duration) || 30)),
        title: title.trim() || undefined,
        notes: notes.trim() || undefined,
        conversationId: conversationId || undefined,
        contactId: contactId || undefined,
        leadId: leadId || undefined,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
      });
      const meeting = res.meeting as unknown as Record<string, unknown>;
      const label = date.toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
      setSuccess(`Meeting booked for ${label}`);
      toast({ body: `Meeting booked for ${label}` });
      onBooked?.(meeting);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Could not book meeting';
      setError(msg);
      toast({ body: msg, type: 'error' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="ccx-bookmeeting__overlay" role="dialog" aria-modal="true" aria-label="Book meeting" data-testid="book-meeting-dialog">
      <div className="ccx-bookmeeting__panel">
        <div className="ccx-bookmeeting__head">
          <div>
            <strong>Book a meeting</strong>
            <span>Creates a meeting on your Growth calendar and links this customer. We check the agent's blocked dates, existing meetings and working hours before booking.</span>
          </div>
          <button type="button" className="ccx-bookmeeting__close" onClick={onClose} aria-label="Close" data-testid="book-meeting-close">×</button>
        </div>
        <div className="ccx-bookmeeting__row">
          <label className="ccx-bookmeeting__field">
            <span>Date and time</span>
            <input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} data-testid="book-meeting-when" />
          </label>
          <label className="ccx-bookmeeting__field">
            <span>Duration (minutes)</span>
            <input type="number" min={5} max={240} value={duration} onChange={(e) => setDuration(Math.max(5, Math.min(240, Number(e.target.value) || 30)))} data-testid="book-meeting-duration" />
          </label>
        </div>
        <label className="ccx-bookmeeting__field">
          <span>Title (optional)</span>
          <input type="text" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Follow-up call with Ada" data-testid="book-meeting-title" />
        </label>
        <label className="ccx-bookmeeting__field">
          <span>Notes for the meeting (optional)</span>
          <textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="What to cover on the call" data-testid="book-meeting-notes" />
        </label>
        {error && <p className="ccx-bookmeeting__error" role="alert" data-testid="book-meeting-error">{error}</p>}
        {success && <p className="ccx-bookmeeting__success" data-testid="book-meeting-success">{success}</p>}
        <div className="ccx-bookmeeting__actions">
          <Button label="Cancel" variant="ghost" onClick={onClose} data-testid="book-meeting-cancel" />
          <Button label={busy ? 'Booking…' : 'Book meeting'} variant="primary" isDisabled={busy} onClick={() => void submit()} data-testid="book-meeting-submit" />
        </div>
      </div>
    </div>
  );
}
