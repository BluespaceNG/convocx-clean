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

/** Backend OAuth mapping for one-click connect (AllPost-style). Keys are
 *  *display-tile* ids — tiles are split by connect method, not vendor:
 *  Gmail OAuth (`gmail`) vs custom IMAP/SMTP (`email_custom`). WhatsApp
 *  uses Embedded Signup directly (single step). */
const OAUTH_KINDS: Record<string, { kind: 'meta' | 'gmail'; platform: string; label: string }> = {
  facebook: { kind: 'meta', platform: 'facebook', label: 'Facebook' },
  instagram: { kind: 'meta', platform: 'instagram', label: 'Instagram' },
  gmail: { kind: 'gmail', platform: 'email', label: 'Google' },
};

/** Tiles that never show credential fields or a manual Connect button.
 *  `gmail` = Google OAuth (direct launch), `whatsapp` = Embedded Signup
 *  (direct launch — single step, no intermediate dialog).
 *  `email_custom` is the manual IMAP/SMTP tile. WhatsApp Voice was removed
 *  per user request — voice is negotiated inside the WhatsApp flow. */
const OAUTH_ONLY_TILES = new Set(['facebook', 'instagram', 'gmail', 'whatsapp']);

/** WhatsApp Embedded Signup (Meta) — loads the FB SDK and launches Meta's
 *  signup widget (the same flow AllPost uses); the result is provisioned
 *  through /api/channels/oauth/whatsapp/embedded/connect. Voice calling is
 *  requested as part of the session features. */
interface EmbeddedConfig {
  configured: boolean;
  appId?: string;
  version?: string;
}

/** Per-platform OAuth readiness, checked when a platform is picked so the
 *  dialog shows one-click only where the backend is actually configured. */
type OauthReadiness =
  | { status: 'unchecked' }
  | { status: 'checking' }
  | { status: 'ready' }
  | { status: 'unavailable'; note?: string };

/** Display tile: one connect path per tile. OAuth tiles launch directly;
 *  manual tiles open the credential form. `backendId` is what the API receives. */
interface DisplayTile {
  syntheticId: string;
  backendId: string;
  name: string;
  description?: string;
  fields: ChannelPlatform['fields'];
  oauthKind?: 'meta' | 'gmail';
  oauthLabel?: string;
  embeddedVoice?: boolean;
}

import { useHashRoute } from '../router';
import { ComposeConversationDialog } from './ComposeConversation';
import { platformIcon } from '../../brand/platformIcons';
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
  const [search, setSearch] = useState('');
  const [filterPlatform, setFilterPlatform] = useState<string | null>(null);
  const [filterGroup, setFilterGroup] = useState<string>('all'); // all | none | <group name>
  const [needsReauthOnly, setNeedsReauthOnly] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  /** Removed channels collapse by default (audit on demand, zero clutter). */
  const [showRemoved, setShowRemoved] = useState(false);
  const [connectOpen, setConnectOpen] = useState(false);
  const [selectedPlatform, setSelectedPlatform] = useState<ChannelPlatform | null>(null);
  const [credentials, setCredentials] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [oauthBusy, setOauthBusy] = useState(false);
  const [oauthReady, setOauthReady] = useState<OauthReadiness>({ status: 'unchecked' });
  const [selectedTile, setSelectedTile] = useState<DisplayTile | null>(null);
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

  /** B-2 borrow catalog: AllPost workspaces' connected socials for one-click
   *  adoption. idle → loading → ready | unlinked | error. */
  interface BorrowedAccount {
    uuid: string;
    workspaceUuid: string;
    name: string;
    username?: string | null;
    provider: string;
    providerId: string;
    avatarUrl?: string | null;
    authorized: boolean;
    platform: string | null;
    manageable: boolean;
    manageUrl: string;
  }
  const [borrowed, setBorrowed] = useState<
    | { status: 'idle' }
    | { status: 'loading' }
    | { status: 'unlinked' }
    | { status: 'error'; message: string }
    | { status: 'ready'; accounts: BorrowedAccount[] }
  >({ status: 'idle' });
  const [linkingUuid, setLinkingUuid] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [ch, pf] = await Promise.all([api.listChannels(), api.listPlatforms()]);
      setChannels(ch.channels);
      setPlatforms(pf.platforms);
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Failed to load channels', type: 'error' });
    } finally {
      setLoading(false);
    }
  }, []);

  const loadBorrowed = useCallback(async () => {
    setBorrowed({ status: 'loading' });
    try {
      const res = await api.listAllpostAccounts();
      setBorrowed({ status: 'ready', accounts: res.accounts ?? [] });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : '';
      const status = (err as { status?: number })?.status;
      if (status === 403 || /not linked|ALLPOST_NOT_LINKED/i.test(msg)) {
        setBorrowed({ status: 'unlinked' });
      } else {
        setBorrowed({ status: 'error', message: 'Could not reach AllPost — native connect below still works.' });
      }
    }
  }, []);

  const linkBorrowed = useCallback(async (account: BorrowedAccount) => {
    setLinkingUuid(account.uuid);
    try {
      await api.createAllpostLink({ mixpostAccountUuid: account.uuid, name: account.name });
      await load();
      setBorrowed((prev) => {
        if (prev.status !== 'ready') return prev;
        return { status: 'ready', accounts: prev.accounts.filter((a) => a.uuid !== account.uuid) };
      });
      toast({ body: `“${account.name}” connected from AllPost.` });
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not link that account.', type: 'error' });
    } finally {
      setLinkingUuid(null);
    }
  }, [load, toast]);

  useEffect(() => {
    void load();
    void loadBorrowed();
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
      void load();
      void loadBorrowed();
      return;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load, loadBorrowed]);

  const groupOf = (c: Channel): string => (c.platformMetadata?.group as string | undefined) ?? '';
  /** User-removed tiles (soft-deleted): hidden behind the audit toggle. */
  const isRemoved = (c: Channel): boolean =>
    c.connectionStatus !== 'connected' &&
    typeof (c as { connectionError?: unknown }).connectionError === 'string' &&
    ((c as { connectionError?: string }).connectionError ?? '').startsWith('Channel removed by user');
  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return channels.filter((c) => {
      if (isRemoved(c)) return false;
      if (filterPlatform && c.platform !== filterPlatform) return false;
      if (filterGroup === 'none' && groupOf(c)) return false;
      if (filterGroup !== 'all' && filterGroup !== 'none' && groupOf(c) !== filterGroup) return false;
      if (needsReauthOnly && c.connectionStatus === 'connected') return false;
      if (!q) return true;
      return c.name.toLowerCase().includes(q) || c.platform.toLowerCase().includes(q);
    });
  }, [channels, search, filterPlatform, filterGroup, needsReauthOnly]);

  const removed = useMemo(() => channels.filter((c) => isRemoved(c)), [channels]);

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
    if (!selectedPlatform || !selectedTile) return;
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
      // email_custom reuses the backend `email` platform.
      const backendId = selectedTile.syntheticId === 'email_custom' ? 'email' : selectedTile.backendId;
      await api.createChannel({ name: selectedTile.name, platform: backendId, credentials });
      toast({ body: `${selectedTile.name} connected` });
      setConnectOpen(false);
      setSelectedPlatform(null);
      setSelectedTile(null);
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


  const loadEmbeddedConfig = useCallback(async (): Promise<EmbeddedConfig> => {
    try {
      const cfg = await api.whatsappEmbeddedConfig();
      setEmbeddedCfg(cfg);
      return cfg;
    } catch {
      const fallback: EmbeddedConfig = { configured: false };
      setEmbeddedCfg(fallback);
      return fallback;
    }
  }, []);

  const tiles: DisplayTile[] = useMemo(() => {
    const byId = new Map(platforms.map((p) => [p.id, p]));
    const out: DisplayTile[] = [];
    const email = byId.get('email');
    if (email) {
      out.push({
        syntheticId: 'gmail', backendId: 'email', name: 'Google Workspace',
        description: 'Gmail via Google — one click, no passwords.',
        fields: [], oauthKind: 'gmail', oauthLabel: 'Google',
      });
      out.push({
        syntheticId: 'email_custom', backendId: 'email', name: 'Custom email (IMAP/SMTP)',
        description: 'Any mailbox via IMAP/SMTP — manual credentials.',
        fields: email.fields ?? [],
      });
    }
    const wa = byId.get('whatsapp');
    if (wa) {
      out.push({
        syntheticId: 'whatsapp', backendId: 'whatsapp', name: 'WhatsApp',
        description: 'WhatsApp Business via Embedded Signup — one click.',
        fields: [], oauthKind: 'meta', oauthLabel: 'WhatsApp',
      });
    }
    for (const p of platforms) {
      if (p.id === 'email' || p.id === 'whatsapp') continue;
      const kind = OAUTH_KINDS[p.id];
      out.push({
        syntheticId: p.id, backendId: p.id, name: p.name,
        description: p.description, fields: p.fields ?? [],
        ...(kind ? { oauthKind: kind.kind, oauthLabel: kind.label } : {}),
      });
    }
    return out;
  }, [platforms]);

  /** Tile click: OAuth tiles (facebook/instagram/gmail) AND WhatsApp
   *  launch immediately — single step, no intermediate dialog. WhatsApp uses
   *  Embedded Signup directly (the tile click is the user gesture, so the FB
   *  SDK popup is allowed). Manual tiles open the credential form directly. */
  const pickTile = (t: DisplayTile) => {
    if (t.syntheticId === 'whatsapp') {
      // Single step: fetch live config and launch the SDK straight away.
      // No dialog — the tile click itself authorises the popup.
      setOauthBusy(true);
      void loadEmbeddedConfig()
        .then((cfg) => {
          if (!cfg.configured || !cfg.appId) {
            setSelectedTile(t);
            setSelectedPlatform(platforms.find((p) => p.id === t.backendId) ?? null);
            setOauthReady({ status: 'unavailable', note: 'WhatsApp Embedded Signup is not configured on this workspace yet.' });
            setConnectOpen(true);
            return;
          }
          launchWhatsAppSignup(cfg, false);
        })
        .catch(() => {
          setSelectedTile(t);
          setSelectedPlatform(platforms.find((p) => p.id === t.backendId) ?? null);
          setOauthReady({ status: 'unavailable' });
          setConnectOpen(true);
        })
        .finally(() => setOauthBusy(false));
      return;
    }
    setSelectedTile(t);
    setSelectedPlatform(platforms.find((p) => p.id === t.backendId) ?? null);
    setCredentials({});
    const kind = OAUTH_KINDS[t.syntheticId];
    if (kind) {
      setOauthReady({ status: 'checking' });
      void api
        .oauthStatus(kind.kind)
        .then((status) => {
          if (status.configured) {
            setOauthReady({ status: 'ready' });
            void startOAuthTile(t);
          } else {
            // Backend not configured: fall through to the dialog with an
            // honest explanation instead of a dead button.
            setOauthReady({ status: 'unavailable', note: status.note });
            setConnectOpen(true);
          }
        })
        .catch(() => {
          setOauthReady({ status: 'unavailable' });
          setConnectOpen(true);
        });
      return;
    }
    setOauthReady({ status: 'unchecked' });
    setConnectOpen(true);
  };

  const startOAuthTile = async (t: DisplayTile) => {
    const kind = OAUTH_KINDS[t.syntheticId];
    if (!kind) return;
    setOauthBusy(true);
    try {
      const { url } = await api.oauthAuthorize(kind.kind, t.backendId);
      window.location.href = url;
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : `Could not start ${kind.label} connect`, type: 'error' });
      // Authorize failed: show the dialog so the user is not stranded.
      setConnectOpen(true);
    } finally {
      setOauthBusy(false);
    }
  };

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
      // Always fetch live config — the state closure is stale on first click
      // (that staleness was the old two-step bug: first click only warmed the
      // cache, second click launched).
      let cfg = embeddedCfg;
      try {
        cfg = await api.whatsappEmbeddedConfig();
        setEmbeddedCfg(cfg);
      } catch {
        cfg = embeddedCfg;
      }
      if (!cfg?.configured || !cfg?.appId) {
        toast({ body: 'WhatsApp Embedded Signup is not configured on the server yet — ask an admin to configure the Meta app.', type: 'error' });
        return;
      }
      launchWhatsAppSignup(cfg, voice);
    } finally {
      setEmbeddedBusy(false);
    }
  };

  const closeConnect = () => {
    setConnectOpen(false);
    setSelectedPlatform(null);
    setSelectedTile(null);
    setCredentials({});
    setOauthReady({ status: 'unchecked' });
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
            setSelectedTile(null);
            setCredentials({});
            setOauthReady({ status: 'unchecked' });
          }}
          data-testid="channels-connect"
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
      ) : visible.length === 0 && borrowed.status !== 'ready' ? (
        <div className="ccx-channels__state" data-testid="channels-empty">
          No accounts connected yet — connect your first channel.
        </div>
      ) : (
        <>
        <div className="ccx-channels__grid" data-testid="channels-grid">
          {visible.map((channel) => (
            <div className="ccx-channels__card" key={channel.id} data-testid="channels-card">
              {/* Mixpost parity: card kebab top-right (⋮), profile avatar with
                  provider badge bottom-right, name + provider chip underneath. */}
              <div className="ccx-channels__card-menu" data-testid={`channels-card-menu-${channel.id}`}>
                <DropdownMenu
                  menuWidth={230}
                  placement="end"
                  button={{
                    label: `Actions for ${channel.name}`,
                    isIconOnly: true,
                    variant: 'ghost',
                    icon: <DotsIcon />,
                  }}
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
              </div>
              <div className="ccx-channels__avatar-wrap">
                <span
                  className="ccx-channels__avatar"
                  style={{ background: platformVar(channel.platform) }}
                  aria-hidden="true"
                >
                  {channel.name.charAt(0).toUpperCase()}
                </span>
                {/* Provider glyph badge (Mixpost: small icon chip overlapping
                    the avatar's bottom-right), not a platform initial. */}
                <span
                  className="ccx-channels__badge ccx-channels__badge--provider"
                  style={{ color: platformIcon(channel.platform).color }}
                  aria-hidden="true"
                >
                  {platformIcon(channel.platform).icon}
                </span>
              </div>
              <div className="ccx-channels__name" title={channel.name}>{channel.name}</div>
              <div className="ccx-channels__chip">
                {channel.platform === 'facebook' ? 'Facebook Page'
                  : channel.platform === 'instagram' ? 'Instagram'
                  : channel.platform}
              </div>
              {channel.connectionStatus !== 'connected' && (
                <div className="ccx-channels__status" data-testid="channels-card-status">
                  {channel.connectionError || channel.connectionStatus}
                </div>
              )}
            </div>
          ))}
        </div>
        {removed.length > 0 && (
          <div className="ccx-channels__removed" data-testid="channels-removed">
            <button
              type="button"
              className="ccx-login__link"
              onClick={() => setShowRemoved((v) => !v)}
              data-testid="channels-removed-toggle"
              aria-expanded={showRemoved}
            >
              {showRemoved ? 'Hide' : 'Show'} removed channels ({removed.length})
            </button>
            {showRemoved && (
              <div className="ccx-channels__grid" data-testid="channels-removed-grid">
                {removed.map((channel) => (
                  <div className="ccx-channels__card ccx-channels__card--removed" key={channel.id} data-testid="channels-removed-card">
                    <div className="ccx-channels__name" title={channel.name}>{channel.name}</div>
                    <div className="ccx-channels__chip">{channel.platform}</div>
                    <div className="ccx-channels__status" data-testid="channels-removed-status">
                      {channel.connectionError || channel.connectionStatus}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
        </>
      )}

      {/* B-2 borrow: Connected via AllPost — one click, no re-auth. */}
      <div className="ccx-borrow" data-testid="borrow-section">
        <div className="ccx-borrow__head">
          <h2 className="ccx-borrow__title">Connected via AllPost</h2>
          {borrowed.status === 'ready' && borrowed.accounts.length > 0 && (
            <Button
              label="Refresh"
              variant="ghost"
              size="sm"
              onClick={() => void loadBorrowed()}
            />
          )}
        </div>
        <p className="ccx-borrow__sub">
          Borrow the social accounts already connected in AllPost — no second login, no second token handoff.
        </p>
        {borrowed.status === 'loading' && (
          <div className="ccx-channels__state" data-testid="borrow-loading">Checking AllPost accounts…</div>
        )}
        {borrowed.status === 'unlinked' && (
          <div className="ccx-channels__state" data-testid="borrow-unlinked">
            Link AllPost SSO first — then its connected accounts appear here for one-click borrowing.{' '}
            <a href="https://app.allpost.co/in/accounts" target="_blank" rel="noreferrer">Manage in AllPost</a>
          </div>
        )}
        {borrowed.status === 'error' && (
          <div className="ccx-channels__state ccx-channels__state--error" data-testid="borrow-error">
            {borrowed.message}
          </div>
        )}
        {borrowed.status === 'ready' && borrowed.accounts.length === 0 && (
          <div className="ccx-channels__state" data-testid="borrow-empty">
            No borrowable accounts yet. <a href="https://app.allpost.co/in/accounts" target="_blank" rel="noreferrer">Connect one in AllPost</a>, then refresh.
          </div>
        )}
        {borrowed.status === 'ready' && borrowed.accounts.length > 0 && (
          <div className="ccx-channels__grid" data-testid="borrow-grid">
            {borrowed.accounts.map((a) => (
              <div className="ccx-channels__card" key={a.uuid} data-testid={`borrow-row-${a.uuid}`}>
                <div className="ccx-channels__avatar-wrap">
                  {a.avatarUrl ? (
                    <img src={a.avatarUrl} alt="" className="ccx-channels__avatar-img" width={56} height={56} />
                  ) : (
                    <span className="ccx-channels__avatar" style={{ background: platformVar(a.provider) }} aria-hidden="true">
                      {(a.name || '?').slice(0, 1).toUpperCase()}
                    </span>
                  )}
                  <span
                    className="ccx-channels__badge ccx-channels__badge--provider"
                    style={{ color: platformIcon(a.provider).color }}
                    aria-hidden="true"
                  >
                    {platformIcon(a.provider).icon}
                  </span>
                </div>
                <div className="ccx-channels__name" title={a.name}>{a.name}</div>
                <div className="ccx-channels__chip">
                  {a.provider === 'facebook_page' ? 'Facebook Page'
                    : a.provider === 'instagram' ? 'Instagram'
                    : a.provider}
                </div>
                {a.username && <div className="ccx-channels__sub">@{a.username}</div>}
                {!a.authorized && (
                  <div className="ccx-channels__status" data-testid={`borrow-reauth-${a.uuid}`}>
                    Needs re-auth in AllPost
                  </div>
                )}
                <div className="ccx-borrow__actions">
                  <Button
                    label={linkingUuid === a.uuid ? 'Linking…' : 'Use in inbox'}
                    variant="primary"
                    size="sm"
                    width="fill"
                    isDisabled={linkingUuid !== null}
                    onClick={() => void linkBorrowed(a)}
                    data-testid={`borrow-link-${a.uuid}`}
                  />
                  <a className="ccx-borrow__manage" href={a.manageUrl} target="_blank" rel="noreferrer">Manage in AllPost</a>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Connect flow: split tiles → direct OAuth or single-action form.
          Facebook/Instagram/Gmail tiles launch OAuth on click (no form).
          WhatsApp chat / WhatsApp Voice are separate tiles, each with its own
          single Embedded-Signup button. Custom email is its own manual tile. */}
      <Dialog
        isOpen={connectOpen}
        onOpenChange={(open) => { setConnectOpen(open); if (!open) closeConnect(); }}
        data-testid="channels-connect-dialog"
      >
        <Layout
          header={<DialogHeader title={selectedTile ? `Connect ${selectedTile.name}` : 'Connect account'} onOpenChange={() => closeConnect()} />}
          content={
            <LayoutContent><div className="ccx-channels__dialog-body">
          {!selectedTile ? (
            <div className="ccx-channels__platform-grid" data-testid="channels-platform-grid">
              {tiles.map((tile) => (
                <button
                  key={tile.syntheticId}
                  type="button"
                  className="ccx-channels__platform-tile"
                  onClick={() => {
                    pickTile(tile);
                  }}
                  data-testid={`channels-platform-${tile.syntheticId}`}
                  title={tile.description ?? tile.name}
                >
                  <span
                    className="ccx-channels__platform-logo"
                    style={{ color: platformIcon(tile.backendId).color }}
                    aria-hidden="true"
                  >
                    {platformIcon(tile.backendId).icon}
                  </span>
                  <span className="ccx-channels__platform-name">{tile.name}</span>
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
              {selectedTile.description && (
                <p className="ccx-channels__cred-desc">{selectedTile.description}</p>
              )}
              {selectedTile.syntheticId === 'whatsapp' && (
                <div className="ccx-channels__wa" data-testid="channels-wa-embedded">
                  <p className="ccx-channels__cred-desc">
                    {oauthReady.status === 'unavailable'
                      ? <>WhatsApp Embedded Signup isn&apos;t configured on this workspace yet{oauthReady.note ? ` — ${oauthReady.note}` : ''}. Ask an admin to configure the Meta app.</>
                      : <>{embeddedBusy ? 'Opening WhatsApp signup…' : <>Opening WhatsApp signup… If nothing opens, <button type="button" className="ccx-login__link" onClick={() => void startWhatsAppEmbedded(false)} data-testid="channels-wa-signup" disabled={embeddedBusy}>click here to retry</button>.</>}</>}
                  </p>
                  <div className="ccx-channels__cred-actions">
                    <Button label="Back" variant="ghost" onClick={() => closeConnect()} />
                  </div>
                </div>
              )}
              {OAUTH_KINDS[selectedTile.syntheticId] && selectedTile.syntheticId !== 'whatsapp' && oauthReady.status === 'checking' && (
                <p className="ccx-channels__cred-desc">Opening {OAUTH_KINDS[selectedTile.syntheticId].label}…</p>
              )}
              {OAUTH_KINDS[selectedTile.syntheticId] && selectedTile.syntheticId !== 'whatsapp' && oauthReady.status === 'unavailable' && (
                <p className="ccx-channels__cred-desc" data-testid={`channels-oauth-unavailable-${selectedTile.syntheticId}`}>
                  One-click {OAUTH_KINDS[selectedTile.syntheticId].label} connect isn&apos;t set up on this
                  workspace yet{oauthReady.note ? ` — ${oauthReady.note}` : ''}. Ask an admin to configure
                  the provider app.
                </p>
              )}
              {OAUTH_KINDS[selectedTile.syntheticId] && selectedTile.syntheticId !== 'whatsapp' && oauthReady.status !== 'checking' && (
                <div className="ccx-channels__cred-actions">
                  <Button label="Back" variant="ghost" onClick={() => closeConnect()} />
                  {oauthBusy && <p className="ccx-channels__cred-desc">Opening provider…</p>}
                </div>
              )}
              {!OAUTH_ONLY_TILES.has(selectedTile.syntheticId) && (
                <>
                  {(selectedPlatform?.fields ?? []).map((field) => (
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
                  <div className="ccx-channels__cred-actions">
                    <Button label="Back" variant="ghost" onClick={() => closeConnect()} />
                    <Button label="Connect" variant="primary" isDisabled={saving} onClick={() => void connect()} data-testid="channels-connect-submit" />
                  </div>
                </>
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



      {/* Rename */}
      <Dialog isOpen={renaming != null} onOpenChange={(o) => !o && setRenaming(null)}>
        <Layout
          header={<DialogHeader title="Update channel" onOpenChange={() => setRenaming(null)} />}
          content={
            <LayoutContent>
              <div className="ccx-channels__dialog-body">
                <TextInput label="Channel name" value={renameValue} onChange={setRenameValue} />
                {renaming && Array.isArray((renaming.platformMetadata as Record<string, unknown> | null)?.grantedScopes) &&
                  ((renaming.platformMetadata as Record<string, unknown>).grantedScopes as string[]).length > 0 && (
                  <p className="ccx-channels__cred-desc" data-testid="channels-granted-scopes">
                    Meta granted: {((renaming.platformMetadata as Record<string, unknown>).grantedScopes as string[]).join(', ')}
                  </p>
                )}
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
