/**
 * AI hub — consolidated workspace AI surface.
 *
 * One navigation entry ("AI") with four tabs:
 *  - Assistant   auto-reply switches + memory grounding
 *  - Brand Voice business identity, audience, tone and example responses
 *  - Memories    learned customer memories (inspect, add, learn, delete)
 *  - Usage       AI token-mode usage ledger
 *
 * Backend storage keys stay separate (`aiAssistant` and `brandvoice`) so
 * existing workspaces and API consumers are unaffected by the UI merge.
 */
import { useEffect, useState } from 'react';
import { useToast } from '@astryxdesign/core';
import { api } from '../../inbox/api';
import { PageHeader } from '../ui';
import { AiAssistantPage } from './AiAssistantPage';
import { BrandVoicePage } from './BrandVoicePage';
import './pages.css';

export type AiHubTab = 'assistant' | 'brandvoice' | 'memories' | 'usage';

export interface AiHubPageProps {
  mode?: 'dark' | 'light';
  onToggleMode?: () => void;
  initialTab?: AiHubTab;
}

const TABS: Array<{ value: AiHubTab; label: string; hint: string }> = [
  { value: 'assistant', label: 'Assistant', hint: 'Auto-reply controls and memory grounding' },
  { value: 'brandvoice', label: 'Brand Voice', hint: 'Identity, audience, tone and examples' },
  { value: 'memories', label: 'Memories', hint: 'Customer facts learned from chats and calls' },
  { value: 'usage', label: 'Usage', hint: 'Token-mode ledger and credit usage' },
];

function tabFromHash(): AiHubTab | null {
  try {
    const query = window.location.hash.split('?')[1] ?? '';
    const tab = new URLSearchParams(query).get('tab');
    if (tab === 'assistant' || tab === 'brandvoice' || tab === 'memories' || tab === 'usage') return tab;
  } catch { /* ignore */ }
  return null;
}

function AiUsagePanel() {
  const toast = useToast();
  const [usage, setUsage] = useState<Awaited<ReturnType<typeof api.aiUsage>> | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    setLoading(true);
    void api.aiUsage(50)
      .then((res) => { if (active) setUsage(res); })
      .catch((err: unknown) => {
        if (active) toast({ body: err instanceof Error ? err.message : 'Failed to load AI usage', type: 'error' });
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <section className="ccx-ai-page__card" data-testid="ai-hub-usage-card">
      <div className="ccx-ai-page__card-head">
        <div>
          <h2 className="ccx-ai-page__card-title">AI usage</h2>
          <p className="ccx-ai-page__card-desc">
            Per-call model, token and credit usage across assistant replies, call summaries, Brand Voice and widget AI.
          </p>
        </div>
      </div>
      {loading ? (
        <div className="ccx-channels__state" data-testid="ai-hub-usage-loading">Loading AI usage…</div>
      ) : !usage ? (
        <div className="ccx-channels__state" data-testid="ai-hub-usage-empty">AI usage is not available right now.</div>
      ) : (
        <>
          <div className="ccx-aiusage__summary" data-testid="ai-hub-usage-summary">
            <span><strong>{usage.summary.calls}</strong> calls</span>
            <span><strong>{usage.summary.tokenCalls}</strong> token-mode</span>
            <span><strong>{usage.summary.ruleCalls}</strong> rules fallback</span>
            <span><strong>{usage.summary.promptTokens.toLocaleString()}</strong> prompt tokens</span>
            <span><strong>{usage.summary.completionTokens.toLocaleString()}</strong> completion tokens</span>
            <span><strong>{usage.summary.totalTokens.toLocaleString()}</strong> total tokens</span>
            <span><strong>{usage.summary.creditsUsed}</strong> credits</span>
          </div>
          {usage.rows.length === 0 ? (
            <div className="ccx-channels__state" data-testid="ai-hub-usage-rows-empty">No AI calls recorded yet.</div>
          ) : (
            <div className="ccx-table-scroll">
              <table className="ccx-webhooks__table" data-testid="ai-hub-usage-table">
                <thead>
                  <tr>
                    <th>When</th>
                    <th>Feature</th>
                    <th>Mode</th>
                    <th>Model</th>
                    <th>Prompt</th>
                    <th>Completion</th>
                    <th>Total</th>
                    <th>Credits</th>
                    <th>Latency</th>
                  </tr>
                </thead>
                <tbody>
                  {usage.rows.slice(0, 25).map((row) => (
                    <tr key={row.id} data-testid="ai-hub-usage-row">
                      <td>{new Date(row.created_at).toLocaleString()}</td>
                      <td>{row.feature}</td>
                      <td>{row.mode}{row.success ? '' : ' · failed'}</td>
                      <td>{row.model || row.provider}</td>
                      <td>{row.prompt_tokens}</td>
                      <td>{row.completion_tokens}</td>
                      <td>{row.total_tokens}</td>
                      <td>{row.credits_used}</td>
                      <td>{row.latency_ms != null ? `${row.latency_ms} ms` : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </section>
  );
}

export function AiHubPage({ initialTab, mode, onToggleMode }: AiHubPageProps) {
  const [tab, setTab] = useState<AiHubTab>(() => tabFromHash() ?? initialTab ?? 'assistant');

  useEffect(() => {
    if (initialTab) setTab(initialTab);
  }, [initialTab]);

  const selectTab = (next: AiHubTab) => {
    setTab(next);
    try {
      const clean = window.location.hash.split('?')[0] || '#/ai-assistant';
      window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}${clean}?tab=${next}`);
    } catch { /* history may be unavailable in tests */ }
  };

  const activeMeta = TABS.find((t) => t.value === tab) ?? TABS[0];

  return (
    <div className="ccx-ai-hub ccx-page" data-testid="ccx-ai-hub-page">
      <PageHeader
        title="AI"
        description="Assistant, Brand Voice, customer memories and usage in one place — all grounded in your workspace data."
        testId="ccx-ai-hub-header"
      />

      <div className="ccx-ai-hub__tabs" role="tablist" aria-label="AI workspace sections">
        {TABS.map((t) => (
          <button
            key={t.value}
            type="button"
            role="tab"
            aria-selected={tab === t.value}
            aria-label={t.label}
            className={`ccx-ai-hub__tab${tab === t.value ? ' is-active' : ''}`}
            onClick={() => selectTab(t.value)}
            title={t.hint}
            data-testid={`ai-hub-tab-${t.value}`}
          >
            <span>{t.label}</span>
          </button>
        ))}
      </div>
      <p className="ccx-ai-hub__hint" data-testid="ai-hub-tab-hint">{activeMeta.hint}</p>

      <div className="ccx-ai-hub__body" role="tabpanel" data-testid={`ai-hub-panel-${tab}`}>
        {tab === 'assistant' && (
          <AiAssistantPage mode={mode} onToggleMode={onToggleMode} embedded section="assistant" />
        )}
        {tab === 'brandvoice' && (
          <BrandVoicePage mode={mode} onToggleMode={onToggleMode} embedded />
        )}
        {tab === 'memories' && (
          <AiAssistantPage mode={mode} onToggleMode={onToggleMode} embedded section="memories" />
        )}
        {tab === 'usage' && <AiUsagePanel />}
      </div>
    </div>
  );
}
