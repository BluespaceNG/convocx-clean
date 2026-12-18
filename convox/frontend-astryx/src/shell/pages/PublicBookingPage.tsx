/**
 * Public booking page — rendered at #/book/{token} WITHOUT auth. Customers
 * pick an open slot from an agent's availability, enter their details and
 * create a real meeting linked to the agent's CRM/Inbox record.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button } from '@astryxdesign/core';
import { ChatBubbleLogo, CONVOX_WORDMARK } from '../../brand/Logo';
import type { PublicBookingInfo, PublicBookingSlot } from '../../inbox/types';
import './pages.css';

function formatSlotRange(startIso: string, minutes: number, timezone: string): string {
  const start = new Date(startIso);
  const end = new Date(start.getTime() + minutes * 60_000);
  const fmt = new Intl.DateTimeFormat([], { hour: 'numeric', minute: '2-digit', timeZone: timezone });
  return `${fmt.format(start)} – ${fmt.format(end)}`;
}

function formatMeetingDate(iso: string, timezone: string): string {
  try {
    return new Intl.DateTimeFormat([], {
      weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: timezone,
    }).format(new Date(iso));
  } catch {
    return new Date(iso).toLocaleString();
  }
}

export function PublicBookingPage({ token }: { token: string }) {
  const [info, setInfo] = useState<PublicBookingInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedSlot, setSelectedSlot] = useState<{ start: string; label: string; dayLabel: string } | null>(null);
  const [form, setForm] = useState({ name: '', email: '', phone: '', company: '', notes: '' });
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [booked, setBooked] = useState<{
    id: string; title: string; scheduled_at: string; duration_minutes: number; timezone: string;
    agentName?: string; workspaceName?: string; location?: string;
  } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await fetch(`/api/booking/${encodeURIComponent(token)}`, { headers: { Accept: 'application/json' } });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || 'This booking link is unavailable.');
      setInfo(body as PublicBookingInfo);
    } catch (err: unknown) {
      setLoadError(err instanceof Error ? err.message : 'Could not load booking times.');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => { void load(); }, [load]);

  const selectedDay = useMemo(() => {
    if (!info || !selectedSlot) return null;
    return info.days.find((d) => d.slots.some((s) => s.start === selectedSlot.start)) ?? null;
  }, [info, selectedSlot]);

  const selectSlot = (dayLabel: string, slot: PublicBookingSlot) => {
    setSelectedSlot({ start: slot.start, label: slot.label, dayLabel });
    setSubmitError(null);
  };

  const submit = async () => {
    if (!info || !selectedSlot) {
      setSubmitError('Pick a time slot first.');
      return;
    }
    if (!form.name.trim()) { setSubmitError('Enter your name.'); return; }
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(form.email.trim())) { setSubmitError('Enter a valid email address.'); return; }
    setSubmitting(true);
    setSubmitError(null);
    try {
      const res = await fetch(`/api/booking/${encodeURIComponent(token)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          scheduledAt: selectedSlot.start,
          name: form.name.trim(),
          email: form.email.trim(),
          phone: form.phone.trim() || undefined,
          company: form.company.trim() || undefined,
          notes: form.notes.trim() || undefined,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || 'Could not book this meeting.');
      setBooked(body.meeting);
      setSelectedSlot(null);
      void load();
    } catch (err: unknown) {
      setSubmitError(err instanceof Error ? err.message : 'Could not book this meeting.');
    } finally {
      setSubmitting(false);
    }
  };

  if (loading && !info) {
    return (
      <div className="ccx-booking-page" data-testid="public-booking-loading">
        <div className="ccx-booking-card"><p>Loading available times…</p></div>
      </div>
    );
  }

  if (loadError || !info) {
    return (
      <div className="ccx-booking-page" data-testid="public-booking-unavailable">
        <div className="ccx-booking-card ccx-booking-card--center">
          <ChatBubbleLogo size={44} />
          <h1>Booking link unavailable</h1>
          <p>{loadError || 'This booking link is inactive or does not exist.'}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="ccx-booking-page" data-testid="public-booking-page">
      <div className="ccx-booking-shell">
        <header className="ccx-booking-brand">
          <ChatBubbleLogo size={34} />
          {CONVOX_WORDMARK}
        </header>

        <div className="ccx-booking-card">
          {booked ? (
            <div className="ccx-booking-confirm" data-testid="public-booking-confirmed">
              <div className="ccx-booking-badge">Booked</div>
              <h1>You’re all set, {form.name.split(/\s+/)[0] || 'there'}!</h1>
              <p className="ccx-booking-sub">
                {formatMeetingDate(booked.scheduled_at, booked.timezone || info.timezone)} · {booked.duration_minutes} minutes
              </p>
              <div className="ccx-booking-detail">
                <strong>{booked.title}</strong>
                <span>Hosted by {booked.agentName || info.agentName} · {booked.workspaceName || info.workspaceName}</span>
                {booked.location && <span>{booked.location}</span>}
                <span>{booked.timezone || info.timezone}</span>
              </div>
              <p className="ccx-booking-note">
                The host has been notified and their team has your details linked to the meeting record.
                Need a different time? Use the booking link again or reply to the host.
              </p>
              <Button
                label="Book another time"
                variant="primary"
                onClick={() => { setBooked(null); setForm({ name: '', email: '', phone: '', company: '', notes: '' }); }}
                data-testid="public-booking-again"
              />
            </div>
          ) : (
            <>
              <div className="ccx-booking-head">
                <div>
                  <h1>Book a time with {info.agentName}</h1>
                  <p className="ccx-booking-sub">
                    {info.workspaceName} · {info.slotMinutes}-minute meeting · times shown in {info.timezone}
                  </p>
                </div>
              </div>

              {info.days.length === 0 ? (
                <div className="ccx-booking-empty" data-testid="public-booking-no-slots">
                  No open times in the next 14 days. Please reply to the host to arrange a time.
                </div>
              ) : (
                <div className="ccx-booking-grid">
                  <section className="ccx-booking-slots" aria-label="Available times" data-testid="public-booking-slots">
                    {info.days.map((day) => (
                      <div key={day.date} className="ccx-booking-day" data-testid={`booking-day-${day.date}`}>
                        <h2>{day.label}</h2>
                        <div className="ccx-booking-slot-row">
                          {day.slots.map((slot) => (
                            <button
                              key={slot.start}
                              type="button"
                              className={`ccx-booking-slot${selectedSlot?.start === slot.start ? ' is-active' : ''}`}
                              onClick={() => selectSlot(day.label, slot)}
                              data-testid={`booking-slot-${slot.start}`}
                            >
                              {slot.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    ))}
                  </section>

                  <section className="ccx-booking-form" aria-label="Your details">
                    <div className="ccx-booking-selected" data-testid="public-booking-selected">
                      {selectedSlot && selectedDay
                        ? <><strong>{selectedSlot.dayLabel}</strong><span>{formatSlotRange(selectedSlot.start, info.slotMinutes, info.timezone)}</span></>
                        : <span>Pick a time on the left to continue.</span>}
                    </div>
                    <label className="ccx-booking-field">
                      <span>Full name *</span>
                      <input value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} autoComplete="name" placeholder="Your name" data-testid="booking-name" />
                    </label>
                    <label className="ccx-booking-field">
                      <span>Email *</span>
                      <input type="email" value={form.email} onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))} autoComplete="email" placeholder="you@company.com" data-testid="booking-email" />
                    </label>
                    <div className="ccx-booking-field-row">
                      <label className="ccx-booking-field">
                        <span>Phone / WhatsApp</span>
                        <input type="tel" value={form.phone} onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))} autoComplete="tel" placeholder="+234..." data-testid="booking-phone" />
                      </label>
                      <label className="ccx-booking-field">
                        <span>Company</span>
                        <input value={form.company} onChange={(e) => setForm((f) => ({ ...f, company: e.target.value }))} autoComplete="organization" placeholder="Company name" data-testid="booking-company" />
                      </label>
                    </div>
                    <label className="ccx-booking-field">
                      <span>What would you like to discuss?</span>
                      <textarea rows={3} value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} placeholder="Optional — helps the host prepare" data-testid="booking-notes" />
                    </label>
                    {submitError && <p className="ccx-booking-error" role="alert" data-testid="public-booking-error">{submitError}</p>}
                    <Button
                      label={submitting ? 'Booking…' : 'Confirm booking'}
                      variant="primary"
                      width="fill"
                      isDisabled={submitting || !selectedSlot}
                      onClick={() => void submit()}
                      data-testid="public-booking-submit"
                    />
                    <p className="ccx-booking-note">
                      By booking you agree to be contacted about this meeting. No payment is required.
                    </p>
                  </section>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
