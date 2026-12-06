import React from 'react';
import type { Conversation } from '../api/types';

interface CrmTag {
  label: string;
  color?: 'primary' | 'warning' | 'neutral';
}

interface TimelineEvent {
  title: string;
  time: string;
  actor: string;
  dotColor?: string;
  icon?: 'check' | 'arrow-right';
}

interface Props {
  conversation: Conversation | null;
  onClose?: () => void;
  tags?: CrmTag[];
  events?: TimelineEvent[];
  onViewProfile?: () => void;
}

const DEFAULT_TAGS: CrmTag[] = [
  { label: 'VIP', color: 'primary' },
  { label: 'Potential Upsell', color: 'warning' },
  { label: 'Marketing', color: 'neutral' },
];

const DEFAULT_EVENTS: TimelineEvent[] = [
  { title: 'Ticket #2401 Resolved', time: 'Feb 15', actor: 'Agent Mike', icon: 'check' },
  { title: 'Plan Upgraded to Pro', time: 'Jan 10', actor: 'System', icon: 'arrow-right' },
];

const TAG_COLOR_STYLES: Record<NonNullable<CrmTag['color']>, { background: string; color: string }> = {
  primary: { background: 'var(--interactive-primary-subtle)', color: 'var(--interactive-primary)' },
  warning: { background: 'var(--status-warning-bg)', color: 'var(--status-warning-fg)' },
  neutral: { background: 'var(--bg-surface-sunken)', color: 'var(--text-secondary)' },
};

const CHANNEL_DOT_CLASS: Record<string, string> = {
  whatsapp: 'channel-dot-wa',
  telegram: 'channel-dot-tg',
  email: 'channel-dot-em',
  twitter: 'channel-dot-tw',
};

const channelLabels: Record<string, string> = {
  whatsapp: 'WhatsApp',
  telegram: 'Telegram',
  email: 'Email',
  twitter: 'X (Twitter)',
  instagram: 'Instagram',
  linkedin: 'LinkedIn',
  facebook: 'Facebook',
  sms: 'SMS',
  voice: 'Voice',
  website: 'Web Chat',
  tiktok: 'TikTok',
};

function formatDate(iso: string | null): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleDateString('en-US', {
    month: 'short', day: 'numeric', year: 'numeric',
  });
}

function initials(name: string): string {
  const parts = name.replace(/^@/, '').split(/[\s._-]+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return (parts[0]?.slice(0, 2) || '??').toUpperCase();
}

function ContactField({ icon, label, value }: { icon: JSX.Element; label: string; value: string }) {
  return (
    <div className="cp-field">
      {icon}
      <div>
        <div className="cp-field-label">{label}</div>
        <div className="cp-field-value">{value}</div>
      </div>
    </div>
  );
}

export function ContactPanel({ conversation, onClose, tags, events, onViewProfile }: Props) {
  if (!conversation) return null;

  const name = (conversation.participant_data?.name as string) || conversation.subject || 'Unknown Contact';
  const email = conversation.participant_data?.email as string | undefined;
  const phone = conversation.participant_data?.phone as string | undefined;
  const company = conversation.participant_data?.company as string | undefined;
  const city = conversation.participant_data?.city as string | undefined;
  const platform = conversation.channel_platform ?? '';
  const dotClass = CHANNEL_DOT_CLASS[platform];

  return (
    <aside className="contact-panel" aria-label="Contact details">
      {onClose && (
        <div style={{ padding: 'var(--space-2) var(--space-3)', display: 'flex', justifyContent: 'flex-end' }}>
          <button className="icon-btn" onClick={onClose} aria-label="Close contact panel">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
            </svg>
          </button>
        </div>
      )}

      <div className="cp-header">
        <div className="cp-avatar">{initials(name)}</div>
        <div className="cp-name">{name}</div>
        {platform && (
          <div className="cp-channel-badge" style={{ color: 'var(--text-secondary)' }}>
            <span
              className={`channel-dot${dotClass ? ` ${dotClass}` : ''}`}
              style={dotClass ? undefined : { background: `var(--color-channel-${platform}, var(--color-neutral-400))` }}
            />
            {channelLabels[platform] ?? platform}
          </div>
        )}
      </div>

      <div className="cp-section">
        <div className="cp-section-title">Contact</div>
        {email && (
          <ContactField
            icon={<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"/><polyline points="22,6 12,13 2,6"/></svg>}
            label="Email"
            value={email}
          />
        )}
        {phone && (
          <ContactField
            icon={<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.127.96.361 1.903.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.907.339 1.85.573 2.81.7A2 2 0 0 1 22 16.92z"/></svg>}
            label="Phone"
            value={phone}
          />
        )}
        {company && (
          <ContactField
            icon={<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="2" y="3" width="20" height="14" rx="2" ry="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/></svg>}
            label="Company"
            value={company}
          />
        )}
        {city && (
          <ContactField
            icon={<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>}
            label="Location"
            value={city}
          />
        )}
        {!email && !phone && !company && !city && (
          <div className="cp-field" style={{ color: 'var(--text-muted)', fontSize: 'var(--text-xs)' }}>
            No contact details on file
          </div>
        )}
      </div>

      <div className="cp-section">
        <div className="cp-section-title">Conversation Details</div>
        {conversation.status && (
          <div className="cp-meta-row">
            <span className="cp-meta-label">Status</span>
            <span className={`conv-status-badge status-${conversation.status === 'closed' ? 'closed' : 'open'}`}>
              {conversation.status.charAt(0).toUpperCase() + conversation.status.slice(1)}
            </span>
          </div>
        )}
        {conversation.assigned_to_name && (
          <div className="cp-meta-row">
            <span className="cp-meta-label">Assignee</span>
            <span style={{ color: 'var(--text-primary)' }}>{conversation.assigned_to_name}</span>
          </div>
        )}
        <div className="cp-meta-row">
          <span className="cp-meta-label">Created</span>
          <span style={{ color: 'var(--text-primary)' }}>{formatDate(conversation.created_at)}</span>
        </div>
        {platform && (
          <div className="cp-meta-row">
            <span className="cp-meta-label">Channel</span>
            <span style={{ color: `var(--color-channel-${platform}, var(--text-primary))` }}>
              {channelLabels[platform] ?? platform}
            </span>
          </div>
        )}
      </div>

      <div className="cp-section">
        <div className="cp-section-title">CRM Tags</div>
        <div className="cp-tags">
          {(tags ?? DEFAULT_TAGS).map((tag) => (
            <span
              key={tag.label}
              className="cp-tag"
              style={TAG_COLOR_STYLES[tag.color ?? 'neutral']}
            >
              {tag.label}
            </span>
          ))}
          <button type="button" className="cp-tag-add" aria-label="Add tag">+ ADD</button>
        </div>
      </div>

      <div className="cp-section">
        <div className="cp-section-title">Recent Events</div>
        <div className="cp-timeline">
          <div className="cp-timeline-line" aria-hidden="true"></div>
          {(events ?? DEFAULT_EVENTS).map((event, idx) => (
            <div className="cp-event" key={`${event.title}-${idx}`}>
              <div
                className="cp-event-dot"
                style={{ background: event.dotColor ?? (event.icon === 'arrow-right' ? 'var(--status-success-fg)' : 'var(--interactive-primary)') }}
              >
                {event.icon === 'arrow-right' ? (
                  <svg viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="4" aria-hidden="true"><path d="M5 12h14M12 5l7 7-7 7"/></svg>
                ) : (
                  <svg viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="4" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>
                )}
              </div>
              <div>
                <div className="cp-event-title">{event.title}</div>
                <div className="cp-event-meta">{event.time} · {event.actor}</div>
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="cp-footer">
        <button type="button" className="cp-profile-btn" onClick={onViewProfile}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><line x1="23" y1="11" x2="17" y2="11"/>
          </svg>
          View Full Profile
        </button>
      </div>
    </aside>
  );
}
