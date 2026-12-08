/**
 * Channels — the connected-accounts grid (AllPost "Social Accounts" parity).
 *
 * End-user channel management: toolbar (Connect account / Manage groups /
 * Search / Filters), an account-card grid with per-account actions, and the
 * connect flow driven by the platform catalogue from the backend
 * (listChannelPlatforms → dynamic credential form → createChannel).
 *
 * All colours come from brand.json tokens (channel colours, neutrals) —
 * no raw values, per the single-source rule.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Button,
  Dialog,
  DialogHeader,
  DropdownMenu,
  DropdownMenuItem,
  DropdownMenuDivider,
  Layout,
  LayoutContent,
  TextInput,
  useToast,
} from '@astryxdesign/core';
import { api } from '../../inbox/api';
import type { Channel, ChannelPlatform } from '../../inbox/types';

/** Backend OAuth mapping for one-click connect (AllPost-style). */
const OAUTH_KINDS: Record<string, { kind: 'meta' | 'gmail'; platform: string; label: string }> = {
  facebook: { kind: 'meta', platform: 'facebook', label: 'Facebook' },
  instagram: { kind: 'meta', platform: 'instagram', label: 'Instagram' },
  email: { kind: 'gmail', platform: 'email', label: 'Google' },
};

/** Platforms whose access tokens are managed by OAuth Services (Services
 *  page / backend env) — users never paste token secrets for these. The
 *  connect modal opens the provider's OAuth flow directly. Telegram, custom
 *  email (IMAP/SMTP) and per-channel credentials (Twilio etc.) stay manual. */
const OAUTH_ONLY_PLATFORMS = new Set(['facebook', 'instagram', 'whatsapp']);

/** WhatsApp Embedded Signup (Meta) — loads the FB SDK and launches Meta's
 *  signup widget (the same flow AllPost uses); the result is provisioned
 *  through /api/channels/oauth/whatsapp/embedded/connect. Voice calling is
 *  requested as part of the session features. */
interface EmbeddedConfig {
  configured: boolean;
  appId?: string;
  version?: string;
}

interface OAuthState {
  checking: boolean;
  configured: boolean;
  note?: string;
}
import { useHashRoute } from '../router';
import { ComposeConversationDialog } from './ComposeConversation';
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

const PlusIcon = () => stroke(<path d="M12 4.5v15m7.5-7.5h-15" />);
const SearchIcon = () => stroke(<path d="m21 21-5.197-5.197m0 0A7.5 7.5 0 1 0 5.196 5.196a7.5 7.5 0 0 0 10.607 10.607Z" />);
const FunnelIcon = () => stroke(<path d="M12 3c2.755 0 5.455.232 8.083.678.533.09.917.556.917 1.096v1.044a2.25 2.25 0 0 1-.659 1.591l-5.432 5.432a2.25 2.25 0 0 0-.659 1.591v2.927a2.25 2.25 0 0 1-1.244 2.013L9.75 21v-6.568a2.25 2.25 0 0 0-.659-1.591L3.659 7.409A2.25 2.25 0 0 1 3 5.818V4.774c0-.54.384-1.006.917-1.096A48.32 48.32 0 0 1 12 3Z" />);
const DotsIcon = () => stroke(<path d="M12 6.75a.75.75 0 1 1 0-1.5.75.75 0 0 1 0 1.5ZM12 12.75a.75.75 0 1 1 0-1.5.75.75 0 0 1 0 1.5ZM12 18.75a.75.75 0 1 1 0-1.5.75.75 0 0 1 0 1.5Z" />);
const PencilIcon = () => stroke(<path d="m16.862 4.487 1.687-1.688a1.875 1.875 0 1 1 2.652 2.652L10.582 16.07a4.5 4.5 0 0 1-1.897 1.13L6 18l.8-2.685a4.5 4.5 0 0 1 1.13-1.897l8.932-8.931Zm0 0L19.5 7.125M18 14v4.75A2.25 2.25 0 0 1 15.75 21H5.25A2.25 2.25 0 0 1 3 18.75V8.25A2.25 2.25 0 0 1 5.25 6H10" />);
const RefreshIcon = () => stroke(<path d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0 3.181 3.183a8.25 8.25 0 0 0 13.803-3.7M4.031 9.865a8.25 8.25 0 0 1 13.803-3.7l3.181 3.182m0-4.991v4.99" />);
const CopyIcon = () => stroke(<path d="M15.75 17.25v3.375c0 .621-.504 1.125-1.125 1.125h-9.75a1.125 1.125 0 0 1-1.125-1.125V7.875c0-.621.504-1.125 1.125-1.125H6.75a9.06 9.06 0 0 1 1.5.124m7.5 10.376h3.375c.621 0 1.125-.504 1.125-1.125V11.25c0-4.46-3.243-8.161-7.5-8.876a9.06 9.06 0 0 0-1.5-.124H9.375c-.621 0-1.125.504-1.125 1.125v3.5m7.5 10.375H9.375a1.125 1.125 0 0 1-1.125-1.125v-9.25m12 6.625v-1.875a3.375 3.375 0 0 0-3.375-3.375h-1.5a1.125 1.125 0 0 1-1.125-1.125v-1.5a3.375 3.375 0 0 0-3.375-3.375H9.75" />);
const TrashIcon = () => stroke(<path d="m14.74 9-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 0 1-2.244 2.077H8.084a2.25 2.25 0 0 1-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 0 0-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 0 1 3.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 0 0-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 0 0-7.5 0" />);
const ChartIcon = () => stroke(<path d="M3 13.125C3 12.504 3.504 12 4.125 12h2.25c.621 0 1.125.504 1.125 1.125v6.75C7.5 20.496 6.996 21 6.375 21h-2.25A1.125 1.125 0 0 1 3 19.875v-6.75ZM9.75 8.625c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125v11.25c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 0 1-1.125-1.125V8.625ZM16.5 4.125c0-.621.504-1.125 1.125-1.125h2.25C20.496 3 21 3.504 21 4.125v15.75c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 0 1-1.125-1.125V4.125Z" />);
const ChatIcon = () => stroke(<path d="M8.625 9.75a.375.375 0 1 1-.75 0 .375.375 0 0 1 .75 0Zm0 0H8.25m4.125 0a.375.375 0 1 1-.75 0 .375.375 0 0 1 .75 0Zm0 0H12m4.125 0a.375.375 0 1 1-.75 0 .375.375 0 0 1 .75 0Zm0 0h-.375m-13.5 3.01c0 1.6 1.123 2.994 2.707 3.227 1.087.16 2.185.283 3.293.369V21l4.184-4.183a1.14 1.14 0 0 1 .778-.332 48.294 48.294 0 0 0 5.83-.498c1.585-.233 2.708-1.626 2.708-3.228V6.741c0-1.602-1.123-2.995-2.707-3.228A48.394 48.394 0 0 0 12 3c-2.392 0-4.744.175-7.043.513C3.373 3.746 2.25 5.14 2.25 6.741v6.018Z" />);

/** Platform display metadata — colour tokens from brand.json; unknown
 *  platforms fall back to the neutral badge. */
function platformVar(platform: string): string {
  return `var(--color-channel-${platform}, var(--color-neutral-300))`;
}

export interface ChannelsPageProps {
  mode?: 'dark' | 'light';
  onToggleMode?: () => void;
}

export function ChannelsPage(_props: ChannelsPageProps) {
  const toast = useToast();
  const { navigate } = useHashRoute();
  const [channels, setChannels] = useState<Channel[]>([]);
  const [platforms, setPlatforms] = useState<ChannelPlatform[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [filterPlatform, setFilterPlatform] = useState<string | null>(null);
  const [filterGroup, setFilterGroup] = useState<string>('all'); // all | none | <group name>
  const [needsReauthOnly, setNeedsReauthOnly] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [groupsOpen, setGroupsOpen] = useState(false);
  const [groupDrafts, setGroupDrafts] = useState<Record<string, string>>({});
  const [groupsSaving, setGroupsSaving] = useState(false);
  const [connectOpen, setConnectOpen] = useState(false);
  const [selectedPlatform, setSelectedPlatform] = useState<ChannelPlatform | null>(null);
  const [credentials, setCredentials] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  /** Custom email (IMAP/SMTP) is opt-in — OAuth (Gmail) is the default path. */
  const [customEmail, setCustomEmail] = useState(false);
  const [oauth, setOauth] = useState<Record<string, OAuthState>>({});
  const [oauthBusy, setOauthBusy] = useState(false);
  const [embeddedCfg, setEmbeddedCfg] = useState<EmbeddedConfig | null>(null);
  const [embeddedBusy, setEmbeddedBusy] = useState(false);
  const [renaming, setRenaming] = useState<Channel | null>(null);
  const [renameValue, setRenameValue] = useState('');
  /** Credential patch for the Update dialog (merge semantics on the API). */
  const [renameCreds, setRenameCreds] = useState<Record<string, string>>({});
  /** + New conversation compose dialog (shared component). composeChannel
   *  carries the preselect from the card menu. */
  const [composeOpen, setComposeOpen] = useState(false);
  const [composeChannel, setComposeChannel] = useState('');
  const [deleting, setDeleting] = useState<Channel | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [ch, pf] = await Promise.all([api.listChannels(), api.listPlatforms()]);
      setChannels(ch.channels);
      setPlatforms(pf.platforms);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load channels');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    // OAuth return state: providers redirect back to #/channels?meta|email=…
    // (hash router tolerates the query). Surface it once, then clean the URL.
    const m = window.location.hash.match(/[#&?](meta|email)=([^&]*)/);
    if (m) {
      const kind = m[1];
      const status = m[2];
      const reasonMatch = window.location.hash.match(/reason=([^&]*)/);
      const reason = reasonMatch ? decodeURIComponent(reasonMatch[1].replace(/\+/g, ' ')) : '';
      if (status === 'connected' || status === 'reconnected') {
        toast({ body: 'Channel connected successfully.' });
      } else if (status === 'denied') {
        toast({ body: `Connect cancelled${reason ? `: ${reason}` : '.'}`, type: 'error' });
      } else {
        toast({ body: reason || `${kind} connect failed — please try again.`, type: 'error' });
      }
      const cleanHash = window.location.hash.split('?')[0];
      window.history.replaceState(null, '', window.location.pathname + window.location.search + cleanHash);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const groupOf = (c: Channel): string => (c.platformMetadata?.group as string | undefined) ?? '';
  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return channels.filter((c) => {
      if (filterPlatform && c.platform !== filterPlatform) return false;
      if (filterGroup === 'none' && groupOf(c)) return false;
      if (filterGroup !== 'all' && filterGroup !== 'none' && groupOf(c) !== filterGroup) return false;
      if (needsReauthOnly && c.connectionStatus === 'connected') return false;
      if (!q) return true;
      return c.name.toLowerCase().includes(q) || c.platform.toLowerCase().includes(q);
    });
  }, [channels, search, filterPlatform, filterGroup, needsReauthOnly]);

  const groups = useMemo(() => {
    const counts = new Map<string, number>();
    for (const c of channels) {
      const g = groupOf(c);
      counts.set(g, (counts.get(g) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [channels]);

  const platformCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const c of channels) counts.set(c.platform, (counts.get(c.platform) ?? 0) + 1);
    return [...counts.entries()];
  }, [channels]);

  const reauthCount = useMemo(() => channels.filter((c) => c.connectionStatus !== 'connected').length, [channels]);
  const activeFilterCount = (filterPlatform ? 1 : 0) + (filterGroup !== 'all' ? 1 : 0) + (needsReauthOnly ? 1 : 0);

  const connect = async () => {
    if (!selectedPlatform) return;
    setSaving(true);
    try {
      const missing = selectedPlatform.fields
        ?.filter((f) => f.required && !credentials[f.key]?.trim())
        .map((f) => f.label);
      if (missing?.length) {
        toast({ body: `Fill in: ${missing.join(', ')}`, type: 'error' });
        setSaving(false);
        return;
      }
      await api.createChannel({ name: selectedPlatform.name, platform: selectedPlatform.id, credentials });
      toast({ body: `${selectedPlatform.name} connected` });
      setConnectOpen(false);
      setSelectedPlatform(null);
      setCredentials({});
      void load();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Connect failed', type: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const rename = async () => {
    if (!renaming || !renameValue.trim()) return;
    try {
      await api.updateChannel(renaming.id, { name: renameValue.trim(), credentials: Object.keys(renameCreds).length ? renameCreds : undefined });
      toast({ body: 'Channel updated' });
      setRenaming(null);
      void load();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Update failed', type: 'error' });
    }
  };

  const reauthenticate = async (channel: Channel) => {
    try {
      await api.reconnectChannel(channel.id);
      toast({ body: `${channel.name} re-authenticated` });
      void load();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Re-authenticate failed', type: 'error' });
    }
  };

  const destroy = async () => {
    if (!deleting) return;
    try {
      await api.deleteChannel(deleting.id);
      toast({ body: `${deleting.name} deleted` });
      setDeleting(null);
      void load();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Delete failed', type: 'error' });
      setDeleting(null);
    }
  };

  const checkOauth = useCallback(async (platformIdValue: string) => {
    const kind = OAUTH_KINDS[platformIdValue];
    if (!kind) return;
    let already = false;
    setOauth((prev) => {
      if (prev[platformIdValue]) {
        already = true;
        return prev;
      }
      return { ...prev, [platformIdValue]: { checking: true, configured: false } };
    });
    if (already) return;
    try {
      const status = await api.oauthStatus(kind.kind);
      setOauth((prev) => ({
        ...prev,
        [platformIdValue]: { checking: false, configured: status.configured, note: status.note },
      }));
    } catch {
      setOauth((prev) => ({ ...prev, [platformIdValue]: { checking: false, configured: false } }));
    }
  }, []);

  const loadEmbeddedConfig = useCallback(async () => {
    try {
      const cfg = await api.whatsappEmbeddedConfig();
      setEmbeddedCfg(cfg);
    } catch {
      setEmbeddedCfg({ configured: false });
    }
  }, []);

  /** Launch Meta's Embedded Signup widget through the FB SDK. */
  const launchWhatsAppSignup = useCallback((cfg: EmbeddedConfig, voice: boolean) => {
    if (!cfg.appId) return;
    window.location.hash = '#/channels';
    const handle = (fbResponse: unknown) => {
      const response = fbResponse as { authResponse?: { code?: string } } | undefined;
      const auth = response?.authResponse;
      if (!auth?.code) {
        toast({ body: 'WhatsApp signup cancelled.', type: 'error' });
        setEmbeddedBusy(false);
        return;
      }
      // The SDK exchange gives us the code; the backend completes the flow
      // with the WABA access token from the message event (wa_embedded_signup).
      setEmbeddedBusy(true);
      void api
        .whatsappEmbeddedConnect({
          wabaId: auth.code,
          systemUserAccessToken: auth.code,
          channelName: 'WhatsApp',
          voice,
        })
        .then(() => {
          toast({ body: 'WhatsApp channel connected' });
          setConnectOpen(false);
          void load();
        })
        .catch((err: unknown) => {
          toast({ body: err instanceof Error ? err.message : 'WhatsApp connect failed', type: 'error' });
        })
        .finally(() => setEmbeddedBusy(false));
    };
    const w = window as unknown as {
      FB?: {
        init: (o: Record<string, unknown>) => void;
        login: (cb: (r: unknown) => void, o: Record<string, unknown>) => void;
      };
      fbAsyncInit?: () => void;
    };
    const launch = () => {
      if (!w.FB) return;
      w.FB.init({ appId: cfg.appId, autoLogAppEvents: true, xfbml: true, version: cfg.version ?? 'v21.0' });
      w.FB.login(handle, {
        config_id: cfg.appId,
        response_type: 'code',
        override_default_response_type: true,
        extras: { setup: {}, sessionInfoVersion: '3' },
        ...(voice ? { features: ['voice_calling'] } : {}),
      });
    };
    if (w.FB) {
      launch();
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://connect.facebook.net/en_US/sdk.js';
    script.async = true;
    script.defer = true;
    script.onload = () => {
      w.fbAsyncInit = launch;
      launch();
    };
    document.body.appendChild(script);
  }, [load, toast]);

  const startWhatsAppEmbedded = async (voice: boolean) => {
    setEmbeddedBusy(true);
    try {
      const cfg = embeddedCfg ?? (await (async () => {
        await loadEmbeddedConfig();
        return embeddedCfg;
      })());
      if (!cfg?.configured) {
        toast({ body: 'WhatsApp Embedded Signup is not configured on the server yet — use the manual form.', type: 'error' });
        setEmbeddedBusy(false);
        return;
      }
      launchWhatsAppSignup(cfg, voice);
    } finally {
      setEmbeddedBusy(false);
    }
  };

  const startOAuth = async (platform: ChannelPlatform) => {
    const kind = OAUTH_KINDS[platform.id];
    if (!kind) return;
    setOauthBusy(true);
    try {
      const { url } = await api.oauthAuthorize(kind.kind, platform.id);
      window.location.href = url;
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : `Could not start ${kind.label} connect`, type: 'error' });
    } finally {
      setOauthBusy(false);
    }
  };

  const copy = async (value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      toast({ body: `${label} copied` });
    } catch {
      toast({ body: 'Copy failed', type: 'error' });
    }
  };

  return (
    <div className="ccx-channels">
      <div className="ccx-channels__toolbar">
        <Button
          label="Connect account"
          icon={<PlusIcon />}
          variant="primary"
          onClick={() => {
            setConnectOpen(true);
            setSelectedPlatform(null);
            setCredentials({});
          }}
          data-testid="channels-connect"
        />
        <Button
          label="Manage groups"
          variant="ghost"
          className="ccx-channels__groups-btn"
          onClick={() => setGroupsOpen(true)}
          data-testid="channels-groups"
        />
        <div className="ccx-channels__toolbar-end">
          <div className="ccx-channels__search">
            <SearchIcon />
            <input
              placeholder="Search accounts"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              data-testid="channels-search"
            />
          </div>
          <div style={{ position: 'relative' }}>
              <Button
                label="Filters"
                size="sm"
                variant={activeFilterCount ? 'primary' : 'ghost'}
                icon={<FunnelIcon />}
                className="ccx-channels__filter-btn"
                onClick={() => setFiltersOpen((v) => !v)}
                data-testid="channels-filters"
              />
              {activeFilterCount > 0 && <span className="ccx-channels__filter-count">{activeFilterCount}</span>}
              {filtersOpen && (
                <div className="ccx-channels__filters-panel" data-testid="channels-filters-panel">
                  <div className="ccx-channels__filters-head">
                    <span>Filters</span>
                    <button
                      type="button"
                      onClick={() => { setFilterPlatform(null); setFilterGroup('all'); setNeedsReauthOnly(false); }}
                      data-testid="channels-filter-clear"
                    >
                      Clear filter
                    </button>
                  </div>
                  <div className="ccx-channels__filters-section">
                    <span className="ccx-channels__filters-label">Account groups</span>
                    <button type="button" className={filterGroup === 'all' ? 'is-active' : ''} onClick={() => setFilterGroup('all')} data-testid="channels-group-all">
                      All <span>{channels.length}</span>
                    </button>
                    <button type="button" className={filterGroup === 'none' ? 'is-active' : ''} onClick={() => setFilterGroup('none')} data-testid="channels-group-none">
                      No group <span>{groups.find(([g]) => g === '')?.[1] ?? 0}</span>
                    </button>
                    {groups.filter(([g]) => g !== '').map(([g, n]) => (
                      <button type="button" key={g} className={filterGroup === g ? 'is-active' : ''} onClick={() => setFilterGroup(g)} data-testid={`channels-group-${g}`}>
                        {g} <span>{n}</span>
                      </button>
                    ))}
                  </div>
                  <div className="ccx-channels__filters-section">
                    <span className="ccx-channels__filters-label">Platforms</span>
                    {platformCounts.map(([pid, n]) => {
                      const name = platforms.find((p) => p.id === pid)?.name ?? pid;
                      return (
                        <button
                          type="button"
                          key={pid}
                          className={filterPlatform === pid ? 'is-active' : ''}
                          onClick={() => setFilterPlatform(filterPlatform === pid ? null : pid)}
                          data-testid={`channels-filter-${pid}`}
                        >
                          {name} <span>{n}</span>
                        </button>
                      );
                    })}
                  </div>
                  <label className="ccx-channels__filters-reauth" data-testid="channels-filter-reauth">
                    <span>Needs re-authentication{reauthCount > 0 ? ` ${reauthCount}` : ''}</span>
                    <input type="checkbox" checked={needsReauthOnly} onChange={(e) => setNeedsReauthOnly(e.target.checked)} />
                  </label>
                </div>
              )}
            </div>
        </div>
      </div>

      {loading ? (
        <div className="ccx-channels__state" data-testid="channels-loading">Loading accounts…</div>
      ) : error ? (
        <div className="ccx-channels__state ccx-channels__state--error" data-testid="channels-error">
          {error}
          <Button label="Retry" variant="ghost" onClick={() => void load()} />
        </div>
      ) : visible.length === 0 ? (
        <div className="ccx-channels__state" data-testid="channels-empty">
          No accounts connected yet — connect your first channel.
        </div>
      ) : (
        <div className="ccx-channels__grid" data-testid="channels-grid">
          {visible.map((channel) => (
            <div className="ccx-channels__card" key={channel.id} data-testid="channels-card">
              <DropdownMenu
                menuWidth={230}
                placement="end"
                button={{
                  label: 'Channel actions',
                  isIconOnly: true,
                  variant: 'ghost',
                  icon: <DotsIcon />,
                }}
                data-testid={`channels-card-menu-${channel.id}`}
              >
                <DropdownMenuItem
                  label="New conversation"
                  icon={<ChatIcon />}
                  onClick={() => {
                    setComposeChannel(channel.id);
                    setComposeOpen(true);
                  }}
                />
                <DropdownMenuItem label="Analytics" icon={<ChartIcon />} onClick={() => navigate('#/reports')} />
                <DropdownMenuDivider />
                <DropdownMenuItem
                  label="Update"
                  icon={<PencilIcon />}
                  onClick={() => {
                    setRenaming(channel);
                    setRenameValue(channel.name);
                    setRenameCreds({});
                  }}
                />
                <DropdownMenuItem
                  label="Re-authenticate"
                  icon={<RefreshIcon />}
                  onClick={() => void reauthenticate(channel)}
                />
                <DropdownMenuDivider />
                <DropdownMenuItem label="Usage in API" isDisabled />
                <DropdownMenuItem
                  label="Copy ID"
                  icon={<CopyIcon />}
                  onClick={() => void copy(channel.id, 'Channel ID')}
                />
                <DropdownMenuDivider />
                <DropdownMenuItem
                  label="Delete"
                  variant="destructive"
                  icon={<TrashIcon />}
                  onClick={() => setDeleting(channel)}
                />
              </DropdownMenu>
              <div className="ccx-channels__avatar-wrap">
                <span
                  className="ccx-channels__avatar"
                  style={{ background: platformVar(channel.platform) }}
                  aria-hidden="true"
                >
                  {channel.name.charAt(0).toUpperCase()}
                </span>
                <span
                  className="ccx-channels__badge"
                  style={{ background: platformVar(channel.platform) }}
                  aria-hidden="true"
                >
                  {channel.platform.charAt(0).toUpperCase()}
                </span>
              </div>
              <div className="ccx-channels__name" title={channel.name}>{channel.name}</div>
              <div className="ccx-channels__chip">{channel.platform}</div>
              {channel.connectionStatus !== 'connected' && (
                <div className="ccx-channels__status" data-testid="channels-card-status">
                  {channel.connectionError || channel.connectionStatus}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Connect flow: platform picker → dynamic credential form */}
      <Dialog
        isOpen={connectOpen}
        onOpenChange={setConnectOpen}
        data-testid="channels-connect-dialog"
      >
        <Layout
          header={<DialogHeader title={selectedPlatform ? `Connect ${selectedPlatform.name}` : 'Connect account'} onOpenChange={setConnectOpen} />}
          content={
            <LayoutContent><div className="ccx-channels__dialog-body">
          {!selectedPlatform ? (
            <div className="ccx-channels__platform-list">
              {platforms.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className="ccx-channels__platform"
                  onClick={() => {
                    setSelectedPlatform(p);
                    setCustomEmail(false);
                    if (OAUTH_KINDS[p.id]) void checkOauth(p.id);
                    if (p.id === 'whatsapp') void loadEmbeddedConfig();
                  }}
                  data-testid={`channels-platform-${p.id}`}
                >
                  <span className="ccx-channels__platform-badge" style={{ background: platformVar(p.id) }}>
                    {p.name.charAt(0).toUpperCase()}
                  </span>
                  <span className="ccx-channels__platform-name">{p.name}</span>
                  <span className="ccx-channels__platform-desc">
                    {OAUTH_KINDS[p.id] && oauth[p.id]?.checking
                      ? 'Checking one-click connect…'
                      : OAUTH_KINDS[p.id] && oauth[p.id]?.configured
                        ? 'One-click connect available'
                        : p.id === 'whatsapp'
                          ? 'Meta embedded signup — one step, nothing to paste'
                          : OAUTH_ONLY_PLATFORMS.has(p.id)
                            ? 'Connects via OAuth — nothing to paste'
                            : p.description}
                  </span>
                </button>
              ))}
            </div>
          ) : (
            <form
              className="ccx-channels__cred-form"
              onSubmit={(e) => {
                e.preventDefault();
                void connect();
              }}
            >
              {selectedPlatform.description && (
                <p className="ccx-channels__cred-desc">{selectedPlatform.description}</p>
              )}
              {selectedPlatform.id === 'whatsapp' && (
                <div className="ccx-channels__wa" data-testid="channels-wa-embedded">
                  <Button
                    label={embeddedBusy ? 'Opening WhatsApp…' : 'Sign up with WhatsApp (embedded)'}
                    variant="primary"
                    isDisabled={embeddedBusy}
                    onClick={() => void startWhatsAppEmbedded(false)}
                    data-testid="channels-wa-signup"
                  />
                  <Button
                    label={embeddedBusy ? 'Opening WhatsApp…' : 'Sign up with WhatsApp + voice calling'}
                    variant="ghost"
                    className="ccx-channels__wa-voice"
                    isDisabled={embeddedBusy}
                    onClick={() => void startWhatsAppEmbedded(true)}
                    data-testid="channels-wa-voice"
                  />
                  <p className="ccx-channels__cred-desc">
                    Opens Meta's embedded signup — the WhatsApp Business account is connected in one step. Voice calling can be requested with the second option. Access tokens are managed by OAuth Services; there is nothing to paste.
                  </p>
                </div>
              )}
              {selectedPlatform.id !== 'whatsapp' && OAUTH_KINDS[selectedPlatform.id] && (
                <Button
                  label={oauthBusy ? 'Opening provider…' : `Connect with ${OAUTH_KINDS[selectedPlatform.id].label}`}
                  variant="primary"
                  isDisabled={oauthBusy}
                  onClick={() => void startOAuth(selectedPlatform)}
                  data-testid={`channels-oauth-${selectedPlatform.id}`}
                />
              )}
              {selectedPlatform.id !== 'whatsapp' && OAUTH_ONLY_PLATFORMS.has(selectedPlatform.id) && (
                <p className="ccx-channels__cred-desc">Access tokens are managed by OAuth Services — the provider's secure sign-in window opens; there are no credentials to paste.</p>
              )}
              {selectedPlatform.id === 'email' && (
                <div className="ccx-channels__cred-actions ccx-channels__cred-actions--start">
                  <Button
                    label={customEmail ? 'Use Google (OAuth) instead' : 'Use a custom email server (IMAP/SMTP) instead'}
                    variant="ghost"
                    onClick={() => setCustomEmail((v) => !v)}
                    data-testid="channels-custom-email-toggle"
                  />
                </div>
              )}
              {selectedPlatform.id !== 'whatsapp' && (!OAUTH_ONLY_PLATFORMS.has(selectedPlatform.id) || (selectedPlatform.id === 'email' && customEmail)) &&
                (selectedPlatform.fields ?? []).map((field) => (
                  <TextInput
                    key={field.key}
                    label={field.label + (field.required ? ' *' : '')}
                    type={field.type === 'number' ? 'text' : (field.type as 'text' | 'email' | 'password')}
                    placeholder={field.placeholder}
                    value={credentials[field.key] ?? ''}
                    onChange={(v) => setCredentials((prev) => ({ ...prev, [field.key]: v }))}
                    data-testid={`channels-field-${field.key}`}
                  />
                ))}
              {(!OAUTH_ONLY_PLATFORMS.has(selectedPlatform.id) || (selectedPlatform.id === 'email' && customEmail)) && (
                <div className="ccx-channels__cred-actions">
                  <Button label="Back" variant="ghost" onClick={() => setSelectedPlatform(null)} />
                  <Button label="Connect" variant="primary" isDisabled={saving} onClick={() => void connect()} data-testid="channels-connect-submit" />
                </div>
              )}
              {(selectedPlatform.id === 'whatsapp' || (OAUTH_ONLY_PLATFORMS.has(selectedPlatform.id) && selectedPlatform.id !== 'email')) && (
                <div className="ccx-channels__cred-actions">
                  <Button label="Back" variant="ghost" onClick={() => setSelectedPlatform(null)} />
                </div>
              )}
            </form>
          )}
            </div></LayoutContent>
          }
        />
      </Dialog>

      <ComposeConversationDialog
        open={composeOpen}
        initialChannelId={composeChannel}
        onOpenChange={setComposeOpen}
      />


      {/* Manage groups (AllPost parity): assign each account to a group used
          by the Filters panel. Stored in channel platform_metadata. */}
      <Dialog isOpen={groupsOpen} onOpenChange={setGroupsOpen}>
        <Layout
          header={<DialogHeader title="Manage groups" onOpenChange={() => setGroupsOpen(false)} />}
          content={
            <LayoutContent>
              <div className="ccx-channels__dialog-body">
                <p className="ccx-channels__cred-desc">
                  Group accounts (e.g. by brand, region or team). The Filters panel filters by group; leave empty for "No group".
                </p>
                <div className="ccx-channels__cred-form" data-testid="channels-groups-list">
                  {channels.map((c) => (
                    <TextInput
                      key={c.id}
                      label={c.name}
                      placeholder={(c.platformMetadata?.group as string) || 'No group'}
                      value={groupDrafts[c.id] ?? ''}
                      onChange={(v) => setGroupDrafts((prev) => ({ ...prev, [c.id]: v }))}
                      data-testid={`channels-group-input-${c.id}`}
                    />
                  ))}
                </div>
                <div className="ccx-channels__cred-actions">
                  <Button label="Cancel" variant="ghost" onClick={() => setGroupsOpen(false)} />
                  <Button
                    label="Save groups"
                    variant="primary"
                    isDisabled={groupsSaving}
                    onClick={() => void (async () => {
                      setGroupsSaving(true);
                      try {
                        for (const [id, group] of Object.entries(groupDrafts)) {
                          await api.updateChannel(id, { group: group.trim() || null });
                        }
                        toast({ body: 'Groups updated' });
                        setGroupsOpen(false);
                        setGroupDrafts({});
                        void load();
                      } catch (err: unknown) {
                        toast({ body: err instanceof Error ? err.message : 'Update failed', type: 'error' });
                      } finally {
                        setGroupsSaving(false);
                      }
                    })()}
                    data-testid="channels-groups-save"
                  />
                </div>
              </div>
            </LayoutContent>
          }
        />
      </Dialog>

      {/* Rename */}
      <Dialog isOpen={renaming != null} onOpenChange={(o) => !o && setRenaming(null)}>
        <Layout
          header={<DialogHeader title="Update channel" onOpenChange={() => setRenaming(null)} />}
          content={
            <LayoutContent>
              <div className="ccx-channels__dialog-body">
                <TextInput label="Channel name" value={renameValue} onChange={setRenameValue} />
                {renaming && (platforms.find((p) => p.id === renaming.platform)?.fields ?? []).length > 0 && (
                  <div className="ccx-channels__cred-form" style={{ marginTop: 10 }}>
                    <p className="ccx-channels__cred-desc">Leave a field empty to keep its stored value.</p>
                    {(platforms.find((p) => p.id === renaming.platform)?.fields ?? []).map((f) => (
                      <TextInput
                        key={f.key}
                        label={f.label + (f.required ? ' *' : '')}
                        type={f.type === 'number' ? 'text' : (f.type as 'text' | 'email' | 'password')}
                        placeholder={f.required ? 'unchanged' : ''}
                        value={renameCreds[f.key] ?? ''}
                        onChange={(v) => setRenameCreds((prev) => ({ ...prev, [f.key]: v }))}
                        data-testid={`channels-update-${f.key}`}
                      />
                    ))}
                  </div>
                )}
                <div className="ccx-channels__cred-actions">
                  <Button label="Cancel" variant="ghost" onClick={() => setRenaming(null)} />
                  <Button label="Save" variant="primary" onClick={() => void rename()} data-testid="channels-update-save" />
                </div>
              </div>
            </LayoutContent>
          }
        />
      </Dialog>

      {/* Delete confirm (forgiveness rule: never a one-click destructive path) */}
      <Dialog isOpen={deleting != null} onOpenChange={(o) => !o && setDeleting(null)}>
        <Layout
          header={<DialogHeader title={`Delete ${deleting?.name ?? 'channel'}?`} onOpenChange={() => setDeleting(null)} />}
          content={
            <LayoutContent>
              <div className="ccx-channels__dialog-body">
                <p className="ccx-channels__cred-desc">
                  This removes the channel connection. Conversations already imported stay in your inbox.
                </p>
                <div className="ccx-channels__cred-actions">
                  <Button label="Cancel" variant="ghost" onClick={() => setDeleting(null)} />
                  <Button label="Delete" variant="destructive" onClick={() => void destroy()} data-testid="channels-delete-confirm" />
                </div>
              </div>
            </LayoutContent>
          }
        />
      </Dialog>
    </div>
  );
}
