import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { del, get } from '../api/client';
import type { Channel, PlatformDefinition } from '../api/types';
import { SettingsNav } from '../components/SettingsNav';
import '../styles/settings.css';

const SETTINGS_KEY = 'convox-workspace-settings';

interface WorkspaceSettings {
  workspaceName: string;
  timezone: string;
  brandColor: string;
  autoAssign: boolean;
  soundNotifications: boolean;
  desktopNotifications: boolean;
  snoozeOutsideHours: boolean;
  emailDigest: boolean;
}

const DEFAULT_SETTINGS: WorkspaceSettings = {
  workspaceName: '',
  timezone: 'Pacific Time (US & Canada)',
  brandColor: '#7c5cfc',
  autoAssign: true,
  soundNotifications: true,
  desktopNotifications: false,
  snoozeOutsideHours: true,
  emailDigest: false,
};

function loadSettings(): WorkspaceSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
  } catch {
    // ignore malformed storage
  }
  return { ...DEFAULT_SETTINGS };
}

const TIMEZONES = ['Pacific Time (US & Canada)', 'Eastern Time (US & Canada)', 'UTC'];

const PLATFORM_ICON_CLASS: Record<string, string> = {
  whatsapp: 'ci-whatsapp',
  telegram: 'ci-telegram',
  email: 'ci-email',
  twitter: 'ci-twitter',
  instagram: 'ci-instagram',
  facebook: 'ci-facebook',
};

function ChannelGlyph({ platform: _platform }: { platform: string }) {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
    </svg>
  );
}

interface ToggleProps {
  label: string;
  desc: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}

function Toggle({ label, desc, checked, onChange }: ToggleProps) {
  const toggle = () => onChange(!checked);
  return (
    <div className="toggle-row">
      <div className="toggle-info">
        <div className="label">{label}</div>
        <div className="desc">{desc}</div>
      </div>
      <div
        className="toggle-switch"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        tabIndex={0}
        onClick={toggle}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { toggle(); e.preventDefault(); } }}
      />
    </div>
  );
}

export function SettingsPage() {
  const { token, account } = useAuth();
  const navigate = useNavigate();
  const [channels, setChannels] = useState<Channel[]>([]);
  const [platforms, setPlatforms] = useState<PlatformDefinition[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [settings, setSettings] = useState<WorkspaceSettings>(loadSettings);
  const [toast, setToast] = useState<{ kind: 'success' | 'error'; message: string } | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback((kind: 'success' | 'error', message: string) => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToast({ kind, message });
    toastTimer.current = setTimeout(() => setToast(null), 3000);
  }, []);

  const fetchData = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    setError(null);
    try {
      const [chans, plats] = await Promise.all([
        get<{ channels: Channel[] }>('/channels', token),
        get<{ platforms: PlatformDefinition[] }>('/channels/platforms/list', token).catch(() => ({ platforms: [] as PlatformDefinition[] })),
      ]);
      setChannels(chans.channels);
      setPlatforms(plats.platforms);
    } catch (err: any) {
      setError(err.message || 'Failed to load settings');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => { fetchData(); }, [fetchData]);

  useEffect(() => {
    if (account?.accountName && !settings.workspaceName) {
      setSettings((s) => ({ ...s, workspaceName: account.accountName }));
    }
  }, [account?.accountName]);

  const handleDisconnect = async (channel: Channel) => {
    if (!token) return;
    try {
      await del(`/channels/${channel.id}`, token);
      await fetchData();
      showToast('success', `${channel.name} disconnected`);
    } catch (err: any) {
      showToast('error', err.message || 'Failed to disconnect channel');
    }
  };

  const handleSave = () => {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
      showToast('success', 'Changes saved successfully');
    } catch {
      showToast('error', 'Failed to save changes');
    }
  };

  const update = <K extends keyof WorkspaceSettings>(key: K, value: WorkspaceSettings[K]) => {
    setSettings((s) => ({ ...s, [key]: value }));
  };

  const connected = channels.filter((c) => c.isActive);
  const connectedPlatforms = new Set(connected.map((c) => c.platform));
  const available = platforms.filter((p) => !connectedPlatforms.has(p.id)).slice(0, 6);

  let body: React.ReactNode;
  if (loading) {
    body = (
      <div aria-busy="true" aria-label="Loading settings">
        <div style={{ marginBottom: 'var(--space-6)' }}>
          <div className="skeleton skeleton-text" style={{ width: 180, height: 24, marginBottom: 12 }} />
          <div className="skeleton skeleton-text skeleton-text-short" />
        </div>
        <div className="card-grid">
          {[100, 90, 60].map((w, i) => (
            <div className="channel-card" key={i}>
              <div className="skeleton" style={{ width: 36, height: 36, borderRadius: 'var(--radius-md)', marginBottom: 12 }} />
              <div className="skeleton skeleton-text" style={{ width: w, marginBottom: 6 }} />
              <div className="skeleton skeleton-text skeleton-text-short" />
            </div>
          ))}
        </div>
      </div>
    );
  } else if (error) {
    body = (
      <div style={{ textAlign: 'center', padding: 'var(--space-16) var(--space-6)' }} role="alert">
        <p style={{ color: 'var(--color-error-fg)', marginBottom: 'var(--space-4)' }}>Failed to load settings</p>
        <button className="btn btn-primary btn-sm" onClick={fetchData}>Retry</button>
      </div>
    );
  } else {
    body = (
      <>
        <p className="section-desc">Link your messaging platforms to unify conversations in one inbox.</p>

        <h2>Connected Channels</h2>
        <div className="card-grid">
          {connected.map((channel) => (
            <div className="channel-card connected" key={channel.id}>
              <div className={`channel-icon ${PLATFORM_ICON_CLASS[channel.platform] ?? 'ci-email'}`}>
                <ChannelGlyph platform={channel.platform} />
              </div>
              <div className="name">{channel.name}</div>
              <div className="status" style={channel.connectionStatus === 'connected' ? { color: 'var(--color-success-600)' } : undefined}>
                {channel.connectionStatus.charAt(0).toUpperCase() + channel.connectionStatus.slice(1)}
              </div>
              <span className="detail">{channel.platform}</span>
              <div className="actions">
                <button className="btn btn-ghost btn-sm" onClick={() => navigate('/channels')}>Configure</button>
                <button
                  className="btn btn-ghost btn-sm"
                  style={{ color: 'var(--color-danger-500)' }}
                  onClick={() => handleDisconnect(channel)}
                >
                  Disconnect
                </button>
              </div>
            </div>
          ))}
          {available.map((platform) => (
            <div className="channel-card not-connected" key={platform.id}>
              <div className={`channel-icon ${PLATFORM_ICON_CLASS[platform.id] ?? 'ci-email'}`}>
                <ChannelGlyph platform={platform.id} />
              </div>
              <div className="name">{platform.name}</div>
              <div className="status">Not connected</div>
              <span className="detail">{platform.description}</span>
              <div className="actions">
                <button className="btn btn-primary btn-sm" onClick={() => navigate('/channels')}>Connect</button>
              </div>
            </div>
          ))}
          {connected.length === 0 && available.length === 0 && (
            <p style={{ color: 'var(--text-muted)', fontSize: 'var(--text-sm)' }}>
              No channel platforms available yet.
            </p>
          )}
        </div>

        <h2>Workspace Profile</h2>
        <p className="section-desc">Your workspace identity displayed to customers.</p>
        <div className="form-group">
          <label htmlFor="ws-name">Workspace Name</label>
          <input
            id="ws-name"
            type="text"
            value={settings.workspaceName}
            onChange={(e) => update('workspaceName', e.target.value)}
          />
        </div>
        <div className="form-group">
          <label htmlFor="ws-tz">Default Timezone</label>
          <select id="ws-tz" value={settings.timezone} onChange={(e) => update('timezone', e.target.value)}>
            {TIMEZONES.map((tz) => <option key={tz}>{tz}</option>)}
          </select>
        </div>
        <div className="form-group">
          <label htmlFor="ws-color">Brand Color</label>
          <span className="hint">Used for outgoing message bubbles.</span>
          <div className="color-input" style={{ marginTop: 'var(--space-1)' }}>
            <input
              id="ws-color"
              type="color"
              value={settings.brandColor}
              onChange={(e) => update('brandColor', e.target.value)}
            />
            <span style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>
              {settings.brandColor.toUpperCase()}
            </span>
          </div>
        </div>
        <div className="form-group">
          <label>Workspace Logo</label>
          <div className="upload-placeholder">
            <svg viewBox="0 0 24 24" width="32" height="32" fill="none" stroke="currentColor" strokeWidth="2" style={{ color: 'var(--color-neutral-400)' }} aria-hidden="true">
              <rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/>
            </svg>
            <p>Drag &amp; drop or click to upload</p>
            <span style={{ fontSize: 'var(--text-xs)' }}>PNG, JPG or SVG · 512×512px recommended</span>
          </div>
        </div>

        <h2>Preferences</h2>
        <Toggle label="Auto-assign new conversations" desc="Round-robin assign to available agents" checked={settings.autoAssign} onChange={(v) => update('autoAssign', v)} />
        <Toggle label="Sound notifications" desc="Play sound for new messages" checked={settings.soundNotifications} onChange={(v) => update('soundNotifications', v)} />
        <Toggle label="Desktop notifications" desc="Browser notifications for new messages" checked={settings.desktopNotifications} onChange={(v) => update('desktopNotifications', v)} />
        <Toggle label="Snooze outside business hours" desc="Silence 6 PM — 8 AM" checked={settings.snoozeOutsideHours} onChange={(v) => update('snoozeOutsideHours', v)} />
        <Toggle label="Email digest" desc="Daily summary of missed conversations" checked={settings.emailDigest} onChange={(v) => update('emailDigest', v)} />

        <h2>Danger Zone</h2>
        <div className="danger-zone">
          <h3>Delete Workspace</h3>
          <p>Permanently delete workspace, all data, and channel connections. Cannot be undone.</p>
          <button
            className="btn btn-danger btn-sm"
            onClick={() => showToast('error', 'Workspace deletion is handled by support for safety — please contact support.')}
          >
            Delete Workspace
          </button>
        </div>
      </>
    );
  }

  return (
    <div className="page-settings">
      <div className="layout">
        <SettingsNav />
        <main className="content" id="content-area">
          <h1>Settings</h1>
          {body}
        </main>
      </div>

      <div className="save-bar">
        <span className="hint">Workspace preferences are stored in this browser</span>
        <button className="btn btn-primary" onClick={handleSave}>Save Changes</button>
      </div>

      {toast && (
        <div className={`toast toast-${toast.kind} show`} role="status" aria-live="polite">{toast.message}</div>
      )}
    </div>
  );
}
