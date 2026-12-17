/**
 * Phone & QA — business phone dashboard, call log, recordings, transcripts,
 * AI summaries, call transfer and QA scorecards/reviews.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, TextArea, TextInput, useToast } from '@astryxdesign/core';
import { api } from '../../inbox/api';
import type { CallRecording, CallSummary, CallTranscript, PhoneCall, PhoneNumber, QaReview, QaScorecard } from '../../inbox/types';
import { PageHeader, EmptyBlock } from '../ui';
import './pages.css';

export interface PhonePageProps {
  mode?: 'dark' | 'light';
  onToggleMode?: () => void;
}

interface DashboardData {
  provider: { provider: string; configured: boolean };
  stats: {
    callsToday: number; missedToday: number; voicemailsToday: number; minutesToday: number;
    activeCalls: number; totalCalls: number; recordings: number;
    qaPending: number; avgQaScore: number | null; completedReviews: number;
  };
  recentCalls: PhoneCall[];
}

interface CallDetailData {
  call: PhoneCall;
  recordings: CallRecording[];
  transcript: CallTranscript | null;
  summary: CallSummary | null;
  qaReviews: QaReview[];
}

function formatWhen(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function formatDuration(seconds?: number | null): string {
  const s = Math.max(0, Number(seconds ?? 0) || 0);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  return `${m}m ${String(s % 60).padStart(2, '0')}s`;
}

function callerLabel(call: PhoneCall): string {
  return call.contact_name || call.from_number || call.to_number || 'Unknown caller';
}

function statusTone(status: string): string {
  const s = String(status || '').toLowerCase();
  if (['completed', 'resolved'].includes(s)) return 'is-good';
  if (['missed', 'failed', 'busy', 'no-answer', 'canceled'].includes(s)) return 'is-bad';
  if (['ringing', 'in_progress', 'in-progress'].includes(s)) return 'is-live';
  return '';
}

export function PhonePage(_props: PhonePageProps) {
  const toast = useToast();
  const [tab, setTab] = useState<'dashboard' | 'calls' | 'qa'>('dashboard');
  const [dashboard, setDashboard] = useState<DashboardData | null>(null);
  const [numbers, setNumbers] = useState<PhoneNumber[]>([]);
  const [provider, setProvider] = useState<{ provider: string; configured: boolean }>({ provider: 'twilio', configured: false });
  const [overviewLoading, setOverviewLoading] = useState(true);
  const [overviewError, setOverviewError] = useState<string | null>(null);
  const [calls, setCalls] = useState<PhoneCall[]>([]);
  const [callsLoading, setCallsLoading] = useState(false);
  const [filters, setFilters] = useState({ search: '', direction: '', status: '', qa: '' });
  const [qaQueue, setQaQueue] = useState<PhoneCall[]>([]);
  const [qaLoading, setQaLoading] = useState(false);
  const [selectedCallId, setSelectedCallId] = useState<string | null>(null);
  const [detail, setDetail] = useState<CallDetailData | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [transcriptDraft, setTranscriptDraft] = useState('');
  const [savingTranscript, setSavingTranscript] = useState(false);
  const [summarising, setSummarising] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [transferTarget, setTransferTarget] = useState('');
  const [transferring, setTransferring] = useState(false);
  const [recordingUrl, setRecordingUrl] = useState<string | null>(null);
  const [recordingLoading, setRecordingLoading] = useState(false);
  const recordingUrlRef = useRef<string | null>(null);
  const [scorecards, setScorecards] = useState<QaScorecard[]>([]);
  const [reviews, setReviews] = useState<QaReview[]>([]);
  const [reviewScorecardId, setReviewScorecardId] = useState('');
  const [reviewScores, setReviewScores] = useState<Record<string, number>>({});
  const [reviewNotes, setReviewNotes] = useState('');
  const [reviewSaving, setReviewSaving] = useState(false);
  const [numberDialogOpen, setNumberDialogOpen] = useState(false);
  const [numberForm, setNumberForm] = useState({ provider: 'twilio', phoneNumber: '', friendlyName: '', forwardingTo: '' });
  const [savingNumber, setSavingNumber] = useState(false);
  const [scorecardDialogOpen, setScorecardDialogOpen] = useState(false);
  const [scorecardName, setScorecardName] = useState('');
  const [scorecardDescription, setScorecardDescription] = useState('');
  const [savingScorecard, setSavingScorecard] = useState(false);

  const loadOverview = useCallback(async () => {
    setOverviewLoading(true);
    setOverviewError(null);
    try {
      const [dash, nums, scs, revs] = await Promise.all([
        api.phoneDashboard(),
        api.listPhoneNumbers(),
        api.listQaScorecards().catch(() => ({ scorecards: [] as QaScorecard[] })),
        api.listQaReviews().catch(() => ({ reviews: [] as QaReview[] })),
      ]);
      setDashboard(dash);
      setProvider(dash.provider ?? nums.provider ?? { provider: 'twilio', configured: false });
      setNumbers(nums.numbers ?? []);
      setScorecards(scs.scorecards ?? []);
      setReviews(revs.reviews ?? []);
      setReviewScorecardId((prev) => prev || scs.scorecards?.[0]?.id || '');
    } catch (err: unknown) {
      setOverviewError(err instanceof Error ? err.message : 'Failed to load phone dashboard');
    } finally {
      setOverviewLoading(false);
    }
  }, []);

  const loadCalls = useCallback(async (overrideFilters?: typeof filters) => {
    const f = overrideFilters ?? filters;
    setCallsLoading(true);
    try {
      const res = await api.listPhoneCalls({
        search: f.search.trim() || undefined,
        direction: f.direction || undefined,
        status: f.status || undefined,
        qa: f.qa || undefined,
      });
      setCalls(res.calls ?? []);
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Failed to load calls', type: 'error' });
    } finally {
      setCallsLoading(false);
    }
  }, [filters, toast]);

  const loadQaQueue = useCallback(async () => {
    setQaLoading(true);
    try {
      const [pending, revs] = await Promise.all([
        api.listPhoneCalls({ qa: 'pending' }),
        api.listQaReviews().catch(() => ({ reviews: [] as QaReview[] })),
      ]);
      setQaQueue(pending.calls ?? []);
      setReviews(revs.reviews ?? []);
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Failed to load QA queue', type: 'error' });
    } finally {
      setQaLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void loadOverview();
    void loadCalls();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (tab === 'qa') void loadQaQueue();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  useEffect(() => {
    return () => {
      if (recordingUrlRef.current) URL.revokeObjectURL(recordingUrlRef.current);
    };
  }, []);

  const selectedScorecard = useMemo(
    () => scorecards.find((sc) => sc.id === reviewScorecardId) ?? scorecards[0] ?? null,
    [scorecards, reviewScorecardId],
  );

  const initReviewScores = useCallback((scorecard: QaScorecard | null) => {
    const next: Record<string, number> = {};
    for (const c of scorecard?.criteria ?? []) next[c.key] = 0;
    setReviewScores(next);
  }, []);

  useEffect(() => {
    if (scorecards.length > 0 && !reviewScorecardId) setReviewScorecardId(scorecards[0].id);
  }, [scorecards, reviewScorecardId]);

  const openCall = useCallback(async (id: string, switchTab = false) => {
    if (switchTab) setTab('calls');
    setSelectedCallId(id);
    setDetailLoading(true);
    setDetail(null);
    setTranscriptDraft('');
    setTransferTarget('');
    setReviewNotes('');
    if (recordingUrlRef.current) {
      URL.revokeObjectURL(recordingUrlRef.current);
      recordingUrlRef.current = null;
    }
    setRecordingUrl(null);
    try {
      const res = await api.getPhoneCall(id);
      setDetail(res);
      setTranscriptDraft(res.transcript?.transcript ?? '');
      const latestReview = res.qaReviews?.[0];
      const sc = scorecards.find((x) => x.id === latestReview?.scorecard_id) ?? scorecards[0] ?? null;
      if (latestReview?.scorecard_id) setReviewScorecardId(latestReview.scorecard_id);
      const nextScores: Record<string, number> = {};
      for (const c of sc?.criteria ?? []) {
        const existing = latestReview?.scores?.find((s) => s.key === c.key);
        nextScores[c.key] = Number(existing?.score ?? 0);
      }
      setReviewScores(nextScores);
      setReviewNotes(latestReview?.notes ?? '');
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Failed to load call', type: 'error' });
    } finally {
      setDetailLoading(false);
    }
  }, [scorecards, toast]);

  const loadRecording = async () => {
    if (!selectedCallId) return;
    setRecordingLoading(true);
    try {
      const blob = await api.phoneRecordingBlob(selectedCallId);
      if (recordingUrlRef.current) URL.revokeObjectURL(recordingUrlRef.current);
      const url = URL.createObjectURL(blob);
      recordingUrlRef.current = url;
      setRecordingUrl(url);
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Recording unavailable', type: 'error' });
    } finally {
      setRecordingLoading(false);
    }
  };

  const saveTranscript = async () => {
    if (!selectedCallId || !transcriptDraft.trim()) return;
    setSavingTranscript(true);
    try {
      const res = await api.savePhoneTranscript(selectedCallId, { transcript: transcriptDraft.trim(), autoSummarize: true });
      setDetail((prev) => prev ? { ...prev, transcript: res.transcript, summary: res.summary ?? prev.summary } : prev);
      toast({ body: 'Transcript saved' });
      void loadCalls();
      void loadOverview();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not save transcript', type: 'error' });
    } finally {
      setSavingTranscript(false);
    }
  };

  const summarize = async () => {
    if (!selectedCallId) return;
    setSummarising(true);
    try {
      const res = await api.summarizePhoneCall(selectedCallId);
      setDetail((prev) => prev ? { ...prev, summary: res.summary } : prev);
      toast({ body: 'Call summarised' });
      void loadCalls();
      void loadOverview();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not summarise call', type: 'error' });
    } finally {
      setSummarising(false);
    }
  };

  const transcribe = async () => {
    if (!selectedCallId) return;
    setTranscribing(true);
    try {
      const res = await api.transcribePhoneCall(selectedCallId);
      setDetail((prev) => prev ? { ...prev, transcript: res.transcript ?? prev.transcript, summary: res.summary ?? prev.summary } : prev);
      if (res.transcript?.transcript) setTranscriptDraft(res.transcript.transcript);
      toast({ body: 'Recording transcribed' });
      void loadCalls();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not transcribe recording', type: 'error' });
    } finally {
      setTranscribing(false);
    }
  };

  const transfer = async () => {
    if (!selectedCallId || !transferTarget.trim()) return;
    setTransferring(true);
    try {
      const res = await api.transferPhoneCall(selectedCallId, { target: transferTarget.trim(), mode: 'cold' });
      setDetail((prev) => prev ? { ...prev, call: res.call } : prev);
      setTransferTarget('');
      toast({ body: `Call transferred to ${res.call.transferred_to || 'target'}` });
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Transfer failed', type: 'error' });
    } finally {
      setTransferring(false);
    }
  };

  const submitReview = async () => {
    if (!selectedCallId || !selectedScorecard) return;
    setReviewSaving(true);
    try {
      const scores = selectedScorecard.criteria.map((c) => ({
        key: c.key, label: c.label, score: Number(reviewScores[c.key] ?? 0), max: c.max,
      }));
      const res = await api.createQaReview({
        callId: selectedCallId, scorecardId: selectedScorecard.id, scores, notes: reviewNotes.trim() || null,
      });
      setDetail((prev) => prev ? { ...prev, qaReviews: [res.review, ...prev.qaReviews] } : prev);
      toast({ body: `QA review saved — ${res.review.total_score ?? 0}%` });
      void loadCalls();
      void loadOverview();
      void loadQaQueue();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not save QA review', type: 'error' });
    } finally {
      setReviewSaving(false);
    }
  };

  const createNumber = async () => {
    if (!numberForm.phoneNumber.trim()) return;
    setSavingNumber(true);
    try {
      await api.createPhoneNumber({
        provider: numberForm.provider,
        phoneNumber: numberForm.phoneNumber.trim(),
        friendlyName: numberForm.friendlyName.trim() || null,
        forwardingTo: numberForm.forwardingTo.trim() || null,
      });
      setNumberDialogOpen(false);
      setNumberForm({ provider: 'twilio', phoneNumber: '', friendlyName: '', forwardingTo: '' });
      toast({ body: 'Business phone number added' });
      await loadOverview();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not add phone number', type: 'error' });
    } finally {
      setSavingNumber(false);
    }
  };

  const createScorecard = async () => {
    if (!scorecardName.trim()) return;
    setSavingScorecard(true);
    try {
      const res = await api.createQaScorecard({ name: scorecardName.trim(), description: scorecardDescription.trim() || null });
      setScorecards((prev) => [...prev, res.scorecard]);
      setScorecardDialogOpen(false);
      setScorecardName('');
      setScorecardDescription('');
      toast({ body: 'QA scorecard created' });
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not create scorecard', type: 'error' });
    } finally {
      setSavingScorecard(false);
    }
  };

  const applyFilters = () => { void loadCalls(filters); };

  const renderCallRow = (call: PhoneCall, testIdPrefix = 'phone-call') => (
    <button
      key={call.id}
      type="button"
      className={`ccx-phone-call-row${selectedCallId === call.id ? ' is-active' : ''}`}
      onClick={() => void openCall(call.id, testIdPrefix === 'qa-call')}
      data-testid={`${testIdPrefix}-${call.id}`}
    >
      <span className={`ccx-phone-call-row__dir ccx-phone-call-row__dir--${call.direction}`} aria-hidden="true">{call.direction === 'inbound' ? '↙' : '↗'}</span>
      <span className="ccx-phone-call-row__body">
        <span className="ccx-phone-call-row__who">{callerLabel(call)}</span>
        <span className="ccx-phone-call-row__meta">
          {call.direction === 'inbound' ? `From ${call.from_number || '—'}` : `To ${call.to_number || '—'}`} · {formatWhen(call.started_at)}
          {call.agent_name ? ` · ${call.agent_name}` : ''}
        </span>
      </span>
      <span className="ccx-phone-call-row__badges">
        {call.recording_available && <span className="ccx-phone-badge ccx-phone-badge--rec">Rec</span>}
        {(call.has_transcript || call.has_summary) && <span className="ccx-phone-badge ccx-phone-badge--ai">AI</span>}
        {call.qa_review?.total_score != null && <span className="ccx-phone-badge ccx-phone-badge--score">{Math.round(Number(call.qa_review.total_score))}%</span>}
      </span>
      <span className="ccx-phone-call-row__right">
        <span className={`ccx-phone-status ${statusTone(call.status)}`}>{call.status.replace(/_/g, ' ')}</span>
        <span className="ccx-phone-call-row__dur">{formatDuration(call.duration_seconds)}</span>
      </span>
    </button>
  );

  const stats = dashboard?.stats;
  const activeNumbers = numbers.filter((n) => n.status === 'active');

  return (
    <div className="ccx-phone-page ccx-page">
      <PageHeader
        title="Phone & QA"
        description="Business phone overview, call recordings, transcripts, AI summaries and quality review."
        testId="ccx-phone-page-header"
        actions={
          <>
            <Button label={overviewLoading ? 'Refreshing…' : 'Refresh'} variant="ghost" size="sm" isDisabled={overviewLoading} onClick={() => { void loadOverview(); void loadCalls(); }} data-testid="phone-refresh" />
            <Button label="Add number" variant="primary" onClick={() => setNumberDialogOpen(true)} data-testid="phone-add-number" />
          </>
        }
      />

      <div className="ccx-phone-tabs" role="tablist" aria-label="Phone views">
        {([
          { value: 'dashboard', label: 'Dashboard' },
          { value: 'calls', label: 'Call Log' },
          { value: 'qa', label: 'QA Reviews' },
        ] as const).map((t) => (
          <button
            key={t.value}
            type="button"
            role="tab"
            aria-selected={tab === t.value}
            className={`ccx-phone-tab${tab === t.value ? ' is-active' : ''}`}
            onClick={() => setTab(t.value)}
            data-testid={`phone-tab-${t.value}`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {overviewError && tab === 'dashboard' ? (
        <div className="ccx-channels__state ccx-channels__state--error" data-testid="phone-error">
          {overviewError}
          <Button label="Retry" variant="ghost" onClick={() => void loadOverview()} />
        </div>
      ) : null}

      {tab === 'dashboard' && (
        <div className="ccx-phone-dashboard" data-testid="phone-dashboard">
          <section className="ccx-phone-card ccx-phone-phonecard" data-testid="phone-business-card">
            <div className="ccx-phone-card__head">
              <div className="ccx-phone-phonecard__title">
                <span className="ccx-phone-phonecard__icon" aria-hidden="true">☎</span>
                <div>
                  <h2>Business Phone</h2>
                  <span className="ccx-phone-card__desc">
                    {provider.provider === 'twilio' ? 'Twilio Programmable Voice' : provider.provider} · {provider.configured ? 'provider configured' : 'provider credentials not configured'}
                  </span>
                </div>
              </div>
              <span className={`ccx-phone-status ${activeNumbers.length ? 'is-good' : ''}`}>{activeNumbers.length ? 'Active' : 'Not connected'}</span>
            </div>
            {overviewLoading ? (
              <div className="ccx-channels__state">Loading phone overview…</div>
            ) : numbers.length === 0 ? (
              <EmptyBlock testId="phone-numbers-empty">
                No business number connected yet. Add a Twilio number and point its Voice webhook to this workspace — calls, recordings, transcripts and QA appear here.
                <span style={{ marginTop: 10 }}>
                  <Button label="Add business number" variant="primary" size="sm" onClick={() => setNumberDialogOpen(true)} data-testid="phone-empty-add" />
                </span>
              </EmptyBlock>
            ) : (
              <div className="ccx-phone-numbers">
                {numbers.map((num) => (
                  <div className="ccx-phone-number" key={num.id} data-testid={`phone-number-${num.id}`}>
                    <div className="ccx-phone-number__main">
                      <strong>{num.phone_number}</strong>
                      <span className="ccx-phone-number__name">{num.friendly_name || 'Business line'}</span>
                      {num.forwarding_to && <span className="ccx-phone-forward">Forwarding: {num.forwarding_to}</span>}
                      <span className={`ccx-phone-status ${num.status === 'active' ? 'is-good' : ''}`}>{num.status}</span>
                    </div>
                    {num.webhookUrls && (
                      <details className="ccx-phone-number__hooks">
                        <summary>Provider webhook URLs</summary>
                        <code>Voice: {num.webhookUrls.voice}</code>
                        <code>Status: {num.webhookUrls.status}</code>
                        <code>Recording: {num.webhookUrls.recording}</code>
                        <code>Transcription: {num.webhookUrls.transcription}</code>
                      </details>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>

          <div className="ccx-phone-stats" data-testid="phone-stats">
            <div className="ccx-phone-stat"><span>Calls today</span><strong data-testid="phone-stat-calls-today">{stats?.callsToday ?? 0}</strong></div>
            <div className="ccx-phone-stat"><span>Active calls</span><strong data-testid="phone-stat-active">{stats?.activeCalls ?? 0}</strong></div>
            <div className="ccx-phone-stat"><span>Missed today</span><strong data-testid="phone-stat-missed">{stats?.missedToday ?? 0}</strong></div>
            <div className="ccx-phone-stat"><span>Voicemails today</span><strong data-testid="phone-stat-voicemails">{stats?.voicemailsToday ?? 0}</strong></div>
            <div className="ccx-phone-stat"><span>Minutes today</span><strong data-testid="phone-stat-minutes">{stats?.minutesToday ?? 0}</strong></div>
            <div className="ccx-phone-stat"><span>Recordings</span><strong data-testid="phone-stat-recordings">{stats?.recordings ?? 0}</strong></div>
            <div className="ccx-phone-stat"><span>QA pending</span><strong data-testid="phone-stat-qa-pending">{stats?.qaPending ?? 0}</strong></div>
            <div className="ccx-phone-stat"><span>Avg QA score</span><strong data-testid="phone-stat-qa-score">{stats?.avgQaScore != null ? `${stats.avgQaScore}%` : '—'}</strong></div>
          </div>

          <section className="ccx-phone-card">
            <div className="ccx-phone-card__head">
              <h2>Recent calls</h2>
              <Button label="View call log" variant="ghost" size="sm" onClick={() => setTab('calls')} data-testid="phone-view-calls" />
            </div>
            {overviewLoading ? (
              <div className="ccx-channels__state">Loading calls…</div>
            ) : (dashboard?.recentCalls?.length ?? 0) === 0 ? (
              <div className="ccx-phone-empty" data-testid="phone-recent-empty">No calls logged yet. Inbound provider webhooks or outbound calls will show here.</div>
            ) : (
              <div className="ccx-phone-call-list">
                {(dashboard?.recentCalls ?? []).map((call) => renderCallRow(call, 'phone-recent-call'))}
              </div>
            )}
          </section>
        </div>
      )}

      {tab === 'calls' && (
        <div className="ccx-phone-calls" data-testid="phone-calls-tab">
          <div className="ccx-phone-filters">
            <input
              className="ccx-contact-tasks__input"
              type="search"
              placeholder="Search calls, caller, number…"
              value={filters.search}
              onChange={(e) => setFilters((f) => ({ ...f, search: e.target.value }))}
              onKeyDown={(e) => { if (e.key === 'Enter') applyFilters(); }}
              aria-label="Search calls"
              data-testid="phone-filter-search"
            />
            <select className="ccx-ui-select" value={filters.direction} onChange={(e) => { const next = { ...filters, direction: e.target.value }; setFilters(next); void loadCalls(next); }} aria-label="Direction" data-testid="phone-filter-direction">
              <option value="">All directions</option>
              <option value="inbound">Inbound</option>
              <option value="outbound">Outbound</option>
            </select>
            <select className="ccx-ui-select" value={filters.status} onChange={(e) => { const next = { ...filters, status: e.target.value }; setFilters(next); void loadCalls(next); }} aria-label="Status" data-testid="phone-filter-status">
              <option value="">All statuses</option>
              <option value="completed">Completed</option>
              <option value="missed">Missed</option>
              <option value="in_progress">In progress</option>
              <option value="ringing">Ringing</option>
              <option value="failed">Failed</option>
            </select>
            <select className="ccx-ui-select" value={filters.qa} onChange={(e) => { const next = { ...filters, qa: e.target.value }; setFilters(next); void loadCalls(next); }} aria-label="QA status" data-testid="phone-filter-qa">
              <option value="">All QA</option>
              <option value="pending">QA pending</option>
              <option value="reviewed">Reviewed</option>
            </select>
            <Button label="Search" variant="ghost" size="sm" onClick={applyFilters} data-testid="phone-filter-apply" />
          </div>

          <div className="ccx-phone-call-layout">
            <section className="ccx-phone-card ccx-phone-call-list-card">
              {callsLoading ? (
                <div className="ccx-channels__state" data-testid="phone-calls-loading">Loading calls…</div>
              ) : calls.length === 0 ? (
                <div className="ccx-phone-empty" data-testid="phone-calls-empty">No calls match these filters yet.</div>
              ) : (
                <div className="ccx-phone-call-list" data-testid="phone-call-list">
                  {calls.map((call) => renderCallRow(call))}
                </div>
              )}
            </section>

            <section className="ccx-phone-card ccx-phone-call-detail" data-testid="phone-call-detail">
              {detailLoading ? (
                <div className="ccx-channels__state">Loading call detail…</div>
              ) : !detail ? (
                <div className="ccx-phone-empty" data-testid="phone-call-detail-empty">Select a call to listen to the recording, review the transcript, read the AI summary and submit QA.</div>
              ) : (
                <>
                  <div className="ccx-phone-call-detail__head">
                    <div>
                      <h2>{callerLabel(detail.call)}</h2>
                      <p className="ccx-phone-card__desc">
                        {detail.call.direction === 'inbound' ? `Inbound from ${detail.call.from_number || '—'}` : `Outbound to ${detail.call.to_number || '—'}`}
                        {' · '}{formatWhen(detail.call.started_at)} · {formatDuration(detail.call.duration_seconds)}
                        {detail.call.contact_email ? ` · ${detail.call.contact_email}` : ''}
                      </p>
                    </div>
                    <span className={`ccx-phone-status ${statusTone(detail.call.status)}`}>{String(detail.call.status).replace(/_/g, ' ')}</span>
                  </div>
                  {detail.call.contact_id && (
                    <a className="ccx-tasks-page__link" href={`#/contacts?contact=${encodeURIComponent(detail.call.contact_id)}`}>Open CRM contact →</a>
                  )}

                  <div className="ccx-phone-detail-section" data-testid="phone-transfer-section">
                    <h3>Transfer call</h3>
                    <div className="ccx-phone-inline-form">
                      <input
                        className="ccx-contact-tasks__input"
                        placeholder="Agent or external number (e.g. +234…)"
                        value={transferTarget}
                        onChange={(e) => setTransferTarget(e.target.value)}
                        aria-label="Transfer target"
                        data-testid="phone-transfer-target"
                      />
                      <Button label={transferring ? 'Transferring…' : 'Cold transfer'} variant="ghost" size="sm" isDisabled={transferring || !transferTarget.trim() || !['ringing', 'in_progress'].includes(detail.call.status)} onClick={() => void transfer()} data-testid="phone-transfer-btn" />
                    </div>
                    {detail.call.transferred_to && <p className="ccx-phone-detail-note">Transferred to {detail.call.transferred_to} ({detail.call.transfer_mode || 'cold'})</p>}
                  </div>

                  <div className="ccx-phone-detail-section" data-testid="phone-recording-section">
                    <h3>Recording</h3>
                    {detail.call.recording_available ? (
                      <div className="ccx-phone-recording">
                        {recordingUrl ? (
                          <audio controls src={recordingUrl} data-testid="phone-recording-audio" />
                        ) : (
                          <Button label={recordingLoading ? 'Loading recording…' : 'Load recording'} variant="ghost" size="sm" isDisabled={recordingLoading} onClick={() => void loadRecording()} data-testid="phone-recording-load" />
                        )}
                        <span className="ccx-phone-detail-note">Consent recorded · playback access is logged</span>
                      </div>
                    ) : (
                      <p className="ccx-phone-detail-note" data-testid="phone-recording-empty">No recording available for this call yet.</p>
                    )}
                  </div>

                  <div className="ccx-phone-detail-section" data-testid="phone-transcript-section">
                    <h3>Transcript</h3>
                    <TextArea
                      label=""
                      value={transcriptDraft}
                      onChange={setTranscriptDraft}
                      rows={6}
                      placeholder="Paste or edit the call transcript here, or transcribe the recording…"
                      data-testid="phone-transcript-input"
                    />
                    <div className="ccx-phone-inline-actions">
                      <Button label={savingTranscript ? 'Saving…' : 'Save transcript'} variant="primary" size="sm" isDisabled={savingTranscript || !transcriptDraft.trim()} onClick={() => void saveTranscript()} data-testid="phone-transcript-save" />
                      <Button label={transcribing ? 'Transcribing…' : 'Transcribe recording'} variant="ghost" size="sm" isDisabled={transcribing || !detail.call.recording_available} onClick={() => void transcribe()} data-testid="phone-transcribe-btn" />
                      {detail.transcript?.provider && <span className="ccx-phone-detail-note">Source: {detail.transcript.provider}</span>}
                    </div>
                  </div>

                  <div className="ccx-phone-detail-section" data-testid="phone-summary-section">
                    <div className="ccx-phone-detail-section__head">
                      <h3>AI call summary</h3>
                      <Button label={summarising ? 'Summarising…' : 'Summarise'} variant="ghost" size="sm" isDisabled={summarising || !detail.transcript?.transcript} onClick={() => void summarize()} data-testid="phone-summarize-btn" />
                    </div>
                    {detail.summary ? (
                      <div className="ccx-phone-summary" data-testid="phone-summary">
                        <div className="ccx-phone-summary__meta">
                          {detail.summary.outcome && <span className="ccx-phone-badge">{detail.summary.outcome.replace(/_/g, ' ')}</span>}
                          {detail.summary.sentiment && <span className={`ccx-phone-badge ccx-phone-badge--sentiment-${detail.summary.sentiment}`}>{detail.summary.sentiment}</span>}
                          {detail.summary.mode && <span className="ccx-phone-detail-note">via {detail.summary.mode}</span>}
                        </div>
                        <p className="ccx-phone-summary__text">{detail.summary.summary}</p>
                        {(detail.summary.next_steps?.length ?? 0) > 0 && (
                          <ul className="ccx-phone-summary__steps">
                            {(detail.summary.next_steps ?? []).map((step, idx) => <li key={idx}>{step}</li>)}
                          </ul>
                        )}
                      </div>
                    ) : (
                      <p className="ccx-phone-detail-note" data-testid="phone-summary-empty">No summary yet — save a transcript and the call will be summarised automatically, or click Summarise.</p>
                    )}
                  </div>

                  <div className="ccx-phone-detail-section" data-testid="phone-qa-section">
                    <h3>QA review</h3>
                    {selectedScorecard ? (
                      <div className="ccx-phone-qa-form">
                        <label className="ccx-phone-field">
                          <span>Scorecard</span>
                          <select
                            className="ccx-ui-select"
                            value={reviewScorecardId || selectedScorecard.id}
                            onChange={(e) => {
                              const id = e.target.value;
                              setReviewScorecardId(id);
                              initReviewScores(scorecards.find((sc) => sc.id === id) ?? null);
                            }}
                            data-testid="phone-qa-scorecard"
                          >
                            {scorecards.map((sc) => <option key={sc.id} value={sc.id}>{sc.name}</option>)}
                          </select>
                        </label>
                        <div className="ccx-phone-qa-criteria">
                          {selectedScorecard.criteria.map((c) => (
                            <label key={c.key} className="ccx-phone-qa-criterion">
                              <span>{c.label}</span>
                              <input
                                type="number"
                                min={0}
                                max={c.max}
                                value={reviewScores[c.key] ?? 0}
                                onChange={(e) => setReviewScores((prev) => ({ ...prev, [c.key]: Math.max(0, Math.min(c.max, Number(e.target.value) || 0)) }))}
                                data-testid={`phone-qa-score-${c.key}`}
                              />
                              <small>/ {c.max}</small>
                            </label>
                          ))}
                        </div>
                        <TextArea label="" value={reviewNotes} onChange={setReviewNotes} rows={3} placeholder="Coaching notes for the agent…" data-testid="phone-qa-notes" />
                        <div className="ccx-phone-inline-actions">
                          <Button label={reviewSaving ? 'Saving…' : 'Save QA review'} variant="primary" size="sm" isDisabled={reviewSaving} onClick={() => void submitReview()} data-testid="phone-qa-submit" />
                        </div>
                      </div>
                    ) : (
                      <p className="ccx-phone-detail-note">No QA scorecard configured yet.</p>
                    )}
                    {(detail.qaReviews?.length ?? 0) > 0 && (
                      <div className="ccx-phone-qa-reviews" data-testid="phone-qa-reviews">
                        {detail.qaReviews.map((r) => (
                          <div key={r.id} className="ccx-phone-qa-review" data-testid={`phone-qa-review-${r.id}`}>
                            <div>
                              <strong>{r.total_score != null ? `${r.total_score}%` : 'Draft'}</strong>
                              {r.scorecard_name ? <span> · {r.scorecard_name}</span> : null}
                              {r.reviewer_name ? <span className="ccx-phone-detail-note"> · {r.reviewer_name}</span> : null}
                            </div>
                            {r.notes && <p className="ccx-phone-detail-note">{r.notes}</p>}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </>
              )}
            </section>
          </div>
        </div>
      )}

      {tab === 'qa' && (
        <div className="ccx-phone-qa" data-testid="phone-qa-tab">
          <section className="ccx-phone-card">
            <div className="ccx-phone-card__head">
              <h2>QA review queue <span className="ccx-contact-preview__count">{qaQueue.length}</span></h2>
              <Button label="Refresh" variant="ghost" size="sm" onClick={() => void loadQaQueue()} data-testid="phone-qa-refresh" />
            </div>
            {qaLoading ? (
              <div className="ccx-channels__state">Loading QA queue…</div>
            ) : qaQueue.length === 0 ? (
              <div className="ccx-phone-empty" data-testid="phone-qa-empty">No recorded calls waiting for QA.</div>
            ) : (
              <div className="ccx-phone-call-list">
                {qaQueue.map((call) => renderCallRow(call, 'qa-call'))}
              </div>
            )}
          </section>

          <div className="ccx-phone-qa-grid">
            <section className="ccx-phone-card">
              <div className="ccx-phone-card__head">
                <h2>Scorecards</h2>
                <Button label="New scorecard" variant="ghost" size="sm" onClick={() => setScorecardDialogOpen(true)} data-testid="phone-scorecard-add" />
              </div>
              {scorecards.length === 0 ? (
                <div className="ccx-phone-empty">No scorecards yet.</div>
              ) : (
                <div className="ccx-phone-scorecards">
                  {scorecards.map((sc) => (
                    <div key={sc.id} className="ccx-phone-scorecard" data-testid={`phone-scorecard-${sc.id}`}>
                      <strong>{sc.name}</strong>
                      {sc.description && <p className="ccx-phone-detail-note">{sc.description}</p>}
                      <div className="ccx-phone-scorecard__criteria">
                        {(sc.criteria ?? []).map((c) => <span key={c.key}>{c.label} <em>{c.max}</em></span>)}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="ccx-phone-card">
              <h2>Recent QA reviews</h2>
              {reviews.length === 0 ? (
                <div className="ccx-phone-empty" data-testid="phone-reviews-empty">No QA reviews submitted yet.</div>
              ) : (
                <div className="ccx-phone-qa-reviews">
                  {reviews.slice(0, 20).map((r) => (
                    <div key={r.id} className="ccx-phone-qa-review" data-testid={`phone-review-${r.id}`}>
                      <div className="ccx-phone-qa-review__head">
                        <button type="button" className="ccx-phone-linkbtn" onClick={() => void openCall(r.call_id, true)}>{r.contact_name || r.from_number || 'Call'}</button>
                        <strong>{r.total_score != null ? `${r.total_score}%` : '—'}</strong>
                      </div>
                      <div className="ccx-phone-detail-note">
                        {r.scorecard_name || 'Scorecard'}{r.reviewer_name ? ` · ${r.reviewer_name}` : ''} · {formatWhen(r.created_at)}
                      </div>
                      {r.notes && <p className="ccx-phone-detail-note">{r.notes}</p>}
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </div>
      )}

      {numberDialogOpen && (
        <div className="ccx-phone-modal" role="dialog" aria-modal="true" aria-label="Add business number" data-testid="phone-number-dialog">
          <div className="ccx-phone-modal__panel">
            <div className="ccx-phone-modal__head">
              <h2>Add business number</h2>
              <button type="button" className="ccx-phone-modal__close" onClick={() => setNumberDialogOpen(false)} aria-label="Close">×</button>
            </div>
            <label className="ccx-phone-field"><span>Provider</span>
              <select className="ccx-ui-select" value={numberForm.provider} onChange={(e) => setNumberForm((f) => ({ ...f, provider: e.target.value }))} data-testid="phone-number-provider">
                <option value="twilio">Twilio</option>
                <option value="telnyx">Telnyx</option>
                <option value="plivo">Plivo</option>
                <option value="vonage">Vonage</option>
                <option value="manual">Manual / log only</option>
              </select>
            </label>
            <TextInput autoComplete="off" label="Phone number *" value={numberForm.phoneNumber} onChange={(v) => setNumberForm((f) => ({ ...f, phoneNumber: v }))} placeholder="+234 800 000 0000" data-testid="phone-number-value" />
            <TextInput autoComplete="off" label="Friendly name" value={numberForm.friendlyName} onChange={(v) => setNumberForm((f) => ({ ...f, friendlyName: v }))} placeholder="Support line" data-testid="phone-number-name" />
            <TextInput autoComplete="off" label="Forwarding / agent phone" value={numberForm.forwardingTo} onChange={(v) => setNumberForm((f) => ({ ...f, forwardingTo: v }))} placeholder="+234 800 111 1111" data-testid="phone-number-forwarding" />
            <p className="ccx-phone-detail-note">Point the provider voice webhook to the URL shown after saving. Recordings, transcripts and QA appear automatically.</p>
            <div className="ccx-phone-modal__actions">
              <Button label="Cancel" variant="ghost" onClick={() => setNumberDialogOpen(false)} />
              <Button label={savingNumber ? 'Saving…' : 'Add number'} variant="primary" isDisabled={savingNumber || !numberForm.phoneNumber.trim()} onClick={() => void createNumber()} data-testid="phone-number-save" />
            </div>
          </div>
        </div>
      )}

      {scorecardDialogOpen && (
        <div className="ccx-phone-modal" role="dialog" aria-modal="true" aria-label="New QA scorecard" data-testid="phone-scorecard-dialog">
          <div className="ccx-phone-modal__panel">
            <div className="ccx-phone-modal__head">
              <h2>New QA scorecard</h2>
              <button type="button" className="ccx-phone-modal__close" onClick={() => setScorecardDialogOpen(false)} aria-label="Close">×</button>
            </div>
            <TextInput autoComplete="off" label="Scorecard name *" value={scorecardName} onChange={setScorecardName} placeholder="e.g. Support Call Quality" data-testid="phone-scorecard-name" />
            <TextInput autoComplete="off" label="Description" value={scorecardDescription} onChange={setScorecardDescription} placeholder="What this scorecard measures" data-testid="phone-scorecard-desc" />
            <p className="ccx-phone-detail-note">Starts with the standard five criteria (opening, empathy, resolution, accuracy, closing) totalling 100 points; you can edit criteria via the API later.</p>
            <div className="ccx-phone-modal__actions">
              <Button label="Cancel" variant="ghost" onClick={() => setScorecardDialogOpen(false)} />
              <Button label={savingScorecard ? 'Creating…' : 'Create scorecard'} variant="primary" isDisabled={savingScorecard || !scorecardName.trim()} onClick={() => void createScorecard()} data-testid="phone-scorecard-save" />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
