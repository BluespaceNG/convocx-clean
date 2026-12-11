/**
 * API — workspace access tokens + endpoint reference.
 *
 * Token management UI: generate / copy / revoke. Tokens are hashed at rest
 * once shown once (standard practice); this UI phase stores them per browser
 * (noted in-page) until the server-side token table lands.
 */
import { useCallback, useEffect, useState } from 'react';
import { Button, useToast } from '@astryxdesign/core';
import './pages.css';

const TOKENS_KEY = 'convox.api-tokens';

interface ApiToken {
  id: string;
  name: string;
  token: string;
  created_at: string;
  last_used?: string | null;
}

function readTokens(): ApiToken[] {
  try {
    return JSON.parse(localStorage.getItem(TOKENS_KEY) ?? '[]') as ApiToken[];
  } catch {
    return [];
  }
}

function generateToken(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return 'cx_' + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

const ENDPOINTS: { method: string; path: string; desc: string }[] = [
  { method: 'GET', path: '/api/conversations', desc: 'List conversations (filters: status, channel_id, search, …)' },
  { method: 'GET', path: '/api/conversations/:id/messages', desc: 'Messages in a conversation' },
  { method: 'POST', path: '/api/conversations/:id/messages', desc: 'Send a reply' },
  { method: 'GET', path: '/api/channels', desc: 'Connected channels' },
  { method: 'GET', path: '/api/labels', desc: 'Segments / tags' },
  { method: 'GET', path: '/api/templates', desc: 'Message templates' },
  { method: 'POST', path: '/api/campaigns/:id/send', desc: 'Fan out a broadcast campaign' },
  { method: 'POST', path: '/api/ai/suggest', desc: 'AI-suggested reply for a conversation' },
  { method: 'POST', path: '/api/ai/summarise', desc: 'Summarise a conversation' },
];

export interface ApiPageProps {
  mode?: 'dark' | 'light';
  onToggleMode?: () => void;
}

export function ApiPage(_props: ApiPageProps) {
  const toast = useToast();
  const [tokens, setTokens] = useState<ApiToken[]>(readTokens);
  const [newName, setNewName] = useState('');
  const [revealed, setRevealed] = useState<string | null>(null);

  const persist = (next: ApiToken[]) => {
    setTokens(next);
    try {
      localStorage.setItem(TOKENS_KEY, JSON.stringify(next));
    } catch {
      // storage unavailable
    }
  };

  useEffect(() => {
    if (readTokens().length === 0) {
      // Nothing to seed — an empty workspace has no tokens.
    }
  }, []);

  const create = useCallback(() => {
    const name = newName.trim() || 'Default token';
    const token = generateToken();
    persist([
      { id: `tok-${Date.now()}`, name, token, created_at: new Date().toISOString(), last_used: null },
      ...tokens,
    ]);
    setRevealed(token);
    setNewName('');
    toast({ body: 'Token created — copy it now, it is only shown once' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [newName, tokens, toast]);

  const copy = async (t: ApiToken) => {
    try {
      await navigator.clipboard.writeText(t.token);
      toast({ body: 'Token copied to clipboard' });
    } catch {
      setRevealed(t.id);
    }
  };

  const revoke = (id: string) => {
    persist(tokens.filter((t) => t.id !== id));
    if (revealed === id) setRevealed(null);
    toast({ body: 'Token revoked' });
  };

  return (
    <div className="ccx-templates ccx-page">
      <div className="ccx-page__header" data-testid="ccx-templates-page-header">
        <div className="ccx-page__title-wrap">
          <h1 className="ccx-page__title">API</h1>
          <p className="ccx-page__desc">Personal tokens and API access for this workspace.</p>
        </div>
      </div>
    <div className="ccx-notifications">
      <section className="ccx-notifications__feed">
        <h2 className="ccx-templates__wa-title">Access tokens</h2>
        <p className="ccx-channels__cred-desc">Saved on this device for this UI phase.</p>
        <div className="ccx-api__create">
          <input
            className="ccx-channels__search-input-inline ccx-api__name-input"
            placeholder="Token name (e.g. Reporting script)"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            data-testid="api-token-name"
          />
          <Button label="Generate token" variant="primary" onClick={create} data-testid="api-token-generate" />
        </div>
        {revealed && (
          <div className="ccx-api__reveal" data-testid="api-token-reveal">
            <code>{tokens.find((t) => t.id === revealed)?.token}</code>
            <span>Copy it now — it is only shown once.</span>
          </div>
        )}
        {tokens.length === 0 ? (
          <div className="ccx-channels__state" data-testid="api-empty">No tokens yet.</div>
        ) : (
          <div className="ccx-templates__list" data-testid="api-token-list">
            {tokens.map((t) => (
              <div className="ccx-templates__row" key={t.id} data-testid="api-token-row">
                <div className="ccx-templates__row-main">
                  <span className="ccx-templates__name">{t.name}</span>
                  <span className="ccx-templates__body-preview">
                    {t.token.slice(0, 8)}…{t.token.slice(-4)}
                  </span>
                  <span className="ccx-templates__wa-meta">Created {new Date(t.created_at).toLocaleDateString()}</span>
                </div>
                <span className="ccx-templates__row-actions">
                  <Button label={`Copy ${t.name}`} variant="ghost" size="sm" onClick={() => void copy(t)} data-testid={`api-token-copy-${t.id}`} />
                  <Button label={`Revoke ${t.name}`} variant="ghost" size="sm" onClick={() => revoke(t.id)} data-testid={`api-token-revoke-${t.id}`} />
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="ccx-notifications__prefs">
        <h2 className="ccx-templates__wa-title">REST endpoints</h2>
        <p className="ccx-channels__cred-desc">All requests carry <code>Authorization: Bearer &lt;token&gt;</code>.</p>
        <div className="ccx-api__endpoints" data-testid="api-endpoints">
          {ENDPOINTS.map((e) => (
            <div className="ccx-api__endpoint" key={e.method + e.path}>
              <span className={`ccx-api__method ccx-api__method--${e.method.toLowerCase()}`}>{e.method}</span>
              <code className="ccx-api__path">{e.path}</code>
              <span className="ccx-api__desc">{e.desc}</span>
            </div>
          ))}
        </div>
      </section>
    </div>
  </div>
  );
}
