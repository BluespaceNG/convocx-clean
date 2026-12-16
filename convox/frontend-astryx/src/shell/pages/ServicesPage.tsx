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

/** The provider catalogue — every backend channel platform, grouped by
 *  inbox role. `messaging`/`comments` = what the provider API actually
 *  supports (verified, not assumed): publishing-only networks show their
 *  honest note. The per-platform toggle is the enterprise gate — super admin
 *  decides which socials the inbox supports; borrow list + connect tiles
 *  respect it (persisted as channel.<id>.enabled). */
interface ProviderDef {
  id: string;
  name: string;
  group: 'Social Platforms' | 'Email' | 'Direct / per-channel' | 'Publishing only';
  messaging: boolean;
  comments: boolean;
  capabilityNote: string;
  /** OAuth app-level: config panel with app id/secret + callback URLs. */
  oauth?: { kind: 'meta' | 'gmail' | 'x' | 'tiktok'; callbackPath: string; callbackLabel: string; apiVersions?: string[]; appIdLabel?: string; appSecretLabel?: string; tierOptions?: string[] };
  /** Manual/credential-per-channel platforms: no app-level config. */
  docsUrl?: string;
}

const PROVIDERS: ProviderDef[] = [
  { id: 'whatsapp', name: 'WhatsApp', group: 'Social Platforms', messaging: true, comments: false, capabilityNote: 'Cloud API DMs', oauth: { kind: 'meta', callbackPath: '/api/channels/oauth/whatsapp/embedded/connect', callbackLabel: 'Embedded signup domain', apiVersions: ['v21.0', 'v20.0'], appIdLabel: 'App ID (same Meta app)', appSecretLabel: 'App secret' }, docsUrl: 'https://developers.facebook.com/docs/whatsapp/embedded-signup' },
  { id: 'facebook', name: 'Facebook', group: 'Social Platforms', messaging: true, comments: true, capabilityNote: 'Messenger + post comments', oauth: { kind: 'meta', callbackPath: '/api/channels/oauth/callback', callbackLabel: 'OAuth callback URL', apiVersions: ['v21.0', 'v20.0'], appIdLabel: 'App ID', appSecretLabel: 'App secret' }, docsUrl: 'https://developers.facebook.com/apps' },
  { id: 'facebook_group', name: 'Facebook Group', group: 'Social Platforms', messaging: false, comments: false, capabilityNote: 'Publishing only' },
  { id: 'instagram', name: 'Instagram', group: 'Social Platforms', messaging: true, comments: true, capabilityNote: 'DMs via Messenger Platform + comments', oauth: { kind: 'meta', callbackPath: '/api/channels/oauth/callback', callbackLabel: 'OAuth callback URL', apiVersions: ['v21.0', 'v20.0'], appIdLabel: 'App ID', appSecretLabel: 'App secret' }, docsUrl: 'https://developers.facebook.com/docs/instagram-platform' },
  { id: 'threads', name: 'Threads', group: 'Social Platforms', messaging: false, comments: false, capabilityNote: 'Publishing only' },
  { id: 'mastodon', name: 'Mastodon', group: 'Social Platforms', messaging: false, comments: false, capabilityNote: 'Publishing only' },
  { id: 'bluesky', name: 'Bluesky', group: 'Social Platforms', messaging: false, comments: false, capabilityNote: 'Publishing only' },
  { id: 'email', name: 'Gmail', group: 'Email', messaging: true, comments: false, capabilityNote: 'IMAP/Gmail', oauth: { kind: 'gmail', callbackPath: '/api/channels/oauth/gmail/callback', callbackLabel: 'OAuth callback URL', appIdLabel: 'Google Client ID', appSecretLabel: 'Google Client secret' }, docsUrl: 'https://console.cloud.google.com/apis/credentials' },
  // Direct/per-channel: credentials live on each channel (Channels page),
  // not app-level — the panel links there instead of fake app fields.
  { id: 'telegram', name: 'Telegram', group: 'Direct / per-channel', messaging: true, comments: false, capabilityNote: 'Bot API DMs' },
  { id: 'sms', name: 'SMS', group: 'Direct / per-channel', messaging: true, comments: false, capabilityNote: 'Twilio' },
  { id: 'voice', name: 'Voice', group: 'Direct / per-channel', messaging: true, comments: false, capabilityNote: 'Voice calls' },
  { id: 'website', name: 'Website', group: 'Direct / per-channel', messaging: true, comments: false, capabilityNote: 'Live-chat widget' },
  { id: 'twitter', name: 'Twitter / X', group: 'Direct / per-channel', messaging: true, comments: true, capabilityNote: 'Mentions + replies today; X DMs need dm.read + paid tier', oauth: { kind: 'x', callbackPath: '/api/channels/oauth/x/callback', callbackLabel: 'OAuth callback URL', appIdLabel: 'Client ID', appSecretLabel: 'Client secret', tierOptions: ['pay-as-you-go'] } },
  { id: 'tiktok', name: 'TikTok', group: 'Direct / per-channel', messaging: true, comments: true, capabilityNote: 'Business Messaging API: DMs + comments (open beta, VBA + review)', oauth: { kind: 'tiktok', callbackPath: '/api/channels/oauth/tiktok/callback', callbackLabel: 'OAuth callback URL', appIdLabel: 'Client key', appSecretLabel: 'Client secret' } },
  { id: 'linkedin', name: 'LinkedIn', group: 'Direct / per-channel', messaging: false, comments: false, capabilityNote: 'Member DMs approved-partners only' },
  { id: 'linkedin_page', name: 'LinkedIn Page', group: 'Direct / per-channel', messaging: false, comments: false, capabilityNote: 'Page messaging partner-only' },
  { id: 'youtube', name: 'YouTube', group: 'Publishing only', messaging: false, comments: true, capabilityNote: 'commentThreads list + reply (youtube.force-ssl)' },
  { id: 'pinterest', name: 'Pinterest', group: 'Publishing only', messaging: false, comments: false, capabilityNote: 'No comments/DM endpoints in v5' },
  { id: 'line', name: 'LINE', group: 'Direct / per-channel', messaging: true, comments: false, capabilityNote: 'Messaging API: reply/push + webhooks' },
  { id: 'threads', name: 'Threads', group: 'Social Platforms', messaging: false, comments: true, capabilityNote: 'Replies via reply API (no DMs)' },
  { id: 'mastodon', name: 'Mastodon', group: 'Social Platforms', messaging: false, comments: false, capabilityNote: 'Direct conversations exist; no integration yet' },
  { id: 'bluesky', name: 'Bluesky', group: 'Social Platforms', messaging: true, comments: false, capabilityNote: 'chat.bsky DMs via poller (roadmap)' },
  { id: 'api', name: 'API', group: 'Direct / per-channel', messaging: true, comments: false, capabilityNote: 'REST + webhooks catch-all' },
];

const GROUPS = ['Social Platforms', 'Email', 'Direct / per-channel', 'Publishing only'] as const;

interface ProviderDraft {
  appId: string;
  appSecret: string;
  apiVersion: string;
  tier: string;
  active: boolean;
  webhooks: boolean;
  /** Enterprise gate: inbox supports this social type (default true). */
  inboxEnabled: boolean;
}

const emptyDraft = (): ProviderDraft => ({ appId: '', appSecret: '', apiVersion: '', tier: '', active: false, webhooks: false, inboxEnabled: true });

const SETTINGS_PREFIX = 'oauth.';

/** Platform OAuth apps for workspace-facing Apps integrations. Registered
 *  ONCE by a super admin here (stored in platform_settings as
 *  `integration.<id>`, DB wins over env vars like SHOPIFY_CLIENT_ID /
 *  SLACK_CLIENT_ID / GOOGLE_TRANSLATE_API_KEY); each workspace then connects
 *  its own account one-click and keeps its own token. */
type PlatformAppDef = {
  id: string;
  label: string;
  kind: 'oauth' | 'apiKey' | 'realtimekit';
  redirectPath?: string;
  fields?: Array<{ key: string; label: string; secret?: boolean }>;
};

const REALTIMEKIT_FIELDS = [
  { key: 'accountId', label: 'Cloudflare Account ID' },
  { key: 'apiToken', label: 'Cloudflare API token (Realtime permission)', secret: true },
  { key: 'appId', label: 'RealtimeKit App ID' },
  { key: 'presetHost', label: 'Host preset name (default group_call_host)' },
  { key: 'presetParticipant', label: 'Participant preset name (default group_call_participant)' },
];

const PLATFORM_APPS: PlatformAppDef[] = [
  { id: 'shopify', label: 'Shopify', kind: 'oauth', redirectPath: '/api/integrations/shopify/callback' },
  { id: 'slack', label: 'Slack', kind: 'oauth', redirectPath: '/api/integrations/slack/callback' },
  { id: 'wordpress', label: 'WordPress.com', kind: 'oauth', redirectPath: '/api/integrations/wordpress/callback' },
  { id: 'zoho-crm', label: 'Zoho CRM', kind: 'oauth', redirectPath: '/api/integrations/zoho-crm/callback' },
  { id: 'stripe', label: 'Stripe (Connect OAuth)', kind: 'oauth', redirectPath: '/api/integrations/stripe/callback' },
  { id: 'google-translate', label: 'Google Translate', kind: 'apiKey' },
  { id: 'openai', label: 'OpenAI (platform fallback key)', kind: 'apiKey' },
  { id: 'realtimekit', label: 'Cloudflare RealtimeKit (video calls + screen sharing)', kind: 'realtimekit', fields: REALTIMEKIT_FIELDS },
];

function appFieldKeys(app: PlatformAppDef): string[] {
  if (app.kind === 'oauth') return ['oauthClientId', 'oauthClientSecret'];
  if (app.kind === 'apiKey') return ['apiKey'];
  return (app.fields ?? REALTIMEKIT_FIELDS).map((f) => f.key);
}
const CHANNEL_PREFIX = 'channel.';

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
  const [intApps, setIntApps] = useState<Record<string, Record<string, string>>>({});
  const [savingApp, setSavingApp] = useState<string | null>(null);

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
          d.tier = String(rec.tier ?? '');
          d.active = rec.active === true;
          d.webhooks = rec.webhooks === true;
        }
        // Enterprise gate never defaults OFF: missing key or unparseable = enabled.
        const gateRaw = settings[`${CHANNEL_PREFIX}${provider.id}.enabled`];
        d.inboxEnabled = gateRaw === undefined || gateRaw === null ? true : gateRaw === true || gateRaw === 'true';
        try {
          if (typeof gateRaw === 'string') d.inboxEnabled = JSON.parse(gateRaw) as boolean;
          else if (typeof gateRaw === 'boolean') d.inboxEnabled = gateRaw;
        } catch {
          d.inboxEnabled = true;
        }
        next[provider.id] = d;
      }
      setDrafts(next);
      const intNext: Record<string, Record<string, string>> = {};
      for (const app of PLATFORM_APPS) {
        const raw = settings[`integration.${app.id}`] as Record<string, unknown> | undefined;
        const entry: Record<string, string> = {};
        for (const key of appFieldKeys(app)) entry[key] = String(raw?.[key] ?? '');
        intNext[app.id] = entry;
      }
      setIntApps(intNext);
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
          tier: draft.tier,
          active: draft.active,
          webhooks: draft.webhooks,
        },
        [`${CHANNEL_PREFIX}${provider.id}.enabled`]: draft.inboxEnabled,
      });
      toast({ body: `${provider.name} saved` });
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Save failed', type: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const setIntApp = (id: string, patch: Record<string, string>) =>
    setIntApps((prev) => ({ ...prev, [id]: { ...(prev[id] ?? {}), ...patch } }));

  const saveIntApp = async (app: PlatformAppDef) => {
    const v = intApps[app.id] ?? {};
    setSavingApp(app.id);
    try {
      const value: Record<string, unknown> = {};
      for (const key of appFieldKeys(app)) value[key] = String(v[key] ?? '').trim();
      value.active = app.kind === 'realtimekit'
        ? Boolean(value.accountId && value.apiToken && value.appId)
        : Boolean(value.oauthClientId || value.apiKey);
      await api.updateAdminSettings({ [`integration.${app.id}`]: value });
      toast({ body: `${app.label} platform app saved — workspaces can now connect with one click` });
      void load();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Save failed', type: 'error' });
    } finally {
      setSavingApp(null);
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

  const callbackUrl = provider.oauth
    ? `${window.location.origin}${provider.oauth.callbackPath}`
    : null;

  const grouped = GROUPS.map((group) => ({
    group,
    providers: PROVIDERS.filter((p) => p.group === group),
  }));

  return (
    <div className="ccx-services ccx-page">
      <div className="ccx-page__header" data-testid="ccx-services-page-header">
        <div className="ccx-page__title-wrap">
          <h1 className="ccx-page__title">Services</h1>
          <p className="ccx-page__desc">Provider OAuth configuration for admins.</p>
        </div>
      </div>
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

        <div className="ccx-services__card" data-testid={`services-capability-${provider.id}`}>
          <p className="ccx-services__guide" data-testid={`services-capability-note-${provider.id}`}>
            Inbox: {provider.messaging ? 'messages' : 'no DMs'}{provider.comments ? ' + comments' : ''} — {provider.capabilityNote}.
          </p>
          <div className="ccx-services__field-row">
            <span className="ccx-services__label">Inbox support</span>
            <div className="ccx-services__field">
              <label className="ccx-services__check">
                <input
                  type="checkbox"
                  checked={draft.inboxEnabled}
                  onChange={(e) => setField({ inboxEnabled: e.target.checked })}
                  data-testid={`services-${provider.id}-inbox`}
                />
                <span>Enabled in inbox</span>
              </label>
              <Button label="Save" variant="primary" size="sm" isDisabled={saving} onClick={() => void save()} data-testid={`services-${provider.id}-inbox-save`} />
            </div>
          </div>
        </div>

        {provider.oauth ? (
          <>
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
                    {provider.oauth?.appIdLabel ?? 'App ID'} <span className="ccx-services__req">*</span>
                  </label>
                  <div className="ccx-services__field">
                    <input
                      id={`svc-${provider.id}-appid`}
                      className="ccx-input"
                      autoComplete="off"
                      value={draft.appId}
                      onChange={(e) => setField({ appId: e.target.value })}
                      data-testid={`services-${provider.id}-appid`}
                    />
                  </div>
                </div>

                <div className="ccx-services__field-row">
                  <label className="ccx-services__label" htmlFor={`svc-${provider.id}-secret`}>
                    {provider.oauth?.appSecretLabel ?? 'App secret'} <span className="ccx-services__req">*</span>
                  </label>
                  <div className="ccx-services__field ccx-services__field--secret">
                    <input
                      id={`svc-${provider.id}-secret`}
                      className="ccx-input"
                      autoComplete="new-password"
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

                {provider.oauth.tierOptions && (
                  <div className="ccx-services__field-row">
                    <label className="ccx-services__label" htmlFor={`svc-${provider.id}-tier`}>
                      Tier
                    </label>
                    <div className="ccx-services__field">
                      <select
                        id={`svc-${provider.id}-tier`}
                        className="ccx-input"
                        value={draft.tier}
                        onChange={(e) => setField({ tier: e.target.value })}
                        data-testid={`services-${provider.id}-tier`}
                      >
                        <option value="">Select tier</option>
                        {provider.oauth.tierOptions.map((v) => (
                          <option key={v} value={v}>{v}</option>
                        ))}
                      </select>
                    </div>
                  </div>
                )}

                {provider.oauth.apiVersions && (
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
                        {provider.oauth.apiVersions.map((v) => (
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
                  <div className="ccx-services__callback-label">{provider.oauth.callbackLabel}</div>
                  <div className="ccx-services__callback-row">
                    <input className="ccx-input" readOnly value={callbackUrl} data-testid={`services-${provider.id}-callback`} />
                    <Button label="Copy callback URL" isIconOnly variant="ghost" icon={<CopyIcon />} onClick={() => void copy(callbackUrl)} />
                  </div>
                </div>
              </div>
            )}
          </>
        ) : (
          <div className="ccx-services__card" data-testid={`services-perchannel-${provider.id}`}>
            <h4 className="ccx-services__card-title">Per-channel setup</h4>
            <p className="ccx-services__guide">
              {provider.name} connects per channel — set its credentials when you add the channel in{' '}
              <a href="#/channels">Channels</a>. There is no app-level configuration.
            </p>
            <Button label="Go to Channels" variant="primary" onClick={() => { window.location.hash = '#/channels'; }} />
          </div>
        )}

        <div className="ccx-services__card" data-testid="services-platform-apps">
          <h4 className="ccx-services__card-title">Platform OAuth apps (Apps integrations)</h4>
          <p className="ccx-services__guide">
            Register each app ONCE here — stored in platform settings (DB wins over env vars such as
            SHOPIFY_CLIENT_ID, SLACK_CLIENT_ID, STRIPE_CLIENT_ID or GOOGLE_TRANSLATE_API_KEY, so UI saves
            need no server restart). Workspace admins then see just a one-click Connect in{' '}
            <a href="#/integrations">Apps</a> and never enter keys or secrets. Redirect URIs to register in each
            provider console are shown under its fields.
          </p>
          {PLATFORM_APPS.map((app) => {
            const v = intApps[app.id] ?? {};
            return (
              <div key={app.id} data-testid={`services-platform-${app.id}`}>
                <h5>{app.label}</h5>
                {app.kind === 'oauth' && (
                  <>
                    <div className="ccx-services__field-row">
                      <label className="ccx-services__label" htmlFor={`svc-int-${app.id}-appid`}>{app.label} Client ID</label>
                      <div className="ccx-services__field">
                        <input id={`svc-int-${app.id}-appid`} className="ccx-input" autoComplete="off" value={v.oauthClientId ?? ''} onChange={(e) => setIntApp(app.id, { oauthClientId: e.target.value })} data-testid={`services-platform-${app.id}-clientid`} />
                      </div>
                    </div>
                    <div className="ccx-services__field-row">
                      <label className="ccx-services__label" htmlFor={`svc-int-${app.id}-secret`}>{app.label} Client secret</label>
                      <div className="ccx-services__field">
                        <input id={`svc-int-${app.id}-secret`} className="ccx-input" type={showSecret ? 'text' : 'password'} autoComplete="new-password" value={v.oauthClientSecret ?? ''} onChange={(e) => setIntApp(app.id, { oauthClientSecret: e.target.value })} data-testid={`services-platform-${app.id}-secret`} />
                      </div>
                    </div>
                    {app.redirectPath && (
                      <div className="ccx-services__field-row">
                        <span className="ccx-services__label">Redirect URI</span>
                        <div className="ccx-services__field">
                          <input className="ccx-input" readOnly autoComplete="off" value={`${window.location.origin}${app.redirectPath}`} data-testid={`services-platform-${app.id}-redirect`} />
                        </div>
                      </div>
                    )}
                  </>
                )}
                {app.kind === 'apiKey' && (
                  <div className="ccx-services__field-row">
                    <label className="ccx-services__label" htmlFor={`svc-int-${app.id}-apikey`}>{app.label} API key</label>
                    <div className="ccx-services__field">
                      <input id={`svc-int-${app.id}-apikey`} className="ccx-input" type={showSecret ? 'text' : 'password'} autoComplete="new-password" value={v.apiKey ?? ''} onChange={(e) => setIntApp(app.id, { apiKey: e.target.value })} data-testid={`services-platform-${app.id}-apikey`} />
                    </div>
                  </div>
                )}
                {app.kind === 'realtimekit' && (app.fields ?? REALTIMEKIT_FIELDS).map((f) => (
                  <div className="ccx-services__field-row" key={f.key}>
                    <label className="ccx-services__label" htmlFor={`svc-int-${app.id}-${f.key}`}>{f.label}</label>
                    <div className="ccx-services__field">
                      <input id={`svc-int-${app.id}-${f.key}`} className="ccx-input" type={f.secret && !showSecret ? 'password' : 'text'} autoComplete={f.secret ? 'new-password' : 'off'} value={v[f.key] ?? ''} onChange={(e) => setIntApp(app.id, { [f.key]: e.target.value })} data-testid={`services-platform-${app.id}-${f.key}`} />
                    </div>
                  </div>
                ))}
                <Button label={`Save ${app.label} platform app`} variant="primary" size="sm" isDisabled={savingApp === app.id} onClick={() => void saveIntApp(app)} data-testid={`services-platform-${app.id}-save`} />
              </div>
            );
          })}
        </div>
      </>
    )}
  </section>
  </div>
  );
}
