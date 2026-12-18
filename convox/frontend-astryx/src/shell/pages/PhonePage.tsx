/**
 * Phone & QA — business phone dashboard, call log, recordings, transcripts,
 * AI summaries, call transfer and QA scorecards/reviews.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, TextArea, TextInput, useToast } from '@astryxdesign/core';
import { api } from '../../inbox/api';
import type { CallBusinessContext, CallRecording, CallSummary, CallTranscript, PhoneActiveCall, PhoneCall, PhoneNumber, QaAggregate, QaReview, QaScorecard, QaScorecardCriterion } from '../../inbox/types';
import { useAuth } from '../../inbox/auth';
import { canReviewQa } from '../navigation';
import { BusinessContextSummary } from '../../inbox/BusinessContextSummary';
import { BookMeetingDialog } from '../../inbox/BookMeetingDialog';
import { consumePendingSoftphoneDial, SOFTPHONE_DIAL_EVENT } from '../../inbox/softphone';
import { buildRealtimeKitJoinHtml } from '../../widget/joinHtml';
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

function relativeWhen(iso?: string | null): string {
  if (!iso) return '—';
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return iso;
  const diff = Date.now() - t;
  if (diff < 0) {
    // Future timestamps (e.g. task due dates): "in 2h", "in 1d".
    const futureMins = Math.max(1, Math.round(-diff / 60000));
    if (futureMins < 60) return `in ${futureMins}m`;
    const futureHours = Math.round(futureMins / 60);
    if (futureHours < 24) return `in ${futureHours}h`;
    const futureDays = Math.round(futureHours / 24);
    if (futureDays < 30) return `in ${futureDays}d`;
    return new Date(iso).toLocaleDateString([], { month: 'short', day: 'numeric' });
  }
  const mins = Math.round(diff / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(iso).toLocaleDateString([], { month: 'short', day: 'numeric' });
}

function elapsedFor(call: PhoneActiveCall): number {
  const started = new Date(call.started_at).getTime();
  const base = call.duration_seconds ?? 0;
  if (Number.isNaN(started)) return base;
  return Math.max(base, Math.floor((Date.now() - started) / 1000));
}

function labelLifecycle(value?: string | null): string {
  const v = String(value || 'lead');
  return v.charAt(0).toUpperCase() + v.slice(1);
}

function BusinessContextPanel({ call }: { call: PhoneActiveCall }) {
  const ctx: CallBusinessContext | null = call.context ?? null;
  if (!ctx) {
    return (
      <div className="ccx-phone-ctx" data-testid={`phone-active-context-${call.id}`}>
        <div className="ccx-phone-ctx__empty">
          <strong>No CRM history yet</strong>
          <span>This is a new caller — a contact record is created automatically when the call connects.</span>
        </div>
      </div>
    );
  }
  const contactName = ctx.contact.name || call.contact_name || callerLabel(call);
  return (
    <div className="ccx-phone-ctx" data-testid={`phone-active-context-${call.id}`}>
      <div className="ccx-phone-ctx__identity">
        <div className="ccx-phone-ctx__identity-main">
          <div className="ccx-phone-ctx__avatar" aria-hidden="true">{contactName.slice(0, 1).toUpperCase()}</div>
          <div className="ccx-phone-ctx__identity-text">
            <strong>{contactName}</strong>
            <span>
              {[ctx.contact.email, ctx.contact.phone].filter(Boolean).join(' · ') || 'No email or phone on file'}
            </span>
          </div>
        </div>
        <div className="ccx-phone-ctx__chips">
          <span className={`ccx-phone-ctx__chip ccx-phone-ctx__chip--stage ccx-phone-ctx__chip--${String(ctx.contact.lifecycle_stage || 'lead')}`}>
            {labelLifecycle(ctx.contact.lifecycle_stage)}
          </span>
          {ctx.company?.name && (
            <span className="ccx-phone-ctx__chip ccx-phone-ctx__chip--company" data-testid={`phone-active-company-${call.id}`}>
              {ctx.company.name}{ctx.company.industry ? ` · ${ctx.company.industry}` : ''}
            </span>
          )}
          {ctx.contact.lead_source && <span className="ccx-phone-ctx__chip">Source: {ctx.contact.lead_source}</span>}
          {ctx.contact.owner_name && <span className="ccx-phone-ctx__chip">Owner: {ctx.contact.owner_name}</span>}
        </div>
      </div>

      <div className="ccx-phone-ctx__stats" data-testid={`phone-active-stats-${call.id}`}>
        <div><span>Past calls</span><strong>{ctx.stats.totalCalls}</strong></div>
        <div><span>Missed</span><strong>{ctx.stats.missedCalls}</strong></div>
        <div><span>Conversations</span><strong>{ctx.stats.totalConversations}</strong></div>
        <div><span>Open tasks</span><strong>{ctx.stats.openTasks}</strong></div>
        <div><span>Avg QA</span><strong>{ctx.stats.avgQaScore != null ? `${Math.round(ctx.stats.avgQaScore)}%` : '—'}</strong></div>
        <div><span>Last call</span><strong>{relativeWhen(ctx.stats.lastCallAt)}</strong></div>
      </div>

      <div className="ccx-phone-ctx__grid">
        <div className="ccx-phone-ctx__block">
          <h4>Recent calls</h4>
          {ctx.recentCalls.length === 0 ? (
            <p className="ccx-phone-detail-note">First recorded call with this contact.</p>
          ) : (
            <ul className="ccx-phone-ctx__list">
              {ctx.recentCalls.slice(0, 3).map((c) => (
                <li key={c.id}>
                  <span className={`ccx-phone-ctx__dir ccx-phone-ctx__dir--${c.direction}`}>{c.direction === 'inbound' ? '↙' : '↗'}</span>
                  <span className="ccx-phone-ctx__list-main">
                    <strong>{c.direction === 'inbound' ? 'Inbound' : 'Outbound'} · {String(c.status || '').replace(/_/g, ' ')}</strong>
                    <small>{relativeWhen(c.started_at)}{c.agent_name ? ` · ${c.agent_name}` : ''}{c.summary ? ` — ${c.summary}` : ''}</small>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="ccx-phone-ctx__block">
          <h4>Conversations</h4>
          {ctx.recentConversations.length === 0 ? (
            <p className="ccx-phone-detail-note">No previous conversations.</p>
          ) : (
            <ul className="ccx-phone-ctx__list">
              {ctx.recentConversations.slice(0, 3).map((cv) => (
                <li key={cv.id}>
                  <span className="ccx-phone-ctx__channel">{cv.channel_name || cv.channel_platform || 'Chat'}</span>
                  <span className="ccx-phone-ctx__list-main">
                    <strong>{cv.subject || 'Conversation'}{cv.status ? ` · ${cv.status}` : ''}</strong>
                    <small>{relativeWhen(cv.last_message_at || cv.created_at)}{cv.last_message ? ` — “${cv.last_message}”` : ''}</small>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="ccx-phone-ctx__block">
          <h4>Open tasks</h4>
          {ctx.openTasks.length === 0 ? (
            <p className="ccx-phone-detail-note">Nothing open for this contact.</p>
          ) : (
            <ul className="ccx-phone-ctx__list">
              {ctx.openTasks.slice(0, 3).map((t) => (
                <li key={`task-${t.id}`}>
                  <span className={`ccx-phone-ctx__task-dot ccx-phone-ctx__task-dot--${t.priority || 'normal'}`} />
                  <span className="ccx-phone-ctx__list-main">
                    <strong>{t.title}</strong>
                    <small>{t.priority || 'normal'} priority{t.due_at ? ` · due ${relativeWhen(t.due_at)}` : ''}{t.assigned_name ? ` · ${t.assigned_name}` : ''}</small>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="ccx-phone-ctx__block">
          <h4>AI memories</h4>
          {ctx.memories.length === 0 ? (
            <p className="ccx-phone-detail-note">No learned memories yet.</p>
          ) : (
            <div className="ccx-phone-ctx__memories">
              {ctx.memories.slice(0, 4).map((m) => (
                <span key={m.id} className={`ccx-phone-ctx__memory ccx-phone-ctx__memory--${m.kind}`} title={m.content}>
                  <em>{m.kind}</em>{m.content}
                </span>
              ))}
            </div>
          )}
        </div>

        {ctx.recentRecords.length > 0 && (
          <div className="ccx-phone-ctx__block ccx-phone-ctx__block--full" data-testid={`phone-active-apps-${call.id}`}>
            <h4>Connected business context</h4>
            <BusinessContextSummary
              compact
              showEvents={false}
              events={ctx.recentRecords.map((rec) => ({
                provider: rec.provider || 'custom',
                created_at: rec.created_at || undefined,
                record: {
                  provider: rec.provider || 'custom',
                  eventType: rec.kind || 'event',
                  kind: (rec.kind as never) || 'event',
                  title: rec.title || 'Business record',
                  detail: rec.detail || '',
                  amount: rec.amount ?? null,
                  currency: rec.currency ?? null,
                  status: rec.status ?? null,
                  reference: rec.reference ?? null,
                  items: [],
                  email: null,
                  customerName: null,
                },
              }))}
            />
          </div>
        )}
      </div>
    </div>
  );
}

export function PhonePage(_props: PhonePageProps) {
  const toast = useToast();
  const { user } = useAuth();
  const canReview = canReviewQa(user?.role, user?.permissions);
  const isAdmin = user?.role === 'workspace_admin' || user?.role === 'super_admin_s1' || user?.role === 'super_admin_s2';
  const canManage = isAdmin || (user?.permissions ?? []).includes('phone.manage');
  const [tab, setTab] = useState<'dashboard' | 'calls' | 'qa'>(user?.role === 'qa_reviewer' ? 'qa' : 'dashboard');
  const [dashboard, setDashboard] = useState<DashboardData | null>(null);
  const [activeCalls, setActiveCalls] = useState<PhoneActiveCall[]>([]);
  const [activeLoading, setActiveLoading] = useState(false);
  const [numbers, setNumbers] = useState<PhoneNumber[]>([]);
  const [provider, setProvider] = useState<{ provider: string; configured: boolean }>({ provider: 'twilio', configured: false });
  const [overviewLoading, setOverviewLoading] = useState(true);
  const [overviewError, setOverviewError] = useState<string | null>(null);
  const [calls, setCalls] = useState<PhoneCall[]>([]);
  const [callsLoading, setCallsLoading] = useState(false);
  const [filters, setFilters] = useState({ search: '', direction: '', status: '', qa: '' });
  const [qaQueue, setQaQueue] = useState<PhoneCall[]>([]);
  const [qaLoading, setQaLoading] = useState(false);
  const [qaDays, setQaDays] = useState(30);
  const [qaAggregate, setQaAggregate] = useState<QaAggregate | null>(null);
  const [qaAggregateLoading, setQaAggregateLoading] = useState(false);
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
  const [playbackRate, setPlaybackRate] = useState(1);
  const recordingUrlRef = useRef<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [aiReviewBusy, setAiReviewBusy] = useState(false);
  const [aiBatchBusy, setAiBatchBusy] = useState(false);
  const [aiReviewError, setAiReviewError] = useState<string | null>(null);
  const [bookMeetingOpen, setBookMeetingOpen] = useState(false);
  const [bookContactId, setBookContactId] = useState<string | null>(null);
  const [bookTitle, setBookTitle] = useState('');
  const [scorecards, setScorecards] = useState<QaScorecard[]>([]);
  const [reviews, setReviews] = useState<QaReview[]>([]);
  const [reviewScorecardId, setReviewScorecardId] = useState('');
  const [reviewScores, setReviewScores] = useState<Record<string, number>>({});
  const [reviewNotes, setReviewNotes] = useState('');
  const [reviewSaving, setReviewSaving] = useState(false);
  const initialDialRef = useRef<string | null | undefined>(undefined);
  if (initialDialRef.current === undefined) initialDialRef.current = consumePendingSoftphoneDial();
  const [dialpadOpen, setDialpadOpen] = useState(() => Boolean(initialDialRef.current));
  const [dialMode, setDialMode] = useState<'phone' | 'realtimekit'>('phone');
  const [dialNumber, setDialNumber] = useState(() => initialDialRef.current ?? '');
  const [dialLabel, setDialLabel] = useState('');
  const [dialBusy, setDialBusy] = useState(false);
  const [dialError, setDialError] = useState<string | null>(null);
  const [rtkJoin, setRtkJoin] = useState<{ meetingId: string; authToken: string; to: string } | null>(null);
  const [numberDialogOpen, setNumberDialogOpen] = useState(false);
  const [numberForm, setNumberForm] = useState({ provider: 'twilio', phoneNumber: '', friendlyName: '', forwardingTo: '' });
  const [savingNumber, setSavingNumber] = useState(false);
  const [scorecardDialogOpen, setScorecardDialogOpen] = useState(false);
  const [scorecardEditId, setScorecardEditId] = useState<string | null>(null);
  const [scorecardName, setScorecardName] = useState('');
  const [scorecardDescription, setScorecardDescription] = useState('');
  const [scorecardCriteria, setScorecardCriteria] = useState<Array<{ key?: string; label: string; max: number; guidance: string }>>([]);
  const [savingScorecard, setSavingScorecard] = useState(false);

  const loadActiveCalls = useCallback(async () => {
    setActiveLoading(true);
    try {
      const res = await api.phoneActiveCalls();
      setActiveCalls(res.activeCalls ?? []);
    } catch {
      /* live calls panel is best-effort; keep previous data */
    } finally {
      setActiveLoading(false);
    }
  }, []);

  const loadOverview = useCallback(async () => {
    setOverviewLoading(true);
    setOverviewError(null);
    try {
      const [dash, nums, scs, revs] = await Promise.all([
        api.phoneDashboard(),
        api.listPhoneNumbers(),
        canReview ? api.listQaScorecards().catch(() => ({ scorecards: [] as QaScorecard[] })) : Promise.resolve({ scorecards: [] as QaScorecard[] }),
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
  }, [canReview]);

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
    void loadActiveCalls();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const id = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void loadActiveCalls();
    }, 10000);
    return () => window.clearInterval(id);
  }, [loadActiveCalls]);

  const loadQaAggregate = useCallback(async (days: number) => {
    if (!canReview) return;
    setQaAggregateLoading(true);
    try {
      setQaAggregate(await api.qaAggregate(days));
    } catch {
      /* aggregate is best-effort; queue and reviews stay usable */
    } finally {
      setQaAggregateLoading(false);
    }
  }, [canReview]);

  useEffect(() => {
    const onDial = (event: Event) => {
      const detail = (event as CustomEvent<{ number?: string }>).detail;
      const number = String(detail?.number ?? '').trim();
      if (!number) return;
      setDialNumber(number);
      setDialMode('phone');
      setDialpadOpen(true);
      setDialError(null);
    };
    window.addEventListener(SOFTPHONE_DIAL_EVENT, onDial);
    return () => window.removeEventListener(SOFTPHONE_DIAL_EVENT, onDial);
  }, []);

  useEffect(() => {
    if (tab === 'qa') void loadQaQueue();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  useEffect(() => {
    if (tab === 'qa' && canReview) void loadQaAggregate(qaDays);
  }, [tab, qaDays, canReview, loadQaAggregate]);

  useEffect(() => {
    return () => {
      if (recordingUrlRef.current) URL.revokeObjectURL(recordingUrlRef.current);
    };
  }, []);

  useEffect(() => {
    if (audioRef.current) audioRef.current.playbackRate = playbackRate;
  }, [playbackRate, recordingUrl]);

  const changePlaybackRate = (rate: number) => {
    setPlaybackRate(rate);
    if (audioRef.current) audioRef.current.playbackRate = rate;
  };

  const renderRecordingAudio = (testId: string) => (
    <div className="ccx-phone-audio-wrap">
      {recordingUrl ? (
        <audio
          ref={audioRef}
          controls
          src={recordingUrl}
          data-testid={testId}
          onLoadedMetadata={(e) => { e.currentTarget.playbackRate = playbackRate; }}
        />
      ) : (
        <Button label={recordingLoading ? 'Loading recording…' : 'Load recording'} variant="ghost" size="sm" isDisabled={recordingLoading} onClick={() => void loadRecording()} data-testid={testId === 'phone-qa-recording-audio' ? 'phone-qa-recording-load' : 'phone-recording-load'} />
      )}
      <div className="ccx-phone-speed" role="group" aria-label="Playback speed">
        {[1, 1.25, 1.5, 2].map((rate) => (
          <button
            key={rate}
            type="button"
            className={`ccx-phone-speed__btn${playbackRate === rate ? ' is-active' : ''}`}
            aria-pressed={playbackRate === rate}
            onClick={() => changePlaybackRate(rate)}
            data-testid={`phone-speed-${rate}`}
          >{rate}x</button>
        ))}
      </div>
    </div>
  );

  const runAiReview = async (callId: string) => {
    if (!callId || aiReviewBusy) return;
    setAiReviewBusy(true);
    setAiReviewError(null);
    try {
      const res = await api.aiReviewPhoneCall(callId, { scorecardId: reviewScorecardId || undefined });
      setDetail((prev) => prev && prev.call.id === callId
        ? { ...prev, qaReviews: [res.review, ...prev.qaReviews.filter((r) => r.id !== res.review.id)] }
        : prev);
      toast({ body: res.flagged ? `AI review saved (${Math.round(Number(res.review.total_score ?? 0))}%) and flagged for human re-review` : `AI review saved (${Math.round(Number(res.review.total_score ?? 0))}%)` });
      void loadOverview();
      void loadQaQueue();
      void loadQaAggregate(qaDays);
      void loadCalls();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Could not run AI review';
      setAiReviewError(message);
      toast({ body: message, type: 'error' });
    } finally {
      setAiReviewBusy(false);
    }
  };

  const runAiReviewBatch = async () => {
    if (aiBatchBusy) return;
    setAiBatchBusy(true);
    setAiReviewError(null);
    try {
      const res = await api.aiReviewPendingQa({ scorecardId: reviewScorecardId || undefined, limit: 5 });
      toast({ body: `AI reviewed ${res.reviewed} call${res.reviewed === 1 ? '' : 's'}${res.flagged ? `, ${res.flagged} flagged for human re-review` : ''}` });
      void loadQaQueue();
      void loadOverview();
      void loadQaAggregate(qaDays);
      void loadCalls();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Could not run AI QA reviews';
      setAiReviewError(message);
      toast({ body: message, type: 'error' });
    } finally {
      setAiBatchBusy(false);
    }
  };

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

  const loadRecording = useCallback(async (callId?: string) => {
    const id = callId ?? selectedCallId;
    if (!id) return;
    setRecordingLoading(true);
    try {
      const blob = await api.phoneRecordingBlob(id);
      if (recordingUrlRef.current) URL.revokeObjectURL(recordingUrlRef.current);
      const url = URL.createObjectURL(blob);
      recordingUrlRef.current = url;
      setRecordingUrl(url);
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Recording unavailable', type: 'error' });
    } finally {
      setRecordingLoading(false);
    }
  }, [selectedCallId, toast]);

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
      // Listen-and-grade: reviewers get the recording loaded immediately when
      // they pick a call from the QA queue (no extra click).
      if (tab === 'qa' && res.call?.recording_available) void loadRecording(id);
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Failed to load call', type: 'error' });
    } finally {
      setDetailLoading(false);
    }
  }, [loadRecording, scorecards, tab, toast]);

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
    const nextCall = qaQueue.find((c) => c.id !== selectedCallId) ?? null;
    setReviewSaving(true);
    try {
      const scores = selectedScorecard.criteria.map((c) => ({
        key: c.key, label: c.label, score: Number(reviewScores[c.key] ?? 0), max: c.max,
      }));
      const res = await api.createQaReview({
        callId: selectedCallId, scorecardId: selectedScorecard.id, scores, notes: reviewNotes.trim() || null,
      });
      setDetail((prev) => prev ? { ...prev, qaReviews: [res.review, ...prev.qaReviews] } : prev);
      toast({ body: `QA review saved — ${res.review.total_score ?? 0}%.${nextCall ? ' Next call loaded.' : ''}` });
      void loadCalls();
      void loadOverview();
      void loadQaQueue();
      void loadQaAggregate(qaDays);
      if (nextCall) void openCall(nextCall.id, false);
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

  const defaultCriteriaDraft = () => [
    { label: 'Professional opening', max: 20, guidance: 'Greets the caller, gives their name or team and asks how they can help.' },
    { label: 'Listening & empathy', max: 20, guidance: 'Acknowledges the issue, confirms details and shows empathy.' },
    { label: 'Issue resolution', max: 25, guidance: 'Takes ownership and resolves the issue or agrees a clear follow-up.' },
    { label: 'Accuracy & compliance', max: 20, guidance: 'Accurate information, no risky promises, follows company policy.' },
    { label: 'Clear next steps / closing', max: 15, guidance: 'Summarises the outcome, confirms next steps and closes politely.' },
  ];

  const openNewScorecard = () => {
    setScorecardEditId(null);
    setScorecardName('');
    setScorecardDescription('');
    setScorecardCriteria(defaultCriteriaDraft());
    setScorecardDialogOpen(true);
  };

  const openEditScorecard = (sc: QaScorecard) => {
    setScorecardEditId(sc.id);
    setScorecardName(sc.name);
    setScorecardDescription(sc.description ?? '');
    setScorecardCriteria((sc.criteria ?? []).map((c: QaScorecardCriterion) => ({
      key: c.key, label: c.label, max: c.max, guidance: c.guidance ?? '',
    })));
    setScorecardDialogOpen(true);
  };

  const saveScorecard = async () => {
    const criteria = scorecardCriteria
      .filter((c) => c.label.trim())
      .map((c) => ({
        ...(c.key ? { key: c.key } : {}),
        label: c.label.trim(),
        max: Math.max(1, Math.min(100, Number(c.max) || 20)),
        ...(c.guidance.trim() ? { guidance: c.guidance.trim() } : {}),
      }));
    if (!scorecardName.trim()) { toast({ body: 'Give the scorecard a name', type: 'error' }); return; }
    if (criteria.length === 0) { toast({ body: 'Add at least one criterion', type: 'error' }); return; }
    setSavingScorecard(true);
    try {
      const payload = { name: scorecardName.trim(), description: scorecardDescription.trim() || null, criteria };
      const res = scorecardEditId
        ? await api.updateQaScorecard(scorecardEditId, payload)
        : await api.createQaScorecard(payload);
      setScorecards((prev) => scorecardEditId
        ? prev.map((sc) => (sc.id === scorecardEditId ? res.scorecard : sc))
        : [...prev, res.scorecard]);
      if (!scorecardEditId && !reviewScorecardId) setReviewScorecardId(res.scorecard.id);
      setScorecardDialogOpen(false);
      setScorecardEditId(null);
      setScorecardName('');
      setScorecardDescription('');
      setScorecardCriteria([]);
      toast({ body: scorecardEditId ? 'QA scorecard updated' : 'QA scorecard created' });
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not save scorecard', type: 'error' });
    } finally {
      setSavingScorecard(false);
    }
  };

  const applyFilters = () => { void loadCalls(filters); };

  const dialPress = (key: string) => {
    setDialNumber((v) => (v.length < 48 ? v + key : v));
  };
  const startDialCall = async () => {
    const to = dialNumber.trim();
    if (!to || dialBusy) return;
    setDialError(null);
    setDialBusy(true);
    try {
      if (dialMode === 'realtimekit') {
        const res = await api.phoneRealtimeKitDial({ to, name: dialLabel.trim() || undefined });
        setRtkJoin(res);
        setDialpadOpen(false);
        setDialNumber('');
        setDialLabel('');
      } else {
        const res = await api.startOutboundCall({ to });
        toast({ body: `Calling ${res.call?.to_number || to} via business phone…` });
        setDialpadOpen(false);
        setDialNumber('');
        void loadCalls();
        void loadOverview();
        void loadActiveCalls();
      }
    } catch (err: unknown) {
      setDialError(err instanceof Error ? err.message : 'Could not start the call');
    } finally {
      setDialBusy(false);
    }
  };

  const renderCallRow = (call: PhoneCall, testIdPrefix = 'phone-call') => (
    <button
      key={call.id}
      type="button"
      className={`ccx-phone-call-row${selectedCallId === call.id ? ' is-active' : ''}`}
      onClick={() => void openCall(call.id, false)}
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
            {user?.role !== 'qa_reviewer' && (
              <Button label="Dialpad" variant="primary" size="sm" onClick={() => { setDialpadOpen(true); setDialError(null); }} data-testid="phone-dialpad-open" />
            )}
            <Button label={overviewLoading ? 'Refreshing…' : 'Refresh'} variant="ghost" size="sm" isDisabled={overviewLoading} onClick={() => { void loadOverview(); void loadCalls(); void loadActiveCalls(); }} data-testid="phone-refresh" />
            {canManage && <Button label="Add number" variant="primary" onClick={() => setNumberDialogOpen(true)} data-testid="phone-add-number" />}
          </>
        }
      />

      <div className="ccx-phone-tabs" role="tablist" aria-label="Phone views">
        {([
          { value: 'dashboard', label: 'Dashboard' },
          { value: 'calls', label: 'Call Log' },
          { value: 'qa', label: canReview ? 'QA Reviews' : 'My QA' },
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
                {canManage && (
                  <span style={{ marginTop: 10 }}>
                    <Button label="Add business number" variant="primary" size="sm" onClick={() => setNumberDialogOpen(true)} data-testid="phone-empty-add" />
                  </span>
                )}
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

          <section className="ccx-phone-card ccx-phone-active" data-testid="phone-ongoing-calls">
            <div className="ccx-phone-card__head">
              <div>
                <h2>Ongoing calls <span className="ccx-phone-live-count" data-testid="phone-ongoing-count">{activeCalls.length}</span></h2>
                <p className="ccx-phone-card__desc">Live inbound and outbound calls with automatic caller/called business context and history.</p>
              </div>
              <span className="ccx-phone-live-refresh">{activeLoading ? 'Refreshing…' : 'Auto-refreshes every 10s'}</span>
            </div>
            {activeCalls.length === 0 ? (
              <div className="ccx-phone-empty" data-testid="phone-ongoing-empty">
                No ongoing calls right now. As soon as a call rings or connects, the caller’s CRM record, history, tasks, memories and app records appear here automatically.
              </div>
            ) : (
              <div className="ccx-phone-active__list">
                {activeCalls.map((call) => (
                  <article key={call.id} className="ccx-phone-active__call" data-testid={`phone-active-call-${call.id}`}>
                    <header className="ccx-phone-active__header">
                      <span className={`ccx-phone-active__dir ccx-phone-active__dir--${call.direction}`}>
                        {call.direction === 'inbound' ? '↙ Inbound' : '↗ Outbound'}
                      </span>
                      <div className="ccx-phone-active__who">
                        <strong>{callerLabel(call)}</strong>
                        <span>
                          {call.direction === 'inbound' ? `From ${call.from_number || '—'}` : `To ${call.to_number || '—'}`}
                          {call.queue_name ? ` · ${call.queue_name}` : ''}
                          {call.agent_name ? ` · ${call.agent_name}` : ''}
                        </span>
                      </div>
                      <span className="ccx-phone-active__live" data-testid={`phone-active-live-${call.id}`}>
                        <i aria-hidden="true" />Live · {formatDuration(elapsedFor(call))}
                      </span>
                      <Button
                        label="Book follow-up"
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          setBookContactId(call.context?.contact?.id ?? null);
                          setBookTitle(`Follow-up with ${call.context?.contact?.name || callerLabel(call)}`);
                          setBookMeetingOpen(true);
                        }}
                        data-testid={`phone-active-book-${call.id}`}
                      />
                    </header>
                    <BusinessContextPanel call={call} />
                  </article>
                ))}
              </div>
            )}
          </section>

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

                  {(canManage || detail.call.agent_id === user?.id) && (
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
                  )}

                  <div className="ccx-phone-detail-section" data-testid="phone-recording-section">
                    <h3>Recording</h3>
                    {detail.call.recording_available ? (
                      <div className="ccx-phone-recording">
                        {renderRecordingAudio('phone-recording-audio')}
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
                    <div className="ccx-phone-detail-section__head">
                      <h3>QA review</h3>
                      <span className="ccx-phone-inline-actions">
                        {canReview && (
                          <Button
                            label={aiReviewBusy ? 'AI reviewing…' : 'AI review'}
                            variant="ghost"
                            size="sm"
                            isDisabled={aiReviewBusy || !detail.call.has_transcript}
                            onClick={() => void runAiReview(detail.call.id)}
                            data-testid="phone-qa-ai-review"
                          />
                        )}
                        {canReview && detail.call.recording_available && (
                          <Button
                            label="Review in QA Reviews"
                            variant="ghost"
                            size="sm"
                            onClick={() => { setTab('qa'); void loadQaQueue(); }}
                            data-testid="phone-open-qa-tab"
                          />
                        )}
                      </span>
                    </div>
                    {aiReviewError && <p className="ccx-phone-detail-note" role="alert">{aiReviewError}</p>}
                    {detail.qaReviews?.length ? (
                      <div className="ccx-phone-qa-reviews" data-testid="phone-qa-reviews">
                        {detail.qaReviews.slice(0, 1).map((r) => (
                          <div key={r.id} className="ccx-phone-qa-summary" data-testid={`phone-qa-review-${r.id}`}>
                            <div className="ccx-phone-qa-summary__score">{r.total_score != null ? `${Math.round(Number(r.total_score) * 100) / 100}%` : '—'}</div>
                            <div>
                              <strong>
                                {r.total_score != null ? 'Latest QA score' : 'Pending'}
                                {r.review_source === 'ai' && <span className="ccx-phone-badge ccx-phone-badge--ai" data-testid="phone-qa-ai-badge">AI</span>}
                                {r.requires_human_review && <span className="ccx-phone-badge ccx-phone-badge--rec" data-testid="phone-qa-needs-human">Needs human review</span>}
                              </strong>
                              <p className="ccx-phone-detail-note">{r.review_reason || r.notes || 'No coaching note added.'}</p>
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="ccx-phone-detail-note" data-testid="phone-qa-empty">
                        {canReview
                          ? 'Not reviewed yet. Open QA Reviews to score this call against a scorecard.'
                          : 'Not reviewed yet. Your score and coach’s note will appear here after review.'}
                      </p>
                    )}
                  </div>
                </>
              )}
            </section>
          </div>
        </div>
      )}

      {tab === 'qa' && (
        <div className="ccx-phone-qa" data-testid="phone-qa-tab" data-can-review={canReview ? 'true' : 'false'}>
          {!canReview ? (
            <section className="ccx-phone-card" data-testid="phone-my-qa-scores">
              <div className="ccx-phone-card__head">
                <div>
                  <h2>My QA scores <span className="ccx-contact-preview__count">{reviews.length}</span></h2>
                  <p className="ccx-phone-card__desc">
                    Your reviewed calls — score and coaching note only. Full scorecards, queue access and reviewer details are reserved for QA Reviewers and admins.
                  </p>
                </div>
                <Button label="Refresh" variant="ghost" size="sm" onClick={() => void loadQaQueue()} data-testid="phone-qa-refresh" />
              </div>
              {qaLoading ? (
                <div className="ccx-channels__state">Loading your QA scores…</div>
              ) : reviews.length === 0 ? (
                <div className="ccx-phone-empty" data-testid="phone-reviews-empty">No QA reviews for your calls yet. Once a reviewer scores a call, the score and note appear here.</div>
              ) : (
                <div className="ccx-phone-qa-reviews">
                  {reviews.slice(0, 50).map((r) => (
                    <div key={r.id} className="ccx-phone-qa-review" data-testid={`phone-review-${r.id}`}>
                      <div className="ccx-phone-qa-review__head">
                        <span className="ccx-phone-qa-review__call">
                          {r.contact_name || r.from_number || r.to_number || 'Call'}
                          <span className="ccx-phone-detail-note"> · {formatWhen(r.created_at)}</span>
                        </span>
                        <strong>{r.total_score != null ? `${Math.round(Number(r.total_score))}%` : '—'}</strong>
                      </div>
                      {r.notes ? <p className="ccx-phone-qa-review__note">{r.notes}</p> : <p className="ccx-phone-detail-note">No coaching note.</p>}
                    </div>
                  ))}
                </div>
              )}
            </section>
          ) : (
            <>
              <section className="ccx-phone-card ccx-phone-qa-aggregate" data-testid="phone-qa-aggregate">
                <div className="ccx-phone-card__head">
                  <div>
                    <h2>QA performance</h2>
                    <p className="ccx-phone-card__desc">Review volume, average score and coaching focus for the selected period.</p>
                  </div>
                  <div className="ccx-phone-qa-period" role="group" aria-label="QA period">
                    {[7, 30, 90].map((days) => (
                      <button
                        key={days}
                        type="button"
                        className={`ccx-phone-qa-period__btn${qaDays === days ? ' is-active' : ''}`}
                        aria-pressed={qaDays === days}
                        onClick={() => setQaDays(days)}
                        data-testid={`phone-qa-period-${days}`}
                      >Last {days} days</button>
                    ))}
                  </div>
                </div>
                {qaAggregateLoading && !qaAggregate ? (
                  <div className="ccx-channels__state">Loading QA performance…</div>
                ) : !qaAggregate ? (
                  <div className="ccx-phone-empty">No QA performance data for this period yet.</div>
                ) : (
                  <>
                    <div className="ccx-phone-stats" data-testid="phone-qa-aggregate-cards">
                      <div className="ccx-phone-stat"><span>Reviews</span><strong data-testid="phone-qa-agg-total">{qaAggregate.totalReviews}</strong></div>
                      <div className="ccx-phone-stat"><span>Avg score</span><strong data-testid="phone-qa-agg-avg">{qaAggregate.avgScore != null ? `${Math.round(Number(qaAggregate.avgScore))}%` : '—'}</strong></div>
                      <div className="ccx-phone-stat"><span>Awaiting review</span><strong data-testid="phone-qa-agg-pending">{qaAggregate.pendingCalls}</strong></div>
                      <div className="ccx-phone-stat"><span>Agents reviewed</span><strong>{qaAggregate.agents.length}</strong></div>
                    </div>
                    <div className="ccx-phone-qa-aggregate__grid">
                      <div>
                        <h3>By agent</h3>
                        {qaAggregate.agents.length === 0 ? (
                          <p className="ccx-phone-detail-note">No reviewed calls from agents in this period.</p>
                        ) : (
                          <div className="ccx-phone-qa-agg-list" data-testid="phone-qa-agg-agents">
                            {qaAggregate.agents.map((agent) => (
                              <div
                                key={agent.agent_id ?? agent.agent_name}
                                className="ccx-phone-qa-agg-row"
                                data-testid={`phone-qa-agg-agent-${agent.agent_id ?? 'unassigned'}`}
                              >
                                <span>{agent.agent_name}</span>
                                <span className="ccx-phone-qa-agg-row__count">{agent.reviews} review{agent.reviews === 1 ? '' : 's'}</span>
                                <strong>{agent.avg_score != null ? `${Math.round(Number(agent.avg_score))}%` : '—'}</strong>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                      <div>
                        <h3>By criterion</h3>
                        {qaAggregate.criteria.length === 0 ? (
                          <p className="ccx-phone-detail-note">No criterion scores in this period.</p>
                        ) : (
                          <div className="ccx-phone-qa-agg-list" data-testid="phone-qa-agg-criteria">
                            {qaAggregate.criteria.map((c) => {
                              const pct = c.avg_score != null && c.avg_max ? Math.max(0, Math.min(100, Math.round((Number(c.avg_score) / Number(c.avg_max)) * 100))) : 0;
                              return (
                                <div key={c.key} className="ccx-phone-qa-agg-criterion" data-testid={`phone-qa-agg-criterion-${c.key}`}>
                                  <div className="ccx-phone-qa-agg-row">
                                    <span>{c.label}</span>
                                    <strong>{c.avg_score != null ? `${Math.round(Number(c.avg_score))}/${Math.round(Number(c.avg_max ?? 0))}` : '—'}</strong>
                                  </div>
                                  <span className="ccx-phone-qa-agg-bar"><span style={{ width: `${pct}%` }} /></span>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    </div>
                  </>
                )}
              </section>

              <div className="ccx-phone-qa-layout">
                <div className="ccx-phone-qa__col">
                  <section className="ccx-phone-card">
                    <div className="ccx-phone-card__head">
                      <div>
                        <h2>QA review queue <span className="ccx-contact-preview__count">{qaQueue.length}</span></h2>
                        <p className="ccx-phone-card__desc">Recorded calls waiting for a quality review, including AI-flagged calls that need a human decision. Select a call to score it on the right.</p>
                      </div>
                      <span className="ccx-phone-inline-actions">
                        <Button
                          label={aiBatchBusy ? 'AI reviewing…' : 'AI review pending'}
                          variant="ghost"
                          size="sm"
                          isDisabled={aiBatchBusy || qaQueue.length === 0}
                          onClick={() => void runAiReviewBatch()}
                          data-testid="phone-qa-ai-batch"
                        />
                        <Button label="Refresh" variant="ghost" size="sm" onClick={() => void loadQaQueue()} data-testid="phone-qa-refresh" />
                      </span>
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

                  <section className="ccx-phone-card">
                    <div className="ccx-phone-card__head">
                      <h2>Scorecards</h2>
                      <Button label="New scorecard" variant="ghost" size="sm" onClick={openNewScorecard} data-testid="phone-scorecard-add" />
                    </div>
                    <p className="ccx-phone-card__desc">The AI reviews calls only against the selected scorecard's criteria and guidance. Edit a scorecard to set the labels, point caps and what the reviewer should check.</p>
                    {scorecards.length === 0 ? (
                      <div className="ccx-phone-empty">No scorecards yet.</div>
                    ) : (
                      <div className="ccx-phone-scorecards">
                        {scorecards.map((sc) => (
                          <div key={sc.id} className="ccx-phone-scorecard" data-testid={`phone-scorecard-${sc.id}`}>
                            <div className="ccx-phone-scorecard__head">
                              <strong>{sc.name}</strong>
                              <Button label="Edit" variant="ghost" size="sm" onClick={() => openEditScorecard(sc)} data-testid={`phone-scorecard-edit-${sc.id}`} />
                            </div>
                            {sc.description && <p className="ccx-phone-detail-note">{sc.description}</p>}
                            <div className="ccx-phone-scorecard__criteria">
                              {(sc.criteria ?? []).map((c) => (
                                <span key={c.key} title={c.guidance ?? undefined}>{c.label} <em>{c.max}</em></span>
                              ))}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </section>
                </div>

                <div className="ccx-phone-qa__col">
                  <section className="ccx-phone-card ccx-phone-qa-review-panel" data-testid="phone-qa-review-panel">
                    <div className="ccx-phone-card__head">
                      <div>
                        <h2>QA review{detail ? ` — ${callerLabel(detail.call)}` : ''}</h2>
                        {detail && (
                          <p className="ccx-phone-card__desc">
                            {detail.call.direction === 'inbound' ? `Inbound from ${detail.call.from_number || '—'}` : `Outbound to ${detail.call.to_number || '—'}`}
                            {' · '}{formatWhen(detail.call.started_at)} · {formatDuration(detail.call.duration_seconds)}
                            {detail.call.agent_name ? ` · Agent ${detail.call.agent_name}` : ''}
                          </p>
                        )}
                      </div>
                      {detail && (
                        <span className={`ccx-phone-status ${statusTone(detail.call.status)}`}>{String(detail.call.status).replace(/_/g, ' ')}</span>
                      )}
                    </div>
                    {detailLoading ? (
                      <div className="ccx-channels__state">Loading call…</div>
                    ) : !detail ? (
                      <div className="ccx-phone-empty" data-testid="phone-qa-review-empty">
                        Select a call from the QA queue to listen to the recording, review the transcript/summary and submit a scored QA review.
                      </div>
                    ) : (
                      <>
                        {detail.call.contact_id && (
                          <a className="ccx-tasks-page__link" href={`#/contacts?contact=${encodeURIComponent(detail.call.contact_id)}`}>Open CRM contact →</a>
                        )}
                        {detail.summary && (
                          <div className="ccx-phone-summary ccx-phone-qa-summary-box" data-testid="phone-qa-call-summary">
                            <div className="ccx-phone-summary__meta">
                              {detail.summary.outcome && <span className="ccx-phone-badge">{detail.summary.outcome.replace(/_/g, ' ')}</span>}
                              {detail.summary.sentiment && <span className={`ccx-phone-badge ccx-phone-badge--sentiment-${detail.summary.sentiment}`}>{detail.summary.sentiment}</span>}
                            </div>
                            <p className="ccx-phone-summary__text">{detail.summary.summary}</p>
                          </div>
                        )}
                        {detail.call.recording_available && (
                          <div className="ccx-phone-recording">
                            {renderRecordingAudio('phone-qa-recording-audio')}
                            <span className="ccx-phone-detail-note">Playback access is logged for privacy.</span>
                          </div>
                        )}
                        <div className="ccx-phone-inline-actions">
                          <Button
                            label={aiReviewBusy ? 'AI reviewing…' : 'AI review this call'}
                            variant="ghost"
                            size="sm"
                            isDisabled={aiReviewBusy || !detail.transcript?.transcript}
                            onClick={() => void runAiReview(detail.call.id)}
                            data-testid="phone-qa-ai-review"
                          />
                          {(detail.qaReviews?.[0]?.review_source === 'ai' || detail.qaReviews?.[0]?.requires_human_review) && (
                            <span className="ccx-phone-detail-note">
                              {detail.qaReviews[0].review_source === 'ai' ? `AI confidence ${Math.round(Number(detail.qaReviews[0].ai_confidence ?? 0) * 100)}%` : ''}
                              {detail.qaReviews[0].requires_human_review ? ' · needs human re-review' : ' · routine review complete'}
                            </span>
                          )}
                        </div>
                        {aiReviewError && <p className="ccx-phone-detail-note" role="alert">{aiReviewError}</p>}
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
                              <div key={r.id} className="ccx-phone-qa-review" data-testid={`phone-qa-detail-review-${r.id}`}>
                                <div>
                                  <strong>{r.total_score != null ? `${Math.round(Number(r.total_score) * 100) / 100}%` : 'Draft'}</strong>
                                  {r.scorecard_name ? <span> · {r.scorecard_name}</span> : null}
                                  {r.reviewer_name ? <span className="ccx-phone-detail-note"> · {r.reviewer_name}</span> : null}
                                  {r.review_source === 'ai' && <span className="ccx-phone-badge ccx-phone-badge--ai">AI</span>}
                                  {r.requires_human_review && <span className="ccx-phone-badge ccx-phone-badge--rec">Needs human review</span>}
                                </div>
                                {(r.review_reason || r.notes) && <p className="ccx-phone-detail-note">{r.review_reason || r.notes}</p>}
                                {(r.criteria_reasons?.length ?? 0) > 0 && (
                                  <details className="ccx-phone-qa-reasons" data-testid={`phone-qa-reasons-${r.id}`}>
                                    <summary>Reason for each criterion</summary>
                                    <ul>
                                      {(r.criteria_reasons ?? []).map((cr) => (
                                        <li key={cr.key}><strong>{cr.label} ({cr.score}/{cr.max}):</strong> {cr.reason}</li>
                                      ))}
                                    </ul>
                                  </details>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </>
                    )}
                  </section>
                </div>
              </div>

              <section className="ccx-phone-card">
                <h2>Recent QA reviews</h2>
                {reviews.length === 0 ? (
                  <div className="ccx-phone-empty" data-testid="phone-reviews-empty">No QA reviews submitted yet.</div>
                ) : (
                  <div className="ccx-phone-qa-reviews ccx-phone-qa-reviews--grid">
                    {reviews.slice(0, 20).map((r) => (
                      <div key={r.id} className="ccx-phone-qa-review" data-testid={`phone-review-${r.id}`}>
                        <div className="ccx-phone-qa-review__head">
                          <button type="button" className="ccx-phone-linkbtn" onClick={() => void openCall(r.call_id, false)}>{r.contact_name || r.from_number || 'Call'}</button>
                          <span>
                            {r.review_source === 'ai' && <span className="ccx-phone-badge ccx-phone-badge--ai">AI</span>}
                            {r.requires_human_review && <span className="ccx-phone-badge ccx-phone-badge--rec">Needs human</span>}
                            <strong>{r.total_score != null ? `${Math.round(Number(r.total_score) * 100) / 100}%` : '—'}</strong>
                          </span>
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
            </>
          )}
        </div>
      )}

      {dialpadOpen && (
        <div className="ccx-phone-modal ccx-dialpad-modal" role="dialog" aria-modal="true" aria-label="Call dialpad" data-testid="phone-dialpad">
          <div className="ccx-phone-modal__panel ccx-dialpad">
            <div className="ccx-phone-modal__head">
              <div>
                <h2>Call dialpad</h2>
                <p className="ccx-phone-detail-note">Place an outbound call from your business phone or start a Cloudflare RealtimeKit meeting.</p>
              </div>
              <button type="button" className="ccx-phone-modal__close" onClick={() => setDialpadOpen(false)} aria-label="Close">×</button>
            </div>
            <div className="ccx-dialpad__modes" role="tablist" aria-label="Call type">
              <button
                type="button"
                role="tab"
                aria-selected={dialMode === 'phone'}
                className={`ccx-dialpad__mode${dialMode === 'phone' ? ' is-active' : ''}`}
                onClick={() => { setDialMode('phone'); setDialError(null); }}
                data-testid="phone-dialpad-mode-phone"
              >
                Business phone
                <small>{canManage ? 'Twilio PSTN outbound' : 'Admin role required'}</small>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={dialMode === 'realtimekit'}
                className={`ccx-dialpad__mode${dialMode === 'realtimekit' ? ' is-active' : ''}`}
                onClick={() => { setDialMode('realtimekit'); setDialError(null); }}
                data-testid="phone-dialpad-mode-realtimekit"
              >
                Cloudflare RealtimeKit
                <small>Video, voice &amp; screen share</small>
              </button>
            </div>
            <input
              className="ccx-dialpad__display"
              value={dialNumber}
              onChange={(e) => setDialNumber(e.target.value)}
              placeholder={dialMode === 'phone' ? 'Phone number e.g. +234 800 000 0000' : 'Name or number to call'}
              aria-label="Number or name to call"
              data-testid="phone-dialpad-number"
            />
            {dialMode === 'realtimekit' && (
              <input
                className="ccx-dialpad__name"
                value={dialLabel}
                onChange={(e) => setDialLabel(e.target.value)}
                placeholder="Contact name (optional)"
                aria-label="Contact name"
                data-testid="phone-dialpad-name"
              />
            )}
            {dialMode === 'phone' && !canManage && (
              <div className="ccx-dialpad__note">Business phone outbound calls require a Workspace Admin or a role with the <code>phone.manage</code> permission.</div>
            )}
            {dialMode === 'realtimekit' && (
              <div className="ccx-dialpad__note">
                Opens a Cloudflare RealtimeKit meeting for this outbound call — answer with camera, microphone and screen sharing.
              </div>
            )}
            {activeCalls.length > 0 && (
              <div className="ccx-dialpad__recents">
                <span>Quick dial from live calls</span>
                <div>
                  {activeCalls.filter((c) => c.contact_name).slice(0, 3).map((c) => {
                    const num = c.direction === 'inbound' ? (c.from_number || '') : (c.to_number || '');
                    return (
                      <button
                        key={c.id}
                        type="button"
                        className="ccx-dialpad__quick"
                        onClick={() => { setDialNumber(num); setDialLabel(c.contact_name || ''); }}
                        data-testid={`phone-dialpad-quick-${c.id}`}
                      >
                        {c.contact_name} <span>{num}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
            <div className="ccx-dialpad__keys" data-testid="phone-dialpad-keys">
              {[
                ['1', ''], ['2', 'ABC'], ['3', 'DEF'],
                ['4', 'GHI'], ['5', 'JKL'], ['6', 'MNO'],
                ['7', 'PQRS'], ['8', 'TUV'], ['9', 'WXYZ'],
                ['*', ''], ['0', '+'], ['#', ''],
              ].map(([key, letters]) => (
                <button
                  key={key}
                  type="button"
                  className="ccx-dialpad__key"
                  onClick={() => dialPress(key)}
                  data-testid={`phone-dialpad-key-${key === '*' ? 'star' : key === '#' ? 'hash' : key}`}
                >
                  <strong>{key}</strong>
                  {letters && <small>{letters}</small>}
                </button>
              ))}
              <button type="button" className="ccx-dialpad__key ccx-dialpad__key--action" onClick={() => setDialNumber((v) => v.slice(0, -1))} data-testid="phone-dialpad-backspace" aria-label="Backspace">⌫</button>
            </div>
            {dialError && <div className="ccx-dialpad__error" role="alert" data-testid="phone-dialpad-error">{dialError}</div>}
            <div className="ccx-dialpad__actions">
              <Button label="Clear" variant="ghost" onClick={() => setDialNumber('')} data-testid="phone-dialpad-clear" />
              <Button
                label={dialBusy ? 'Calling…' : dialMode === 'realtimekit' ? 'Start RealtimeKit call' : 'Call via business phone'}
                variant="primary"
                isDisabled={dialBusy || !dialNumber.trim() || (dialMode === 'phone' && !canManage)}
                onClick={() => void startDialCall()}
                data-testid="phone-dialpad-call"
              />
            </div>
          </div>
        </div>
      )}

      <BookMeetingDialog
        open={bookMeetingOpen}
        onClose={() => setBookMeetingOpen(false)}
        contactId={bookContactId}
        defaultTitle={bookTitle}
      />

      {rtkJoin && (
        <div className="ccx-rtk-modal" data-testid="phone-rtk-join-dialog">
          <div className="ccx-rtk-modal__panel">
            <div className="ccx-rtk-modal__head">
              <div>
                <strong>Cloudflare RealtimeKit call</strong>
                <span>Outbound call to {rtkJoin.to} · camera, mic and screen sharing are in the meeting controls</span>
              </div>
              <button type="button" className="ccx-rtk-modal__leave" onClick={() => setRtkJoin(null)} data-testid="phone-rtk-leave">Leave call</button>
            </div>
            <iframe
              title="RealtimeKit outbound call"
              className="ccx-rtk-modal__frame"
              allow="camera; microphone; display-capture; fullscreen"
              allowFullScreen
              sandbox="allow-scripts allow-forms allow-popups"
              srcDoc={buildRealtimeKitJoinHtml(rtkJoin.authToken)}
            />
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
        <div className="ccx-phone-modal" role="dialog" aria-modal="true" aria-label={scorecardEditId ? 'Edit QA scorecard' : 'New QA scorecard'} data-testid="phone-scorecard-dialog">
          <div className="ccx-phone-modal__panel ccx-phone-scorecard-dialog">
            <div className="ccx-phone-modal__head">
              <h2>{scorecardEditId ? 'Edit QA scorecard' : 'New QA scorecard'}</h2>
              <button type="button" className="ccx-phone-modal__close" onClick={() => setScorecardDialogOpen(false)} aria-label="Close">×</button>
            </div>
            <TextInput autoComplete="off" label="Scorecard name *" value={scorecardName} onChange={setScorecardName} placeholder="e.g. Support Call Quality" data-testid="phone-scorecard-name" />
            <TextInput autoComplete="off" label="Description" value={scorecardDescription} onChange={setScorecardDescription} placeholder="What this scorecard measures" data-testid="phone-scorecard-desc" />
            <div className="ccx-phone-scorecard-criteria-editor" data-testid="phone-scorecard-criteria-editor">
              <div className="ccx-phone-scorecard-criteria-editor__head">
                <strong>Criteria the AI and reviewers score</strong>
                <Button label="Add criterion" variant="ghost" size="sm" onClick={() => setScorecardCriteria((prev) => [...prev, { label: '', max: 10, guidance: '' }])} data-testid="phone-scorecard-criterion-add" />
              </div>
              <p className="ccx-phone-detail-note">Each criterion has points and optional guidance describing what good looks like. Only these criteria are used when judging a call with this scorecard.</p>
              {scorecardCriteria.map((c, idx) => (
                <div className="ccx-phone-scorecard-criterion-row" key={`${c.key ?? 'new'}-${idx}`} data-testid={`phone-scorecard-criterion-${idx}`}>
                  <input
                    className="ccx-phone-scorecard-criterion-row__label"
                    value={c.label}
                    placeholder="Criterion name (e.g. Greeting)"
                    aria-label={`Criterion ${idx + 1} name`}
                    onChange={(e) => setScorecardCriteria((prev) => prev.map((x, i) => i === idx ? { ...x, label: e.target.value } : x))}
                    data-testid={`phone-scorecard-criterion-${idx}-label`}
                  />
                  <input
                    className="ccx-phone-scorecard-criterion-row__max"
                    type="number"
                    min={1}
                    max={100}
                    value={c.max}
                    aria-label={`Criterion ${idx + 1} points`}
                    onChange={(e) => setScorecardCriteria((prev) => prev.map((x, i) => i === idx ? { ...x, max: Number(e.target.value) || 1 } : x))}
                    data-testid={`phone-scorecard-criterion-${idx}-max`}
                  />
                  <button type="button" className="ccx-phone-scorecard-criterion-row__remove" aria-label={`Remove criterion ${idx + 1}`} disabled={scorecardCriteria.length <= 1} onClick={() => setScorecardCriteria((prev) => prev.filter((_, i) => i !== idx))} data-testid={`phone-scorecard-criterion-${idx}-remove`}>×</button>
                  <textarea
                    className="ccx-phone-scorecard-criterion-row__guidance"
                    rows={2}
                    value={c.guidance}
                    placeholder="What should the AI check for this criterion?"
                    aria-label={`Criterion ${idx + 1} guidance`}
                    onChange={(e) => setScorecardCriteria((prev) => prev.map((x, i) => i === idx ? { ...x, guidance: e.target.value } : x))}
                    data-testid={`phone-scorecard-criterion-${idx}-guidance`}
                  />
                </div>
              ))}
            </div>
            <div className="ccx-phone-modal__actions">
              <Button label="Cancel" variant="ghost" onClick={() => setScorecardDialogOpen(false)} />
              <Button label={savingScorecard ? 'Saving…' : scorecardEditId ? 'Save scorecard' : 'Create scorecard'} variant="primary" isDisabled={savingScorecard || !scorecardName.trim()} onClick={() => void saveScorecard()} data-testid="phone-scorecard-save" />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
