/**
 * API — workspace access tokens + endpoint reference.
 *
 * Token management UI: generate / copy / revoke. Tokens are real
 * server-side credentials (cx_…, SHA-256 hashed at rest, shown once);
 * the auth middleware resolves them to this workspace's user+account.
 */
import { useCallback, useEffect, useState } from 'react';
import { Button, useToast } from '@astryxdesign/core';
import { api } from '../../inbox/api';
import './pages.css';

interface ApiToken {
  id: string;
  name: string;
  prefix: string;
  createdAt: string;
  lastUsedAt: string | null;
  expiresAt?: string | null;
  expired?: boolean;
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
  const [tokens, setTokens] = useState<ApiToken[]>([]);
  const [newName, setNewName] = useState('');
  const [expiresInDays, setExpiresInDays] = useState('90');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [revealed, setRevealed] = useState<string | null>(null);
  const [revealedId, setRevealedId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await api.listApiTokens();
      setTokens(r.tokens ?? []);
    } catch (err) {
      toast({ body: err instanceof Error ? err.message : 'Could not load tokens', type: 'error' });
    }
  }, [toast]);

  useEffect(() => { void load(); }, [load]);

  const create = useCallback(async () => {
    const name = newName.trim() || 'Default token';
    if (!confirmPassword) {
      toast({ body: 'Enter your account password to confirm token changes', type: 'error' });
      return;
    }
    try {
      const res = await api.createApiToken(name, Number(expiresInDays) || 0, confirmPassword);
      setRevealed(res.token);
      setRevealedId(res.apiToken.id);
      setNewName('');
      toast({ body: 'Token created — copy it now, it is only shown once' });
      await load();
    } catch (err) {
      toast({ body: err instanceof Error ? err.message : 'Could not create token', type: 'error' });
    }
  }, [confirmPassword, expiresInDays, load, newName, toast]);

  const rotate = async (id: string) => {
    if (!confirmPassword) {
      toast({ body: 'Enter your account password to confirm token changes', type: 'error' });
      return;
    }
    try {
      const res = await api.rotateApiToken(id, confirmPassword);
      setRevealed(res.token);
      setRevealedId(res.apiToken.id);
      toast({ body: 'Token rotated — copy the replacement now, it is only shown once' });
      await load();
    } catch (err) {
      toast({ body: err instanceof Error ? err.message : 'Rotate failed', type: 'error' });
    }
  };

  const copy = async (t: ApiToken) => {
    // Only the just-created token exists in plaintext; older rows are hashed.
    if (!revealed || t.id !== revealedId) {
      toast({ body: 'Only the newest token can be copied — create a new one to see its value again.' });
      return;
    }
    try {
      await navigator.clipboard.writeText(revealed);
      toast({ body: 'Token copied to clipboard' });
    } catch {
      toast({ body: 'Copy failed — select the token text manually', type: 'error' });
    }
  };

  const revoke = async (id: string) => {
    if (!confirmPassword) {
      toast({ body: 'Enter your account password to confirm token changes', type: 'error' });
      return;
    }
    try {
      await api.revokeApiToken(id, confirmPassword);
      if (revealedId === id) { setRevealed(null); setRevealedId(null); }
      toast({ body: 'Token revoked' });
      await load();
    } catch (err) {
      toast({ body: err instanceof Error ? err.message : 'Revoke failed', type: 'error' });
    }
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
        <p className="ccx-channels__cred-desc">Server-side API tokens for this workspace (cx_…), hashed at rest. Use as <code>Authorization: Bearer &lt;token&gt;</code>.</p>
        <div className="ccx-api__create">
          <input
            className="ccx-channels__search-input-inline ccx-api__name-input"
            placeholder="Token name (e.g. Reporting script)"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            data-testid="api-token-name"
          />
          <select
            className="ccx-templates__wa-select"
            value={expiresInDays}
            onChange={(e) => setExpiresInDays(e.target.value)}
            aria-label="Token expiry"
            data-testid="api-token-expiry"
          >
            <option value="30">Expires in 30 days</option>
            <option value="90">Expires in 90 days</option>
            <option value="365">Expires in 365 days</option>
            <option value="0">No expiry</option>
          </select>
          <input
            type="password"
            autoComplete="current-password"
            className="ccx-channels__search-input-inline ccx-api__name-input"
            placeholder="Confirm your password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            aria-label="Confirm your password"
            data-testid="api-token-password"
          />
          <Button label="Generate token" variant="primary" onClick={() => void create()} data-testid="api-token-generate" />
        </div>
        <p className="ccx-channels__cred-desc">Password confirmation is required for creating, rotating or revoking tokens. It is not stored in the browser.</p>
        {revealed && (
          <div className="ccx-api__reveal" data-testid="api-token-reveal">
            <code>{revealed}</code>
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
                    {t.prefix}…
                  </span>
                  <span className="ccx-templates__wa-meta">
                    Created {new Date(t.createdAt).toLocaleDateString()}
                    {' · '}
                    <span data-testid={`api-token-expiry-label-${t.id}`}>
                      {t.expired ? 'Expired' : t.expiresAt ? `Expires ${new Date(t.expiresAt).toLocaleDateString()}` : 'No expiry'}
                    </span>
                  </span>
                </div>
                <span className="ccx-templates__row-actions">
                  <Button label={`Copy ${t.name}`} variant="ghost" size="sm" onClick={() => void copy(t)} data-testid={`api-token-copy-${t.id}`} />
                  <Button label={`Rotate ${t.name}`} variant="ghost" size="sm" onClick={() => void rotate(t.id)} data-testid={`api-token-rotate-${t.id}`} />
                  <Button label={`Revoke ${t.name}`} variant="ghost" size="sm" onClick={() => void revoke(t.id)} data-testid={`api-token-revoke-${t.id}`} />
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
