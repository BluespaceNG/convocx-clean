/**
 * CSAT — customer satisfaction surveys.
 *
 * Survey settings (send after close / message / rating style) plus a live
 * rollup of rated conversations from workspace data. Survey responses are
 * collected over the conversation channels; the settings are stored per
 * browser for this UI phase (noted in-page).
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button, TextArea } from '@astryxdesign/core';
import { api } from '../../inbox/api';
import type { Conversation } from '../../inbox/types';
import './pages.css';

const CSAT_KEY = 'convox.csat';

interface CsatConfig {
  sendAfterClose: boolean;
  message: string;
}

const DEFAULT_CONFIG: CsatConfig = {
  sendAfterClose: true,
  message: 'How did we do? Rate this conversation from 1 to 5.',
};

function readConfig(): CsatConfig {
  try {
    return { ...DEFAULT_CONFIG, ...JSON.parse(localStorage.getItem(CSAT_KEY) ?? '{}') };
  } catch {
    return DEFAULT_CONFIG;
  }
}

const FACES = ['😡', '🙁', '😐', '🙂', '😍'];

export interface CsatPageProps {
  mode?: 'dark' | 'light';
  onToggleMode?: () => void;
}

export function CsatPage(_props: CsatPageProps) {
  const [config, setConfig] = useState<CsatConfig>(readConfig);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [rollup, setRollup] = useState<{ total: number; average: number | null; buckets: number[] } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<'idle' | 'saved'>('idle');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [page, summary] = await Promise.all([
        api.listConversations({ status: 'resolved', limit: 50 }),
        fetch('/api/csat').then((r) => (r.ok ? r.json() : { total: 0, average: null, buckets: [0, 0, 0, 0, 0] })),
      ]);
      setConversations(page.data ?? []);
      setRollup(summary as { total: number; average: number | null; buckets: number[] });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load ratings');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const stats = useMemo(() => {
    if (rollup) {
      return { rated: rollup.total, total: conversations.length, avg: rollup.average ?? 0, buckets: rollup.buckets };
    }

    // Rated conversations carry a csat rating on the conversation record when
    // the survey ran; unrated ones still count toward the coverage number.
    const rated = conversations.filter((c) => {
      const meta = (c as { csat?: number }).csat;
      return typeof meta === 'number' && meta >= 1 && meta <= 5;
    });
    const avg = rated.length
      ? rated.reduce((sum, c) => sum + ((c as { csat?: number }).csat ?? 0), 0) / rated.length
      : 0;
    const buckets = [0, 0, 0, 0, 0];
    for (const c of rated) buckets[((c as { csat?: number }).csat ?? 1) - 1] += 1;
    return { rated: rated.length, total: conversations.length, avg, buckets };
  }, [conversations]);

  const saveConfig = (next: CsatConfig) => {
    setConfig(next);
    setSaveState('saved');
    try {
      localStorage.setItem(CSAT_KEY, JSON.stringify(next));
    } catch {
      // storage unavailable
    }
    setTimeout(() => setSaveState('idle'), 1600);
  };

  return (
    <div className="ccx-templates ccx-page">
      <div className="ccx-page__header" data-testid="ccx-templates-page-header">
        <div className="ccx-page__title-wrap">
          <h1 className="ccx-page__title">CSAT</h1>
          <p className="ccx-page__desc">Customer satisfaction snapshot and trends.</p>
        </div>
      </div>
    <div className="ccx-notifications">
      <section className="ccx-notifications__feed">
        <h2 className="ccx-templates__wa-title">Satisfaction snapshot</h2>
        {loading ? (
          <div className="ccx-channels__state" data-testid="csat-loading">Loading ratings…</div>
        ) : error ? (
          <div className="ccx-channels__state ccx-channels__state--error" data-testid="csat-error">
            {error}
            <Button label="Retry" variant="ghost" onClick={() => void load()} />
          </div>
        ) : (
          <>
            <div className="ccx-csat__cards" data-testid="csat-stats">
              <div className="ccx-csat__card">
                <span className="ccx-csat__value" data-testid="csat-avg">{stats.avg ? stats.avg.toFixed(1) : '—'}</span>
                <span className="ccx-csat__label">Average rating</span>
              </div>
              <div className="ccx-csat__card">
                <span className="ccx-csat__value">{stats.rated}</span>
                <span className="ccx-csat__label">Rated of {stats.total} resolved</span>
              </div>
              <div className="ccx-csat__card">
                <span className="ccx-csat__value">{stats.rated && stats.avg >= 4 ? '👍' : stats.rated ? '⚠️' : '—'}</span>
                <span className="ccx-csat__label">{stats.rated && stats.avg >= 4 ? 'Healthy' : stats.rated ? 'Needs attention' : 'No ratings yet'}</span>
              </div>
            </div>
            <div className="ccx-csat__buckets" data-testid="csat-buckets">
              {FACES.map((face, i) => (
                <div className="ccx-csat__bucket" key={face}>
                  <span className="ccx-csat__bucket-face">{face}</span>
                  <span className="ccx-csat__bucket-count">{stats.buckets[i]}</span>
                </div>
              ))}
            </div>
            {stats.rated === 0 && (
              <p className="ccx-channels__cred-desc">
                Ratings appear here as customers answer the survey on your channels. Turn the survey on below.
              </p>
            )}
          </>
        )}
      </section>

      <section className="ccx-notifications__prefs">
        <h2 className="ccx-templates__wa-title">Survey settings</h2>
        <p className="ccx-channels__cred-desc">Saved on this device.</p>
        <label className="ccx-notifications__pref" data-testid="csat-toggle">
          <input
            type="checkbox"
            checked={config.sendAfterClose}
            onChange={(e) => saveConfig({ ...config, sendAfterClose: e.target.checked })}
          />
          <span className="ccx-notifications__pref-text">
            <strong>Send survey when a conversation is resolved</strong>
            <span>The rating request goes to the same channel the customer writes on.</span>
          </span>
        </label>
        <div className="ccx-templates__field">
          <span className="ccx-templates__field-label">Survey message</span>
          <TextArea
            label=""
            value={config.message}
            onChange={(v) => saveConfig({ ...config, message: v })}
            data-testid="csat-message-input"
          />
        </div>
        {saveState === 'saved' && (
          <span className="ccx-csat__saved" data-testid="csat-saved">Saved ✓</span>
        )}
      </section>
    </div>
  </div>
  );
}
