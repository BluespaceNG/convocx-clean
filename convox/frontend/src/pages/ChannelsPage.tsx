import React, { useEffect, useState, useCallback } from 'react';
import { useAuth } from '../context/AuthContext';
import { get, post, del } from '../api/client';
import type { Channel, PlatformDefinition, ConnectionStatus } from '../api/types';
import { Spinner } from '../components/Spinner';
import { ErrorDisplay } from '../components/ErrorDisplay';
import { EmptyState } from '../components/EmptyState';
import '../styles/channels.css';

const CH_ICON: Record<string, { mod: string; label: string }> = {
  whatsapp: { mod: 'wa', label: 'WA' },
  telegram: { mod: 'tg', label: 'TG' },
  email: { mod: 'em', label: '@' },
  twitter: { mod: 'tw', label: 'X' },
  instagram: { mod: 'in', label: 'IG' },
  facebook: { mod: 'fb', label: 'FB' },
  sms: { mod: 'sms', label: 'SMS' },
  website: { mod: 'web', label: 'WC' },
};

function ChannelIcon({ platform }: { platform: string }) {
  const entry = CH_ICON[platform];
  if (entry) {
    return <div className={`ch-icon ${entry.mod}`}>{entry.label}</div>;
  }
  const label = platform.replace(/[^a-z]/gi, '').slice(0, 2).toUpperCase() || '??';
  return (
    <div className="ch-icon" style={{ background: `var(--color-channel-${platform}, var(--color-neutral-400))` }}>
      {label}
    </div>
  );
}

const STATUS_LABELS: Record<ConnectionStatus, string> = {
  connected: 'Connected',
  disconnected: 'Disconnected',
  reconnecting: 'Reconnecting',
  configuring: 'Configuring',
};

export function ChannelsPage() {
  const { token, account } = useAuth();
  const [channels, setChannels] = useState<Channel[]>([]);
  const [platforms, setPlatforms] = useState<PlatformDefinition[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [selectedPlatform, setSelectedPlatform] = useState<PlatformDefinition | null>(null);
  const [formValues, setFormValues] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const fetchChannels = useCallback(async () => {
    if (!token) return;
    try {
      setLoading(true);
      setError(null);
      const res = await get<{ channels: Channel[] }>('/channels', token);
      setChannels(res.channels);
    } catch (err: any) {
      setError(err.message || 'Failed to load channels');
    } finally {
      setLoading(false);
    }
  }, [token]);

  const fetchPlatforms = useCallback(async () => {
    try {
      const res = await get<{ platforms: PlatformDefinition[] }>('/channels/platforms/list', token ?? undefined);
      setPlatforms(res.platforms);
    } catch {
      // platforms list fetch failure is non-critical
    }
  }, [token]);

  useEffect(() => {
    fetchChannels();
    fetchPlatforms();
  }, [fetchChannels, fetchPlatforms]);

  const handleConnect = (platform: PlatformDefinition) => {
    setSelectedPlatform(platform);
    const initial: Record<string, string> = {};
    platform.fields.forEach((f) => {
      initial[f.key] = f.default ?? '';
    });
    setFormValues(initial);
    setFormError(null);
    setShowForm(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !selectedPlatform) return;

    setSubmitting(true);
    setFormError(null);

    try {
      await post<{ channel: Channel }>(
        '/channels',
        {
          name: `${selectedPlatform.name} Channel`,
          platform: selectedPlatform.id,
          credentials: formValues,
        },
        token,
      );
      setShowForm(false);
      setSelectedPlatform(null);
      setFormValues({});
      await fetchChannels();
    } catch (err: any) {
      setFormError(err.body?.error || err.message || 'Failed to connect channel');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDisconnect = async (channel: Channel) => {
    if (!token) return;
    try {
      await del(`/channels/${channel.id}`, token);
      await fetchChannels();
    } catch (err: any) {
      setError(err.message || 'Failed to disconnect channel');
    }
  };

  const handleReconnect = async (channel: Channel) => {
    if (!token) return;
    try {
      await post(`/channels/${channel.id}/reconnect`, {}, token);
      await fetchChannels();
    } catch (err: any) {
      setError(err.message || 'Failed to reconnect channel');
    }
  };

  if (loading) {
    return (
      <div style={{ textAlign: 'center', padding: 'var(--space-16)' }}>
        <Spinner size="lg" />
        <p style={{ color: 'var(--text-muted)', fontSize: 'var(--text-sm)', marginTop: 'var(--space-4)' }}>
          Loading channels...
        </p>
      </div>
    );
  }

  const channelLimit = account?.limits.channels ?? 0;
  const activeChannels = channels.filter((c) => c.isActive).length;
  const canAddMore = channelLimit === Infinity || activeChannels < channelLimit;
  const smallBtn = { fontSize: 'var(--text-xs)', padding: 'var(--space-1) var(--space-3)' } as const;

  return (
    <div className="page-channels">
      <main className="main">
        <header className="page-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-4)' }}>
            <h1>Channel Integrations</h1>
            <span className="badge badge-success">
              {activeChannels} / {channelLimit === Infinity ? '∞' : channelLimit} connected
            </span>
          </div>
        </header>
        <p className="page-desc">
          Connect your messaging platforms to unify all conversations in one inbox. Each channel you
          connect will appear in your inbox and can be assigned to team members.
        </p>

        {error && (
          <div style={{ padding: '0 var(--space-6)', marginBottom: 'var(--space-4)' }}>
            <ErrorDisplay message={error} onRetry={() => fetchChannels()} inline />
          </div>
        )}

        {channels.length === 0 && !error && (
          <EmptyState
            icon="channels"
            title="No channels connected"
            description="Connect your first messaging channel to start receiving messages from WhatsApp, Telegram, Email, and social platforms."
          />
        )}

        {channels.filter((c) => c.isActive).length > 0 && (
          <div className="card-grid">
            {channels.filter((c) => c.isActive).map((channel) => (
              <div key={channel.id} className="channel-card connected">
                <div className="ch-card-header">
                  <ChannelIcon platform={channel.platform} />
                  <div>
                    <div className="ch-name">{channel.name}</div>
                    <span className={`ch-status${channel.connectionStatus === 'connected' ? ' connected' : ''}`}>
                      {STATUS_LABELS[channel.connectionStatus]}
                    </span>
                  </div>
                </div>
                {channel.connectionError && (
                  <div className="ch-detail" style={{ color: 'var(--status-danger-fg)' }}>
                    {channel.connectionError}
                  </div>
                )}
                <div className="ch-actions">
                  {channel.connectionStatus !== 'connected' && (
                    <button className="btn btn-outline" style={smallBtn} onClick={() => handleReconnect(channel)}>
                      Reconnect
                    </button>
                  )}
                  <button className="btn btn-danger-outline" style={smallBtn} onClick={() => handleDisconnect(channel)}>
                    Disconnect
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {canAddMore && platforms.length > 0 && (
          <>
            <h2 style={{
              fontSize: 'var(--text-lg)',
              fontWeight: 'var(--font-weight-semibold)',
              padding: '0 var(--space-6)',
              marginBottom: 'var(--space-4)',
            }}>
              Connect a channel
            </h2>
            <div className="card-grid">
              {platforms.map((platform) => (
                <div key={platform.id} className="channel-card">
                  <div className="ch-card-header">
                    <ChannelIcon platform={platform.id} />
                    <div>
                      <div className="ch-name">{platform.name}</div>
                      <span className="ch-status">Not connected</span>
                    </div>
                  </div>
                  <div className="ch-detail">{platform.description}</div>
                  <div className="ch-actions">
                    <button className="btn btn-primary" style={smallBtn} onClick={() => handleConnect(platform)}>
                      Connect
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}

        {!canAddMore && channelLimit !== Infinity && (
          <div style={{
            textAlign: 'center',
            padding: 'var(--space-6)',
            background: 'var(--status-warning-bg)',
            borderRadius: 'var(--radius-md)',
            margin: '0 var(--space-6) var(--space-6)',
          }}>
            <p style={{ color: 'var(--status-warning-fg)', margin: 0, fontSize: 'var(--text-sm)' }}>
              Channel limit reached ({activeChannels}/{channelLimit}).
              <a href="/pricing" style={{ color: 'var(--text-link)', marginLeft: 'var(--space-2)' }}>
                Upgrade plan
              </a>
            </p>
          </div>
        )}

        {showForm && selectedPlatform && (
          <div
            className="modal-overlay open"
            onClick={(e) => { if (e.target === e.currentTarget && !submitting) { setShowForm(false); setSelectedPlatform(null); } }}
          >
            <div className="modal" role="dialog" aria-modal="true" aria-labelledby="connect-channel-title">
              <h2 id="connect-channel-title">Connect {selectedPlatform.name}</h2>

              {formError && (
                <div className="error-banner open">{formError}</div>
              )}

              <form onSubmit={handleSubmit}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
                  {selectedPlatform.fields.map((field) => (
                    <div className="form-group" key={field.key}>
                      <label htmlFor={`connect-field-${field.key}`}>
                        {field.label}
                        {field.required && <span style={{ color: 'var(--status-danger-fg)' }}>*</span>}
                      </label>
                      <input
                        id={`connect-field-${field.key}`}
                        type={field.type}
                        value={formValues[field.key] || ''}
                        onChange={(e) => setFormValues({ ...formValues, [field.key]: e.target.value })}
                        placeholder={field.placeholder}
                        required={field.required}
                      />
                    </div>
                  ))}
                </div>

                <div className="modal-actions">
                  <button
                    type="button"
                    className="btn btn-outline"
                    onClick={() => { setShowForm(false); setSelectedPlatform(null); }}
                    disabled={submitting}
                  >
                    Cancel
                  </button>
                  <button type="submit" className="btn btn-primary" disabled={submitting}>
                    {submitting ? 'Connecting...' : 'Connect'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
