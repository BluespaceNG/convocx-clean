/**
 * Contacts & CRM — the people behind the conversations (AllPost/LibreDesk
 * parity). Contacts are derived live from the inbox's conversation
 * participants (name/email/phone + conversation counts), with a
 * collapsible two-pane layout: list on the left, full contact detail
 * (identity, channels, conversation history) on the right.
 *
 * Backend CRM endpoints land later; the list is rebuilt from live inbox
 * data so it is real today.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button } from '@astryxdesign/core';
import { api } from '../../inbox/api';
import type { Conversation } from '../../inbox/types';
import './pages.css';

const stroke = (children: React.ReactNode, size = 20) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.5"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    focusable="false"
  >
    {children}
  </svg>
);

const SearchIcon = () => stroke(<path d="m21 21-5.197-5.197m0 0A7.5 7.5 0 1 0 5.196 5.196a7.5 7.5 0 0 0 10.607 10.607Z" />);
const CloseIcon = () => stroke(<path d="M6 18 18 6M6 6l12 12" />, 16);

interface Contact {
  key: string;
  name: string;
  email?: string;
  phone?: string;
  channels: string[];
  conversations: Conversation[];
  lastActivityAt: string | null;
}

function participantOf(c: Conversation): { name: string; email?: string; phone?: string } {
  const p = (c.participant_data ?? {}) as { name?: string; email?: string; phone?: string };
  return {
    name: p.name || p.email || p.phone || c.channel_name || 'Unknown contact',
    email: p.email,
    phone: p.phone,
  };
}

/** Group conversations into contacts (by email, else phone, else name). */
function buildContacts(conversations: Conversation[]): Contact[] {
  const map = new Map<string, Contact>();
  for (const c of conversations) {
    const p = participantOf(c);
    const key = (p.email || p.phone || p.name).toLowerCase();
    let contact = map.get(key);
    if (!contact) {
      contact = { key, name: p.name, email: p.email, phone: p.phone, channels: [], conversations: [], lastActivityAt: null };
      map.set(key, contact);
    }
    if (c.channel_platform && !contact.channels.includes(c.channel_platform)) {
      contact.channels.push(c.channel_platform);
    }
    contact.conversations.push(c);
    if (!contact.lastActivityAt || (c.updated_at && c.updated_at > contact.lastActivityAt)) {
      contact.lastActivityAt = c.updated_at || c.last_message_at;
    }
  }
  return [...map.values()].sort((a, b) =>
    (b.lastActivityAt ?? '').localeCompare(a.lastActivityAt ?? ''),
  );
}

export interface ContactsPageProps {
  mode?: 'dark' | 'light';
  onToggleMode?: () => void;
}

export function ContactsPage(_props: ContactsPageProps) {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [listCollapsed, setListCollapsed] = useState(false);
  const [detailCollapsed, setDetailCollapsed] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const page = await api.listConversations({});
      setConversations(page.data);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load contacts');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const contacts = useMemo(() => buildContacts(conversations), [conversations]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return contacts;
    return contacts.filter((c) =>
      c.name.toLowerCase().includes(q) || (c.email ?? '').toLowerCase().includes(q) || (c.phone ?? '').includes(q));
  }, [contacts, search]);

  const selected = contacts.find((c) => c.key === selectedKey) ?? null;

  const openThread = (conversationId: string) => {
    window.location.hash = `#/inbox`;
    sessionStorage.setItem('convox_open_conversation', conversationId);
  };

  return (
    <div className={`ccx-contacts ccx-page${listCollapsed ? ' list-collapsed' : ''}${detailCollapsed ? ' detail-collapsed' : ''}`}>
      <div className="ccx-page__header" data-testid="ccx-contacts-page-header">
        <div className="ccx-page__title-wrap">
          <h1 className="ccx-page__title">Contacts &amp; CRM</h1>
          <p className="ccx-page__desc">People and companies in your inbox.</p>
        </div>
      </div>
      <div className="ccx-contacts__list" data-testid="contacts-list">
        <div className="ccx-contacts__list-head">
          <div className="ccx-channels__search">
            <SearchIcon />
            <input
              placeholder="Search contacts"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              data-testid="contacts-search"
            />
          </div>
          <span className="ccx-contacts__count" data-testid="contacts-count">{visible.length}</span>
        </div>
        {loading ? (
          <div className="ccx-channels__state" data-testid="contacts-loading">Loading contacts…</div>
        ) : error ? (
          <div className="ccx-channels__state ccx-channels__state--error" data-testid="contacts-error">
            {error}
            <Button label="Retry" variant="ghost" onClick={() => void load()} />
          </div>
        ) : visible.length === 0 ? (
          <div className="ccx-channels__state" data-testid="contacts-empty">No contacts yet.</div>
        ) : (
          <div className="ccx-contacts__rows">
            {visible.map((c) => (
              <button
                key={c.key}
                type="button"
                className={`ccx-contacts__row${c.key === selectedKey ? ' is-active' : ''}`}
                onClick={() => setSelectedKey(c.key)}
                data-testid={`contacts-row-${c.key.replace(/[^a-z0-9]/gi, '-')}`}
              >
                <span className="ccx-contacts__avatar" aria-hidden="true">{c.name.charAt(0).toUpperCase()}</span>
                <span className="ccx-contacts__row-body">
                  <span className="ccx-contacts__row-name">{c.name}</span>
                  <span className="ccx-contacts__row-sub">
                    {c.email || c.phone || `${c.conversations.length} conversation${c.conversations.length === 1 ? '' : 's'}`}
                  </span>
                </span>
                <span className="ccx-contacts__row-count">{c.conversations.length}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      <button
        type="button"
        className="ccx-inbox__collapse ccx-inbox__collapse--left"
        onClick={() => setListCollapsed((v) => !v)}
        aria-label={listCollapsed ? 'Show contact list' : 'Hide contact list'}
        data-testid="contacts-collapse-left"
      >
        {listCollapsed ? '»' : '«'}
      </button>

      <div className="ccx-contacts__detail" data-testid="contacts-detail">
        {selected ? (
          <>
            <div className="ccx-contacts__detail-head">
              <span className="ccx-contacts__avatar ccx-contacts__avatar--lg" aria-hidden="true">
                {selected.name.charAt(0).toUpperCase()}
              </span>
              <div>
                <h3 className="ccx-contacts__detail-name">{selected.name}</h3>
                <div className="ccx-contacts__detail-sub">
                  {selected.email && <span>{selected.email}</span>}
                  {selected.phone && <span>{selected.phone}</span>}
                </div>
              </div>
              <Button
                label="Hide details"
                isIconOnly
                variant="ghost"
                icon={<CloseIcon />}
                onClick={() => setDetailCollapsed(true)}
                data-testid="contacts-collapse-right"
              />
            </div>

            <div className="ccx-services__card">
              <h4 className="ccx-services__card-title">Channels</h4>
              <div className="ccx-contacts__channels">
                {selected.channels.map((ch) => (
                  <span className="ccx-contacts__channel-chip" key={ch}>
                    <span className="ccx-contacts__channel-dot" style={{ background: `var(--color-channel-${ch}, var(--color-neutral-300))` }} />
                    {ch}
                  </span>
                ))}
              </div>
            </div>

            <div className="ccx-contacts__history">
              <h4 className="ccx-services__card-title">Conversations</h4>
              {selected.conversations.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  className="ccx-contacts__conv"
                  onClick={() => openThread(c.id)}
                  data-testid={`contacts-conv-${c.id}`}
                >
                  <span className="ccx-contacts__conv-subject">{c.subject || c.last_message_preview || '(no subject)'}</span>
                  <span className="ccx-contacts__conv-meta">
                    {c.status} · {c.last_message_at ? new Date(c.last_message_at).toLocaleDateString() : '—'}
                  </span>
                </button>
              ))}
            </div>
          </>
        ) : (
          <div className="ccx-contacts__detail-empty" data-testid="contacts-detail-empty">
            {listCollapsed ? 'Select a contact to see their details.' : 'Select a contact from the list.'}
          </div>
        )}
      </div>

      <button
        type="button"
        className="ccx-inbox__collapse ccx-inbox__collapse--right"
        onClick={() => {
          setDetailCollapsed(false);
          setListCollapsed((v) => !v || detailCollapsed);
        }}
        aria-label="Show contact list"
        data-testid="contacts-collapse-show-list"
        style={{ display: listCollapsed ? 'flex' : 'none' }}
      >
        {'»'}
      </button>
    </div>
  );
}
