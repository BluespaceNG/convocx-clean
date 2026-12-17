/**
 * Global search — server-side search across conversations, messages, contacts,
 * companies, knowledge base articles, templates and campaigns.
 *
 * Triggered from the top nav or Cmd/Ctrl+K. Results deep-link into the right
 * page/conversation via hash query parameters.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@astryxdesign/core';
import { api, type GlobalSearchResult } from '../inbox/api';
import { useHashRoute } from './router';

const RESULT_ICON: Record<GlobalSearchResult['type'], string> = {
  conversation: '💬',
  message: '✉️',
  contact: '👤',
  company: '🏢',
  article: '📚',
  template: '📝',
  campaign: '📣',
};

const RESULT_LABEL: Record<GlobalSearchResult['type'], string> = {
  conversation: 'Conversation',
  message: 'Message',
  contact: 'Contact',
  company: 'Company',
  article: 'Article',
  template: 'Template',
  campaign: 'Campaign',
};

export function searchResultHref(result: GlobalSearchResult): string {
  switch (result.type) {
    case 'conversation':
    case 'message':
      return `#/inbox?conversation=${encodeURIComponent(result.conversationId || result.id)}`;
    case 'contact':
      return `#/contacts?contact=${encodeURIComponent(result.id)}`;
    case 'company':
      return `#/contacts?tab=companies&company=${encodeURIComponent(result.id)}`;
    case 'article':
      return `#/knowledge?article=${encodeURIComponent(result.id)}`;
    case 'template':
      return `#/templates?template=${encodeURIComponent(result.id)}`;
    case 'campaign':
      return `#/campaigns?campaign=${encodeURIComponent(result.id)}`;
    default:
      return '#/inbox';
  }
}

export function GlobalSearch() {
  const { navigate } = useHashRoute();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<GlobalSearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const requestSeq = useRef(0);

  // Cmd/Ctrl+K opens (or closes) search from anywhere in the app.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen((v) => !v);
      } else if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    const onOpenEvent = () => setOpen(true);
    window.addEventListener('keydown', onKey);
    window.addEventListener('ccx:global-search', onOpenEvent);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('ccx:global-search', onOpenEvent);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => inputRef.current?.focus(), 0);
    return () => window.clearTimeout(timer);
  }, [open]);

  // Debounced server-side search (min 2 chars).
  useEffect(() => {
    if (!open) return;
    const q = query.trim();
    if (q.length < 2) {
      setResults([]);
      setLoading(false);
      setError(null);
      setActiveIndex(0);
      return;
    }
    setLoading(true);
    setError(null);
    const seq = ++requestSeq.current;
    const timer = window.setTimeout(() => {
      api.globalSearch(q, 6)
        .then((res) => {
          if (seq !== requestSeq.current) return;
          setResults(res.results ?? []);
          setActiveIndex(0);
        })
        .catch((err: unknown) => {
          if (seq !== requestSeq.current) return;
          setError(err instanceof Error ? err.message : 'Search failed');
          setResults([]);
        })
        .finally(() => {
          if (seq === requestSeq.current) setLoading(false);
        });
    }, 200);
    return () => window.clearTimeout(timer);
  }, [query, open]);

  const close = useCallback(() => {
    setOpen(false);
    setQuery('');
    setResults([]);
    setError(null);
    setLoading(false);
  }, []);

  const go = useCallback((result: GlobalSearchResult) => {
    navigate(searchResultHref(result));
    close();
  }, [navigate, close]);

  const onInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((i) => (results.length ? (i + 1) % results.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((i) => (results.length ? (i - 1 + results.length) % results.length : 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const picked = results[activeIndex] ?? results[0];
      if (picked) go(picked);
    }
  };

  return (
    <>
      <Button
        label="Search"
        variant="ghost"
        size="sm"
        icon={
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <path d="m21 21-4.3-4.3" />
          </svg>
        }
        onClick={() => setOpen(true)}
        data-testid="shell-global-search-trigger"
      />
      {open && (
        <div
          className="ccx-gsearch__backdrop"
          role="presentation"
          onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}
          data-testid="global-search-backdrop"
        >
          <div className="ccx-gsearch" role="dialog" aria-modal="true" aria-label="Search workspace" data-testid="global-search-dialog">
            <div className="ccx-gsearch__input-row">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <circle cx="11" cy="11" r="7" />
                <path d="m21 21-4.3-4.3" />
              </svg>
              <input
                ref={inputRef}
                type="search"
                className="ccx-gsearch__input"
                placeholder="Search conversations, messages, contacts, companies, articles…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={onInputKeyDown}
                aria-label="Search workspace"
                data-testid="global-search-input"
              />
              <button type="button" className="ccx-gsearch__close" onClick={close} aria-label="Close search" data-testid="global-search-close">
                Esc
              </button>
            </div>
            <div className="ccx-gsearch__body" data-testid="global-search-body">
              {query.trim().length < 2 ? (
                <div className="ccx-gsearch__hint">Type at least 2 characters. Use ↑ ↓ to move, Enter to open, Esc to close.</div>
              ) : loading ? (
                <div className="ccx-gsearch__hint" data-testid="global-search-loading">Searching…</div>
              ) : error ? (
                <div className="ccx-gsearch__hint ccx-gsearch__hint--error" data-testid="global-search-error">{error}</div>
              ) : results.length === 0 ? (
                <div className="ccx-gsearch__hint" data-testid="global-search-empty">No results for “{query.trim()}”.</div>
              ) : (
                <div className="ccx-gsearch__results" role="listbox" aria-label="Search results" data-testid="global-search-results">
                  {results.map((r, index) => (
                    <button
                      key={`${r.type}-${r.id}-${index}`}
                      type="button"
                      role="option"
                      aria-selected={index === activeIndex}
                      className={`ccx-gsearch__result${index === activeIndex ? ' is-active' : ''}`}
                      onMouseEnter={() => setActiveIndex(index)}
                      onClick={() => go(r)}
                      data-testid={`global-search-result-${r.type}-${r.id}`}
                    >
                      <span className="ccx-gsearch__result-icon" aria-hidden="true">{RESULT_ICON[r.type] ?? '🔎'}</span>
                      <span className="ccx-gsearch__result-body">
                        <span className="ccx-gsearch__result-title">{r.title}</span>
                        {r.subtitle && <span className="ccx-gsearch__result-sub">{r.subtitle}</span>}
                      </span>
                      <span className="ccx-gsearch__result-kind">{RESULT_LABEL[r.type] ?? r.type}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div className="ccx-gsearch__footer">
              <span>Server-side search across this workspace</span>
              <span className="ccx-gsearch__kbd">⌘K / Ctrl K</span>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
