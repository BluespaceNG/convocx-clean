import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { get } from '../api/client';
import type { Conversation, PaginatedResponse } from '../api/types';
import { relativeTime, shortDate } from '../utils/time';
import '../styles/contacts.css';

// Contacts are derived from conversation participants until a dedicated
// contacts API lands. Participant shape: { name, email?, phone?, thumbnail? }.
interface ContactEntry {
  key: string;
  name: string;
  initials: string;
  email: string | null;
  phone: string | null;
  platform: string;
  lastMessageAt: string | null;
  conversations: Conversation[];
}

const PAGE_SIZE = 8;

const CHANNEL_DOT_CLASS: Record<string, string> = {
  whatsapp: 'channel-wa',
  telegram: 'channel-tg',
  email: 'channel-em',
  linkedin: 'channel-li',
  twitter: 'channel-tw',
};

function channelDot(platform: string): { className?: string; style?: React.CSSProperties } {
  const cls = CHANNEL_DOT_CLASS[platform];
  if (cls) return { className: `dot ${cls}` };
  return { className: 'dot', style: { background: `var(--color-channel-${platform}, var(--color-neutral-400))` } };
}

function platformLabel(platform: string): string {
  if (!platform) return 'Unknown';
  if (platform === 'twitter') return 'Twitter/X';
  return platform.charAt(0).toUpperCase() + platform.slice(1);
}

function initials(name: string): string {
  const parts = name.replace(/^@/, '').split(/[\s._-]+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return (parts[0]?.slice(0, 2) || '??').toUpperCase();
}

function deriveContacts(conversations: Conversation[]): ContactEntry[] {
  const map = new Map<string, ContactEntry>();
  for (const c of conversations) {
    const p = (c.participant_data ?? {}) as { name?: string; email?: string; phone?: string };
    const name = p.name || c.subject || 'Unknown';
    const key = (p.email || p.phone || name).toLowerCase();
    const existing = map.get(key);
    if (existing) {
      existing.conversations.push(c);
      if (!existing.email && p.email) existing.email = p.email;
      if (!existing.phone && p.phone) existing.phone = p.phone;
      if ((c.last_message_at ?? '') > (existing.lastMessageAt ?? '')) {
        existing.lastMessageAt = c.last_message_at;
        existing.platform = c.channel_platform || existing.platform;
      }
    } else {
      map.set(key, {
        key,
        name,
        initials: initials(name),
        email: p.email ?? null,
        phone: p.phone ?? null,
        platform: c.channel_platform || '',
        lastMessageAt: c.last_message_at,
        conversations: [c],
      });
    }
  }
  return Array.from(map.values());
}

const ICONS = {
  search: <><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></>,
  plus: <><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></>,
  chevronDown: <polyline points="6 9 12 15 18 9"/>,
  chevronLeft: <polyline points="15 18 9 12 15 6"/>,
  chevronRight: <polyline points="9 18 15 12 9 6"/>,
  close: <><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></>,
  person: <><circle cx="12" cy="8" r="5"/><path d="M3 21v-2a7 7 0 0 1 7-7h4a7 7 0 0 1 7 7v2"/></>,
  error: <><circle cx="12" cy="12" r="10"/><line x1="9" y1="9" x2="15" y2="15"/><line x1="15" y1="9" x2="9" y2="15"/></>,
};

function Svg({ children, size = 16 }: { children: React.ReactNode; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {children}
    </svg>
  );
}

export function ContactsPage() {
  const { token } = useAuth();
  const navigate = useNavigate();
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [channelFilter, setChannelFilter] = useState<string>('all');
  const [sortBy, setSortBy] = useState<'recent' | 'name'>('recent');
  const [page, setPage] = useState(1);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);

  const fetchConversations = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    setError(null);
    try {
      // archived=false keeps this on the account's local conversation store.
      const res = await get<PaginatedResponse<Conversation>>('/conversations?archived=false', token);
      setConversations(res.data);
    } catch (err: any) {
      setError(err.message || 'Failed to load contacts');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => { fetchConversations(); }, [fetchConversations]);

  const contacts = useMemo(() => deriveContacts(conversations), [conversations]);

  const platforms = useMemo(() => {
    const set = new Set<string>();
    contacts.forEach((c) => { if (c.platform) set.add(c.platform); });
    return Array.from(set).sort();
  }, [contacts]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    let list = contacts;
    if (channelFilter !== 'all') list = list.filter((c) => c.platform === channelFilter);
    if (q) {
      list = list.filter((c) =>
        c.name.toLowerCase().includes(q) ||
        (c.email ?? '').toLowerCase().includes(q) ||
        (c.phone ?? '').toLowerCase().includes(q));
    }
    const sorted = [...list];
    if (sortBy === 'name') sorted.sort((a, b) => a.name.localeCompare(b.name));
    else sorted.sort((a, b) => (b.lastMessageAt ?? '').localeCompare(a.lastMessageAt ?? ''));
    return sorted;
  }, [contacts, search, channelFilter, sortBy]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const pageItems = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
  const selected = filtered.find((c) => c.key === selectedKey) ?? null;

  useEffect(() => { setPage(1); }, [search, channelFilter]);

  const clearFilters = () => { setSearch(''); setChannelFilter('all'); };

  const renderState = (state: 'loading' | 'empty' | 'error' | 'searchEmpty') => (
    <div className="state-content visible">
      {state === 'loading' && (
        <div className="table-wrapper" aria-busy="true" aria-label="Loading contacts">
          <table><thead><tr><th>Contact</th><th>Email</th><th>Phone</th><th>Channel</th><th>Last Contacted</th><th></th></tr></thead></table>
          {[160, 140, 180, 150, 170].map((w, i) => (
            <div className="skeleton-row" key={i}>
              <div className="sk-avatar skeleton" />
              <div className="sk-line skeleton" style={{ maxWidth: w }} />
              <div className="sk-line skeleton" style={{ maxWidth: 200 }} />
              <div className="sk-line skeleton" style={{ maxWidth: 140 }} />
              <div className="sk-line skeleton" style={{ maxWidth: 100 }} />
            </div>
          ))}
        </div>
      )}
      {state === 'empty' && (
        <div className="empty-state">
          <Svg size={48}>{ICONS.person}</Svg>
          <h3>No contacts found</h3>
          <p>Contacts appear here automatically when people message your connected channels.</p>
          <button className="btn btn-primary" onClick={() => navigate('/channels')}>Connect a Channel</button>
        </div>
      )}
      {state === 'error' && (
        <div className="error-state" role="alert">
          <Svg size={48}>{ICONS.error}</Svg>
          <h3>Something went wrong</h3>
          <p>We couldn't load your contacts. Please check your connection and try again.</p>
          <button className="btn btn-primary" onClick={fetchConversations}>Try again</button>
        </div>
      )}
      {state === 'searchEmpty' && (
        <div className="empty-state">
          <Svg size={48}>{ICONS.search}</Svg>
          <h3>No results for "{search}"</h3>
          <p>Try a different search term or clear your filters.</p>
          <button className="btn btn-outline" onClick={clearFilters}>Clear filters</button>
        </div>
      )}
    </div>
  );

  let body: React.ReactNode;
  if (loading) body = renderState('loading');
  else if (error) body = renderState('error');
  else if (contacts.length === 0) body = renderState('empty');
  else if (filtered.length === 0) body = renderState('searchEmpty');
  else {
    body = (
      <div className="state-content visible">
        <div className="table-wrapper">
          <table>
            <thead>
              <tr><th>Contact</th><th>Email</th><th>Phone</th><th>Channel</th><th>Last Contacted</th><th></th></tr>
            </thead>
            <tbody>
              {pageItems.map((c) => (
                <tr
                  key={c.key}
                  className={`clickable${selectedKey === c.key ? ' selected' : ''}`}
                  onClick={() => setSelectedKey(selectedKey === c.key ? null : c.key)}
                >
                  <td>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-3)' }}>
                      <div className="avatar avatar-sm" aria-hidden="true">{c.initials}</div>
                      <span style={{ fontWeight: 'var(--font-weight-medium)' }}>{c.name}</span>
                    </div>
                  </td>
                  <td>{c.email ?? '—'}</td>
                  <td>{c.phone ?? '—'}</td>
                  <td>
                    <span {...channelDot(c.platform)} aria-hidden="true" /> {platformLabel(c.platform)}
                  </td>
                  <td>{relativeTime(c.lastMessageAt)}</td>
                  <td>
                    <button className="btn-icon" aria-label={`More actions for ${c.name}`} onClick={(e) => { e.stopPropagation(); setSelectedKey(c.key); }}>
                      <Svg><circle cx="12" cy="5" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="12" cy="19" r="1"/></Svg>
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="pagination">
            <span>Showing {(currentPage - 1) * PAGE_SIZE + 1}–{Math.min(currentPage * PAGE_SIZE, filtered.length)} of {filtered.length} contacts</span>
            <div className="pagination-pages">
              <button aria-label="Previous page" disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)}><Svg size={12}>{ICONS.chevronLeft}</Svg></button>
              {Array.from({ length: pageCount }, (_, i) => i + 1).slice(0, 7).map((n) => (
                <button key={n} className={n === currentPage ? 'active' : ''} onClick={() => setPage(n)}>{n}</button>
              ))}
              <button aria-label="Next page" disabled={currentPage >= pageCount} onClick={() => setPage(currentPage + 1)}><Svg size={12}>{ICONS.chevronRight}</Svg></button>
            </div>
          </div>
        </div>

        <aside className={`detail-panel${selected ? ' open' : ''}`} aria-label="Contact details">
          {selected && (
            <>
              <button className="btn-icon close-detail" onClick={() => setSelectedKey(null)} aria-label="Close detail panel">
                <Svg size={20}>{ICONS.close}</Svg>
              </button>
              <div className="detail-avatar">
                <div className="avatar avatar-lg" aria-hidden="true">{selected.initials}</div>
                <div className="detail-name">{selected.name}</div>
                <span className="badge badge-success">
                  <span {...channelDot(selected.platform)} aria-hidden="true" /> {platformLabel(selected.platform)}
                </span>
              </div>
              <div className="detail-info">
                <div className="detail-row"><span className="label">Email</span><span className="value">{selected.email ?? '—'}</span></div>
                <div className="detail-row"><span className="label">Phone</span><span className="value">{selected.phone ?? '—'}</span></div>
                <div className="detail-row"><span className="label">Last Contacted</span><span className="value">{relativeTime(selected.lastMessageAt)}</span></div>
              </div>
              <div className="detail-convos">
                <h4>Recent Conversations</h4>
                {selected.conversations
                  .slice()
                  .sort((a, b) => (b.last_message_at ?? '').localeCompare(a.last_message_at ?? ''))
                  .slice(0, 5)
                  .map((c) => (
                    <div className="convo-item" key={c.id}>
                      <span className="date">{shortDate(c.last_message_at)}</span> — {c.subject || c.last_message_preview || 'Conversation'}
                    </div>
                  ))}
              </div>
              <div className="detail-actions">
                <button className="btn btn-primary" onClick={() => navigate('/inbox')}>Start Conversation</button>
              </div>
            </>
          )}
        </aside>
      </div>
    );
  }

  return (
    <div className="page-contacts">
      <main className="main">
        <header className="page-header">
          <h1>Contacts</h1>
          <div className="header-actions">
            <button className="btn btn-primary" onClick={() => navigate('/channels')}>
              <Svg>{ICONS.plus}</Svg>Add Contact
            </button>
          </div>
        </header>

        <div className="search-filter-bar">
          <div className="search-input">
            <Svg>{ICONS.search}</Svg>
            <input
              type="text"
              placeholder="Search contacts..."
              aria-label="Search contacts"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <button
            className={`filter-select${channelFilter !== 'all' ? ' active' : ''}`}
            aria-label="Filter by channel"
            onClick={() => {
              const opts = ['all', ...platforms];
              const next = opts[(opts.indexOf(channelFilter) + 1) % opts.length];
              setChannelFilter(next);
            }}
          >
            {channelFilter === 'all' ? 'All Channels' : platformLabel(channelFilter)} <Svg size={12}>{ICONS.chevronDown}</Svg>
          </button>
          <button
            className={`filter-select${sortBy === 'name' ? ' active' : ''}`}
            aria-label="Sort contacts"
            onClick={() => setSortBy(sortBy === 'recent' ? 'name' : 'recent')}
          >
            {sortBy === 'name' ? 'Name' : 'Recent'} <Svg size={12}>{ICONS.chevronDown}</Svg>
          </button>
        </div>

        <div className="content-area">{body}</div>
      </main>
    </div>
  );
}
