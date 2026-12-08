/**
 * Third Party Services — the admin OAuth services page (AllPost "Admin
 * Console → Services" parity). Two panes: a grouped provider catalogue on
 * the left, the selected provider's OAuth app configuration on the right.
 *
 * Config persists through the admin platform-settings API
 * (GET/PATCH /api/admin/settings → platform_settings) under
 * `oauth.<provider>.<field>` keys. Callback URLs are derived from the
 * running origin so operators can copy them straight into the provider
 * console.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button, useToast } from '@astryxdesign/core';
import { api } from '../../inbox/api';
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

const CopyIcon = () => stroke(<path d="M15.75 17.25v3.375c0 .621-.504 1.125-1.125 1.125h-9.75a1.125 1.125 0 0 1-1.125-1.125V7.875c0-.621.504-1.125 1.125-1.125H6.75a9.06 9.06 0 0 1 1.5.124m7.5 10.376h3.375c.621 0 1.125-.504 1.125-1.125V11.25c0-4.46-3.243-8.161-7.5-8.876a9.06 9.06 0 0 0-1.5-.124H9.375c-.621 0-1.125.504-1.125 1.125v3.5m7.5 10.375H9.375a1.125 1.125 0 0 1-1.125-1.125v-9.25m12 6.625v-1.875a3.375 3.375 0 0 0-3.375-3.375h-1.5a1.125 1.125 0 0 1-1.125-1.125v-1.5a3.375 3.375 0 0 0-3.375-3.375H9.75" />);
const EyeIcon = () => stroke(<><path d="M2.036 12.322a1.012 1.012 0 0 1 0-.639C3.423 7.51 7.36 4.5 12 4.5c4.638 0 8.573 3.007 9.963 7.178.07.207.07.431 0 .639C20.577 16.49 16.64 19.5 12 19.5c-4.638 0-8.573-3.007-9.963-7.178Z" /><path d="M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z" /></>);
const EyeSlashIcon = () => stroke(<path d="M3.98 8.223A10.477 10.477 0 0 0 1.934 12C3.226 16.338 7.244 19.5 12 19.5c.993 0 1.953-.138 2.863-.395M6.228 6.228A10.451 10.451 0 0 1 12 4.5c4.756 0 8.773 3.162 10.065 7.498a10.522 10.522 0 0 1-4.293 5.774M6.228 6.228 3 3m3.228 3.228 3.65 3.65m7.894 7.894L21 21m-3.228-3.228-3.65-3.65m0 0a3 3 0 1 0-4.243-4.243m4.242 4.242L9.88 9.88" />);

/** The provider catalogue, grouped like AllPost's Services sidebar. */
interface ProviderDef {
  id: string;
  name: string;
  group: 'Social Platforms' | 'AI' | 'Media' | 'URL Shorteners';
  /** Providers whose OAuth callbacks exist in the backend. */
  callbackPath?: string;
  /** API-version select (Meta-style apps). */
  apiVersions?: string[];
  docsUrl?: string;
}

const PROVIDERS: ProviderDef[] = [
  { id: 'facebook', name: 'Facebook', group: 'Social Platforms', callbackPath: '/api/channels/oauth/meta/callback', apiVersions: ['v27.0', 'v26.0', 'v25.0', 'v24.0'], docsUrl: 'https://developers.facebook.com/apps' },
  { id: 'instagram', name: 'Instagram', group: 'Social Platforms', callbackPath: '/api/channels/oauth/meta/callback', apiVersions: ['v27.0', 'v26.0', 'v25.0', 'v24.0'], docsUrl: 'https://developers.facebook.com/apps' },
  { id: 'threads', name: 'Threads', group: 'Social Platforms', callbackPath: '/api/channels/oauth/meta/callback', docsUrl: 'https://developers.facebook.com/apps' },
  { id: 'bluesky', name: 'Bluesky', group: 'Social Platforms' },
  { id: 'google', name: 'Google', group: 'Social Platforms', callbackPath: '/api/channels/oauth/gmail/callback', docsUrl: 'https://console.cloud.google.com/apis/credentials' },
  { id: 'pinterest', name: 'Pinterest', group: 'Social Platforms' },
  { id: 'linkedin', name: 'LinkedIn', group: 'Social Platforms' },
  { id: 'tiktok', name: 'TikTok', group: 'Social Platforms' },
  { id: 'x', name: 'X', group: 'Social Platforms' },
  { id: 'mastodon', name: 'Mastodon', group: 'Social Platforms' },
  { id: 'pixelfed', name: 'Pixelfed', group: 'Social Platforms' },
  { id: 'openai', name: 'OpenAI', group: 'AI' },
  { id: 'anthropic', name: 'Anthropic', group: 'AI' },
  { id: 'groq', name: 'Groq', group: 'AI' },
  { id: 'gemini', name: 'Gemini', group: 'AI' },
  { id: 'mistral', name: 'Mistral', group: 'AI' },
  { id: 'xai', name: 'xAI', group: 'AI' },
  { id: 'deepseek', name: 'DeepSeek', group: 'AI' },
  { id: 'openrouter', name: 'OpenRouter', group: 'AI' },
  { id: 'ollama', name: 'Ollama', group: 'AI' },
  { id: 'unsplash', name: 'Unsplash', group: 'Media' },
  { id: 'pexels', name: 'Pexels', group: 'Media' },
  { id: 'tenor', name: 'Tenor', group: 'Media' },
  { id: 'giphy', name: 'Giphy', group: 'Media' },
  { id: 'adobe_express', name: 'Adobe Express', group: 'Media' },
  { id: 'bity', name: 'Bity', group: 'URL Shorteners' },
  { id: 'yourls', name: 'Yourls', group: 'URL Shorteners' },
  { id: 'shlink', name: 'Shlink', group: 'URL Shorteners' },
];

const GROUPS = ['Social Platforms', 'AI', 'Media', 'URL Shorteners'] as const;

interface ProviderDraft {
  appId: string;
  appSecret: string;
  apiVersion: string;
  active: boolean;
  webhooks: boolean;
}

const emptyDraft = (): ProviderDraft => ({ appId: '', appSecret: '', apiVersion: '', active: false, webhooks: false });

const SETTINGS_PREFIX = 'oauth.';

export interface ServicesPageProps {
  mode?: 'dark' | 'light';
  onToggleMode?: () => void;
}

export function ServicesPage(_props: ServicesPageProps) {
  const toast = useToast();
  const [selectedId, setSelectedId] = useState<string>(PROVIDERS[0].id);
  const [drafts, setDrafts] = useState<Record<string, ProviderDraft>>({});
  const [showSecret, setShowSecret] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const settings = await api.adminSettings();
      const next: Record<string, ProviderDraft> = {};
      for (const provider of PROVIDERS) {
        const raw = settings[`${SETTINGS_PREFIX}${provider.id}`];
        const d = emptyDraft();
        if (raw && typeof raw === 'object') {
          const rec = raw as Record<string, unknown>;
          d.appId = String(rec.appId ?? '');
          d.appSecret = String(rec.appSecret ?? '');
          d.apiVersion = String(rec.apiVersion ?? '');
          d.active = rec.active === true;
          d.webhooks = rec.webhooks === true;
        }
        next[provider.id] = d;
      }
      setDrafts(next);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load settings');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const provider = useMemo(() => PROVIDERS.find((p) => p.id === selectedId) ?? PROVIDERS[0], [selectedId]);
  const draft = drafts[provider.id] ?? emptyDraft();

  const setField = (patch: Partial<ProviderDraft>) => {
    setDrafts((prev) => ({ ...prev, [provider.id]: { ...(prev[provider.id] ?? emptyDraft()), ...patch } }));
  };

  const save = async () => {
    setSaving(true);
    try {
      await api.updateAdminSettings({
        [`${SETTINGS_PREFIX}${provider.id}`]: {
          appId: draft.appId,
          appSecret: draft.appSecret,
          apiVersion: draft.apiVersion,
          active: draft.active,
          webhooks: draft.webhooks,
        },
      });
      toast({ body: `${provider.name} saved` });
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Save failed', type: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const copy = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      toast({ body: 'Callback URL copied' });
    } catch {
      toast({ body: 'Copy failed', type: 'error' });
    }
  };

  const callbackUrl = provider.callbackPath
    ? `${window.location.origin}${provider.callbackPath}`
    : null;

  const grouped = GROUPS.map((group) => ({
    group,
    providers: PROVIDERS.filter((p) => p.group === group),
  }));

  return (
    <div className="ccx-services">
      <aside className="ccx-services__nav" data-testid="services-nav">
        {grouped.map(({ group, providers }) => (
          <div key={group} className="ccx-services__group">
            <div className="ccx-services__group-label">{group}</div>
            {providers.map((p) => (
              <button
                key={p.id}
                type="button"
                className={`ccx-services__item${p.id === selectedId ? ' is-active' : ''}`}
                onClick={() => {
                  setSelectedId(p.id);
                  setShowSecret(false);
                }}
                data-testid={`services-item-${p.id}`}
              >
                <span
                  className="ccx-services__item-badge"
                  style={{ background: `var(--color-channel-${p.id}, var(--color-neutral-200))` }}
                  aria-hidden="true"
                >
                  {p.name.charAt(0).toUpperCase()}
                </span>
                {p.name}
              </button>
            ))}
          </div>
        ))}
      </aside>

      <section className="ccx-services__panel" data-testid="services-panel">
        {loading ? (
          <div className="ccx-services__state">Loading services…</div>
        ) : error ? (
          <div className="ccx-services__state ccx-services__state--error">
            {error}
            <Button label="Retry" variant="ghost" onClick={() => void load()} />
          </div>
        ) : (
          <>
            <div className="ccx-services__provider-head">
              <span
                className="ccx-services__provider-badge"
                style={{ background: `var(--color-channel-${provider.id}, var(--color-neutral-200))` }}
                aria-hidden="true"
              >
                {provider.name.charAt(0).toUpperCase()}
              </span>
              <h3 className="ccx-services__provider-name">{provider.name}</h3>
            </div>

            <div className="ccx-services__card">
              <p className="ccx-services__guide">
                Follow the{' '}
                {provider.docsUrl ? (
                  <a href={provider.docsUrl} target="_blank" rel="noreferrer">provider setup guide</a>
                ) : (
                  'provider setup guide'
                )}{' '}
                to create an app and get your App ID and secret.
              </p>

              <div className="ccx-services__fields">
                <div className="ccx-services__field-row">
                  <label className="ccx-services__label" htmlFor={`svc-${provider.id}-appid`}>
                    App ID <span className="ccx-services__req">*</span>
                  </label>
                  <div className="ccx-services__field">
                    <input
                      id={`svc-${provider.id}-appid`}
                      className="ccx-input"
                      value={draft.appId}
                      onChange={(e) => setField({ appId: e.target.value })}
                      data-testid={`services-${provider.id}-appid`}
                    />
                  </div>
                </div>

                <div className="ccx-services__field-row">
                  <label className="ccx-services__label" htmlFor={`svc-${provider.id}-secret`}>
                    App secret <span className="ccx-services__req">*</span>
                  </label>
                  <div className="ccx-services__field ccx-services__field--secret">
                    <input
                      id={`svc-${provider.id}-secret`}
                      className="ccx-input"
                      type={showSecret ? 'text' : 'password'}
                      value={draft.appSecret}
                      onChange={(e) => setField({ appSecret: e.target.value })}
                      data-testid={`services-${provider.id}-secret`}
                    />
                    <button
                      type="button"
                      className="ccx-services__eye"
                      onClick={() => setShowSecret((v) => !v)}
                      aria-label={showSecret ? 'Hide app secret' : 'Show app secret'}
                    >
                      {showSecret ? <EyeSlashIcon /> : <EyeIcon />}
                    </button>
                  </div>
                </div>

                {provider.apiVersions && (
                  <div className="ccx-services__field-row">
                    <label className="ccx-services__label" htmlFor={`svc-${provider.id}-version`}>
                      API Version
                    </label>
                    <div className="ccx-services__field">
                      <select
                        id={`svc-${provider.id}-version`}
                        className="ccx-input"
                        value={draft.apiVersion}
                        onChange={(e) => setField({ apiVersion: e.target.value })}
                        data-testid={`services-${provider.id}-version`}
                      >
                        <option value="">Select version</option>
                        {provider.apiVersions.map((v) => (
                          <option key={v} value={v}>{v}</option>
                        ))}
                      </select>
                    </div>
                  </div>
                )}

                <div className="ccx-services__field-row">
                  <span className="ccx-services__label">Status</span>
                  <div className="ccx-services__field">
                    <label className="ccx-services__check">
                      <input
                        type="checkbox"
                        checked={draft.active}
                        onChange={(e) => setField({ active: e.target.checked })}
                        data-testid={`services-${provider.id}-active`}
                      />
                      <span>Active</span>
                    </label>
                  </div>
                </div>

                <div className="ccx-services__field-row">
                  <span className="ccx-services__label">Webhooks</span>
                  <div className="ccx-services__field">
                    <label className="ccx-services__check">
                      <input
                        type="checkbox"
                        checked={draft.webhooks}
                        onChange={(e) => setField({ webhooks: e.target.checked })}
                        data-testid={`services-${provider.id}-webhooks`}
                      />
                      <span>Enable webhooks</span>
                    </label>
                  </div>
                </div>
              </div>

              <Button
                label="Save"
                variant="primary"
                isDisabled={saving}
                onClick={() => void save()}
                data-testid={`services-${provider.id}-save`}
              />
            </div>

            {callbackUrl && (
              <div className="ccx-services__card" data-testid="services-callbacks">
                <h4 className="ccx-services__card-title">Callback URLs</h4>
                <div className="ccx-services__callback">
                  <div className="ccx-services__callback-label">{provider.name} callback</div>
                  <div className="ccx-services__callback-row">
                    <input className="ccx-input" readOnly value={callbackUrl} data-testid={`services-${provider.id}-callback`} />
                    <Button label="Copy callback URL" isIconOnly variant="ghost" icon={<CopyIcon />} onClick={() => void copy(callbackUrl)} />
                  </div>
                </div>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}
