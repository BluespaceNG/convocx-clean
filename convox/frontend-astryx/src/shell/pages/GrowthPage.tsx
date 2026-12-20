/**
 * Growth — approval-first AI outbound agent (Phase 1).
 *
 * Home dashboard, leads review/approval with editable 3-email sequences,
 * website qualification reasons, and mailbox sending + reply hand-off to the
 * unified Inbox. Reuses Contacts/CRM for lead records and existing email
 * channels for delivery — no duplicate CRM or inbox.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Button,
  Dialog,
  DialogHeader,
  Layout,
  LayoutContent,
  TextArea,
  TextInput,
  useToast,
} from '@astryxdesign/core';
import { api } from '../../inbox/api';
import { useAuth } from '../../inbox/auth';
import { parseOutreachInput, OUTREACH_CSV_TEMPLATE } from '../../inbox/csv';
import { launchSoftphone } from '../../inbox/softphone';
import type {
  BookingLink,
  CalendarBlock,
  GrowthPlaybook,
  MeetingDetail,
  OutreachActivity,
  OutreachCalendarItem,
  OutreachCampaign,
  OutreachDraft,
  OutreachInboxContact,
  OutreachInsights,
  OutreachLead,
  OutreachMeeting,
  OutreachOverview,
  OutreachSuppression,
  TeamMember,
  GrowthProviderStatus,
  EnrichmentCandidate,
  RegistrySearchResult,
  OutreachCampaignMailbox,
  OutreachDiscoveryCandidate,
  OutreachDiscoveryProvider,
  OutreachImportRow,
  OutreachBatchCleanJob,
  OutreachManagedDiscoveryQuota,
} from '../../inbox/types';
import { PageHeader } from '../ui';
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

function cleanResearchText(value: unknown): string {
  let text = String(value ?? '');
  text = text.replace(/[^{}]{0,200}\{[^{}]{0,4000}\}/g, ' ');
  text = text.replace(/\b(?:display|position|margin|padding|font(?:-[a-z]+)?|line-height|letter-spacing|background(?:-[a-z]+)?|color|border(?:-[a-z]+)?|transform|transition|box-shadow|opacity|overflow|width|height|flex|grid|gap|align-items|justify-content|place-[a-z]+)\s*:[^;{}]{1,300};?/gi, ' ');
  text = text.replace(/\s+/g, ' ').trim();
  if (!text || /[{}]|(?:webkit-|var\(--|font-variation-settings)/i.test(text)) return '';
  return text;
}

const COMMON_TLDS = new Set([
  'com', 'org', 'net', 'edu', 'gov', 'mil', 'int', 'info', 'biz', 'io', 'co', 'ai', 'app', 'dev', 'me', 'tv',
  'xyz', 'online', 'site', 'store', 'shop', 'tech', 'cloud', 'agency', 'studio', 'clinic', 'dental', 'health',
  'care', 'solutions', 'services', 'digital', 'media', 'marketing', 'consulting', 'group', 'global', 'company',
  'business', 'network', 'systems', 'software', 'live', 'life', 'world', 'today', 'news', 'blog', 'foundation',
  'partners', 'ventures', 'works', 'team', 'support', 'example', 'test',
]);

const FREE_EMAIL_DOMAIN_RE = /^(?:gmail|googlemail|yahoo|ymail|hotmail|outlook|live|aol|icloud|proton|protonmail)\./;

function isFreeInboxEmail(email: string): boolean {
  return FREE_EMAIL_DOMAIN_RE.test(String(email ?? '').trim().toLowerCase().split('@')[1] ?? '');
}

function cleanLegacyResearchEmails(emails: unknown, lead: { domain?: string | null; website_url?: string | null }): string[] {
  if (!Array.isArray(emails)) return [];
  let host = String(lead.domain ?? '').trim().toLowerCase().replace(/^www\./, '');
  if (!host && lead.website_url) {
    try { host = new URL(lead.website_url).hostname.replace(/^www\./, '').toLowerCase(); } catch { /* ignore */ }
  }
  const valid = emails.map((e) => String(e ?? '').trim().toLowerCase()).filter((email) => {
    if (!/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/.test(email)) return false;
    const [local, domain] = email.split('@');
    if (!local || !domain) return false;
    if (/^(you|your|yourname|name|email|username|user|example|test|sample)$/.test(local) || /^email(?:hello|info|support|sales|contact)$/.test(local)) return false;
    if (/(?:^|\.)(?:example\.(?:com|org|net)|yourdomain\.[a-z.]+|yourcompany\.[a-z.]+|yourbusiness\.[a-z.]+|domain\.(?:com|tld)|test\.(?:com|org|net))$/.test(domain)) return false;
    if (/(?:^|\.)example\.(?:com|org|net)$/.test(domain)) return false;
    const tld = domain.split('.').pop() ?? '';
    if (!(tld.length === 2 || COMMON_TLDS.has(tld))) return false;
    if (/(?:^|\.)(?:mailinator|guerrillamail|10minutemail|yopmail|temp-mail)\./.test(domain)) return false;
    return true;
  });
  const isSite = (email: string) => {
    if (!host) return false;
    const d = email.split('@')[1] ?? '';
    return d === host || d.endsWith(`.${host}`) || host.endsWith(`.${d}`);
  };
  const sameSite = valid.filter(isSite);
  const freeInboxes = valid.filter(isFreeInboxEmail);
  // Many genuine small businesses publish a Gmail/Yahoo address. Keep free
  // inboxes; order company-domain emails first, then free inboxes.
  const preferred = [...sameSite, ...freeInboxes.filter((email) => !sameSite.includes(email))];
  if (preferred.length > 0) return preferred;
  return valid.filter((email) => !isFreeInboxEmail(email));
}

function normalizePlaybookUi(p: GrowthPlaybook): GrowthPlaybook {
  return {
    ...p,
    qualifyThreshold: Number.isFinite(Number(p.qualifyThreshold)) ? Math.max(0, Math.min(100, Math.round(Number(p.qualifyThreshold)))) : 35,
    firstEmailSubject: p.firstEmailSubject ?? '',
    firstEmailBody: p.firstEmailBody ?? '',
  };
}

function isLegacyGenericDraft(draft: OutreachDraft): boolean {
  if (draft.step !== 1) return false;
  const body = String(draft.body ?? '');
  return /I came across|thought this could be relevant|had a quick look at what you do/i.test(body)
    && !/I looked at|noticed the/i.test(body);
}

const SparklesIcon = () => stroke(<><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z" /><path d="M19 15l.9 2.4L22 18.3l-2.1.9L19 21l-.9-1.8-2.1-.9 2.1-.9L19 15z" /></>);
const ArrowIcon = () => stroke(<path d="M4.5 12h15m0 0l-5.25-5.25M19.5 12l-5.25 5.25" />, 16);
const SearchIcon = () => stroke(<path d="m21 21-5.197-5.197m0 0A7.5 7.5 0 1 0 5.196 5.196a7.5 7.5 0 0 0 10.607 10.607Z" />, 16);

const STATUS_LABELS: Record<string, string> = {
  new: 'Queued',
  researching: 'Researching',
  qualified: 'Needs review',
  rejected: 'Not a fit',
  approved: 'Approved',
  contacted: 'Contacted',
  replied: 'Replied',
  unsubscribed: 'Unsubscribed',
  bounced: 'Bounced',
};

function statusLabel(status: string): string {
  return STATUS_LABELS[status] ?? status.replace(/_/g, ' ');
}

function statusTone(status: string): string {
  if (status === 'qualified') return 'warn';
  if (status === 'approved') return 'primary';
  if (status === 'contacted') return 'info';
  if (status === 'replied') return 'good';
  if (status === 'rejected' || status === 'unsubscribed' || status === 'bounced') return 'muted';
  return 'neutral';
}

function timeAgo(iso?: string | null): string {
  if (!iso) return '';
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return '';
  const diff = Math.max(0, Date.now() - t);
  const min = Math.floor(diff / 60_000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min}m ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  if (d === 1) return 'yesterday';
  if (d < 7) return `${d}d ago`;
  return new Date(t).toLocaleDateString([], { month: 'short', day: 'numeric' });
}

function pct(value?: number | null): string {
  return `${Math.round((value ?? 0) * 100)}%`;
}

const WEEKDAY_OPTIONS: Array<{ value: number; label: string }> = [
  { value: 1, label: 'Mon' }, { value: 2, label: 'Tue' }, { value: 3, label: 'Wed' },
  { value: 4, label: 'Thu' }, { value: 5, label: 'Fri' }, { value: 6, label: 'Sat' }, { value: 7, label: 'Sun' },
];

const TIMEZONE_SUGGESTIONS = ['UTC', 'Africa/Lagos', 'Africa/Accra', 'Africa/Nairobi', 'Africa/Johannesburg', 'Africa/Cairo', 'Europe/London', 'Europe/Paris', 'America/New_York', 'America/Los_Angeles', 'Asia/Dubai', 'Asia/Singapore'];

/** Human, non-templated out-of-office copy for each block type. The
 *  {{agent_name}} placeholder is replaced server-side with the actual agent
 *  display name when the reply is sent. */
export function oooTemplateFor(kind: string, hasBackup = false): string {
  const lines: Record<string, string> = {
    leave: 'Thanks for your email. I am on leave until {{return_date}} and will reply when I am back.',
    holiday: 'Thanks for your email. Our team is closed until {{return_date}}. I will get back to you once we reopen.',
    training: 'Thanks for your email. I am in training until {{return_date}} and away from my inbox. I will reply when I am back.',
    blocked: 'Thanks for your email. I am away from my inbox until {{return_date}} and will reply then.',
  };
  const backup = hasBackup ? '\n\nFor anything urgent, please contact {{backup_name}}.' : '';
  return `Hi there,\n\n${lines[kind] ?? lines.leave}${backup}\n\nBest,\n{{agent_name}}`;
}

const DEFAULT_BLOCK_TITLES = new Set(['Out of office', 'Annual leave', 'Holiday closure', 'Training', 'Busy']);
function defaultBlockTitle(kind: string): string {
  if (kind === 'holiday') return 'Holiday closure';
  if (kind === 'training') return 'Training';
  if (kind === 'blocked') return 'Busy';
  return 'Annual leave';
}
function isGeneratedOooTemplate(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return true;
  return ['leave', 'holiday', 'training', 'blocked'].some((kind) =>
    trimmed === oooTemplateFor(kind, false) || trimmed === oooTemplateFor(kind, true));
}

function toLocalDateTimeInput(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatLocalDateTime(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function localDateKey(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function calendarGridDays(month: Date): Date[] {
  const first = new Date(month.getFullYear(), month.getMonth(), 1);
  const offset = (first.getDay() + 6) % 7; // Monday = 0
  const start = new Date(month.getFullYear(), month.getMonth(), 1 - offset);
  return Array.from({ length: 42 }, (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i));
}

function StatusPill({ status, hot }: { status: string; hot?: boolean }) {
  return (
    <span className="ccx-growth__pills">
      <span className={`ccx-growth__pill ccx-growth__pill--${statusTone(status)}`} data-testid="growth-status-pill">
        {statusLabel(status)}
      </span>
      {hot && <span className="ccx-growth__pill ccx-growth__pill--hot">Hot</span>}
    </span>
  );
}

export interface GrowthPageProps {
  mode?: 'dark' | 'light';
  onToggleMode?: () => void;
}

type GrowthTab = 'home' | 'leads' | 'campaigns' | 'calendar' | 'playbook' | 'insights';

const LEAD_FILTERS: Array<{ value: string; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'needs_review', label: 'Needs review' },
  { value: 'approved', label: 'Approved' },
  { value: 'contacted', label: 'Contacted' },
  { value: 'replied', label: 'Replied' },
  { value: 'bounced', label: 'Bounced' },
  { value: 'rejected', label: 'Rejected' },
];

export function GrowthPage(_props: GrowthPageProps) {
  const toast = useToast();
  const { user } = useAuth();
  const roleKey = String(user?.role ?? '');
  const userPermissions = (user?.permissions ?? []) as string[];
  const isAdmin = ['workspace_admin', 'super_admin_s1', 'super_admin_s2', 'admin'].includes(roleKey);
  // Reassignment is supervisor-only (admin or explicit growth.reassign).
  const canReassign = isAdmin || userPermissions.includes('growth.reassign');
  const canManageOtherCalendars = canReassign || isAdmin || userPermissions.includes('growth.manage');
  const [tab, setTab] = useState<GrowthTab>('home');
  const [overview, setOverview] = useState<OutreachOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [leads, setLeads] = useState<OutreachLead[]>([]);
  const [inboxContacts, setInboxContacts] = useState<OutreachInboxContact[]>([]);
  const [inboxImportBusy, setInboxImportBusy] = useState<string | null>(null);
  const [leadsLoading, setLeadsLoading] = useState(false);
  const [statusFilter, setStatusFilter] = useState('all');
  const [campaignFilter, setCampaignFilter] = useState('');
  const [search, setSearch] = useState('');
  const [refreshTick, setRefreshTick] = useState(0);

  const [selectedLeadId, setSelectedLeadId] = useState<string | null>(null);
  const [detail, setDetail] = useState<{ lead: OutreachLead; drafts: OutreachDraft[]; activities: OutreachActivity[] } | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [activeStep, setActiveStep] = useState(1);
  const [draftEdits, setDraftEdits] = useState<Record<string, { subject: string; body: string }>>({});
  const [editContact, setEditContact] = useState({ name: '', title: '', email: '', company: '' });
  const [emailVerifying, setEmailVerifying] = useState(false);
  const [mailboxVerifying, setMailboxVerifying] = useState(false);
  const [linkedinMethod, setLinkedinMethod] = useState<'connection' | 'message' | 'inmail' | 'other'>('connection');
  const [linkedinNote, setLinkedinNote] = useState('');
  const [linkedinFollowUp, setLinkedinFollowUp] = useState('');
  const [linkedinBusy, setLinkedinBusy] = useState(false);
  const [providerStatus, setProviderStatus] = useState<GrowthProviderStatus | null>(null);
  const [hunterKey, setHunterKey] = useState('');
  const [hunterEnabled, setHunterEnabled] = useState(false);
  const [listcleanKey, setListcleanKey] = useState('');
  const [listcleanEnabled, setListcleanEnabled] = useState(false);
  const [mailboxProviderChoice, setMailboxProviderChoice] = useState<'hunter' | 'listclean' | ''>('');
  const [providerSaving, setProviderSaving] = useState(false);
  const [enrichBusy, setEnrichBusy] = useState(false);
  const [enrichCandidates, setEnrichCandidates] = useState<EnrichmentCandidate[]>([]);
  const [enrichError, setEnrichError] = useState<string | null>(null);
  const [registrySearching, setRegistrySearching] = useState(false);
  const [registryResult, setRegistryResult] = useState<RegistrySearchResult | null>(null);
  const [registryError, setRegistryError] = useState<string | null>(null);
  const [mailboxId, setMailboxId] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  const [importOpen, setImportOpen] = useState(false);
  const [importName, setImportName] = useState('');
  const [importText, setImportText] = useState('');
  const [importChannel, setImportChannel] = useState('');
  const [importMode, setImportMode] = useState<'paste' | 'discover'>('paste');
  const [discoverQuery, setDiscoverQuery] = useState('');
  const [discoverLocation, setDiscoverLocation] = useState('');
  const [discoverRadius, setDiscoverRadius] = useState('10');
  const [discoverLoading, setDiscoverLoading] = useState(false);
  const [discoverError, setDiscoverError] = useState<string | null>(null);
  const [discovered, setDiscovered] = useState<OutreachDiscoveryCandidate[]>([]);
  const [discoveredSelected, setDiscoveredSelected] = useState<Record<string, boolean>>({});
  const [discoverAttribution, setDiscoverAttribution] = useState('');
  const [discoverProvider, setDiscoverProvider] = useState<'osm' | 'google_places' | 'foursquare' | 'apollo' | 'brave_search' | 'companies_house'>('osm');
  const [discoveryKeys, setDiscoveryKeys] = useState<Record<string, string>>({});
  const [discoverySaving, setDiscoverySaving] = useState<string | null>(null);
  const [discoveryManaged, setDiscoveryManaged] = useState<OutreachManagedDiscoveryQuota | null>(null);
  const [discoverProviders, setDiscoverProviders] = useState<OutreachDiscoveryProvider[]>([
    { key: 'osm', label: 'OpenStreetMap', configured: true, source: 'workspace', note: 'Free public map data (Nominatim + Overpass).' },
    { key: 'google_places', label: 'Google Places', configured: false, source: 'none', note: 'Google Places API (New).' },
    { key: 'foursquare', label: 'Foursquare Places', configured: false, source: 'none', note: 'Local business places API.' },
    { key: 'apollo', label: 'Apollo.io', configured: false, source: 'none', note: 'B2B organization search API.' },
    { key: 'brave_search', label: 'Brave Search', configured: false, source: 'none', note: 'Web search discovery API.' },
    { key: 'companies_house', label: 'Companies House', configured: false, source: 'none', note: 'UK company registry advanced search.' },
  ]);
  const [listcleanCleaning, setListcleanCleaning] = useState(false);
  const [listcleanBatchStarting, setListcleanBatchStarting] = useState(false);
  const [listcleanBatchJob, setListcleanBatchJob] = useState<OutreachBatchCleanJob | null>(null);
  const [importing, setImporting] = useState(false);
  const importFileRef = useRef<HTMLInputElement | null>(null);

  // Phase 2: playbook (agent skills), suppression list, insights.
  const [playbook, setPlaybook] = useState<GrowthPlaybook | null>(null);
  const [playbookLoading, setPlaybookLoading] = useState(false);
  const [playbookError, setPlaybookError] = useState<string | null>(null);
  const [savingPlaybook, setSavingPlaybook] = useState(false);
  const [suppressions, setSuppressions] = useState<OutreachSuppression[]>([]);
  const [suppressionsLoading, setSuppressionsLoading] = useState(false);
  const [suppEmail, setSuppEmail] = useState('');
  const [suppDomain, setSuppDomain] = useState('');
  const [suppReason, setSuppReason] = useState('requested');
  const [suppNote, setSuppNote] = useState('');
  const [addingSuppression, setAddingSuppression] = useState(false);
  const [insights, setInsights] = useState<OutreachInsights | null>(null);
  const [insightsLoading, setInsightsLoading] = useState(false);
  const [insightsError, setInsightsError] = useState<string | null>(null);

  // Phase 3A: calendar + campaign schedule + draft scheduling.
  const [calendarMonth, setCalendarMonth] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });
  const [calendarItems, setCalendarItems] = useState<OutreachCalendarItem[]>([]);
  const [calendarLoading, setCalendarLoading] = useState(false);
  const [scheduleCampaign, setScheduleCampaign] = useState<OutreachCampaign | null>(null);
  const [scheduleForm, setScheduleForm] = useState({
    timezone: 'UTC', sendWindowStart: '09:00', sendWindowEnd: '17:00',
    sendDays: [1, 2, 3, 4, 5] as number[], followUpDelayDays: 3, autoFollowups: false,
    abTestEnabled: false, abSubjectB: '', abBodyB: '', abFollowupSubjectB: '', abFollowupBodyB: '', abFollowup2SubjectB: '', abFollowup2BodyB: '', abAutoWinner: true, abSplitPercent: 50,
  });
  const [savingCampaignSchedule, setSavingCampaignSchedule] = useState(false);
  const [scheduleMailboxes, setScheduleMailboxes] = useState<OutreachCampaignMailbox[]>([]);
  const [scheduleMailboxesLoading, setScheduleMailboxesLoading] = useState(false);
  const [scheduleWhen, setScheduleWhen] = useState('');

  // Phase 3B: meetings, booking link, prep & reassignment.
  const [meetings, setMeetings] = useState<OutreachMeeting[]>([]);
  const [upcomingMeetings, setUpcomingMeetings] = useState<OutreachMeeting[]>([]);
  const [meetingDetailId, setMeetingDetailId] = useState<string | null>(null);
  const [meetingDetail, setMeetingDetail] = useState<MeetingDetail | null>(null);
  const [meetingDetailLoading, setMeetingDetailLoading] = useState(false);
  const [meetingActionBusy, setMeetingActionBusy] = useState<string | null>(null);
  const [meetingRescheduleAt, setMeetingRescheduleAt] = useState('');
  const [reassignTo, setReassignTo] = useState('');
  const [reassignReason, setReassignReason] = useState('');
  const [teamMembers, setTeamMembers] = useState<TeamMember[]>([]);
  const [bookingLink, setBookingLink] = useState<BookingLink | null>(null);
  const [bookingDialogOpen, setBookingDialogOpen] = useState(false);
  const [savingBookingLink, setSavingBookingLink] = useState(false);
  const [bookingForm, setBookingForm] = useState({
    timezone: 'UTC', availDays: [1, 2, 3, 4, 5] as number[],
    windowStart: '09:00', windowEnd: '17:00', slotMinutes: 30, active: true,
  });
  const [leadOwnerId, setLeadOwnerId] = useState('');
  const [leadReassignReason, setLeadReassignReason] = useState('');
  const [leadReassignBusy, setLeadReassignBusy] = useState(false);
  const [meetingWhen, setMeetingWhen] = useState('');
  const [meetingDuration, setMeetingDuration] = useState(30);
  const [meetingLocation, setMeetingLocation] = useState('');
  const [creatingMeeting, setCreatingMeeting] = useState(false);
  const [blocks, setBlocks] = useState<CalendarBlock[]>([]);
  const [blockDialogOpen, setBlockDialogOpen] = useState(false);
  const [savingBlock, setSavingBlock] = useState(false);
  const [blockForm, setBlockForm] = useState({
    scope: 'me', kind: 'leave', title: 'Annual leave', startAt: '', endAt: '',
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
    notes: '', autoReplyEnabled: true, autoReplyMessage: oooTemplateFor('leave'), backupUserId: '',
  });
  const [calendarAgentId, setCalendarAgentId] = useState<string>('all');

  const loadOverview = useCallback(async () => {
    const data = await api.getOutreachOverview();
    setOverview(data);
    setMailboxId((prev) => {
      if (prev && data.mailboxes.some((m) => m.id === prev && m.connected)) return prev;
      return data.mailboxes.find((m) => m.connected)?.id ?? '';
    });
    return data;
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    loadOverview()
      .catch((err: unknown) => { if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load Growth'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [loadOverview]);

  useEffect(() => {
    if (tab !== 'leads') return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      setLeadsLoading(true);
      api.listOutreachLeads({
        status: statusFilter === 'all' ? undefined : statusFilter,
        campaign_id: campaignFilter || undefined,
        search: search.trim() || undefined,
      }).then((res) => {
        if (!cancelled) setLeads(res.leads ?? []);
      }).catch((err: unknown) => {
        if (!cancelled) toast({ body: err instanceof Error ? err.message : 'Failed to load leads', type: 'error' });
      }).finally(() => { if (!cancelled) setLeadsLoading(false); });
    }, search ? 250 : 0);
    return () => { cancelled = true; window.clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, statusFilter, campaignFilter, search, refreshTick]);

  // Fetch Inbox/Contacts people with an email who are not in Growth yet, so
  // existing conversations (e.g. a WhatsApp/email customer) are surfaced.
  useEffect(() => {
    if (tab !== 'leads' || typeof api.listInboxContacts !== 'function') return;
    let cancelled = false;
    api.listInboxContacts()
      .then((res) => { if (!cancelled) setInboxContacts(res.contacts ?? []); })
      .catch(() => { if (!cancelled) setInboxContacts([]); });
    return () => { cancelled = true; };
  }, [tab, refreshTick]);

  const importInboxContacts = async (contactIds?: string[]) => {
    setInboxImportBusy(contactIds?.length === 1 ? contactIds[0] : 'all');
    try {
      const res = await api.importInboxContacts(contactIds?.length ? { contactIds } : {});
      toast({ body: `Added ${res.imported} contact${res.imported === 1 ? '' : 's'} to Growth${res.skipped ? ` (${res.skipped} skipped)` : ''}` });
      setRefreshTick((n) => n + 1);
      const ov = await loadOverview().catch(() => null);
      if (ov) setLeads((prev) => prev);
      setInboxContacts((prev) => prev.filter((c) => !(contactIds ?? prev.map((p) => p.id)).includes(c.id)));
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not add Inbox contacts', type: 'error' });
    } finally {
      setInboxImportBusy(null);
    }
  };

  // Load the workspace playbook + suppression list when the tab opens.
  useEffect(() => {
    if (tab !== 'playbook') return;
    let cancelled = false;
    setPlaybookLoading(true);
    setSuppressionsLoading(true);
    setPlaybookError(null);
    Promise.all([api.getGrowthPlaybook(), api.listOutreachSuppressions()])
      .then(([p, s]) => {
        if (cancelled) return;
        setPlaybook(normalizePlaybookUi(p.playbook));
        setSuppressions(s.suppressions ?? []);
      })
      .catch((err: unknown) => {
        if (!cancelled) setPlaybookError(err instanceof Error ? err.message : 'Failed to load Growth playbook');
      })
      .finally(() => {
        if (cancelled) return;
        setPlaybookLoading(false);
        setSuppressionsLoading(false);
      });
    return () => { cancelled = true; };
  }, [tab]);

  // Load paid contact provider status once (Hunter key is never returned).
  useEffect(() => {
    let cancelled = false;
    if (typeof api.getOutreachProviders !== 'function') return;
    api.getOutreachProviders()
      .then((status) => {
        if (cancelled) return;
        setProviderStatus(status);
        setHunterEnabled(Boolean(status.providers?.hunter?.enabled));
        setListcleanEnabled(Boolean(status.providers?.listclean?.enabled));
      })
      .catch(() => { /* provider settings optional */ });
    return () => { cancelled = true; };
  }, []);

  // Load workspace discovery provider configuration (workspace keys + server fallback).
  useEffect(() => {
    let cancelled = false;
    if (typeof api.discoverProviders !== 'function') return;
    api.discoverProviders()
      .then((res) => {
        if (cancelled) return;
        if (res.providers?.length) setDiscoverProviders(res.providers);
        setDiscoveryManaged(res.managed ?? null);
      })
      .catch(() => { /* defaults */ });
    return () => { cancelled = true; };
  }, []);

  // Poll a running Listclean background batch job until it completes or fails.
  useEffect(() => {
    const job = listcleanBatchJob;
    if (!job || job.status === 'completed' || job.status === 'failed') return;
    if (typeof api.getListcleanBatchCleanJob !== 'function') return;
    const timer = window.setInterval(() => {
      api.getListcleanBatchCleanJob(job.id)
        .then((res) => {
          setListcleanBatchJob(res.job);
          if (res.job.status === 'completed') {
            const s = res.job.summary ?? {};
            toast({ body: `Listclean batch completed for ${res.job.emailCount} emails: ${s.valid ?? 0} valid, ${s.unknown ?? 0} unknown, ${s.invalid ?? 0} invalid` });
            setRefreshTick((t) => t + 1);
          } else if (res.job.status === 'failed') {
            toast({ body: `Listclean batch failed: ${res.job.error || 'unknown error'}`, type: 'error' });
          }
        })
        .catch(() => { /* keep polling */ });
    }, 5000);
    return () => window.clearInterval(timer);
  }, [listcleanBatchJob, toast]);

  // Load learning / AI usage / safety insights when Results opens.
  useEffect(() => {
    if (tab !== 'insights') return;
    let cancelled = false;
    setInsightsLoading(true);
    setInsightsError(null);
    api.getOutreachInsights()
      .then((data) => { if (!cancelled) setInsights(data); })
      .catch((err: unknown) => { if (!cancelled) setInsightsError(err instanceof Error ? err.message : 'Failed to load Growth insights'); })
      .finally(() => { if (!cancelled) setInsightsLoading(false); });
    return () => { cancelled = true; };
  }, [tab, refreshTick]);

  // Load scheduled sends for the visible calendar month (+/- week spillover).
  useEffect(() => {
    if (tab !== 'calendar') return;
    let cancelled = false;
    setCalendarLoading(true);
    const from = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth(), 1 - 7, 0, 0, 0);
    const to = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() + 1, 7, 23, 59, 59);
    Promise.all([
      api.getOutreachCalendar({ from: from.toISOString(), to: to.toISOString() }),
      api.listMeetings({ from: from.toISOString(), to: to.toISOString() }),
      api.listCalendarBlocks({ from: from.toISOString(), to: to.toISOString() }),
    ])
      .then(([res, meetingRes, blockRes]) => {
        if (cancelled) return;
        setCalendarItems(res.scheduled ?? []);
        setMeetings(meetingRes.meetings ?? []);
        setBlocks(blockRes.blocks ?? []);
      })
      .catch((err: unknown) => {
        if (!cancelled) toast({ body: err instanceof Error ? err.message : 'Failed to load calendar', type: 'error' });
      })
      .finally(() => { if (!cancelled) setCalendarLoading(false); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, calendarMonth, refreshTick]);

  // Keep the schedule input aligned with the selected draft when a lead opens.
  useEffect(() => {
    if (!detail) {
      setScheduleWhen('');
      return;
    }
    const draft = detail.drafts.find((d) => d.step === activeStep) ?? detail.drafts[0];
    setScheduleWhen(draft?.scheduled_at ? toLocalDateTimeInput(draft.scheduled_at) : '');
  }, [detail, activeStep]);

  const loadMeetingDetail = useCallback(async (id: string) => {
    setMeetingDetailId(id);
    setMeetingDetailLoading(true);
    try {
      const res = await api.getMeeting(id);
      setMeetingDetail(res);
      setMeetingRescheduleAt(toLocalDateTimeInput(res.meeting.scheduled_at));
      setReassignTo(res.meeting.assigned_to || '');
      setReassignReason('');
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not load meeting', type: 'error' });
      setMeetingDetailId(null);
      setMeetingDetail(null);
    } finally {
      setMeetingDetailLoading(false);
    }
  }, [toast]);

  // Load the agent's booking link + teammate list for reassignment.
  useEffect(() => {
    let cancelled = false;
    api.getBookingLink()
      .then((res) => {
        if (cancelled) return;
        setBookingLink(res.bookingLink);
        setBookingForm({
          timezone: res.bookingLink.timezone || 'UTC',
          availDays: res.bookingLink.avail_days?.length ? [...res.bookingLink.avail_days] : [1, 2, 3, 4, 5],
          windowStart: res.bookingLink.window_start || '09:00',
          windowEnd: res.bookingLink.window_end || '17:00',
          slotMinutes: res.bookingLink.slot_minutes || 30,
          active: res.bookingLink.active !== false,
        });
      })
      .catch(() => undefined);
    api.listTeamMembers()
      .then((res) => { if (!cancelled) setTeamMembers(res.members ?? []); })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, []);

  // Supervisors can view another agent's calendar: load that agent's booking
  // link + availability so the booking bar and availability dialog act on
  // the selected agent instead of the supervisor's own link.
  useEffect(() => {
    if (tab !== 'calendar') return;
    let cancelled = false;
    const target = calendarAgentId !== 'all' && calendarAgentId !== 'me' ? calendarAgentId : undefined;
    api.getBookingLink(target)
      .then((res) => {
        if (cancelled) return;
        setBookingLink(res.bookingLink);
        setBookingForm({
          timezone: res.bookingLink.timezone || 'UTC',
          availDays: res.bookingLink.avail_days?.length ? [...res.bookingLink.avail_days] : [1, 2, 3, 4, 5],
          windowStart: res.bookingLink.window_start || '09:00',
          windowEnd: res.bookingLink.window_end || '17:00',
          slotMinutes: res.bookingLink.slot_minutes || 30,
          active: res.bookingLink.active !== false,
        });
      })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [calendarAgentId, tab]);

  // Poll meetings that are starting soon so the in-app banner appears.
  useEffect(() => {
    let cancelled = false;
    const poll = () => {
      api.getUpcomingMeetings(30)
        .then((res) => { if (!cancelled) setUpcomingMeetings(res.meetings ?? []); })
        .catch(() => undefined);
    };
    poll();
    const timer = window.setInterval(poll, 30_000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [refreshTick]);

  // Push/deep link: /#/growth?meeting=<id> opens the prep view.
  useEffect(() => {
    const openFromHash = () => {
      const match = /[?&]meeting=([0-9a-f-]{36})/i.exec(window.location.hash);
      if (match) void loadMeetingDetail(match[1]);
    };
    openFromHash();
    window.addEventListener('hashchange', openFromHash);
    return () => window.removeEventListener('hashchange', openFromHash);
  }, [loadMeetingDetail]);

  const refreshAfterAction = useCallback(async (leadId?: string | null) => {
    await loadOverview().catch(() => undefined);
    setRefreshTick((t) => t + 1);
    if (leadId) await loadDetail(leadId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadOverview]);

  const openLeadDetail = useCallback(async (leadId: string) => {
    setSelectedLeadId(leadId);
    setDetailLoading(true);
    try {
      const res = await api.getOutreachLead(leadId);
      setDetail(res);
      setDraftEdits(Object.fromEntries(res.drafts.map((d) => [d.id, { subject: d.subject, body: d.body }])));
      setActiveStep(res.drafts[0]?.step ?? 1);
      setEditContact({
        name: res.lead.contact_name ?? '',
        title: res.lead.contact_title ?? '',
        email: res.lead.contact_email ?? '',
        company: res.lead.company_name ?? '',
      });
      setLeadOwnerId(res.lead.owner_id ?? '');
      setLeadReassignReason('');
      setLinkedinNote('');
      setLinkedinFollowUp('');
      setLinkedinMethod('connection');
      setEnrichCandidates([]);
      setEnrichError(null);
      setRegistryResult(null);
      setRegistryError(null);
      setMeetingWhen('');
      setMeetingDuration(30);
      setMeetingLocation('');
      const mbs = overview?.mailboxes ?? [];
      if (!mailboxId) {
        const usable = mbs.find((m) => m.connected);
        if (usable) setMailboxId(usable.id);
      }
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Failed to load lead', type: 'error' });
    } finally {
      setDetailLoading(false);
    }
  }, [overview?.mailboxes, mailboxId, toast]);

  async function loadDetail(leadId: string) {
    setDetailLoading(true);
    try {
      const res = await api.getOutreachLead(leadId);
      setDetail(res);
      setDraftEdits(Object.fromEntries(res.drafts.map((d) => [d.id, { subject: d.subject, body: d.body }])));
      setActiveStep((prev) => (res.drafts.some((d) => d.step === prev) ? prev : (res.drafts[0]?.step ?? 1)));
      setEditContact({
        name: res.lead.contact_name ?? '',
        title: res.lead.contact_title ?? '',
        email: res.lead.contact_email ?? '',
        company: res.lead.company_name ?? '',
      });
      setLeadOwnerId((prev) => prev || res.lead.owner_id || '');
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Failed to refresh lead', type: 'error' });
    } finally {
      setDetailLoading(false);
    }
  }

  const firstName = (user?.displayName || user?.email || 'there').trim().split(/\s+/)[0];
  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const metrics = overview?.metrics;
  const mailboxes = overview?.mailboxes ?? [];
  const connectedMailbox = mailboxes.find((m) => m.connected) ?? null;
  const campaigns = overview?.campaigns ?? [];
  const reviewLeads = overview?.review_leads ?? [];
  const recentReplies = overview?.recent_replies ?? [];
  const recentActivity = overview?.recent_activity ?? [];

  const openImport = () => {
    setImportName(`Outreach ${new Date().toISOString().slice(0, 10)}`);
    setImportText('');
    setImportChannel(connectedMailbox?.id ?? '');
    setImportMode('paste');
    setDiscovered([]);
    setDiscoveredSelected({});
    setDiscoverError(null);
    setDiscoverAttribution('');
    setDiscoverProvider('osm');
    if (typeof api.discoverProviders === 'function') {
      api.discoverProviders()
        .then((res) => {
          if (res.providers?.length) setDiscoverProviders(res.providers);
          setDiscoveryManaged(res.managed ?? null);
        })
        .catch(() => { /* defaults */ });
    }
    setImportOpen(true);
  };

  const parsedImportRows = useMemo(() => parseOutreachInput(importText), [importText]);

  const loadImportFile = async (file: File) => {
    try {
      const text = await file.text();
      setImportText(text);
      if (!importName.trim()) setImportName(file.name.replace(/\.[^.]+$/, ''));
      const parsed = parseOutreachInput(text);
      toast({ body: parsed.length > 0 ? `${parsed.length} lead${parsed.length === 1 ? '' : 's'} ready to import` : 'No usable rows found — check the CSV columns', type: parsed.length > 0 ? 'info' : 'error' });
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not read that file', type: 'error' });
    }
  };

  const runImportRows = async (rows: OutreachImportRow[]) => {
    setImporting(true);
    try {
      const res = await api.importOutreach({
        campaignName: importName.trim() || undefined,
        channelId: importChannel || null,
        rows,
      });
      let runSummary = '';
      try {
        const run = await api.runOutreachCampaign(res.campaign.id);
        runSummary = run.processed > 0
          ? ` · ${run.qualified} qualified${run.rejected ? `, ${run.rejected} not a fit` : ''}${run.failed ? `, ${run.failed} failed` : ''}${run.remaining ? ` · ${run.remaining} still queued` : ''}`
          : '';
      } catch (err: unknown) {
        runSummary = ` · research failed: ${err instanceof Error ? err.message : 'unknown error'}`;
      }
      toast({
        body: `Imported ${res.imported} lead${res.imported === 1 ? '' : 's'}${res.skipped ? ` · ${res.skipped} skipped` : ''}${runSummary}`,
        type: runSummary.includes('failed') ? 'error' : 'info',
      });
      setImportOpen(false);
      setImportText('');
      setImportName('');
      await loadOverview().catch(() => undefined);
      setCampaignFilter(res.campaign.id);
      setStatusFilter('all');
      setTab('leads');
      setRefreshTick((t) => t + 1);
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Import failed', type: 'error' });
    } finally {
      setImporting(false);
    }
  };

  const submitImport = async () => {
    if (parsedImportRows.length === 0) {
      toast({ body: 'Paste a domain list or upload a CSV with at least one lead', type: 'error' });
      return;
    }
    await runImportRows(parsedImportRows);
  };

  const searchBusinesses = async () => {
    if (discoverQuery.trim().length < 2 || discoverLocation.trim().length < 2) {
      toast({ body: 'Enter a business type and a location', type: 'error' });
      return;
    }
    setDiscoverLoading(true);
    setDiscoverError(null);
    try {
      const res = await api.discoverOutreach({
        query: discoverQuery.trim(),
        location: discoverLocation.trim(),
        provider: discoverProvider,
        radiusKm: Math.max(1, Math.min(50, Number(discoverRadius) || 10)),
        limit: 20,
      });
      setDiscovered(res.candidates ?? []);
      setDiscoveredSelected(Object.fromEntries((res.candidates ?? []).map((c, i) => [`${c.companyName}|${c.domain ?? c.contactEmail ?? i}`, true])));
      setDiscoverAttribution(res.attribution || '');
      toast({ body: res.candidates.length > 0 ? `Found ${res.candidates.length} business${res.candidates.length === 1 ? '' : 'es'} with a website or email` : 'No businesses with a website or email found in that area' });
    } catch (err: unknown) {
      setDiscoverError(err instanceof Error ? err.message : 'Discovery search failed');
    } finally {
      setDiscoverLoading(false);
    }
  };

  const discoveredKey = (c: OutreachDiscoveryCandidate, index: number) => `${c.companyName}|${c.domain ?? c.contactEmail ?? index}`;

  const submitDiscovered = async () => {
    const rows: OutreachImportRow[] = discovered
      .filter((c, i) => discoveredSelected[discoveredKey(c, i)])
      .map((c) => ({
        companyName: c.companyName,
        websiteUrl: c.websiteUrl ?? undefined,
        domain: c.domain ?? undefined,
        contactEmail: c.contactEmail ?? undefined,
        location: c.location ?? undefined,
        industry: c.industry ?? undefined,
      }));
    if (rows.length === 0) {
      toast({ body: 'Select at least one discovered business', type: 'error' });
      return;
    }
    await runImportRows(rows);
  };

  const applyAbWinner = async (campaignId: string) => {
    try {
      const res = await api.applyOutreachAbWinner(campaignId);
      toast({ body: `Applied variant ${res.winner} to future leads in this campaign` });
      setRefreshTick((t) => t + 1);
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not apply A/B winner', type: 'error' });
    }
  };

  const saveDiscoveryProvider = async (provider: string, clear = false) => {
    const typed = provider as 'google_places' | 'foursquare' | 'apollo' | 'brave_search' | 'companies_house';
    const keyValue = (discoveryKeys[provider] ?? '').trim();
    if (!clear && !keyValue) {
      toast({ body: 'Paste an API key first', type: 'error' });
      return;
    }
    setDiscoverySaving(provider);
    try {
      const res = await api.saveDiscoveryProviders({
        providers: { [typed]: clear ? { clearKey: true, enabled: false } : { apiKey: keyValue, enabled: true } },
      });
      setDiscoverProviders(res.providers ?? []);
      if (res.managed) setDiscoveryManaged(res.managed);
      if (!clear) setDiscoveryKeys((p) => ({ ...p, [provider]: '' }));
      const label = res.providers.find((p) => p.key === provider)?.label ?? provider;
      toast({ body: clear ? `${label} workspace key removed` : `${label} workspace key saved` });
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not save discovery provider key', type: 'error' });
    } finally {
      setDiscoverySaving(null);
    }
  };

  const startBatchClean = async () => {
    setListcleanBatchStarting(true);
    try {
      const res = await api.startListcleanBatchClean({ limit: 3000 });
      setListcleanBatchJob(res.job);
      toast({ body: res.job.emailCount === 0
        ? 'No unsent unverified leads to batch clean'
        : `Listclean batch started for ${res.job.emailCount} email${res.job.emailCount === 1 ? '' : 's'}` });
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not start Listclean batch clean', type: 'error' });
    } finally {
      setListcleanBatchStarting(false);
    }
  };

  const cleanLeadsWithListclean = async () => {
    setListcleanCleaning(true);
    try {
      const res = await api.cleanOutreachLeadsWithListclean({ limit: 10 });
      toast({ body: res.processed === 0
        ? 'No unsent leads need cleaning (already valid/invalid or none found)'
        : `Listclean cleaned ${res.processed} lead${res.processed === 1 ? '' : 's'}: ${res.valid} valid, ${res.role_based} role, ${res.unknown} unknown, ${res.invalid} invalid` });
      setRefreshTick((t) => t + 1);
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not clean leads with Listclean', type: 'error' });
    } finally {
      setListcleanCleaning(false);
    }
  };

  const approveLead = async (leadId: string) => {
    setBusy(`approve-${leadId}`);
    try {
      await api.approveOutreachLead(leadId);
      toast({ body: 'Lead approved — sequence drafts are ready to send' });
      await refreshAfterAction(selectedLeadId === leadId ? leadId : undefined);
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not approve lead', type: 'error' });
    } finally {
      setBusy(null);
    }
  };

  const bulkApprove = async () => {
    const ids = leads.filter((l) => l.status === 'qualified').map((l) => l.id);
    if (ids.length === 0) return;
    setBusy('bulk-approve');
    try {
      const res = await api.bulkApproveOutreach(ids);
      toast({ body: `Approved ${res.approved} lead${res.approved === 1 ? '' : 's'} — drafts ready to send` });
      await refreshAfterAction();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Bulk approve failed', type: 'error' });
    } finally {
      setBusy(null);
    }
  };

  const rejectLead = async (leadId: string) => {
    setBusy(`reject-${leadId}`);
    try {
      await api.rejectOutreachLead(leadId);
      toast({ body: 'Lead dismissed' });
      await refreshAfterAction(selectedLeadId === leadId ? leadId : undefined);
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not update lead', type: 'error' });
    } finally {
      setBusy(null);
    }
  };

  const unsubscribeLead = async (leadId: string) => {
    setBusy(`unsub-${leadId}`);
    try {
      await api.unsubscribeOutreachLead(leadId);
      toast({ body: 'Lead marked unsubscribed — no more sequence emails' });
      await refreshAfterAction(selectedLeadId === leadId ? leadId : undefined);
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not update lead', type: 'error' });
    } finally {
      setBusy(null);
    }
  };

  const runCampaign = async (campaign: OutreachCampaign) => {
    setBusy(`run-${campaign.id}`);
    try {
      const res = await api.runOutreachCampaign(campaign.id);
      toast({
        body: res.processed > 0
          ? `Agent processed ${res.processed} lead${res.processed === 1 ? '' : 's'}: ${res.qualified} qualified${res.rejected ? `, ${res.rejected} not a fit` : ''}${res.failed ? `, ${res.failed} failed` : ''}${res.remaining ? ` · ${res.remaining} queued` : ''}`
          : (res.message ?? 'No new leads to research'),
        type: res.failed ? 'error' : 'info',
      });
      await refreshAfterAction();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Agent run failed', type: 'error' });
    } finally {
      setBusy(null);
    }
  };

  const refreshResearch = async (leadId: string, label = 'Research and drafts updated') => {
    setBusy(`research-${leadId}`);
    try {
      const res = await api.researchOutreachLead(leadId);
      toast({ body: `${label}${res.drafts?.length ? ` · ${res.drafts.length} drafts refreshed` : ''}` });
      await refreshAfterAction(leadId);
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Research failed', type: 'error' });
    } finally {
      setBusy(null);
    }
  };

  const saveContact = async () => {
    if (!detail) return;
    setBusy('save-contact');
    try {
      await api.updateOutreachLead(detail.lead.id, {
        companyName: editContact.company.trim() || detail.lead.company_name,
        contactName: editContact.name.trim() || null,
        contactTitle: editContact.title.trim() || null,
        contactEmail: editContact.email.trim() || null,
      });
      toast({ body: 'Lead details saved' });
      await refreshAfterAction(detail.lead.id);
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not save lead', type: 'error' });
    } finally {
      setBusy(null);
    }
  };

  const verifyLeadEmail = async () => {
    if (!detail) return;
    setEmailVerifying(true);
    try {
      const res = await api.verifyOutreachLeadEmail(detail.lead.id);
      setDetail((prev) => (prev ? { ...prev, lead: res.lead } : prev));
      toast({ body: res.verification.reason, type: res.verification.status === 'invalid' ? 'error' : 'info' });
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not verify email', type: 'error' });
    } finally {
      setEmailVerifying(false);
    }
  };

  const verifyLeadMailbox = async () => {
    if (!detail) return;
    setMailboxVerifying(true);
    try {
      const res = await api.verifyOutreachLeadMailbox(detail.lead.id, mailboxProvider || undefined);
      setDetail((prev) => (prev ? { ...prev, lead: res.lead } : prev));
      toast({ body: res.verification.reason, type: res.verification.status === 'invalid' ? 'error' : 'info' });
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not check mailbox', type: 'error' });
    } finally {
      setMailboxVerifying(false);
    }
  };

  const logLinkedInTouch = async () => {
    if (!detail) return;
    if (!linkedinNote.trim() && !linkedinFollowUp) {
      toast({ body: 'Add a note or follow-up reminder first', type: 'error' });
      return;
    }
    setLinkedinBusy(true);
    try {
      const followUpAt = linkedinFollowUp ? new Date(linkedinFollowUp).toISOString() : null;
      await api.logOutreachLinkedInTouch(detail.lead.id, {
        note: linkedinNote.trim() || undefined,
        method: linkedinMethod,
        followUpAt,
      });
      toast({ body: followUpAt ? 'LinkedIn touch logged and follow-up reminder created' : 'LinkedIn touch logged' });
      setLinkedinNote('');
      setLinkedinFollowUp('');
      await loadDetail(detail.lead.id);
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not log LinkedIn touch', type: 'error' });
    } finally {
      setLinkedinBusy(false);
    }
  };

  const saveProviderSettings = async (provider: 'hunter' | 'listclean', clear = false) => {
    setProviderSaving(true);
    try {
      const isHunter = provider === 'hunter';
      const key = isHunter ? hunterKey : listcleanKey;
      const enabled = isHunter ? hunterEnabled : listcleanEnabled;
      const payload = isHunter
        ? {
          ...(clear ? { clearHunterKey: true } : (key.trim() ? { hunterApiKey: key.trim() } : {})),
          hunterEnabled: clear ? false : enabled,
        }
        : {
          ...(clear ? { clearListcleanKey: true } : (key.trim() ? { listcleanApiKey: key.trim() } : {})),
          listcleanEnabled: clear ? false : enabled,
        };
      const res = await api.saveOutreachProviders(payload);
      setProviderStatus(res);
      setHunterEnabled(Boolean(res.providers?.hunter?.enabled));
      setListcleanEnabled(Boolean(res.providers?.listclean?.enabled));
      if (isHunter) setHunterKey(''); else setListcleanKey('');
      const label = isHunter ? 'Hunter.io' : 'Listclean';
      toast({ body: clear ? `${label} key removed` : `${label} provider settings saved` });
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not save provider settings', type: 'error' });
    } finally {
      setProviderSaving(false);
    }
  };

  const enrichContacts = async () => {
    if (!detail) return;
    setEnrichBusy(true);
    setEnrichError(null);
    try {
      const res = await api.enrichOutreachLead(detail.lead.id);
      setEnrichCandidates(res.candidates ?? []);
      if (!res.candidates?.length) setEnrichError('Hunter.io returned no usable business emails for this domain.');
    } catch (err: unknown) {
      setEnrichError(err instanceof Error ? err.message : 'Could not search contact provider');
    } finally {
      setEnrichBusy(false);
    }
  };

  const runRegistrySearch = async () => {
    if (!detail) return;
    setRegistrySearching(true);
    setRegistryError(null);
    try {
      const res = await api.registrySearch(detail.lead.company_name);
      setRegistryResult(res);
    } catch (err: unknown) {
      setRegistryError(err instanceof Error ? err.message : 'Could not search business registry');
    } finally {
      setRegistrySearching(false);
    }
  };

  const activeDraft = detail?.drafts.find((d) => d.step === activeStep) ?? detail?.drafts[0] ?? null;
  const detailResearchDescription = cleanResearchText(detail?.lead.research?.description);
  const detailResearchExcerpt = cleanResearchText(detail?.lead.research?.textExcerpt);
  const detailResearchHeadings = (detail?.lead.research?.headings ?? []).map((h) => cleanResearchText(h)).filter(Boolean);
  const detailScoreBreakdown = Array.isArray(detail?.lead.research?.scoreBreakdown)
    ? detail!.lead.research!.scoreBreakdown!.filter((r) => r && typeof r.label === 'string' && Number.isFinite(Number(r.points)))
    : null;
  const detailQualifyThreshold = Number.isFinite(Number(detail?.lead.research?.qualifyThreshold))
    ? Number(detail?.lead.research?.qualifyThreshold)
    : 35;
  const detailResearchEmails = cleanLegacyResearchEmails(detail?.lead.research?.emails, {
    domain: detail?.lead.domain, website_url: detail?.lead.website_url,
  });
  const detailLinkedInUrl = typeof detail?.lead.research?.linkedinUrl === 'string' ? detail.lead.research.linkedinUrl : '';
  const detailLinkedInSearch = detail
    ? `https://www.linkedin.com/search/results/all/?keywords=${encodeURIComponent([detail.lead.contact_name, detail.lead.company_name].filter(Boolean).join(' '))}`
    : '';
  const detailDecisionMakers = Array.isArray(detail?.lead.research?.decisionMakers) ? detail!.lead.research!.decisionMakers! : [];
  const emailStatus = detail?.lead.email_status ?? '';
  const contactIsFreeInbox = isFreeInboxEmail(detail?.lead.contact_email ?? '');
  const emailStatusLabel = emailStatus === 'valid' ? (contactIsFreeInbox ? 'Free inbox, mail server found' : 'Verified business email')
    : emailStatus === 'role_based' ? (contactIsFreeInbox ? 'Free inbox, shared address' : 'Role inbox, not a named decision maker')
      : emailStatus === 'invalid' ? 'Invalid or undeliverable email'
        : emailStatus === 'unknown' ? 'Mailbox not confirmed (risky)'
          : 'Not verified yet';
  const emailDirtyForVerify = Boolean(detail && editContact.email.trim().toLowerCase() !== String(detail.lead.contact_email ?? '').trim().toLowerCase());
  const registryQuery = detail ? encodeURIComponent(detail.lead.company_name) : '';
  const hunterReady = Boolean(providerStatus?.providers?.hunter?.configured && providerStatus?.providers?.hunter?.enabled);
  const listcleanReady = Boolean(providerStatus?.providers?.listclean?.configured && providerStatus?.providers?.listclean?.enabled);
  const mailboxProviders: Array<'hunter' | 'listclean'> = [
    ...(listcleanReady ? ['listclean' as const] : []),
    ...(hunterReady ? ['hunter' as const] : []),
  ];
  const mailboxProvider: 'hunter' | 'listclean' | '' = mailboxProviderChoice && mailboxProviders.includes(mailboxProviderChoice)
    ? mailboxProviderChoice
    : (mailboxProviders[0] ?? '');
  const mailboxProviderLabel = mailboxProvider === 'listclean' ? 'Listclean' : mailboxProvider === 'hunter' ? 'Hunter.io' : '';
  const activeEdit = activeDraft ? (draftEdits[activeDraft.id] ?? { subject: activeDraft.subject, body: activeDraft.body }) : { subject: '', body: '' };

  const saveDraft = async (draft: OutreachDraft) => {
    if (!detail) return;
    const edit = draftEdits[draft.id];
    if (!edit || !edit.subject.trim() || !edit.body.trim()) {
      toast({ body: 'Draft needs a subject and body', type: 'error' });
      return;
    }
    setBusy(`save-draft-${draft.id}`);
    try {
      await api.updateOutreachDraft(draft.id, { subject: edit.subject.trim(), body: edit.body.trim() });
      toast({ body: 'Draft saved' });
      await loadDetail(detail.lead.id);
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not save draft', type: 'error' });
    } finally {
      setBusy(null);
    }
  };

  const sendDraft = async (draft: OutreachDraft) => {
    if (!detail) return;
    if (!mailboxId) {
      toast({ body: 'Connect an email mailbox in Channels before sending', type: 'error' });
      return;
    }
    setBusy(`send-draft-${draft.id}`);
    try {
      const res = await api.sendOutreachLead(detail.lead.id, { draftId: draft.id, channelId: mailboxId });
      toast({ body: `Email ${draft.step} sent — replies land in Inbox${res.conversationId ? ' (open conversation)' : ''}` });
      await refreshAfterAction(detail.lead.id);
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Send failed', type: 'error' });
    } finally {
      setBusy(null);
    }
  };

  const openInboxConversation = (conversationId?: string | null) => {
    if (!conversationId) {
      toast({ body: 'No conversation yet — the inbox thread is created when the first email is sent', type: 'info' });
      return;
    }
    setSelectedLeadId(null);
    setDetail(null);
    window.location.hash = `#/inbox?conversation=${encodeURIComponent(conversationId)}`;
  };

  const downloadTemplate = () => {
    try {
      const blob = new Blob([OUTREACH_CSV_TEMPLATE], { type: 'text/csv' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'convocx-growth-leads-template.csv';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch { toast({ body: 'Could not create template', type: 'error' }); }
  };

  const savePlaybook = async () => {
    if (!playbook) return;
    setSavingPlaybook(true);
    try {
      const res = await api.saveGrowthPlaybook({ ...playbook });
      setPlaybook(normalizePlaybookUi(res.playbook));
      toast({ body: 'Playbook saved — future research and drafts will follow it' });
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not save playbook', type: 'error' });
    } finally {
      setSavingPlaybook(false);
    }
  };

  const addSuppression = async () => {
    if (!suppEmail.trim() && !suppDomain.trim()) {
      toast({ body: 'Enter an email or domain to add to the do-not-contact list', type: 'error' });
      return;
    }
    setAddingSuppression(true);
    try {
      const res = await api.addOutreachSuppression({
        email: suppEmail.trim() || undefined,
        domain: suppDomain.trim() || undefined,
        reason: suppReason,
        note: suppNote.trim() || undefined,
      });
      setSuppressions((prev) => [res.suppression, ...prev.filter((s) => s.id !== res.suppression.id)]);
      setSuppEmail('');
      setSuppDomain('');
      setSuppNote('');
      toast({ body: 'Added to the do-not-contact list' });
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not add suppression', type: 'error' });
    } finally {
      setAddingSuppression(false);
    }
  };

  const removeSuppression = async (id: string) => {
    try {
      await api.deleteOutreachSuppression(id);
      setSuppressions((prev) => prev.filter((s) => s.id !== id));
      toast({ body: 'Removed from the do-not-contact list' });
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not remove suppression', type: 'error' });
    }
  };

  const openCampaignSchedule = (campaign: OutreachCampaign) => {
    setScheduleCampaign(campaign);
    setScheduleForm({
      timezone: campaign.timezone || 'UTC',
      sendWindowStart: campaign.send_window_start || '09:00',
      sendWindowEnd: campaign.send_window_end || '17:00',
      sendDays: campaign.send_days?.length ? [...campaign.send_days] : [1, 2, 3, 4, 5],
      followUpDelayDays: campaign.follow_up_delay_days ?? 3,
      autoFollowups: campaign.auto_followups === true,
      abTestEnabled: campaign.ab_test_enabled === true,
      abSubjectB: campaign.ab_subject_b ?? '',
      abBodyB: campaign.ab_body_b ?? '',
      abFollowupSubjectB: campaign.ab_followup_subject_b ?? '',
      abFollowupBodyB: campaign.ab_followup_body_b ?? '',
      abFollowup2SubjectB: campaign.ab_followup2_subject_b ?? '',
      abFollowup2BodyB: campaign.ab_followup2_body_b ?? '',
      abAutoWinner: campaign.ab_auto_winner !== false,
      abSplitPercent: campaign.ab_split_percent ?? 50,
    });
    setScheduleMailboxes([]);
    if (typeof api.getOutreachCampaignMailboxes === 'function') {
      setScheduleMailboxesLoading(true);
      api.getOutreachCampaignMailboxes(campaign.id)
        .then((res) => setScheduleMailboxes(res.mailboxes ?? []))
        .catch((err: unknown) => toast({ body: err instanceof Error ? err.message : 'Could not load mailboxes', type: 'error' }))
        .finally(() => setScheduleMailboxesLoading(false));
    }
  };

  const updateScheduleMailbox = (channelId: string, patch: Partial<OutreachCampaignMailbox>) => {
    setScheduleMailboxes((rows) => rows.map((row) => (row.channelId === channelId ? { ...row, ...patch } : row)));
  };

  const toggleScheduleDay = (day: number) => {
    setScheduleForm((form) => {
      const has = form.sendDays.includes(day);
      const next = has ? form.sendDays.filter((d) => d !== day) : [...form.sendDays, day].sort((a, b) => a - b);
      return { ...form, sendDays: next };
    });
  };

  const saveCampaignSchedule = async () => {
    if (!scheduleCampaign) return;
    if (scheduleForm.sendDays.length === 0) {
      toast({ body: 'Choose at least one send day', type: 'error' });
      return;
    }
    if (scheduleForm.abTestEnabled && !scheduleForm.abSubjectB.trim()) {
      toast({ body: 'Add the alternate Email 1 subject (variant B) before enabling A/B testing', type: 'error' });
      return;
    }
    const selectedMailboxes = scheduleMailboxes.filter((m) => m.selected);
    if (scheduleMailboxes.length > 0 && selectedMailboxes.length === 0) {
      toast({ body: 'Select at least one sending mailbox for this campaign', type: 'error' });
      return;
    }
    setSavingCampaignSchedule(true);
    try {
      await api.updateOutreachCampaign(scheduleCampaign.id, {
        ...scheduleForm,
        abSubjectB: scheduleForm.abSubjectB.trim() || null,
        abBodyB: scheduleForm.abBodyB.trim() || null,
        abFollowupSubjectB: scheduleForm.abFollowupSubjectB.trim() || null,
        abFollowupBodyB: scheduleForm.abFollowupBodyB.trim() || null,
        abFollowup2SubjectB: scheduleForm.abFollowup2SubjectB.trim() || null,
        abFollowup2BodyB: scheduleForm.abFollowup2BodyB.trim() || null,
        abAutoWinner: scheduleForm.abAutoWinner,
        abSplitPercent: Math.max(5, Math.min(95, Number(scheduleForm.abSplitPercent) || 50)),
      });
      if (selectedMailboxes.length > 0 && typeof api.saveOutreachCampaignMailboxes === 'function') {
        await api.saveOutreachCampaignMailboxes(scheduleCampaign.id, selectedMailboxes.map((m) => ({
          channelId: m.channelId,
          enabled: true,
          warmupEnabled: m.warmupEnabled,
          warmupStartLimit: m.warmupStartLimit,
          warmupStep: m.warmupStep,
          warmupMax: m.warmupMax,
        })));
      }
      toast({ body: 'Campaign schedule and mailboxes saved' });
      setScheduleCampaign(null);
      await refreshAfterAction();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not save schedule', type: 'error' });
    } finally {
      setSavingCampaignSchedule(false);
    }
  };

  const scheduleDraft = async (draft: OutreachDraft, scheduledAt: string | null) => {
    if (!detail) return;
    if (scheduledAt !== null && !scheduleWhen.trim()) {
      toast({ body: 'Pick a date and time to schedule this email', type: 'error' });
      return;
    }
    setBusy(`schedule-${draft.id}`);
    try {
      let iso: string | null = null;
      if (scheduledAt !== null) {
        const when = new Date(scheduleWhen);
        if (Number.isNaN(when.getTime())) {
          toast({ body: 'Enter a valid schedule date and time', type: 'error' });
          return;
        }
        iso = when.toISOString();
      }
      await api.scheduleOutreachDraft(draft.id, iso);
      toast({ body: iso ? `Scheduled for ${formatLocalDateTime(iso)}` : 'Schedule removed' });
      await refreshAfterAction(detail.lead.id);
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not schedule draft', type: 'error' });
    } finally {
      setBusy(null);
    }
  };

  const shiftCalendarMonth = (delta: number) => {
    setCalendarMonth((m) => new Date(m.getFullYear(), m.getMonth() + delta, 1));
  };

  const calendarDays = useMemo(() => calendarGridDays(calendarMonth), [calendarMonth]);
  const visibleCalendarMeetings = useMemo(() => {
    if (calendarAgentId === 'all') return meetings;
    if (calendarAgentId === 'me') return meetings.filter((m) => m.assigned_to === user?.id);
    return meetings.filter((m) => m.assigned_to === calendarAgentId);
  }, [meetings, calendarAgentId, user?.id]);
  const visibleCalendarBlocks = useMemo(() => {
    if (calendarAgentId === 'all') return blocks;
    if (calendarAgentId === 'me') return blocks.filter((b) => !b.user_id || b.user_id === user?.id);
    return blocks.filter((b) => !b.user_id || b.user_id === calendarAgentId);
  }, [blocks, calendarAgentId, user?.id]);
  const selectedCalendarAgent = useMemo(
    () => (calendarAgentId !== 'all' && calendarAgentId !== 'me' ? teamMembers.find((m) => m.id === calendarAgentId) ?? null : null),
    [calendarAgentId, teamMembers],
  );
  const calendarByDay = useMemo(() => {
    const map: Record<string, OutreachCalendarItem[]> = {};
    for (const item of calendarItems) {
      const key = localDateKey(new Date(item.scheduled_at));
      (map[key] ??= []).push(item);
    }
    return map;
  }, [calendarItems]);
  const meetingByDay = useMemo(() => {
    const map: Record<string, OutreachMeeting[]> = {};
    for (const meeting of visibleCalendarMeetings) {
      const key = localDateKey(new Date(meeting.scheduled_at));
      (map[key] ??= []).push(meeting);
    }
    return map;
  }, [visibleCalendarMeetings]);
  const todayKey = localDateKey(new Date());
  const bookingUrl = bookingLink ? `${window.location.origin}/#/book/${bookingLink.token}` : '';

  const copyBookingLink = async () => {
    if (!bookingUrl) return;
    try {
      await navigator.clipboard.writeText(bookingUrl);
      toast({ body: 'Booking link copied' });
    } catch {
      toast({ body: bookingUrl, type: 'info' });
    }
  };

  const openBookingSettings = () => {
    if (bookingLink) {
      setBookingForm({
        timezone: bookingLink.timezone || 'UTC',
        availDays: bookingLink.avail_days?.length ? [...bookingLink.avail_days] : [1, 2, 3, 4, 5],
        windowStart: bookingLink.window_start || '09:00',
        windowEnd: bookingLink.window_end || '17:00',
        slotMinutes: bookingLink.slot_minutes || 30,
        active: bookingLink.active !== false,
      });
    }
    setBookingDialogOpen(true);
  };

  const toggleBookingDay = (day: number) => {
    setBookingForm((f) => {
      const has = f.availDays.includes(day);
      const next = has ? f.availDays.filter((d) => d !== day) : [...f.availDays, day].sort((a, b) => a - b);
      return { ...f, availDays: next };
    });
  };

  const saveBookingLink = async () => {
    if (bookingForm.availDays.length === 0) {
      toast({ body: 'Choose at least one available day', type: 'error' });
      return;
    }
    setSavingBookingLink(true);
    try {
      const res = await api.updateBookingLink({
        timezone: bookingForm.timezone,
        availDays: bookingForm.availDays,
        windowStart: bookingForm.windowStart,
        windowEnd: bookingForm.windowEnd,
        slotMinutes: bookingForm.slotMinutes,
        active: bookingForm.active,
        ...(calendarAgentId !== 'all' && calendarAgentId !== 'me' ? { userId: calendarAgentId } : {}),
      });
      setBookingLink(res.bookingLink);
      setBookingDialogOpen(false);
      toast({ body: 'Booking availability saved' });
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not save booking availability', type: 'error' });
    } finally {
      setSavingBookingLink(false);
    }
  };

  const openBlockDialog = () => {
    const start = new Date(Date.now() + 60 * 60_000);
    start.setMinutes(0, 0, 0);
    const end = new Date(start.getTime() + 60 * 60_000);
    const scope = calendarAgentId !== 'all' && calendarAgentId !== 'me' && canManageOtherCalendars ? calendarAgentId : 'me';
    setBlockForm({
      scope, kind: 'leave', title: 'Annual leave',
      startAt: toLocalDateTimeInput(start.toISOString()),
      endAt: toLocalDateTimeInput(end.toISOString()),
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
      notes: '', autoReplyEnabled: true,
      autoReplyMessage: oooTemplateFor('leave', false), backupUserId: '',
    });
    setBlockDialogOpen(true);
  };

  const changeBlockKind = (kind: string) => {
    setBlockForm((f) => ({
      ...f,
      kind,
      title: DEFAULT_BLOCK_TITLES.has(f.title) ? defaultBlockTitle(kind) : f.title,
      autoReplyMessage: isGeneratedOooTemplate(f.autoReplyMessage) ? oooTemplateFor(kind, Boolean(f.backupUserId)) : f.autoReplyMessage,
    }));
  };

  const changeBlockBackup = (backupUserId: string) => {
    setBlockForm((f) => ({
      ...f,
      backupUserId,
      autoReplyMessage: isGeneratedOooTemplate(f.autoReplyMessage) ? oooTemplateFor(f.kind, Boolean(backupUserId)) : f.autoReplyMessage,
    }));
  };

  const saveCalendarBlock = async () => {
    if (!blockForm.title.trim()) {
      toast({ body: 'Give this block a title', type: 'error' });
      return;
    }
    const start = new Date(blockForm.startAt);
    const end = new Date(blockForm.endAt);
    if (!blockForm.startAt || !blockForm.endAt || Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
      toast({ body: 'Pick valid start and end times', type: 'error' });
      return;
    }
    if (end.getTime() <= start.getTime()) {
      toast({ body: 'End time must be after start time', type: 'error' });
      return;
    }
    const userId = blockForm.scope === 'global' ? null : blockForm.scope === 'me' ? user?.id : blockForm.scope;
    setSavingBlock(true);
    try {
      await api.createCalendarBlock({
        userId,
        title: blockForm.title.trim(),
        kind: blockForm.kind,
        startAt: start.toISOString(),
        endAt: end.toISOString(),
        timezone: blockForm.timezone.trim() || 'UTC',
        notes: blockForm.notes.trim() || null,
        autoReplyEnabled: blockForm.autoReplyEnabled,
        autoReplyMessage: blockForm.autoReplyMessage.trim() || null,
        backupUserId: blockForm.backupUserId || null,
      });
      setBlockDialogOpen(false);
      toast({ body: blockForm.scope === 'global' ? 'Workspace-wide calendar block saved' : 'Calendar block saved' });
      await refreshAfterAction();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not save calendar block', type: 'error' });
    } finally {
      setSavingBlock(false);
    }
  };

  const removeCalendarBlock = async (id: string) => {
    try {
      await api.deleteCalendarBlock(id);
      toast({ body: 'Calendar block removed' });
      await refreshAfterAction();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not remove calendar block', type: 'error' });
    }
  };

  const canModifyBlock = (block: CalendarBlock): boolean => {
    if (isAdmin || canManageOtherCalendars) return true;
    return Boolean(block.user_id && block.user_id === user?.id);
  };

  const createMeetingForLead = async () => {
    if (!detail) return;
    if (!meetingWhen.trim()) {
      toast({ body: 'Pick a meeting date and time', type: 'error' });
      return;
    }
    const when = new Date(meetingWhen);
    if (Number.isNaN(when.getTime())) {
      toast({ body: 'Enter a valid meeting date and time', type: 'error' });
      return;
    }
    setCreatingMeeting(true);
    try {
      await api.createMeeting({
        leadId: detail.lead.id,
        scheduledAt: when.toISOString(),
        durationMinutes: meetingDuration,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
        location: meetingLocation.trim() || undefined,
      });
      setMeetingWhen('');
      setMeetingLocation('');
      toast({ body: 'Meeting booked — it appears on the Calendar and prep notifications' });
      await refreshAfterAction(detail.lead.id);
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not book meeting', type: 'error' });
    } finally {
      setCreatingMeeting(false);
    }
  };

  const reassignLeadOwnerAction = async () => {
    if (!detail || !leadOwnerId) {
      toast({ body: 'Choose a teammate to own this customer', type: 'error' });
      return;
    }
    setLeadReassignBusy(true);
    try {
      const res = await api.reassignOutreachLead(detail.lead.id, {
        ownerId: leadOwnerId,
        reassignMeetings: true,
        reason: leadReassignReason.trim() || null,
      });
      setLeadReassignReason('');
      toast({ body: `Customer reassigned${res.meetingsMoved ? ` · ${res.meetingsMoved} meeting${res.meetingsMoved === 1 ? '' : 's'} moved` : ''}` });
      await refreshAfterAction(detail.lead.id);
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not reassign customer', type: 'error' });
    } finally {
      setLeadReassignBusy(false);
    }
  };

  const setMeetingStatus = async (status: 'completed' | 'cancelled' | 'no_show' | 'scheduled') => {
    if (!meetingDetail) return;
    setMeetingActionBusy(`status-${status}`);
    try {
      await api.updateMeeting(meetingDetail.meeting.id, { status });
      toast({ body: `Meeting marked ${status.replace('_', ' ')}` });
      await loadMeetingDetail(meetingDetail.meeting.id);
      await refreshAfterAction(meetingDetail.meeting.lead_id ?? undefined);
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not update meeting', type: 'error' });
    } finally {
      setMeetingActionBusy(null);
    }
  };

  const rescheduleMeeting = async () => {
    if (!meetingDetail || !meetingRescheduleAt.trim()) {
      toast({ body: 'Pick the new meeting date and time', type: 'error' });
      return;
    }
    const when = new Date(meetingRescheduleAt);
    if (Number.isNaN(when.getTime())) {
      toast({ body: 'Enter a valid meeting date and time', type: 'error' });
      return;
    }
    setMeetingActionBusy('reschedule');
    try {
      await api.updateMeeting(meetingDetail.meeting.id, { scheduledAt: when.toISOString() });
      toast({ body: 'Meeting rescheduled — reminders updated' });
      await loadMeetingDetail(meetingDetail.meeting.id);
      await refreshAfterAction(meetingDetail.meeting.lead_id ?? undefined);
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not reschedule meeting', type: 'error' });
    } finally {
      setMeetingActionBusy(null);
    }
  };

  const reassignCurrentMeeting = async () => {
    if (!meetingDetail || !reassignTo) {
      toast({ body: 'Choose a teammate for this meeting and customer', type: 'error' });
      return;
    }
    setMeetingActionBusy('reassign');
    try {
      await api.reassignMeeting(meetingDetail.meeting.id, {
        assignedTo: reassignTo,
        reason: reassignReason.trim() || null,
      });
      setReassignReason('');
      toast({ body: 'Meeting + customer reassigned' });
      await loadMeetingDetail(meetingDetail.meeting.id);
      await refreshAfterAction(meetingDetail.meeting.lead_id ?? undefined);
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not reassign meeting', type: 'error' });
    } finally {
      setMeetingActionBusy(null);
    }
  };

  const prepContact = (meetingDetail?.contact ?? null) as Record<string, unknown> | null;
  const prepLead = (meetingDetail?.lead ?? null) as Record<string, unknown> | null;
  const prepPhone = String(prepContact?.phone ?? meetingDetail?.meeting.booked_by_phone ?? meetingDetail?.meeting.contact_phone ?? '').trim();
  const prepEmail = String(prepContact?.email ?? meetingDetail?.meeting.booked_by_email ?? meetingDetail?.meeting.contact_email ?? '').trim();
  const prepConversationId = meetingDetail
    ? (meetingDetail.meeting.conversation_id || (typeof prepLead?.conversation_id === 'string' ? prepLead.conversation_id : null))
    : null;
  const prepFitReasons = Array.isArray(prepLead?.fit_reasons) ? (prepLead.fit_reasons as string[]) : [];
  const prepResearch = (prepLead?.research && typeof prepLead.research === 'object' ? prepLead.research as Record<string, unknown> : null);

  const visibleQualifiedCount = leads.filter((l) => l.status === 'qualified').length;

  return (
    <div className="ccx-growth ccx-page" data-testid="growth-page">
      <PageHeader
        title="Growth Agent"
        description="Find and qualify leads, prepare approval-first outreach drafts, and continue replies in Inbox."
        actions={
          <>
            <Button label="Import leads" icon={<SparklesIcon />} variant="primary" onClick={openImport} data-testid="growth-import-open" />
          </>
        }
      />

      {upcomingMeetings.length > 0 && (
        <div className="ccx-growth__meeting-alerts" data-testid="growth-meeting-alerts">
          {upcomingMeetings.map((m) => {
            const diffMin = Math.round((new Date(m.scheduled_at).getTime() - Date.now()) / 60_000);
            const whenLabel = diffMin <= 0 ? 'starting now' : diffMin < 60 ? `in ${diffMin} min` : formatLocalDateTime(m.scheduled_at);
            return (
              <div className="ccx-growth__meeting-alert" key={m.id} data-testid={`growth-meeting-alert-${m.id}`}>
                <span className="ccx-growth__meeting-alert-dot" aria-hidden="true" />
                <div className="ccx-growth__meeting-alert-body">
                  <strong>Meeting {whenLabel} · {m.title}</strong>
                  <span>{m.contact_name || m.company_name || m.booked_by_name || 'Customer'} · {formatLocalDateTime(m.scheduled_at)}</span>
                </div>
                <Button label="Open prep" variant="primary" size="sm" onClick={() => void loadMeetingDetail(m.id)} data-testid={`growth-meeting-open-${m.id}`} />
              </div>
            );
          })}
        </div>
      )}

      <div className="ccx-growth__tabs" role="tablist" aria-label="Growth workspace">
        <button type="button" role="tab" aria-selected={tab === 'home'} className={`ccx-growth__tab${tab === 'home' ? ' is-active' : ''}`} onClick={() => setTab('home')} data-testid="growth-tab-home">
          Home
        </button>
        <button type="button" role="tab" aria-selected={tab === 'leads'} className={`ccx-growth__tab${tab === 'leads' ? ' is-active' : ''}`} onClick={() => setTab('leads')} data-testid="growth-tab-leads">
          Leads {metrics ? <span className="ccx-growth__tab-count">{metrics.total_leads}</span> : null}
        </button>
        <button type="button" role="tab" aria-selected={tab === 'campaigns'} className={`ccx-growth__tab${tab === 'campaigns' ? ' is-active' : ''}`} onClick={() => setTab('campaigns')} data-testid="growth-tab-campaigns">
          Campaigns {metrics ? <span className="ccx-growth__tab-count">{campaigns.length}</span> : null}
        </button>
        <button type="button" role="tab" aria-selected={tab === 'calendar'} className={`ccx-growth__tab${tab === 'calendar' ? ' is-active' : ''}`} onClick={() => setTab('calendar')} data-testid="growth-tab-calendar">
          Calendar
        </button>
        <button type="button" role="tab" aria-selected={tab === 'playbook'} className={`ccx-growth__tab${tab === 'playbook' ? ' is-active' : ''}`} onClick={() => setTab('playbook')} data-testid="growth-tab-playbook">
          Playbook
        </button>
        <button type="button" role="tab" aria-selected={tab === 'insights'} className={`ccx-growth__tab${tab === 'insights' ? ' is-active' : ''}`} onClick={() => setTab('insights')} data-testid="growth-tab-insights">
          Insights
        </button>
      </div>

      {loading ? (
        <div className="ccx-growth__state" data-testid="growth-loading">Loading Growth workspace…</div>
      ) : error ? (
        <div className="ccx-growth__state ccx-growth__state--error" data-testid="growth-error">
          {error}
          <Button label="Retry" variant="ghost" size="sm" onClick={() => { setLoading(true); setError(null); void loadOverview().catch((e: unknown) => setError(e instanceof Error ? e.message : 'Failed to load Growth')).finally(() => setLoading(false)); }} />
        </div>
      ) : (
        <>
          {tab === 'home' && (
            <div className="ccx-growth__home" data-testid="growth-home">
              <div className="ccx-growth__hero">
                <div>
                  <h2 className="ccx-growth__greeting">{greeting}, {firstName}</h2>
                  <p className="ccx-growth__hero-sub">
                    {new Date().toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })}
                    {' · '}Your agent has {metrics?.total_leads ?? 0} lead{metrics?.total_leads === 1 ? '' : 's'}, qualified {metrics?.qualified ?? 0} and sent {metrics?.sent_total ?? 0} email{metrics?.sent_total === 1 ? '' : 's'}.
                  </p>
                </div>
                <div className="ccx-growth__periods" aria-label="Activity windows">
                  <span>Today</span>
                  <span>7D</span>
                  <span>30D</span>
                </div>
              </div>

              {(metrics?.needs_review ?? 0) > 0 && (
                <div className="ccx-growth__attention ccx-growth__attention--review" data-testid="growth-review-banner">
                  <span className="ccx-growth__attention-icon">{uiSpark()}</span>
                  <div className="ccx-growth__attention-body">
                    <strong>{metrics?.needs_review} lead{(metrics?.needs_review ?? 0) === 1 ? '' : 's'} need review</strong>
                    <span>Research and drafts are ready — approve the ones worth contacting.</span>
                  </div>
                  <Button label="Review" icon={<ArrowIcon />} variant="primary" size="sm" onClick={() => { setTab('leads'); setStatusFilter('needs_review'); }} data-testid="growth-review-banner-open" />
                </div>
              )}

              {recentReplies.length > 0 && (
                <div className="ccx-growth__attention ccx-growth__attention--replies" data-testid="growth-replies-banner">
                  <div className="ccx-growth__attention-body">
                    <strong>{recentReplies.length} repl{recentReplies.length === 1 ? 'y' : 'ies'} need you</strong>
                    <span>
                      {recentReplies.slice(0, 2).map((r) => `${r.company_name}${r.is_hot ? ' (Hot)' : ''}`).join(' · ')}
                    </span>
                  </div>
                  <div className="ccx-growth__replies-actions">
                    {recentReplies.map((r) => (
                      <Button
                        key={r.id}
                        label={`Answer ${r.contact_name?.split(' ')[0] || r.company_name}`}
                        variant="primary"
                        size="sm"
                        icon={<ArrowIcon />}
                        onClick={() => openInboxConversation(r.conversation_id)}
                        data-testid={`growth-answer-${r.id}`}
                      />
                    ))}
                  </div>
                </div>
              )}

              <div className="ccx-growth__grid">
                <div className="ccx-growth__main">
                  <section className="ccx-growth__card" data-testid="growth-metrics">
                    <div className="ccx-growth__card-head">
                      <div>
                        <h3 className="ccx-growth__card-title">Pipeline</h3>
                        <p className="ccx-growth__card-desc">All time · human-approved outreach</p>
                      </div>
                      <Button label="Import leads" variant="ghost" size="sm" onClick={openImport} data-testid="growth-home-import" />
                    </div>
                    <div className="ccx-growth__metrics">
                      {[
                        { label: 'Leads found', value: metrics?.total_leads ?? 0, hint: `${metrics?.pending_research ?? 0} queued` },
                        { label: 'Needs review', value: metrics?.needs_review ?? 0, hint: 'waiting approval' },
                        { label: 'Approved', value: metrics?.approved ?? 0, hint: 'ready to send' },
                        { label: 'Contacted', value: metrics?.contacted ?? 0, hint: 'in sequence' },
                        { label: 'Replies', value: metrics?.replies ?? 0, hint: `${metrics?.hot ?? 0} hot` },
                        { label: 'Emails sent', value: metrics?.sent_total ?? 0, hint: `${metrics?.sent_7d ?? 0} this week` },
                      ].map((m) => (
                        <div className="ccx-growth__metric" key={m.label}>
                          <span className="ccx-growth__metric-label">{m.label}</span>
                          <strong className="ccx-growth__metric-value">{m.value}</strong>
                          <span className="ccx-growth__metric-hint">{m.hint}</span>
                        </div>
                      ))}
                    </div>
                  </section>

                  <section className="ccx-growth__card" data-testid="growth-review-list">
                    <div className="ccx-growth__card-head">
                      <div>
                        <h3 className="ccx-growth__card-title">Needs review</h3>
                        <p className="ccx-growth__card-desc">The agent researched these leads and drafted a 3-email sequence.</p>
                      </div>
                      <Button label="View all" variant="ghost" size="sm" onClick={() => { setTab('leads'); setStatusFilter('needs_review'); }} data-testid="growth-home-review-all" />
                    </div>
                    {reviewLeads.length === 0 ? (
                      <div className="ccx-growth__empty" data-testid="growth-review-empty">
                        Nothing waiting for review. Import leads to let the agent research and draft outreach.
                      </div>
                    ) : (
                      <div className="ccx-growth__review-list">
                        {reviewLeads.map((lead) => (
                          <div className="ccx-growth__review-row" key={lead.id} data-testid={`growth-home-review-${lead.id}`}>
                            <div className="ccx-growth__review-main">
                              <strong>{lead.company_name}</strong>
                              <span>{[lead.contact_name, lead.contact_title].filter(Boolean).join(' · ') || lead.domain || lead.contact_email || 'Contact details pending'}</span>
                              {(lead.fit_reasons?.[0] || lead.fit_reasons?.[1]) && (
                                <small>{lead.fit_reasons?.slice(0, 2).join(' · ')}</small>
                              )}
                            </div>
                            <div className="ccx-growth__review-meta">
                              <span className="ccx-growth__score">{lead.score ?? '—'}</span>
                              <span className="ccx-growth__muted">{lead.campaign_name}</span>
                            </div>
                            <Button label="Review" variant="primary" size="sm" onClick={() => void openLeadDetail(lead.id)} data-testid={`growth-home-review-open-${lead.id}`} />
                          </div>
                        ))}
                      </div>
                    )}
                  </section>

                  <section className="ccx-growth__card" data-testid="growth-home-campaigns">
                    <div className="ccx-growth__card-head">
                      <div>
                        <h3 className="ccx-growth__card-title">Campaigns</h3>
                        <p className="ccx-growth__card-desc">Lead lists and sequence progress.</p>
                      </div>
                      <Button label="View all" variant="ghost" size="sm" onClick={() => setTab('campaigns')} data-testid="growth-home-campaigns-all" />
                    </div>
                    {campaigns.length === 0 ? (
                      <div className="ccx-growth__empty">No campaigns yet — import a CSV or domain list to start.</div>
                    ) : (
                      <div className="ccx-growth__campaign-list">
                        {campaigns.slice(0, 5).map((c) => (
                          <div className="ccx-growth__campaign-row" key={c.id}>
                            <div className="ccx-growth__campaign-main">
                              <strong>{c.name}</strong>
                              <span>{c.lead_count ?? 0} leads{c.pending_count ? ` · ${c.pending_count} queued` : ''} · {c.channel_name || 'No mailbox selected'}</span>
                            </div>
                            <div className="ccx-growth__campaign-stats">
                              <span><em>Sent</em><strong>{c.sent_count ?? 0}</strong></span>
                              <span><em>Replies</em><strong>{c.replied_count ?? 0}</strong></span>
                              <span><em>Hot</em><strong>{c.hot_count ?? 0}</strong></span>
                            </div>
                            <Button
                              label="Open"
                              variant="ghost"
                              size="sm"
                              onClick={() => { setCampaignFilter(c.id); setStatusFilter('all'); setTab('leads'); }}
                              data-testid={`growth-home-campaign-open-${c.id}`}
                            />
                          </div>
                        ))}
                      </div>
                    )}
                  </section>
                </div>

                <aside className="ccx-growth__side">
                  <section className="ccx-growth__card" data-testid="growth-activity-list">
                    <div className="ccx-growth__card-head">
                      <div>
                        <h3 className="ccx-growth__card-title">What the agent did</h3>
                        <p className="ccx-growth__card-desc">Recent agent activity</p>
                      </div>
                    </div>
                    {recentActivity.length === 0 ? (
                      <div className="ccx-growth__empty">No agent activity yet.</div>
                    ) : (
                      <ul className="ccx-growth__activity">
                        {recentActivity.map((a) => (
                          <li key={a.id}>
                            <span className="ccx-growth__activity-dot" aria-hidden="true" />
                            <div>
                              <span className="ccx-growth__activity-detail">{a.detail || a.type}</span>
                              <span className="ccx-growth__activity-meta">{[a.company_name, timeAgo(a.created_at)].filter(Boolean).join(' · ')}</span>
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>

                  <section className="ccx-growth__card" data-testid="growth-setup-card">
                    <h3 className="ccx-growth__card-title">Sending &amp; AI</h3>
                    <div className="ccx-growth__setup-row">
                      <span className="ccx-growth__setup-label">Mailbox</span>
                      {connectedMailbox ? (
                        <span className="ccx-growth__setup-ok">✓ {connectedMailbox.name}</span>
                      ) : (
                        <span className="ccx-growth__setup-warn">No email mailbox connected — <a href="#/channels">connect one in Channels</a>.</span>
                      )}
                    </div>
                    <div className="ccx-growth__setup-row">
                      <span className="ccx-growth__setup-label">AI drafts</span>
                      {overview?.ai_configured ? (
                        <span className="ccx-growth__setup-ok">✓ OpenAI connected</span>
                      ) : (
                        <span className="ccx-growth__setup-warn">Smart template mode — add an OpenAI key in Services → OpenAI for richer drafts.</span>
                      )}
                    </div>
                    <div className="ccx-growth__setup-row">
                      <span className="ccx-growth__setup-label">Guardrail</span>
                      <span className="ccx-growth__muted">Human approval is required before every sequence send.</span>
                    </div>
                  </section>
                </aside>
              </div>
            </div>
          )}

          {tab === 'leads' && (
            <div className="ccx-growth__leads" data-testid="growth-leads">
              <div className="ccx-growth__toolbar">
                <div className="ccx-growth__filters" role="group" aria-label="Lead status">
                  {LEAD_FILTERS.map((f) => (
                    <button
                      type="button"
                      key={f.value}
                      className={`ccx-growth__filter${statusFilter === f.value ? ' is-active' : ''}`}
                      onClick={() => setStatusFilter(f.value)}
                      data-testid={`growth-filter-${f.value}`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
                <div className="ccx-growth__toolbar-end">
                  <label className="ccx-growth__search">
                    <span className="ccx-growth__search-icon">{SearchIcon()}</span>
                    <input
                      type="search"
                      placeholder="Search leads…"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      data-testid="growth-leads-search"
                    />
                  </label>
                  <select
                    className="ccx-growth__select"
                    value={campaignFilter}
                    onChange={(e) => setCampaignFilter(e.target.value)}
                    aria-label="Campaign filter"
                    data-testid="growth-leads-campaign"
                  >
                    <option value="">All campaigns</option>
                    {campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                  {visibleQualifiedCount > 0 && (
                    <Button
                      label={`Approve all qualified (${visibleQualifiedCount})`}
                      variant="primary"
                      size="sm"
                      isDisabled={busy === 'bulk-approve'}
                      onClick={() => void bulkApprove()}
                      data-testid="growth-approve-all"
                    />
                  )}
                </div>
              </div>

              <div className={`ccx-growth__leads-grid${inboxContacts.length > 0 ? ' has-inbox' : ''}`} data-testid="growth-leads-grid">
              {inboxContacts.length > 0 && (
                <section className="ccx-growth__card ccx-growth__inbox-contacts" data-testid="growth-inbox-contacts">
                  <div className="ccx-growth__card-head">
                    <div>
                      <h3 className="ccx-growth__card-title">Contacts in Inbox not in Growth <span className="ccx-growth__pill ccx-growth__pill--info">{inboxContacts.length}</span></h3>
                      <p className="ccx-growth__card-desc">
                        Existing customers with an email conversation. Add them to Growth so prior interactions are visible, then review or continue the thread in Inbox.
                      </p>
                    </div>
                    <Button
                      label={inboxImportBusy === 'all' ? 'Adding…' : 'Add all to Growth'}
                      variant="primary"
                      size="sm"
                      isDisabled={inboxImportBusy !== null}
                      onClick={() => void importInboxContacts()}
                      data-testid="growth-inbox-import-all"
                    />
                  </div>
                  <ul className="ccx-growth__inbox-list">
                    {inboxContacts.slice(0, 8).map((c) => (
                      <li key={c.id} className="ccx-growth__inbox-row" data-testid={`growth-inbox-contact-${c.id}`}>
                        <div>
                          <strong>{c.contact_name || c.contact_email}</strong>
                          <span className="ccx-growth__muted">
                            {[c.company_name, c.contact_email].filter(Boolean).join(' · ')}
                            {c.conversation_count > 0 ? ` · ${c.conversation_count} conversation${c.conversation_count === 1 ? '' : 's'}` : ''}
                            {c.last_message_at ? ` · ${timeAgo(c.last_message_at)}` : ''}
                          </span>
                          {c.conversation_subject && <span className="ccx-growth__muted">Latest: {c.conversation_subject}</span>}
                        </div>
                        <Button
                          label={inboxImportBusy === c.id ? 'Adding…' : 'Add to Growth'}
                          variant="ghost"
                          size="sm"
                          isDisabled={inboxImportBusy !== null}
                          onClick={() => void importInboxContacts([c.id])}
                          data-testid={`growth-inbox-import-${c.id}`}
                        />
                      </li>
                    ))}
                  </ul>
                  {inboxContacts.length > 8 && (
                    <p className="ccx-growth__muted">Showing 8 of {inboxContacts.length}. Use “Add all to Growth” to import the rest.</p>
                  )}
                </section>
              )}
              <div className="ccx-growth__leads-main">
              {leadsLoading ? (
                <div className="ccx-growth__state" data-testid="growth-leads-loading">Loading leads…</div>
              ) : leads.length === 0 ? (
                <div className="ccx-growth__empty-card" data-testid="growth-leads-empty">
                  <strong>No leads here yet</strong>
                  <span>Import a CSV or paste domains to let the agent research and qualify leads.</span>
                  <Button label="Import leads" variant="primary" size="sm" onClick={openImport} data-testid="growth-leads-empty-import" />
                </div>
              ) : (
                <div className="ccx-growth__lead-table" data-testid="growth-lead-list">
                  <div className="ccx-growth__lead-head">
                    <span>Company</span>
                    <span>Contact</span>
                    <span>Status</span>
                    <span>Score</span>
                    <span>Sequence</span>
                    <span />
                  </div>
                  {leads.map((l) => (
                    <div
                      key={l.id}
                      className={`ccx-growth__lead-row${selectedLeadId === l.id ? ' is-active' : ''}`}
                      onClick={() => void openLeadDetail(l.id)}
                      data-testid={`growth-lead-${l.id}`}
                    >
                      <div className="ccx-growth__company-cell">
                        <strong>{l.company_name}</strong>
                        <span>{l.domain || l.website_url || '—'}</span>
                        <small>{l.campaign_name}</small>
                      </div>
                      <div className="ccx-growth__contact-cell">
                        <span>{l.contact_name || 'No contact yet'}</span>
                        <small>{[l.contact_title, l.contact_email].filter(Boolean).join(' · ') || 'Add a contact before sending'}</small>
                      </div>
                      <div><StatusPill status={l.status} hot={l.is_hot} /></div>
                      <div className="ccx-growth__score-cell">{l.score ?? '—'}</div>
                      <div className="ccx-growth__sequence-cell">
                        {l.sent_count ?? 0}/3 sent
                        {l.status === 'qualified' && <small>drafts ready</small>}
                      </div>
                      <div className="ccx-growth__row-actions">
                        <Button
                          label={l.status === 'qualified' ? 'Review' : 'Open'}
                          variant={l.status === 'qualified' ? 'primary' : 'ghost'}
                          size="sm"
                          onClick={(e) => { e.stopPropagation(); void openLeadDetail(l.id); }}
                          data-testid={`growth-open-lead-${l.id}`}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
              </div>
              </div>
            </div>
          )}

          {tab === 'campaigns' && (
            <div className="ccx-growth__campaigns" data-testid="growth-campaigns">
              <div className="ccx-growth__toolbar">
                <div className="ccx-growth__toolbar-end ccx-growth__toolbar-end--full">
                  <Button label="Import leads" icon={<SparklesIcon />} variant="primary" onClick={openImport} data-testid="growth-campaigns-import" />
                </div>
              </div>
              {campaigns.length === 0 ? (
                <div className="ccx-growth__empty-card" data-testid="growth-campaigns-empty">
                  <strong>No campaigns yet</strong>
                  <span>Import a CSV or paste domains to create your first outreach campaign.</span>
                  <Button label="Import leads" variant="primary" size="sm" onClick={openImport} />
                </div>
              ) : (
                <div className="ccx-growth__campaign-grid" data-testid="growth-campaigns-list">
                  {campaigns.map((c) => (
                    <div className="ccx-growth__campaign-card" key={c.id} data-testid={`growth-campaign-card-${c.id}`}>
                      <div className="ccx-growth__card-head">
                        <div>
                          <h3 className="ccx-growth__card-title">{c.name}</h3>
                          <p className="ccx-growth__card-desc">{c.channel_name || 'No mailbox selected'} · {c.lead_count ?? 0} leads</p>
                          <p className="ccx-growth__card-desc ccx-growth__campaign-schedule-summary" data-testid={`growth-campaign-schedule-summary-${c.id}`}>
                            {c.timezone || 'UTC'} · {(c.send_days?.length ? c.send_days : [1, 2, 3, 4, 5]).map((d) => WEEKDAY_OPTIONS.find((w) => w.value === d)?.label ?? d).join('/')} · {c.send_window_start || '09:00'}–{c.send_window_end || '17:00'}
                            {' · '}follow-up +{c.follow_up_delay_days ?? 3}d
                            {' · '}{c.auto_followups ? 'auto-schedule on' : 'manual schedule'}
                          </p>
                        </div>
                        {c.pending_count ? <span className="ccx-growth__pill ccx-growth__pill--warn">{c.pending_count} queued</span> : null}
                      </div>
                      <div className="ccx-growth__campaign-stats ccx-growth__campaign-stats--wide">
                        <span><em>Needs review</em><strong>{c.qualified_count ?? 0}</strong></span>
                        <span><em>Approved</em><strong>{c.approved_count ?? 0}</strong></span>
                        <span><em>Sent</em><strong>{c.sent_count ?? 0}</strong></span>
                        <span><em>Replies</em><strong>{c.replied_count ?? 0}</strong></span>
                        <span><em>Hot</em><strong>{c.hot_count ?? 0}</strong></span>
                      </div>
                      <div className="ccx-growth__campaign-actions">
                        {(c.pending_count ?? 0) > 0 && (
                          <Button
                            label={busy === `run-${c.id}` ? 'Agent working…' : 'Run agent'}
                            icon={<SparklesIcon />}
                            variant="primary"
                            size="sm"
                            isDisabled={busy === `run-${c.id}`}
                            onClick={() => void runCampaign(c)}
                            data-testid={`growth-run-campaign-${c.id}`}
                          />
                        )}
                        <Button
                          label="Open leads"
                          variant="ghost"
                          size="sm"
                          onClick={() => { setCampaignFilter(c.id); setStatusFilter('all'); setTab('leads'); }}
                          data-testid={`growth-campaign-leads-${c.id}`}
                        />
                        <Button
                          label="Edit schedule"
                          variant="ghost"
                          size="sm"
                          onClick={() => openCampaignSchedule(c)}
                          data-testid={`growth-campaign-schedule-${c.id}`}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {tab === 'calendar' && (
            <div className="ccx-growth__calendar" data-testid="growth-calendar">
              <div className="ccx-growth__calendar-head">
                <div className="ccx-growth__calendar-nav">
                  <Button label="← Prev" variant="ghost" size="sm" onClick={() => shiftCalendarMonth(-1)} data-testid="growth-calendar-prev" />
                  <h3 className="ccx-growth__card-title" data-testid="growth-calendar-title">
                    {calendarMonth.toLocaleDateString([], { month: 'long', year: 'numeric' })}
                  </h3>
                  <Button label="Today" variant="ghost" size="sm" onClick={() => { const now = new Date(); setCalendarMonth(new Date(now.getFullYear(), now.getMonth(), 1)); }} data-testid="growth-calendar-today" />
                  <Button label="Next →" variant="ghost" size="sm" onClick={() => shiftCalendarMonth(1)} data-testid="growth-calendar-next" />
                </div>
                <div className="ccx-growth__calendar-head-actions">
                  {canManageOtherCalendars && (
                    <label className="ccx-growth__calendar-agent">
                      <span className="ccx-growth__muted">Calendar</span>
                      <select
                        className="ccx-growth__select"
                        value={calendarAgentId}
                        onChange={(e) => setCalendarAgentId(e.target.value)}
                        aria-label="View calendar for"
                        data-testid="growth-calendar-agent"
                      >
                        <option value="all">All agents</option>
                        <option value="me">Me</option>
                        {teamMembers.filter((m) => m.id !== user?.id).map((m) => (
                          <option key={m.id} value={m.id}>{m.displayName || m.email}</option>
                        ))}
                      </select>
                    </label>
                  )}
                  <span className="ccx-growth__muted">Shown in your local timezone · booked meetings + approved scheduled sends</span>
                  <Button label="Block dates / Leave" variant="ghost" size="sm" onClick={openBlockDialog} data-testid="growth-calendar-block-open" />
                </div>
              </div>

              <div className="ccx-growth__booking-bar" data-testid="growth-booking-bar">
                <div>
                  <strong>{selectedCalendarAgent ? `${selectedCalendarAgent.displayName || selectedCalendarAgent.email}’s booking link` : 'Your booking link'}</strong>
                  <span className="ccx-growth__muted">
                    {selectedCalendarAgent
                      ? 'Share this so customers can book a slot on this agent’s calendar. Bookings link to their CRM record and notify the agent.'
                      : 'Share this so customers can pick a slot on your calendar. Bookings link to their CRM record and notify you.'}
                  </span>
                  <code className="ccx-growth__booking-url" data-testid="growth-booking-url">{bookingUrl || 'Loading booking link…'}</code>
                </div>
                <div className="ccx-growth__booking-actions">
                  <Button label="Copy link" variant="ghost" size="sm" isDisabled={!bookingUrl} onClick={() => void copyBookingLink()} data-testid="growth-booking-copy" />
                  <Button label="Availability" variant="primary" size="sm" onClick={openBookingSettings} data-testid="growth-booking-settings" />
                </div>
              </div>

              {calendarLoading && calendarItems.length === 0 && meetings.length === 0 ? (
                <div className="ccx-growth__state" data-testid="growth-calendar-loading">Loading calendar…</div>
              ) : (
                <div className="ccx-growth__calendar-layout">
                  <div className="ccx-growth__calendar-main">
                    <div className="ccx-growth__calendar-grid" data-testid="growth-calendar-grid">
                      {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((dow) => (
                        <div key={dow} className="ccx-growth__calendar-dow">{dow}</div>
                      ))}
                      {calendarDays.map((day) => {
                        const key = localDateKey(day);
                        const dayMeetings = meetingByDay[key] ?? [];
                        const dayEmails = calendarByDay[key] ?? [];
                        const entries = [
                          ...dayMeetings.map((m) => ({ type: 'meeting' as const, at: m.scheduled_at, meeting: m })),
                          ...dayEmails.map((e) => ({ type: 'email' as const, at: e.scheduled_at, email: e })),
                        ].sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());
                        const inMonth = day.getMonth() === calendarMonth.getMonth();
                        const dayStartMs = new Date(day.getFullYear(), day.getMonth(), day.getDate()).getTime();
                        const dayEndMs = dayStartMs + 86_400_000;
                        const dayBlocks = visibleCalendarBlocks.filter((b) =>
                          new Date(b.start_at).getTime() < dayEndMs && new Date(b.end_at).getTime() > dayStartMs);
                        return (
                          <div
                            key={key}
                            className={`ccx-growth__calendar-cell${inMonth ? '' : ' is-outside'}${key === todayKey ? ' is-today' : ''}${dayBlocks.length ? ' is-blocked' : ''}`}
                            data-testid={`growth-calendar-day-${key}`}
                          >
                            <span className="ccx-growth__calendar-daynum">{day.getDate()}</span>
                            {dayBlocks.slice(0, 2).map((b) => (
                              <span
                                key={`block-${b.id}`}
                                className="ccx-growth__calendar-block-chip"
                                title={`${b.title} · ${b.user_id ? (b.user_name || 'Agent') : 'Global'}`}
                              >
                                {b.user_id ? (b.user_name?.split(' ')[0] || 'Agent') : 'Global'} · {b.title}
                              </span>
                            ))}
                            <div className="ccx-growth__calendar-events">
                              {entries.slice(0, 3).map((entry) => entry.type === 'meeting' ? (
                                <button
                                  key={`meeting-${entry.meeting.id}`}
                                  type="button"
                                  className="ccx-growth__calendar-event ccx-growth__calendar-event--meeting"
                                  onClick={() => void loadMeetingDetail(entry.meeting.id)}
                                  title={`${entry.meeting.title} · meeting`}
                                  data-testid={`growth-calendar-meeting-${entry.meeting.id}`}
                                >
                                  {new Date(entry.meeting.scheduled_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} {entry.meeting.contact_name || entry.meeting.company_name || entry.meeting.title} · Meeting
                                </button>
                              ) : (
                                <button
                                  key={`email-${entry.email.id}`}
                                  type="button"
                                  className="ccx-growth__calendar-event"
                                  onClick={() => void openLeadDetail(entry.email.lead_id)}
                                  title={`${entry.email.company_name} · ${entry.email.step === 1 ? 'Email 1' : `Follow-up ${entry.email.step - 1}`} · ${entry.email.subject}`}
                                  data-testid={`growth-calendar-event-${entry.email.id}`}
                                >
                                  {new Date(entry.email.scheduled_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} {entry.email.company_name} · {entry.email.step === 1 ? 'Email 1' : `F${entry.email.step - 1}`}
                                </button>
                              ))}
                              {entries.length > 3 && <span className="ccx-growth__calendar-more">+{entries.length - 3} more</span>}
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    <section className="ccx-growth__card" data-testid="growth-calendar-blocks">
                      <div className="ccx-growth__card-head">
                        <div>
                          <h3 className="ccx-growth__card-title">Blocked dates &amp; leave</h3>
                          <p className="ccx-growth__card-desc">Global blocks apply to every agent (holidays/company offsites); agent blocks apply to that agent (leave/training/busy). Blocks remove booking slots and active OOO blocks auto-reply to inbound email on the shared mailbox.</p>
                        </div>
                        <Button label="Block dates / Leave" variant="primary" size="sm" onClick={openBlockDialog} data-testid="growth-calendar-block-add" />
                      </div>
                      {visibleCalendarBlocks.length === 0 ? (
                        <div className="ccx-growth__empty" data-testid="growth-calendar-blocks-empty">
                          No blocks in this range.
                        </div>
                      ) : (
                        <ul className="ccx-growth__calendar-list" data-testid="growth-calendar-block-list">
                          {visibleCalendarBlocks.map((b) => (
                            <li key={b.id} className="ccx-growth__calendar-row" data-testid={`growth-calendar-block-${b.id}`}>
                              <div>
                                <strong>
                                  {b.title}
                                  <span className="ccx-growth__block-scope"> · {b.user_id ? (b.user_name || 'Agent') : 'Global (everyone)'}</span>
                                </strong>
                                <span className="ccx-growth__muted">
                                  {formatLocalDateTime(b.start_at)} → {formatLocalDateTime(b.end_at)} · {b.kind} · {b.timezone}
                                </span>
                                <span className="ccx-growth__muted">
                                  {b.auto_reply_enabled
                                    ? `OOO auto-reply on${b.backup_user_name ? ` · backup ${b.backup_user_name}` : ''}`
                                    : 'No auto-reply'}
                                  {b.notes ? ` · ${b.notes}` : ''}
                                </span>
                              </div>
                              {canModifyBlock(b) && (
                                <Button label="Remove" variant="ghost" size="sm" onClick={() => void removeCalendarBlock(b.id)} data-testid={`growth-calendar-block-remove-${b.id}`} />
                              )}
                            </li>
                          ))}
                        </ul>
                      )}
                    </section>
                  </div>

                  <aside className="ccx-growth__calendar-side">
                    <section className="ccx-growth__card" data-testid="growth-calendar-meetings">
                      <div className="ccx-growth__card-head">
                        <div>
                          <h3 className="ccx-growth__card-title">Meetings</h3>
                          <p className="ccx-growth__card-desc">
                            {selectedCalendarAgent ? `${selectedCalendarAgent.displayName || selectedCalendarAgent.email}’s meetings` : 'Customer bookings and manually scheduled calls in this range.'}
                          </p>
                        </div>
                        <span className="ccx-growth__pill ccx-growth__pill--muted">{visibleCalendarMeetings.length} meeting{visibleCalendarMeetings.length === 1 ? '' : 's'}</span>
                      </div>
                      {visibleCalendarMeetings.length === 0 ? (
                        <div className="ccx-growth__empty" data-testid="growth-calendar-meetings-empty">
                          No meetings in this range. Copy the booking link so customers can book, or open a lead and book a meeting.
                        </div>
                      ) : (
                        <ul className="ccx-growth__calendar-list" data-testid="growth-calendar-meeting-list">
                          {visibleCalendarMeetings.map((m) => (
                            <li key={m.id} className="ccx-growth__calendar-row" data-testid={`growth-calendar-meeting-row-${m.id}`}>
                              <div>
                                <strong>{m.title}</strong>
                                <span className="ccx-growth__muted">
                                  {formatLocalDateTime(m.scheduled_at)} · {m.duration_minutes} min · {m.assigned_to_name || 'Unassigned'}
                                  {m.contact_name || m.company_name ? ` · ${m.contact_name || m.company_name}` : ''}
                                  {m.status && m.status !== 'scheduled' ? ` · ${m.status}` : ''}
                                </span>
                                <span className="ccx-growth__muted">
                                  {[m.booked_by_email || m.contact_email, m.contact_phone, m.location].filter(Boolean).join(' · ')}
                                </span>
                              </div>
                              <Button label="Open prep" variant="ghost" size="sm" onClick={() => void loadMeetingDetail(m.id)} data-testid={`growth-calendar-meeting-open-${m.id}`} />
                            </li>
                          ))}
                        </ul>
                      )}
                    </section>

                    <section className="ccx-growth__card" data-testid="growth-calendar-upcoming">
                      <div className="ccx-growth__card-head">
                        <div>
                          <h3 className="ccx-growth__card-title">Scheduled sends</h3>
                          <p className="ccx-growth__card-desc">Auto-scheduled follow-ups appear when a campaign has auto follow-ups on; manual schedules show here too.</p>
                        </div>
                        <span className="ccx-growth__pill ccx-growth__pill--muted">{calendarItems.length} scheduled</span>
                      </div>
                      {calendarItems.length === 0 ? (
                        <div className="ccx-growth__empty" data-testid="growth-calendar-empty">
                          No scheduled sends in this range. Open an approved lead draft and use Schedule, or turn on auto follow-ups in a campaign’s schedule.
                        </div>
                      ) : (
                        <ul className="ccx-growth__calendar-list" data-testid="growth-calendar-list">
                          {calendarItems.map((item) => (
                            <li key={item.id} className="ccx-growth__calendar-row" data-testid={`growth-calendar-row-${item.id}`}>
                              <div>
                                <strong>{item.company_name} · {item.step === 1 ? 'Email 1' : `Follow-up ${item.step - 1}`}</strong>
                                <span className="ccx-growth__muted">
                                  {formatLocalDateTime(item.scheduled_at)}
                                  {item.campaign_name ? ` · ${item.campaign_name}` : ''}
                                  {item.channel_name ? ` · ${item.channel_name}` : ''}
                                </span>
                                <span className="ccx-growth__muted">{item.subject}</span>
                                {item.schedule_error && <span className="ccx-growth__warn-text">Last error: {item.schedule_error}</span>}
                              </div>
                              <Button label="Open lead" variant="ghost" size="sm" onClick={() => void openLeadDetail(item.lead_id)} data-testid={`growth-calendar-open-${item.id}`} />
                            </li>
                          ))}
                        </ul>
                      )}
                    </section>
                  </aside>
                </div>
              )}
            </div>
          )}

          {tab === 'playbook' && (
            <div className="ccx-growth__playbook" data-testid="growth-playbook">
              {playbookLoading && !playbook ? (
                <div className="ccx-growth__state" data-testid="growth-playbook-loading">Loading playbook…</div>
              ) : playbookError && !playbook ? (
                <div className="ccx-growth__state ccx-growth__state--error" data-testid="growth-playbook-error">{playbookError}</div>
              ) : playbook ? (
                <>
                  <div className="ccx-growth__playbook-grid">
                    <section className="ccx-growth__card" data-testid="growth-playbook-card">
                      <div className="ccx-growth__card-head">
                        <div>
                          <h3 className="ccx-growth__card-title">Agent playbook (skills)</h3>
                          <p className="ccx-growth__card-desc">Your business context guides research, qualification and every draft. It is structured and bounded so prompts stay consistent and token use stays predictable.</p>
                        </div>
                        <Button
                          label={savingPlaybook ? 'Saving…' : 'Save playbook'}
                          variant="primary"
                          size="sm"
                          isDisabled={savingPlaybook}
                          onClick={() => void savePlaybook()}
                          data-testid="growth-playbook-save"
                        />
                      </div>
                      <div className="ccx-growth__form-grid">
                        <TextArea
                          label="Ideal customer (ICP)"
                          value={playbook.idealCustomer}
                          onChange={(v) => setPlaybook((p) => (p ? { ...p, idealCustomer: v } : p))}
                          rows={2}
                          placeholder="e.g. Multi-location dental clinics with 2+ front-desk staff"
                          data-testid="growth-playbook-ideal"
                        />
                        <TextArea
                          label="What you offer"
                          value={playbook.offer}
                          onChange={(v) => setPlaybook((p) => (p ? { ...p, offer: v } : p))}
                          rows={2}
                          placeholder="e.g. An AI front desk that answers every call and books appointments"
                          data-testid="growth-playbook-offer"
                        />
                        <TextArea
                          label="Proof points (one per line — real facts only)"
                          value={playbook.proofPoints}
                          onChange={(v) => setPlaybook((p) => (p ? { ...p, proofPoints: v } : p))}
                          rows={3}
                          placeholder={'Replies in under 30 seconds\nWorks with existing phone lines'}
                          data-testid="growth-playbook-proof"
                        />
                      </div>
                      <div className="ccx-growth__form-grid ccx-growth__form-grid--2">
                        <TextInput autoComplete="off" label="Tone / style" value={playbook.tone} onChange={(v) => setPlaybook((p) => (p ? { ...p, tone: v } : p))} placeholder="Warm, concise, no hype" data-testid="growth-playbook-tone" />
                        <TextInput autoComplete="off" label="Preferred call to action" value={playbook.cta} onChange={(v) => setPlaybook((p) => (p ? { ...p, cta: v } : p))} placeholder="Reply “demo” for a 10-minute walkthrough" data-testid="growth-playbook-cta" />
                        <TextArea
                          label="Claims / phrases to avoid (one per line or comma separated)"
                          value={playbook.bannedClaims}
                          onChange={(v) => setPlaybook((p) => (p ? { ...p, bannedClaims: v } : p))}
                          rows={2}
                          placeholder="guaranteed results, cheapest in the world"
                          data-testid="growth-playbook-banned"
                        />
                        <div className="ccx-growth__form-field">
                          <label className="ccx-templates__field-label" htmlFor="growth-playbook-language">Language</label>
                          <input
                            id="growth-playbook-language"
                            className="ccx-growth__text-input"
                            value={playbook.language}
                            onChange={(e) => setPlaybook((p) => (p ? { ...p, language: e.target.value } : p))}
                            data-testid="growth-playbook-language"
                          />
                        </div>
                        <label className="ccx-templates__field">
                          <span className="ccx-templates__field-label">AI mode</span>
                          <select
                            className="ccx-growth__select ccx-growth__select--full"
                            value={playbook.aiMode}
                            onChange={(e) => setPlaybook((p) => (p ? { ...p, aiMode: e.target.value === 'templates' ? 'templates' : 'ai' } : p))}
                            data-testid="growth-playbook-ai-mode"
                          >
                            <option value="ai">AI drafts + template fallback</option>
                            <option value="templates">Templates only (0 AI credits/tokens)</option>
                          </select>
                        </label>
                        <div className="ccx-growth__form-field">
                          <label className="ccx-templates__field-label" htmlFor="growth-playbook-cap">Daily send cap (rolling 24h)</label>
                          <input
                            id="growth-playbook-cap"
                            type="number"
                            min={1}
                            max={200}
                            className="ccx-growth__text-input"
                            value={playbook.dailySendLimit}
                            onChange={(e) => setPlaybook((p) => (p ? { ...p, dailySendLimit: Number(e.target.value) || 1 } : p))}
                            data-testid="growth-playbook-cap"
                          />
                        </div>
                      </div>
                      <div className="ccx-growth__score-config" data-testid="growth-score-config">
                        <h4>Lead scoring &amp; first email</h4>
                        <p className="ccx-growth__muted">
                          Local scoring starts at 42, adds up to 22 for a reachable site with useful detail, 12 for a contact email, 5 for a named contact, 5 for industry/location and 6 for matching site intent words, capped at 96 (and floored at 10). AI mode returns a 0-100 fit score from research and this playbook. Set the qualify threshold below, and optionally define the first email template with placeholders.
                        </p>
                        <div className="ccx-growth__form-grid ccx-growth__form-grid--2">
                          <div className="ccx-growth__form-field">
                            <label className="ccx-templates__field-label" htmlFor="growth-playbook-threshold">Qualify lead at score (0-100)</label>
                            <input
                              id="growth-playbook-threshold"
                              type="number"
                              min={0}
                              max={100}
                              className="ccx-growth__text-input"
                              value={playbook.qualifyThreshold ?? 35}
                              onChange={(e) => setPlaybook((p) => (p ? { ...p, qualifyThreshold: Math.max(0, Math.min(100, Number(e.target.value) || 0)) } : p))}
                              data-testid="growth-playbook-threshold"
                            />
                          </div>
                          <div className="ccx-growth__form-field">
                            <label className="ccx-templates__field-label" htmlFor="growth-playbook-first-subject">First email subject template (optional)</label>
                            <input
                              id="growth-playbook-first-subject"
                              className="ccx-growth__text-input"
                              value={playbook.firstEmailSubject ?? ''}
                              onChange={(e) => setPlaybook((p) => (p ? { ...p, firstEmailSubject: e.target.value } : p))}
                              placeholder="e.g. {{company}}: note on {{finding}}"
                              data-testid="growth-playbook-first-subject"
                            />
                          </div>
                        </div>
                        <TextArea
                          label="First email body template (optional)"
                          value={playbook.firstEmailBody ?? ''}
                          onChange={(v) => setPlaybook((p) => (p ? { ...p, firstEmailBody: v } : p))}
                          rows={5}
                          placeholder={'Hi {{first_name}},\n\nI looked at {{company}} and noticed {{finding}}.\n\n{{offer}} {{problem}}\n\n{{cta}} {{agenda}}\n\nBest,\n{{sender}}'}
                          data-testid="growth-playbook-first-body"
                        />
                        <p className="ccx-growth__muted">
                          Placeholders: <code>{'{{first_name}}'}</code>, <code>{'{{company}}'}</code>, <code>{'{{finding}}'}</code>, <code>{'{{evidence}}'}</code>, <code>{'{{problem}}'}</code>, <code>{'{{offer}}'}</code>, <code>{'{{proof}}'}</code>, <code>{'{{cta}}'}</code>, <code>{'{{agenda}}'}</code>, <code>{'{{sender}}'}</code>, <code>{'{{booking_link}}'}</code>. Leave blank to use the built-in specific research draft.
                        </p>
                      </div>
                    </section>

                    <section className="ccx-growth__card ccx-growth__provider-card" data-testid="growth-provider-card">
                      <div className="ccx-growth__card-head">
                        <div>
                          <h3 className="ccx-growth__card-title">Paid contact provider (Hunter.io)</h3>
                          <p className="ccx-growth__card-desc">
                            Optional paid enrichment. Connect your own Hunter.io API key so leads can find named contacts and decision makers on the company domain, or check whether a specific mailbox is deliverable. Searches and mailbox checks only run when you click the buttons, and Hunter charges your own plan credits.
                          </p>
                        </div>
                        <span className="ccx-growth__pill ccx-growth__pill--muted" data-testid="growth-hunter-status">
                          {providerStatus?.providers?.hunter?.configured
                            ? providerStatus.providers.hunter.enabled ? `Enabled · key ending ${providerStatus.providers.hunter.keyHint}` : 'Key saved, disabled'
                            : 'Not configured'}
                        </span>
                      </div>
                      <div className="ccx-growth__form-grid ccx-growth__form-grid--2">
                        <label className="ccx-growth__form-field">
                          <span className="ccx-templates__field-label">Hunter.io API key</span>
                          <input
                            type="password"
                            autoComplete="off"
                            className="ccx-growth__text-input"
                            value={hunterKey}
                            onChange={(e) => setHunterKey(e.target.value)}
                            placeholder={providerStatus?.providers?.hunter?.configured ? `Saved key ending ${providerStatus.providers.hunter.keyHint}` : 'Paste Hunter.io API key'}
                            data-testid="growth-hunter-key"
                          />
                        </label>
                        <label className="ccx-growth__notifications__pref ccx-growth__provider-check">
                          <input type="checkbox" checked={hunterEnabled} onChange={(e) => setHunterEnabled(e.target.checked)} data-testid="growth-hunter-enabled" />
                          <span><strong>Enable Hunter.io contact search</strong><span>Off by default. Enable after adding a valid key.</span></span>
                        </label>
                      </div>
                      <div className="ccx-growth__booking-actions">
                        <Button
                          label={providerSaving ? 'Saving…' : 'Save provider settings'}
                          size="sm"
                          variant="primary"
                          isDisabled={providerSaving}
                          onClick={() => void saveProviderSettings('hunter', false)}
                          data-testid="growth-provider-save"
                        />
                        {providerStatus?.providers?.hunter?.configured && (
                          <Button label="Remove key" size="sm" variant="ghost" isDisabled={providerSaving} onClick={() => void saveProviderSettings('hunter', true)} data-testid="growth-provider-clear" />
                        )}
                        <a href="https://hunter.io/pricing" target="_blank" rel="noreferrer">Hunter.io pricing</a>
                      </div>
                      <p className="ccx-growth__muted">Keys are encrypted at rest and never shown again. Hunter.io is a separate paid subscription; ConvoCX does not add a markup or call it automatically.</p>
                    </section>

                    <section className="ccx-growth__card ccx-growth__provider-card" data-testid="growth-listclean-card">
                      <div className="ccx-growth__card-head">
                        <div>
                          <h3 className="ccx-growth__card-title">Paid mailbox verification (Listclean)</h3>
                          <p className="ccx-growth__card-desc">
                            Optional pay-as-you-go mailbox check. Connect your own Listclean API key so leads can ask Listclean whether a specific email mailbox is deliverable before sending. Only runs when you click Check mailbox, and Listclean charges your own account credits.
                          </p>
                        </div>
                        <span className="ccx-growth__pill ccx-growth__pill--muted" data-testid="growth-listclean-status">
                          {providerStatus?.providers?.listclean?.configured
                            ? providerStatus.providers.listclean.enabled ? `Enabled · key ending ${providerStatus.providers.listclean.keyHint}` : 'Key saved, disabled'
                            : 'Not configured'}
                        </span>
                      </div>
                      <div className="ccx-growth__form-grid ccx-growth__form-grid--2">
                        <label className="ccx-growth__form-field">
                          <span className="ccx-templates__field-label">Listclean API key</span>
                          <input
                            type="password"
                            autoComplete="off"
                            className="ccx-growth__text-input"
                            value={listcleanKey}
                            onChange={(e) => setListcleanKey(e.target.value)}
                            placeholder={providerStatus?.providers?.listclean?.configured ? `Saved key ending ${providerStatus.providers.listclean.keyHint}` : 'Paste Listclean API key'}
                            data-testid="growth-listclean-key"
                          />
                        </label>
                        <label className="ccx-growth__notifications__pref ccx-growth__provider-check">
                          <input type="checkbox" checked={listcleanEnabled} onChange={(e) => setListcleanEnabled(e.target.checked)} data-testid="growth-listclean-enabled" />
                          <span><strong>Enable Listclean mailbox checks</strong><span>Off by default. Enable after adding a valid key.</span></span>
                        </label>
                      </div>
                      <div className="ccx-growth__booking-actions">
                        <Button
                          label={providerSaving ? 'Saving…' : 'Save Listclean settings'}
                          size="sm"
                          variant="primary"
                          isDisabled={providerSaving}
                          onClick={() => void saveProviderSettings('listclean', false)}
                          data-testid="growth-listclean-save"
                        />
                        {providerStatus?.providers?.listclean?.configured && (
                          <Button label="Remove key" size="sm" variant="ghost" isDisabled={providerSaving} onClick={() => void saveProviderSettings('listclean', true)} data-testid="growth-listclean-clear" />
                        )}
                        <Button
                          label={listcleanCleaning ? 'Cleaning leads…' : 'Clean unsent leads (up to 10 credits)'}
                          size="sm"
                          variant="ghost"
                          isDisabled={providerSaving || listcleanCleaning || !listcleanReady}
                          onClick={() => void cleanLeadsWithListclean()}
                          data-testid="growth-listclean-clean-leads"
                        />
                        <Button
                          label={listcleanBatchStarting ? 'Starting batch…' : 'Background batch clean (up to 3000)'}
                          size="sm"
                          variant="ghost"
                          isDisabled={providerSaving || listcleanBatchStarting || !listcleanReady || Boolean(listcleanBatchJob && !['completed', 'failed'].includes(listcleanBatchJob.status))}
                          onClick={() => void startBatchClean()}
                          data-testid="growth-listclean-batch-start"
                        />
                        <a href="https://listclean.xyz/pricing" target="_blank" rel="noreferrer">Listclean pricing</a>
                      </div>
                      {listcleanBatchJob && (
                        <p className="ccx-growth__muted" data-testid="growth-listclean-batch-status">
                          Batch job {listcleanBatchJob.status}
                          {listcleanBatchJob.emailCount ? ` · ${listcleanBatchJob.emailCount} email${listcleanBatchJob.emailCount === 1 ? '' : 's'}` : ''}
                          {listcleanBatchJob.status === 'completed' && listcleanBatchJob.summary
                            ? ` · ${listcleanBatchJob.summary.valid ?? 0} valid, ${listcleanBatchJob.summary.unknown ?? 0} unknown, ${listcleanBatchJob.summary.invalid ?? 0} invalid`
                            : ''}
                          {listcleanBatchJob.error ? ` · ${listcleanBatchJob.error}` : ''}
                        </p>
                      )}
                      <p className="ccx-growth__muted">Pay as you go credits, no subscription from ConvoCX. Listclean is a separate account; ConvoCX adds no markup and never calls it automatically. Batch jobs use Listclean's async batch API and poll in the background.</p>
                    </section>

                    <section className="ccx-growth__card ccx-growth__provider-card" data-testid="growth-discovery-provider-card">
                      <div className="ccx-growth__card-head">
                        <div>
                          <h3 className="ccx-growth__card-title">Discovery providers (workspace keys)</h3>
                          <p className="ccx-growth__card-desc">
                            Workspace admins can connect their own API keys for each discovery source. Keys are encrypted at rest, never shown again and only used when someone runs a discovery search. OpenStreetMap is always free with no key. Super admin can optionally set server fallback keys; a workspace key overrides the server fallback.
                          </p>
                        </div>
                        <span className="ccx-growth__pill ccx-growth__pill--muted">Workspace admin</span>
                      </div>
                      <p className="ccx-growth__muted" data-testid="growth-discovery-managed">
                        {discoveryManaged
                          ? (discoveryManaged.enabled
                            ? `Platform-managed fallback: ${discoveryManaged.used} of ${discoveryManaged.limit == null ? 'unlimited' : discoveryManaged.limit} searches used this month${discoveryManaged.limit == null ? '' : ` (${discoveryManaged.remaining ?? 0} left)`}. Workspace keys do not use platform quota.`
                            : 'Platform-managed fallback is not included in this workspace plan. Use OpenStreetMap or add workspace keys above.')
                          : 'Workspace keys are used first. Platform-managed fallback is metered per workspace when enabled.'}
                      </p>
                      <div className="ccx-growth__discovery-list">
                        {discoverProviders.filter((p) => p.key !== 'osm').map((p) => (
                          <div className="ccx-growth__discovery-row" key={p.key} data-testid={`growth-discovery-row-${p.key}`}>
                            <div className="ccx-growth__discovery-info">
                              <strong>{p.label}</strong>
                              <small>{p.note}</small>
                            </div>
                            <span className="ccx-growth__pill ccx-growth__pill--muted" data-testid={`growth-discovery-status-${p.key}`}>
                              {p.workspaceConfigured
                                ? (p.workspaceEnabled ? `Workspace key ending ${p.keyHint ?? ''}` : 'Workspace key disabled')
                                : (p.configured && p.source === 'server' ? 'Server fallback key' : 'Not configured')}
                            </span>
                            <div className="ccx-growth__discovery-controls">
                              <input
                                type="password"
                                autoComplete="off"
                                className="ccx-growth__text-input"
                                value={discoveryKeys[p.key] ?? ''}
                                onChange={(e) => setDiscoveryKeys((prev) => ({ ...prev, [p.key]: e.target.value }))}
                                placeholder={p.workspaceConfigured ? `Saved key ending ${p.keyHint ?? ''}` : `Paste ${p.label} API key`}
                                data-testid={`growth-discovery-key-${p.key}`}
                              />
                              <Button
                                label={discoverySaving === p.key ? 'Saving…' : 'Save key'}
                                size="sm"
                                variant="primary"
                                isDisabled={discoverySaving === p.key}
                                onClick={() => void saveDiscoveryProvider(p.key)}
                                data-testid={`growth-discovery-save-${p.key}`}
                              />
                              {p.workspaceConfigured && (
                                <Button
                                  label="Remove key"
                                  size="sm"
                                  variant="ghost"
                                  isDisabled={discoverySaving === p.key}
                                  onClick={() => void saveDiscoveryProvider(p.key, true)}
                                  data-testid={`growth-discovery-clear-${p.key}`}
                                />
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                      <p className="ccx-growth__muted">Separate provider accounts and usage billing apply. ConvoCX adds no markup, never calls a provider automatically and does not store provider billing.</p>
                    </section>

                    <section className="ccx-growth__card" data-testid="growth-suppressions-card">
                      <div className="ccx-growth__card-head">
                        <div>
                          <h3 className="ccx-growth__card-title">Do-not-contact list</h3>
                          <p className="ccx-growth__card-desc">Suppressed emails/domains are skipped on import and blocked at send. Opt-out replies and manual unsubscribes are added automatically.</p>
                        </div>
                        <span className="ccx-growth__pill ccx-growth__pill--muted">{suppressions.length} suppressed</span>
                      </div>
                      <div className="ccx-growth__suppression-form">
                        <TextInput autoComplete="off" label="Email" value={suppEmail} onChange={setSuppEmail} placeholder="person@company.com" data-testid="growth-suppression-email" />
                        <TextInput autoComplete="off" label="or whole domain" value={suppDomain} onChange={setSuppDomain} placeholder="company.com" data-testid="growth-suppression-domain" />
                        <label className="ccx-templates__field">
                          <span className="ccx-templates__field-label">Reason</span>
                          <select className="ccx-growth__select ccx-growth__select--full" value={suppReason} onChange={(e) => setSuppReason(e.target.value)} data-testid="growth-suppression-reason">
                            <option value="requested">Requested</option>
                            <option value="reply_unsubscribed">Unsubscribed reply</option>
                            <option value="hard_bounce">Hard bounce</option>
                            <option value="complaint">Complaint</option>
                            <option value="legal">Legal / compliance</option>
                            <option value="manual">Other</option>
                          </select>
                        </label>
                        <TextInput autoComplete="off" label="Note (optional)" value={suppNote} onChange={setSuppNote} data-testid="growth-suppression-note" />
                        <Button
                          label={addingSuppression ? 'Adding…' : 'Suppress contact'}
                          variant="primary"
                          size="sm"
                          isDisabled={addingSuppression}
                          onClick={() => void addSuppression()}
                          data-testid="growth-suppression-add"
                        />
                      </div>
                      {suppressionsLoading ? (
                        <div className="ccx-growth__empty">Loading suppression list…</div>
                      ) : suppressions.length === 0 ? (
                        <div className="ccx-growth__empty" data-testid="growth-suppressions-empty">No suppressed contacts yet. Opt-out replies will appear here automatically.</div>
                      ) : (
                        <ul className="ccx-growth__suppression-list" data-testid="growth-suppression-list">
                          {suppressions.map((s) => (
                            <li key={s.id} className="ccx-growth__suppression-row" data-testid={`growth-suppression-${s.id}`}>
                              <div>
                                <strong>{s.email || s.domain}</strong>
                                <span className="ccx-growth__muted">{s.email && s.domain ? `${s.domain} · ` : ''}{s.reason.replace(/_/g, ' ')} · {timeAgo(s.created_at)}</span>
                              </div>
                              <Button label="Remove" variant="ghost" size="sm" onClick={() => void removeSuppression(s.id)} data-testid={`growth-suppression-remove-${s.id}`} />
                            </li>
                          ))}
                        </ul>
                      )}
                    </section>
                  </div>

                  <section className="ccx-growth__card ccx-growth__guide" data-testid="growth-guide-card">
                    <h3 className="ccx-growth__card-title">How the agent works</h3>
                    <ol className="ccx-growth__guide-list">
                      <li><strong>Research is local, AI is bounded:</strong> the agent fetches your prospect’s public homepage and one relevant internal page itself (0 tokens), extracts a small text excerpt, then makes at most one small AI call per lead for qualification + 3 drafts. AI mode uses 1 credit per lead; templates mode uses 0 credits/tokens.</li>
                      <li><strong>Skills come from your playbook:</strong> the ICP, offer, proof, tone, CTA, banned claims and language above are injected into every draft and template fallback, so the agent improves by better context instead of huge prompts.</li>
                      <li><strong>Learning stays transparent:</strong> human edits, approvals and replies are recorded. Positive-reply drafts become compact style examples for future prompts, while the Insights tab shows reply rates, edits, token usage and credits.</li>
                      <li><strong>Human approval + your mailbox:</strong> nothing sends until you approve. Emails always go through the mailbox you connected in Channels (Gmail or IMAP/SMTP) — never a ConvoCX address — and replies land in the regular Inbox for a human to answer.</li>
                      <li><strong>Trust guardrails:</strong> every send checks the do-not-contact list, requires an opt-out footer + List-Unsubscribe header, blocks banned/scam phrases, respects the daily cap and requires an admin (or granted <code>growth.manage</code>) role.</li>
                    </ol>
                  </section>
                </>
              ) : null}
            </div>
          )}

          {tab === 'insights' && (
            <div className="ccx-growth__insights" data-testid="growth-insights">
              {insightsLoading && !insights ? (
                <div className="ccx-growth__state" data-testid="growth-insights-loading">Loading insights…</div>
              ) : insightsError && !insights ? (
                <div className="ccx-growth__state ccx-growth__state--error" data-testid="growth-insights-error">{insightsError}</div>
              ) : insights ? (
                <>
                  <div className="ccx-growth__insight-grid">
                    <section className="ccx-growth__card" data-testid="growth-insight-pipeline">
                      <div className="ccx-growth__card-head"><h3 className="ccx-growth__card-title">Pipeline & outcomes</h3></div>
                      <div className="ccx-growth__insight-stats">
                        <span><em>Leads</em><strong>{insights.pipeline.total_leads}</strong></span>
                        <span><em>Qualified</em><strong>{insights.pipeline.qualified}</strong></span>
                        <span><em>Contacted</em><strong>{insights.pipeline.contacted}</strong></span>
                        <span><em>Replied</em><strong>{insights.pipeline.replied}</strong></span>
                        <span><em>Reply rate</em><strong>{pct(insights.pipeline.reply_rate)}</strong></span>
                        <span><em>Hot rate</em><strong>{pct(insights.pipeline.hot_rate)}</strong></span>
                        <span><em>Unsubscribed</em><strong>{insights.pipeline.unsubscribed}</strong></span>
                        <span><em>Unsub rate</em><strong>{pct(insights.pipeline.unsubscribe_rate)}</strong></span>
                        <span><em>Bounced</em><strong>{insights.pipeline.bounced ?? 0}</strong></span>
                        <span><em>Bounce rate</em><strong>{pct(insights.pipeline.bounce_rate ?? 0)}</strong></span>
                      </div>
                    </section>

                    <section className="ccx-growth__card" data-testid="growth-insight-ai">
                      <div className="ccx-growth__card-head"><h3 className="ccx-growth__card-title">AI usage & cost</h3></div>
                      <div className="ccx-growth__insight-stats">
                        <span><em>Total tokens</em><strong>{insights.ai.total_tokens.toLocaleString()}</strong></span>
                        <span><em>Prompt / completion</em><strong>{insights.ai.prompt_tokens.toLocaleString()} / {insights.ai.completion_tokens.toLocaleString()}</strong></span>
                        <span><em>AI calls</em><strong>{insights.ai.calls}</strong></span>
                        <span><em>Token calls</em><strong>{insights.ai.token_calls}</strong></span>
                        <span><em>Template / fallback</em><strong>{insights.ai.fallback_calls}</strong></span>
                        <span><em>AI credits this month</em><strong>{insights.ai.credits_used}{insights.ai.credits_limit != null ? ` / ${insights.ai.credits_limit}` : ' (unlimited)'}</strong></span>
                      </div>
                      <p className="ccx-growth__muted">
                        Website fetching costs 0 tokens. Each AI lead sends a condensed page excerpt + playbook + up to 2 short winning examples, capped at ~1,400 output tokens. When credits/keys are unavailable or you choose Templates only, drafts fall back to local templates with 0 tokens.
                      </p>
                    </section>

                    <section className="ccx-growth__card" data-testid="growth-insight-learning">
                      <div className="ccx-growth__card-head"><h3 className="ccx-growth__card-title">How the agent learns</h3></div>
                      <p className="ccx-growth__muted">
                        {insights.drafts.edited} of {insights.drafts.total} drafts were edited by your team ({pct(insights.drafts.edit_rate)}), with {insights.drafts.total_edits} human edits recorded.
                        Research summaries, playbook rules and positive-reply examples are combined for future drafts — no model training, no hidden learning.
                      </p>
                      {insights.recent_replies.length === 0 ? (
                        <div className="ccx-growth__empty">No replies yet. Replies and edits will start shaping future drafts automatically.</div>
                      ) : (
                        <ul className="ccx-growth__reply-examples" data-testid="growth-insight-replies">
                          {insights.recent_replies.map((r) => (
                            <li key={r.id}>
                              <strong>{r.company_name}</strong>{r.is_hot ? ' · Hot' : ''}
                              <span className="ccx-growth__muted">{r.first_subject ? ` “${r.first_subject}”` : ''}{r.last_reply_at ? ` · ${timeAgo(r.last_reply_at)}` : ''}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </section>

                    <section className="ccx-growth__card" data-testid="growth-insight-safety">
                      <div className="ccx-growth__card-head"><h3 className="ccx-growth__card-title">Safety & deliverability</h3></div>
                      <div className="ccx-growth__insight-stats">
                        <span><em>Suppressed contacts</em><strong>{insights.safety.suppressed}</strong></span>
                        <span><em>Sent last 24h</em><strong>{insights.safety.sent_last_24h}</strong></span>
                        <span><em>Daily cap</em><strong>{insights.safety.daily_send_limit}</strong></span>
                        <span><em>Drafts sent</em><strong>{insights.drafts.sent}</strong></span>
                        <span><em>Hard bounces</em><strong>{insights.deliverability?.hard_bounced ?? 0}</strong></span>
                        <span><em>Soft bounces</em><strong>{insights.deliverability?.soft_bounced ?? 0}</strong></span>
                        <span><em>Bounce rate</em><strong>{pct(insights.deliverability?.bounce_rate ?? 0)}</strong></span>
                      </div>
                      <p className="ccx-growth__muted">
                        Every send requires human approval and an admin/granted role, is sent solely from your connected mailbox, passes banned/scam phrase checks, carries an opt-out footer + List-Unsubscribe header, and stops immediately on unsubscribe, reply or hard bounce. Hard bounces suppress the address automatically; soft bounces are logged for review.
                      </p>
                    </section>

                    <section className="ccx-growth__card" data-testid="growth-insight-deliverability">
                      <div className="ccx-growth__card-head">
                        <div>
                          <h3 className="ccx-growth__card-title">Deliverability by campaign</h3>
                          <p className="ccx-growth__card-desc">Reached, replied and bounced outcomes per campaign. Hard bounces come from inbound delivery failure notifications.</p>
                        </div>
                      </div>
                      {!insights.deliverability || insights.deliverability.by_campaign.length === 0 ? (
                        <div className="ccx-growth__empty">No delivered or bounced outreach yet.</div>
                      ) : (
                        <div className="ccx-growth__insight-table" data-testid="growth-insight-campaigns">
                          <div className="ccx-growth__insight-table-row ccx-growth__insight-table-row--head">
                            <span>Campaign</span><span>Reached</span><span>Replied</span><span>Bounced</span><span>Bounce rate</span>
                          </div>
                          {insights.deliverability.by_campaign.map((c) => (
                            <div className="ccx-growth__insight-table-row" key={c.campaign_id} data-testid={`growth-insight-campaign-${c.campaign_id}`}>
                              <span>{c.campaign_name}</span>
                              <span>{c.reached}</span>
                              <span>{c.replied} ({pct(c.reply_rate)})</span>
                              <span>{c.hard_bounced + c.soft_bounced}</span>
                              <span>{pct(c.bounce_rate)}</span>
                            </div>
                          ))}
                        </div>
                      )}
                      {insights.deliverability && insights.deliverability.recent_bounces.length > 0 && (
                        <ul className="ccx-growth__reply-examples" data-testid="growth-insight-bounces">
                          {insights.deliverability.recent_bounces.map((b) => (
                            <li key={b.id}>
                              <strong>{b.company_name}</strong>{' · '}{b.bounce_type === 'soft' ? 'Soft bounce' : 'Hard bounce'}
                              <span className="ccx-growth__muted">{b.contact_email ? ` · ${b.contact_email}` : ''}{b.bounce_note ? ` · ${b.bounce_note}` : ''}{b.bounced_at ? ` · ${timeAgo(b.bounced_at)}` : ''}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                      {insights.deliverability?.windows && (
                        <div className="ccx-growth__insight-stats" data-testid="growth-insight-windows">
                          <span><em>Sent 7d</em><strong>{insights.deliverability.windows.sent_7d}</strong></span>
                          <span><em>Sent 30d</em><strong>{insights.deliverability.windows.sent_30d}</strong></span>
                          <span><em>Replies 30d</em><strong>{insights.deliverability.windows.replied_30d}</strong></span>
                          <span><em>Reply rate 30d</em><strong>{pct(insights.deliverability.windows.reply_rate_30d)}</strong></span>
                          <span><em>Bounced 30d</em><strong>{insights.deliverability.windows.bounced_30d}</strong></span>
                          <span><em>Bounce rate 30d</em><strong>{pct(insights.deliverability.windows.bounce_rate_30d)}</strong></span>
                        </div>
                      )}
                      {insights.deliverability?.by_mailbox && insights.deliverability.by_mailbox.length > 0 && (
                        <div className="ccx-growth__insight-table" data-testid="growth-insight-mailboxes">
                          <div className="ccx-growth__insight-table-row ccx-growth__insight-table-row--steps ccx-growth__insight-table-row--head">
                            <span>Mailbox</span><span>Sent 7d</span><span>Sent 30d</span><span>Replied 30d</span><span>Bounce rate</span><span>Reply rate</span>
                          </div>
                          {insights.deliverability.by_mailbox.map((m) => (
                            <div className="ccx-growth__insight-table-row ccx-growth__insight-table-row--steps" key={m.channel_id} data-testid={`growth-insight-mailbox-${m.channel_id}`}>
                              <span>{m.channel_name}</span>
                              <span>{m.sent_7d}</span>
                              <span>{m.sent_30d}</span>
                              <span>{m.replied_30d}</span>
                              <span>{pct(m.bounce_rate_30d)}</span>
                              <span>{pct(m.reply_rate_30d)}</span>
                            </div>
                          ))}
                        </div>
                      )}
                      {insights.deliverability?.daily && insights.deliverability.daily.length > 0 && (
                        <div className="ccx-growth__insight-table ccx-growth__insight-table--scroll" data-testid="growth-insight-daily">
                          <div className="ccx-growth__insight-table-row ccx-growth__insight-table-row--head">
                            <span>Day</span><span>Sent</span><span>Replied</span><span>Bounced</span><span>Active</span>
                          </div>
                          {insights.deliverability.daily.map((d) => (
                            <div className="ccx-growth__insight-table-row" key={d.day} data-testid={`growth-insight-day-${d.day}`}>
                              <span>{d.day}</span>
                              <span>{d.sent}</span>
                              <span>{d.replied}</span>
                              <span>{d.bounced}</span>
                              <span>{d.sent + d.replied + d.bounced > 0 ? 'Yes' : '·'}</span>
                            </div>
                          ))}
                        </div>
                      )}
                      {insights.deliverability?.by_domain && insights.deliverability.by_domain.length > 0 && (
                        <div className="ccx-growth__insight-table" data-testid="growth-insight-domains">
                          <div className="ccx-growth__insight-table-row ccx-growth__insight-table-row--head">
                            <span>Recipient domain</span><span>Reached</span><span>Replied</span><span>Bounce rate</span><span>Reply rate</span>
                          </div>
                          {insights.deliverability.by_domain.map((d) => (
                            <div className="ccx-growth__insight-table-row" key={d.domain} data-testid={`growth-insight-domain-${d.domain}`}>
                              <span>{d.domain}</span>
                              <span>{d.reached}</span>
                              <span>{d.replied}</span>
                              <span>{pct(d.bounce_rate)}</span>
                              <span>{pct(d.reply_rate)}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </section>
                  </div>

                  <section className="ccx-growth__card" data-testid="growth-insight-ab">
                    <div className="ccx-growth__card-head">
                      <div>
                        <h3 className="ccx-growth__card-title">A/B test results</h3>
                        <p className="ccx-growth__card-desc">Email 1 subject/body variants by campaign. Applying a winner needs at least {insights.ab_test?.min_sample ?? 10} sent emails per variant.</p>
                      </div>
                    </div>
                    {!insights.ab_test || !(insights.ab_test.campaigns ?? []).length ? (
                      <div className="ccx-growth__empty">No A/B test leads yet. Enable A/B testing in a campaign schedule dialog and add a variant B subject.</div>
                    ) : (
                      <div className="ccx-growth__ab-results" data-testid="growth-insight-ab-table">
                        {(insights.ab_test.campaigns ?? []).map((camp) => (
                          <div key={camp.campaign_id} className="ccx-growth__ab-campaign" data-testid={`growth-insight-ab-campaign-${camp.campaign_id}`}>
                            <div className="ccx-growth__ab-campaign-head">
                              <strong>{camp.campaign_name}</strong>
                              <span className="ccx-growth__muted">
                                {camp.winner ? `Winner applied: variant ${camp.winner}` : camp.suggested_winner ? `Suggested winner: variant ${camp.suggested_winner}` : 'Collecting sends'}
                                {camp.subject_b ? ` · B subject: “${camp.subject_b}”` : ''}{camp.has_body_b ? ' · B body set' : ''}
                              </span>
                              {camp.can_apply_winner && camp.suggested_winner && (
                                <Button
                                  label={`Apply variant ${camp.suggested_winner} winner`}
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => void applyAbWinner(camp.campaign_id)}
                                  data-testid={`growth-insight-ab-apply-${camp.campaign_id}`}
                                />
                              )}
                            </div>
                            <div className="ccx-growth__insight-table">
                              <div className="ccx-growth__insight-table-row ccx-growth__insight-table-row--steps ccx-growth__insight-table-row--head">
                                <span>Variant</span><span>Leads</span><span>Sent</span><span>Replied</span><span>Bounce rate</span><span>Reply rate</span>
                              </div>
                              {camp.variants.map((v) => (
                                <div className="ccx-growth__insight-table-row ccx-growth__insight-table-row--steps" key={v.variant} data-testid={`growth-insight-ab-${camp.campaign_id}-${v.variant}`}>
                                  <span>Variant {v.variant}</span>
                                  <span>{v.leads}</span>
                                  <span>{v.sent}</span>
                                  <span>{v.replied}</span>
                                  <span>{pct(v.bounce_rate)}</span>
                                  <span>{pct(v.reply_rate)}</span>
                                </div>
                              ))}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </section>

                  <section className="ccx-growth__card" data-testid="growth-insight-steps">
                    <div className="ccx-growth__card-head">
                      <div>
                        <h3 className="ccx-growth__card-title">Performance by first-touch step</h3>
                        <p className="ccx-growth__card-desc">Which sequence step produced the first contact for replied leads.</p>
                      </div>
                    </div>
                    {insights.steps.length === 0 ? (
                      <div className="ccx-growth__empty">No sent outreach yet.</div>
                    ) : (
                      <div className="ccx-growth__insight-table">
                        <div className="ccx-growth__insight-table-row ccx-growth__insight-table-row--steps ccx-growth__insight-table-row--head">
                          <span>Step</span><span>Contacted</span><span>Replied</span><span>Hot</span><span>Unsubscribed</span><span>Bounced</span>
                        </div>
                        {insights.steps.map((s) => (
                          <div className="ccx-growth__insight-table-row ccx-growth__insight-table-row--steps" key={s.step} data-testid={`growth-insight-step-${s.step}`}>
                            <span>{s.step === 1 ? 'Email 1' : s.step === 2 ? 'Follow-up 1' : `Step ${s.step}`}</span>
                            <span>{s.leads_contacted}</span>
                            <span>{s.replied}</span>
                            <span>{s.hot}</span>
                            <span>{s.unsubscribed}</span>
                            <span>{s.bounced ?? 0}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </section>
                </>
              ) : null}
            </div>
          )}
        </>
      )}

      {/* Import dialog — CSV or domain list */}
      <Dialog isOpen={importOpen} onOpenChange={setImportOpen} width={640}>
        <Layout
          header={<DialogHeader title="Import leads" onOpenChange={setImportOpen} />}
          content={
            <LayoutContent>
              <div className="ccx-growth__import" data-testid="growth-import-dialog">
                <p className="ccx-growth__muted">
                  Paste a domain/website list (one per line) or upload a CSV. The agent researches public websites,
                  qualifies each lead and drafts a 3-email sequence for your approval — nothing sends automatically.
                </p>
                <TextInput autoComplete="off" label="Campaign name" value={importName} onChange={setImportName} data-testid="growth-import-campaign" />
                <label className="ccx-templates__field">
                  <span className="ccx-templates__field-label">Mailbox for sending (optional now — can be chosen at send time)</span>
                  <select className="ccx-growth__select ccx-growth__select--full" value={importChannel} onChange={(e) => setImportChannel(e.target.value)} data-testid="growth-import-mailbox">
                    <option value="">Choose later</option>
                    {mailboxes.map((m) => (
                      <option key={m.id} value={m.id} disabled={!m.connected}>{m.name}{m.connected ? '' : ' (needs reconnect)'}</option>
                    ))}
                  </select>
                </label>
                <div className="ccx-templates__tabs" data-testid="growth-import-modes">
                  <button type="button" className={importMode === 'paste' ? 'is-active' : ''} onClick={() => setImportMode('paste')} data-testid="growth-import-mode-paste">Paste / CSV / upload</button>
                  <button type="button" className={importMode === 'discover' ? 'is-active' : ''} onClick={() => setImportMode('discover')} data-testid="growth-import-mode-discover">Discover local businesses</button>
                </div>
                {importMode === 'paste' ? (
                  <>
                    <div className="ccx-growth__import-tools">
                      <Button label="Upload CSV" variant="ghost" size="sm" onClick={() => importFileRef.current?.click()} data-testid="growth-import-file-btn" />
                      <Button label="Download CSV template" variant="ghost" size="sm" onClick={downloadTemplate} data-testid="growth-import-template" />
                      <input
                        ref={importFileRef}
                        type="file"
                        accept=".csv,text/csv,.txt,text/plain"
                        style={{ display: 'none' }}
                        data-testid="growth-import-file"
                        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void loadImportFile(f); }}
                      />
                    </div>
                    <TextArea
                      label="Domains / websites or CSV"
                      value={importText}
                      onChange={setImportText}
                      rows={7}
                      placeholder={'harborphysio.com\nbrightsmile.co\n\nor CSV: company,domain,name,email,title,location,industry'}
                      data-testid="growth-import-text"
                    />
                    <div className="ccx-growth__import-preview" data-testid="growth-import-preview">
                      {parsedImportRows.length > 0
                        ? `${parsedImportRows.length} lead${parsedImportRows.length === 1 ? '' : 's'} detected`
                        : 'No leads detected yet — paste domains or a CSV with a header row.'}
                    </div>
                    <div className="ccx-channels__cred-actions">
                      <Button label="Cancel" variant="ghost" onClick={() => setImportOpen(false)} />
                      <Button
                        label={importing ? 'Importing & researching…' : `Import & run agent${parsedImportRows.length ? ` (${parsedImportRows.length})` : ''}`}
                        variant="primary"
                        isDisabled={importing || parsedImportRows.length === 0}
                        onClick={() => void submitImport()}
                        data-testid="growth-import-submit"
                      />
                    </div>
                  </>
                ) : (
                  <div className="ccx-growth__discover" data-testid="growth-discover-panel">
                    <p className="ccx-growth__muted">Local business discovery returns businesses with a public website or email, then imports and researches them like any other lead. OpenStreetMap is free; Google Places needs a server API key and Google billing applies.</p>
                    <div className="ccx-growth__form-field">
                      <label className="ccx-templates__field-label" htmlFor="growth-discover-provider">Discovery source</label>
                      <select
                        id="growth-discover-provider"
                        className="ccx-growth__select"
                        value={discoverProvider}
                        onChange={(e) => setDiscoverProvider(e.target.value as 'osm' | 'google_places' | 'foursquare' | 'apollo' | 'brave_search' | 'companies_house')}
                        data-testid="growth-discover-provider"
                      >
                        {discoverProviders.map((p) => (
                          <option key={p.key} value={p.key} disabled={!p.configured}>
                            {p.label}{p.configured ? '' : ' (not configured on server)'}
                          </option>
                        ))}
                      </select>
                      <small className="ccx-growth__muted">{discoverProviders.find((p) => p.key === discoverProvider)?.note}</small>
                    </div>
                    <div className="ccx-growth__form-grid ccx-growth__form-grid--2">
                      <div className="ccx-growth__form-field">
                        <label className="ccx-templates__field-label">Business type / keyword</label>
                        <input className="ccx-growth__text-input" value={discoverQuery} onChange={(e) => setDiscoverQuery(e.target.value)} placeholder="dentists, accountants, clinics..." data-testid="growth-discover-query" />
                      </div>
                      <div className="ccx-growth__form-field">
                        <label className="ccx-templates__field-label">Location</label>
                        <input className="ccx-growth__text-input" value={discoverLocation} onChange={(e) => setDiscoverLocation(e.target.value)} placeholder="Lagos, London, Abuja..." data-testid="growth-discover-location" />
                      </div>
                    </div>
                    <div className="ccx-growth__discover-row">
                      <label className="ccx-growth__form-field">
                        <span className="ccx-templates__field-label">Radius (km)</span>
                        <input type="number" min={1} max={50} className="ccx-growth__text-input" value={discoverRadius} onChange={(e) => setDiscoverRadius(e.target.value)} data-testid="growth-discover-radius" />
                      </label>
                      <Button label={discoverLoading ? 'Searching…' : 'Search OpenStreetMap'} variant="ghost" isDisabled={discoverLoading} onClick={() => void searchBusinesses()} data-testid="growth-discover-search" />
                    </div>
                    {discoverError && <p className="ccx-growth__warn-text" role="alert" data-testid="growth-discover-error">{discoverError}</p>}
                    {discovered.length > 0 && (
                      <div className="ccx-growth__discover-results" data-testid="growth-discover-results">
                        {discovered.map((c, i) => {
                          const key = discoveredKey(c, i);
                          return (
                            <label key={key} className="ccx-growth__discover-item">
                              <input type="checkbox" checked={discoveredSelected[key] !== false} onChange={(e) => setDiscoveredSelected((p) => ({ ...p, [key]: e.target.checked }))} data-testid={`growth-discover-item-${i}`} />
                              <span>
                                <strong>{c.companyName}</strong>
                                <small>{[c.websiteUrl || c.contactEmail, c.industry, c.location].filter(Boolean).join(' · ')}</small>
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    )}
                    {discoverAttribution && <small className="ccx-growth__muted" data-testid="growth-discover-attribution">{discoverAttribution}</small>}
                    <div className="ccx-channels__cred-actions">
                      <Button label="Cancel" variant="ghost" onClick={() => setImportOpen(false)} />
                      <Button
                        label={importing ? 'Importing & researching…' : `Import & run discovered${discovered.length ? ` (${Object.values(discoveredSelected).filter(Boolean).length})` : ''}`}
                        variant="primary"
                        isDisabled={importing || discovered.length === 0}
                        onClick={() => void submitDiscovered()}
                        data-testid="growth-discover-import"
                      />
                    </div>
                  </div>
                )}
              </div>
            </LayoutContent>
          }
        />
      </Dialog>

      {/* Campaign schedule dialog — timezone, window, days, auto follow-ups */}
      <Dialog isOpen={scheduleCampaign !== null} onOpenChange={(open) => { if (!open) setScheduleCampaign(null); }} width={580}>
        <Layout
          header={<DialogHeader title={scheduleCampaign ? `Schedule · ${scheduleCampaign.name}` : 'Campaign schedule'} onOpenChange={(open) => { if (!open) setScheduleCampaign(null); }} />}
          content={
            <LayoutContent>
              <div className="ccx-growth__campaign-schedule" data-testid="growth-campaign-schedule-dialog">
                <p className="ccx-growth__muted">
                  Auto-scheduled follow-ups only send drafts a human already approved, inside these days/hours in the campaign timezone.
                  Any reply or unsubscribe stops the sequence, and the daily send cap + compliance checks still apply.
                </p>
                <div className="ccx-growth__form-grid ccx-growth__form-grid--2">
                  <div className="ccx-growth__form-field">
                    <label className="ccx-templates__field-label" htmlFor="growth-schedule-timezone">Timezone (IANA)</label>
                    <input
                      id="growth-schedule-timezone"
                      list="growth-tz-suggestions"
                      className="ccx-growth__text-input"
                      value={scheduleForm.timezone}
                      onChange={(e) => setScheduleForm((f) => ({ ...f, timezone: e.target.value }))}
                      placeholder="Africa/Lagos"
                      data-testid="growth-campaign-timezone"
                    />
                    <datalist id="growth-tz-suggestions">
                      {TIMEZONE_SUGGESTIONS.map((tz) => <option key={tz} value={tz} />)}
                    </datalist>
                  </div>
                  <div className="ccx-growth__form-field">
                    <label className="ccx-templates__field-label" htmlFor="growth-schedule-delay">Follow-up delay (days)</label>
                    <input
                      id="growth-schedule-delay"
                      type="number"
                      min={0}
                      max={60}
                      className="ccx-growth__text-input"
                      value={scheduleForm.followUpDelayDays}
                      onChange={(e) => setScheduleForm((f) => ({ ...f, followUpDelayDays: Math.max(0, Math.min(60, Number(e.target.value) || 0)) }))}
                      data-testid="growth-campaign-delay"
                    />
                  </div>
                  <div className="ccx-growth__form-field">
                    <label className="ccx-templates__field-label" htmlFor="growth-schedule-start">Send window start (HH:MM)</label>
                    <input
                      id="growth-schedule-start"
                      className="ccx-growth__text-input"
                      value={scheduleForm.sendWindowStart}
                      onChange={(e) => setScheduleForm((f) => ({ ...f, sendWindowStart: e.target.value }))}
                      placeholder="09:00"
                      data-testid="growth-campaign-window-start"
                    />
                  </div>
                  <div className="ccx-growth__form-field">
                    <label className="ccx-templates__field-label" htmlFor="growth-schedule-end">Send window end (HH:MM)</label>
                    <input
                      id="growth-schedule-end"
                      className="ccx-growth__text-input"
                      value={scheduleForm.sendWindowEnd}
                      onChange={(e) => setScheduleForm((f) => ({ ...f, sendWindowEnd: e.target.value }))}
                      placeholder="17:00"
                      data-testid="growth-campaign-window-end"
                    />
                  </div>
                </div>
                <div className="ccx-growth__form-field">
                  <span className="ccx-templates__field-label">Send days</span>
                  <div className="ccx-growth__weekday-picker">
                    {WEEKDAY_OPTIONS.map((w) => (
                      <label key={w.value} className={`ccx-growth__weekday${scheduleForm.sendDays.includes(w.value) ? ' is-active' : ''}`}>
                        <input
                          type="checkbox"
                          checked={scheduleForm.sendDays.includes(w.value)}
                          onChange={() => toggleScheduleDay(w.value)}
                          data-testid={`growth-campaign-day-${w.value}`}
                        />
                        {w.label}
                      </label>
                    ))}
                  </div>
                </div>
                <label className="ccx-growth__toggle-row">
                  <input
                    type="checkbox"
                    checked={scheduleForm.autoFollowups}
                    onChange={(e) => setScheduleForm((f) => ({ ...f, autoFollowups: e.target.checked }))}
                    data-testid="growth-campaign-auto-followups"
                  />
                  <span>
                    <strong>Automatically schedule approved follow-ups</strong>
                    <small>After Email 1/Follow-up 1 sends, schedule the next approved draft at the delay + next allowed window.</small>
                  </span>
                </label>
                <div className="ccx-growth__form-field ccx-growth__ab-config" data-testid="growth-campaign-ab">
                  <label className="ccx-growth__toggle-row">
                    <input
                      type="checkbox"
                      checked={scheduleForm.abTestEnabled}
                      onChange={(e) => setScheduleForm((f) => ({ ...f, abTestEnabled: e.target.checked }))}
                      data-testid="growth-campaign-ab-enabled"
                    />
                    <span>
                      <strong>A/B test Email 1 subject &amp; body</strong>
                      <small>Variant A uses the generated Email 1 subject. Variant B uses the alternate subject below for a deterministic share of leads.</small>
                    </span>
                  </label>
                  {scheduleForm.abTestEnabled && (
                    <>
                    <div className="ccx-growth__ab-fields">
                      <label className="ccx-growth__form-field">
                        <span className="ccx-templates__field-label">Variant B Email 1 subject</span>
                        <input
                          className="ccx-growth__text-input"
                          value={scheduleForm.abSubjectB}
                          onChange={(e) => setScheduleForm((f) => ({ ...f, abSubjectB: e.target.value }))}
                          placeholder="Alternate subject for variant B"
                          data-testid="growth-campaign-ab-subject"
                        />
                      </label>
                      <label className="ccx-growth__form-field ccx-growth__ab-split">
                        <span className="ccx-templates__field-label">Variant B share %</span>
                        <input
                          type="number"
                          min={5}
                          max={95}
                          className="ccx-growth__text-input"
                          value={scheduleForm.abSplitPercent}
                          onChange={(e) => setScheduleForm((f) => ({ ...f, abSplitPercent: Math.max(5, Math.min(95, Number(e.target.value) || 50)) }))}
                          data-testid="growth-campaign-ab-split"
                        />
                      </label>
                    </div>
                    <TextArea
                      label="Variant B Email 1 body (optional — uses {{first_name}}, {{company}}, {{finding}}, {{offer}}, {{cta}}, {{sender}}, {{booking_link}})"
                      value={scheduleForm.abBodyB}
                      onChange={(v) => setScheduleForm((f) => ({ ...f, abBodyB: v }))}
                      rows={4}
                      placeholder="Optional alternate Email 1 body for variant B. Leave blank to test only the subject."
                      data-testid="growth-campaign-ab-body"
                    />
                    <TextInput
                      autoComplete="off"
                      label="Variant B Follow-up 1 subject (optional)"
                      value={scheduleForm.abFollowupSubjectB}
                      onChange={(v) => setScheduleForm((f) => ({ ...f, abFollowupSubjectB: v }))}
                      placeholder="Alternate Follow-up 1 subject for variant B"
                      data-testid="growth-campaign-ab-followup-subject"
                    />
                    <TextArea
                      label="Variant B Follow-up 1 body (optional — same placeholders)"
                      value={scheduleForm.abFollowupBodyB}
                      onChange={(v) => setScheduleForm((f) => ({ ...f, abFollowupBodyB: v }))}
                      rows={3}
                      placeholder="Optional alternate Follow-up 1 body for variant B."
                      data-testid="growth-campaign-ab-followup-body"
                    />
                    <TextInput
                      autoComplete="off"
                      label="Variant B Follow-up 2 subject (optional)"
                      value={scheduleForm.abFollowup2SubjectB}
                      onChange={(v) => setScheduleForm((f) => ({ ...f, abFollowup2SubjectB: v }))}
                      placeholder="Alternate Follow-up 2 subject for variant B"
                      data-testid="growth-campaign-ab-followup2-subject"
                    />
                    <TextArea
                      label="Variant B Follow-up 2 body (optional — same placeholders)"
                      value={scheduleForm.abFollowup2BodyB}
                      onChange={(v) => setScheduleForm((f) => ({ ...f, abFollowup2BodyB: v }))}
                      rows={3}
                      placeholder="Optional alternate Follow-up 2 body for variant B."
                      data-testid="growth-campaign-ab-followup2-body"
                    />
                    <label className="ccx-growth__toggle-row">
                      <input
                        type="checkbox"
                        checked={scheduleForm.abAutoWinner}
                        onChange={(e) => setScheduleForm((f) => ({ ...f, abAutoWinner: e.target.checked }))}
                        data-testid="growth-campaign-ab-auto-winner"
                      />
                      <span>
                        <strong>Apply winner automatically</strong>
                        <small>When each variant has at least 10 sends, automatically use the higher reply-rate variant for future leads. Historical A/B labels stay intact.</small>
                      </span>
                    </label>
                    </>
                  )}
                  <small>Changing or disabling the test updates unedited Email 1 drafts; human-edited drafts are never overwritten. Variant B body applies to newly generated drafts. Results appear in Insights.</small>
                </div>
                <div className="ccx-growth__form-field" data-testid="growth-campaign-mailboxes">
                  <span className="ccx-templates__field-label">Sending mailboxes & warm-up</span>
                  {scheduleMailboxesLoading ? (
                    <small>Loading connected mailboxes…</small>
                  ) : scheduleMailboxes.length === 0 ? (
                    <small>No connected email mailboxes yet. Connect one in Channels first.</small>
                  ) : (
                    <div className="ccx-growth__mailbox-list">
                      {scheduleMailboxes.map((m) => (
                        <div className="ccx-growth__mailbox-row" key={m.channelId} data-testid={`growth-campaign-mailbox-${m.channelId}`}>
                          <label className="ccx-growth__mailbox-check">
                            <input
                              type="checkbox"
                              checked={m.selected}
                              onChange={(e) => updateScheduleMailbox(m.channelId, { selected: e.target.checked })}
                              data-testid={`growth-campaign-mailbox-toggle-${m.channelId}`}
                            />
                            <span>
                              <strong>{m.name}</strong>
                              <small>{m.sentLast24h} sent / 24h{m.selected && m.warmupEnabled && m.effectiveDailyCap != null ? ` · warm-up cap ${m.effectiveDailyCap} (day ${m.warmupDay})` : ''}</small>
                            </span>
                          </label>
                          {m.selected && (
                            <div className="ccx-growth__warmup-row">
                              <label className="ccx-growth__warmup-toggle">
                                <input
                                  type="checkbox"
                                  checked={m.warmupEnabled}
                                  onChange={(e) => updateScheduleMailbox(m.channelId, { warmupEnabled: e.target.checked })}
                                  data-testid={`growth-campaign-warmup-toggle-${m.channelId}`}
                                />
                                Warm-up
                              </label>
                              {m.warmupEnabled && (
                                <>
                                  <label>Start <input type="number" min={1} max={500} value={m.warmupStartLimit} onChange={(e) => updateScheduleMailbox(m.channelId, { warmupStartLimit: Math.max(1, Math.min(500, Number(e.target.value) || 1)) })} data-testid={`growth-campaign-warmup-start-${m.channelId}`} /></label>
                                  <label>Step/day <input type="number" min={0} max={200} value={m.warmupStep} onChange={(e) => updateScheduleMailbox(m.channelId, { warmupStep: Math.max(0, Math.min(200, Number(e.target.value) || 0)) })} data-testid={`growth-campaign-warmup-step-${m.channelId}`} /></label>
                                  <label>Max <input type="number" min={1} max={2000} value={m.warmupMax} onChange={(e) => updateScheduleMailbox(m.channelId, { warmupMax: Math.max(1, Math.min(2000, Number(e.target.value) || 1)) })} data-testid={`growth-campaign-warmup-max-${m.channelId}`} /></label>
                                </>
                              )}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                  <small>New first-touch emails rotate across selected mailboxes by fewest sends in the last 24h. Follow-ups stay on the thread mailbox. Warm-up daily cap grows from Start + day × Step up to Max; capped mailboxes wait.</small>
                </div>
                <div className="ccx-channels__cred-actions">
                  <Button label="Cancel" variant="ghost" onClick={() => setScheduleCampaign(null)} />
                  <Button
                    label={savingCampaignSchedule ? 'Saving…' : 'Save schedule'}
                    variant="primary"
                    isDisabled={savingCampaignSchedule}
                    onClick={() => void saveCampaignSchedule()}
                    data-testid="growth-campaign-schedule-save"
                  />
                </div>
              </div>
            </LayoutContent>
          }
        />
      </Dialog>

      {/* Calendar block / leave / out-of-office dialog */}
      <Dialog isOpen={blockDialogOpen} onOpenChange={setBlockDialogOpen} width={620}>
        <Layout
          header={<DialogHeader title="Block dates / agent leave" onOpenChange={setBlockDialogOpen} />}
          content={
            <LayoutContent>
              <div className="ccx-growth__campaign-schedule" data-testid="growth-block-dialog">
                <p className="ccx-growth__muted">
                  Blocking a date removes matching booking slots. Choose <strong>Everyone (global)</strong> for holidays/company closure or an agent for leave/training.
                  When OOO auto-reply is on, customers emailing the shared mailbox while the block is active get one automatic reply (12h per conversation) from the agent’s display name.
                </p>
                <div className="ccx-growth__form-grid ccx-growth__form-grid--2">
                  <label className="ccx-templates__field">
                    <span className="ccx-templates__field-label">Applies to</span>
                    <select className="ccx-growth__select ccx-growth__select--full" value={blockForm.scope} onChange={(e) => setBlockForm((f) => ({ ...f, scope: e.target.value }))} data-testid="growth-block-scope">
                      <option value="me">Only me</option>
                      {canManageOtherCalendars && <option value="global">Everyone (global)</option>}
                      {teamMembers.map((m) => (
                        <option key={m.id} value={m.id}>{m.displayName || m.email}{m.email ? ` · ${m.email}` : ''}</option>
                      ))}
                    </select>
                  </label>
                  <label className="ccx-templates__field">
                    <span className="ccx-templates__field-label">Type</span>
                    <select className="ccx-growth__select ccx-growth__select--full" value={blockForm.kind} onChange={(e) => changeBlockKind(e.target.value)} data-testid="growth-block-kind">
                      <option value="leave">Agent leave</option>
                      <option value="holiday">Holiday / closure</option>
                      <option value="training">Training</option>
                      <option value="blocked">Busy / blocked</option>
                    </select>
                  </label>
                </div>
                <TextInput autoComplete="off" label="Title" value={blockForm.title} onChange={(v) => setBlockForm((f) => ({ ...f, title: v }))} placeholder="e.g. Annual leave — Ada" data-testid="growth-block-title" />
                <div className="ccx-growth__form-grid ccx-growth__form-grid--2">
                  <div className="ccx-growth__form-field">
                    <label className="ccx-templates__field-label" htmlFor="growth-block-start">Start</label>
                    <input id="growth-block-start" type="datetime-local" className="ccx-growth__text-input" value={blockForm.startAt} onChange={(e) => setBlockForm((f) => ({ ...f, startAt: e.target.value }))} data-testid="growth-block-start" />
                  </div>
                  <div className="ccx-growth__form-field">
                    <label className="ccx-templates__field-label" htmlFor="growth-block-end">End</label>
                    <input id="growth-block-end" type="datetime-local" className="ccx-growth__text-input" value={blockForm.endAt} onChange={(e) => setBlockForm((f) => ({ ...f, endAt: e.target.value }))} data-testid="growth-block-end" />
                  </div>
                  <div className="ccx-growth__form-field">
                    <label className="ccx-templates__field-label" htmlFor="growth-block-timezone">Timezone</label>
                    <input id="growth-block-timezone" list="growth-block-tz" className="ccx-growth__text-input" value={blockForm.timezone} onChange={(e) => setBlockForm((f) => ({ ...f, timezone: e.target.value }))} data-testid="growth-block-timezone" />
                    <datalist id="growth-block-tz">{TIMEZONE_SUGGESTIONS.map((tz) => <option key={tz} value={tz} />)}</datalist>
                  </div>
                  <div className="ccx-growth__form-field">
                    <label className="ccx-templates__field-label" htmlFor="growth-block-backup">Backup agent (optional)</label>
                    <select id="growth-block-backup" className="ccx-growth__select ccx-growth__select--full" value={blockForm.backupUserId} onChange={(e) => changeBlockBackup(e.target.value)} data-testid="growth-block-backup">
                      <option value="">No backup</option>
                      {teamMembers.map((m) => <option key={m.id} value={m.id}>{m.displayName || m.email}</option>)}
                    </select>
                  </div>
                </div>
                <label className="ccx-growth__toggle-row">
                  <input type="checkbox" checked={blockForm.autoReplyEnabled} onChange={(e) => setBlockForm((f) => ({ ...f, autoReplyEnabled: e.target.checked }))} data-testid="growth-block-auto-reply" />
                  <span>
                    <strong>Out-of-office auto-reply on inbound email</strong>
                    <small>Shared mailbox replies use the assigned agent’s display name and mention the return date/backup. One auto-reply per conversation per 12h.</small>
                  </span>
                </label>
                {blockForm.autoReplyEnabled && (
                  <div className="ccx-growth__form-field">
                    <label className="ccx-templates__field-label" htmlFor="growth-block-auto-message">Auto-reply message (prefilled by block type, signed by agent)</label>
                    <textarea id="growth-block-auto-message" className="ccx-growth__text-input" rows={5} value={blockForm.autoReplyMessage} onChange={(e) => setBlockForm((f) => ({ ...f, autoReplyMessage: e.target.value }))} placeholder={'Leave blank to use the default OOO message. Placeholders: {{agent_name}}, {{return_date}}, {{backup_name}}'} data-testid="growth-block-auto-message" />
                  </div>
                )}
                <div className="ccx-channels__cred-actions">
                  <Button label="Cancel" variant="ghost" onClick={() => setBlockDialogOpen(false)} />
                  <Button label={savingBlock ? 'Saving…' : 'Save block'} variant="primary" isDisabled={savingBlock} onClick={() => void saveCalendarBlock()} data-testid="growth-block-save" />
                </div>
              </div>
            </LayoutContent>
          }
        />
      </Dialog>

      {/* Booking link availability dialog */}
      <Dialog isOpen={bookingDialogOpen} onOpenChange={setBookingDialogOpen} width={620}>
        <Layout
          header={<DialogHeader title="Booking availability" onOpenChange={setBookingDialogOpen} />}
          content={
            <LayoutContent>
              <div className="ccx-growth__campaign-schedule" data-testid="growth-booking-dialog">
                <p className="ccx-growth__muted">
                  Customers opening your booking link only see slots inside these days/hours in your timezone.
                  Existing meetings are blocked automatically; new bookings link to their CRM contact and notify you.
                </p>
                <div className="ccx-growth__form-grid ccx-growth__form-grid--2">
                  <div className="ccx-growth__form-field">
                    <label className="ccx-templates__field-label" htmlFor="growth-booking-timezone">Timezone (IANA)</label>
                    <input id="growth-booking-timezone" list="growth-booking-tz-suggestions" className="ccx-growth__text-input" value={bookingForm.timezone} onChange={(e) => setBookingForm((f) => ({ ...f, timezone: e.target.value }))} data-testid="growth-booking-timezone" />
                    <datalist id="growth-booking-tz-suggestions">
                      {TIMEZONE_SUGGESTIONS.map((tz) => <option key={tz} value={tz} />)}
                    </datalist>
                  </div>
                  <div className="ccx-growth__form-field">
                    <label className="ccx-templates__field-label" htmlFor="growth-booking-slot">Slot length (minutes)</label>
                    <input id="growth-booking-slot" type="number" min={10} max={240} className="ccx-growth__text-input" value={bookingForm.slotMinutes} onChange={(e) => setBookingForm((f) => ({ ...f, slotMinutes: Math.max(10, Math.min(240, Number(e.target.value) || 30)) }))} data-testid="growth-booking-slot-minutes" />
                  </div>
                  <div className="ccx-growth__form-field">
                    <label className="ccx-templates__field-label" htmlFor="growth-booking-start">Window start (HH:MM)</label>
                    <input id="growth-booking-start" className="ccx-growth__text-input" value={bookingForm.windowStart} onChange={(e) => setBookingForm((f) => ({ ...f, windowStart: e.target.value }))} data-testid="growth-booking-window-start" />
                  </div>
                  <div className="ccx-growth__form-field">
                    <label className="ccx-templates__field-label" htmlFor="growth-booking-end">Window end (HH:MM)</label>
                    <input id="growth-booking-end" className="ccx-growth__text-input" value={bookingForm.windowEnd} onChange={(e) => setBookingForm((f) => ({ ...f, windowEnd: e.target.value }))} data-testid="growth-booking-window-end" />
                  </div>
                </div>
                <div className="ccx-growth__form-field">
                  <span className="ccx-templates__field-label">Available days</span>
                  <div className="ccx-growth__weekday-picker">
                    {WEEKDAY_OPTIONS.map((w) => (
                      <label key={w.value} className={`ccx-growth__weekday${bookingForm.availDays.includes(w.value) ? ' is-active' : ''}`}>
                        <input type="checkbox" checked={bookingForm.availDays.includes(w.value)} onChange={() => toggleBookingDay(w.value)} data-testid={`growth-booking-day-${w.value}`} />
                        {w.label}
                      </label>
                    ))}
                  </div>
                </div>
                <label className="ccx-growth__toggle-row">
                  <input type="checkbox" checked={bookingForm.active} onChange={(e) => setBookingForm((f) => ({ ...f, active: e.target.checked }))} data-testid="growth-booking-active" />
                  <span>
                    <strong>Booking link active</strong>
                    <small>Turn off to stop new public bookings while keeping existing meetings.</small>
                  </span>
                </label>
                <div className="ccx-growth__booking-url-row">
                  <code className="ccx-growth__booking-url">{bookingUrl}</code>
                  <Button label="Copy link" variant="ghost" size="sm" isDisabled={!bookingUrl} onClick={() => void copyBookingLink()} data-testid="growth-booking-dialog-copy" />
                </div>
                <div className="ccx-channels__cred-actions">
                  <Button label="Cancel" variant="ghost" onClick={() => setBookingDialogOpen(false)} />
                  <Button label={savingBookingLink ? 'Saving…' : 'Save availability'} variant="primary" isDisabled={savingBookingLink} onClick={() => void saveBookingLink()} data-testid="growth-booking-save" />
                </div>
              </div>
            </LayoutContent>
          }
        />
      </Dialog>

      {/* Meeting prep dialog — customer record pulled up before calling/messaging */}
      <Dialog
        isOpen={meetingDetailId != null}
        onOpenChange={(open) => { if (!open) { setMeetingDetailId(null); setMeetingDetail(null); } }}
        width={880}
      >
        <Layout
          header={<DialogHeader title={meetingDetail ? `Meeting prep · ${meetingDetail.meeting.title}` : 'Meeting prep'} onOpenChange={(open) => { if (!open) { setMeetingDetailId(null); setMeetingDetail(null); } }} />}
          content={
            <LayoutContent>
              {meetingDetailLoading && !meetingDetail ? (
                <div className="ccx-growth__state" data-testid="growth-meeting-prep-loading">Loading meeting prep…</div>
              ) : !meetingDetail ? (
                <div className="ccx-growth__state">Could not load this meeting.</div>
              ) : (
                <div className="ccx-growth__meeting-prep" data-testid="growth-meeting-prep">
                  <div className="ccx-growth__meeting-prep-head">
                    <div>
                      <strong>{meetingDetail.meeting.contact_name || meetingDetail.meeting.company_name || meetingDetail.meeting.booked_by_name || 'Customer'}</strong>
                      <span className="ccx-growth__muted">
                        {formatLocalDateTime(meetingDetail.meeting.scheduled_at)} · {meetingDetail.meeting.duration_minutes} min · {meetingDetail.meeting.timezone}
                        {' · '}Assigned to {meetingDetail.meeting.assigned_to_name || 'Unassigned'}
                        {meetingDetail.meeting.location ? ` · ${meetingDetail.meeting.location}` : ''}
                      </span>
                    </div>
                    <div className="ccx-growth__pills">
                      <span className={`ccx-growth__pill ccx-growth__pill--${meetingDetail.meeting.status === 'scheduled' ? 'info' : meetingDetail.meeting.status === 'completed' ? 'good' : 'muted'}`}>
                        {meetingDetail.meeting.status.replace('_', ' ')}
                      </span>
                      <span className="ccx-growth__pill ccx-growth__pill--muted">{meetingDetail.meeting.source === 'booking_link' ? 'Booked via link' : 'Manual'}</span>
                    </div>
                  </div>

                  <div className="ccx-growth__meeting-prep-actions">
                    {prepPhone && (
                      <button
                        type="button"
                        className="ccx-growth__action-link"
                        onClick={() => launchSoftphone(prepPhone)}
                        data-testid="growth-meeting-prep-call"
                      >Call {prepPhone}</button>
                    )}
                    {prepConversationId && (
                      <Button label="Open Inbox conversation" variant="primary" size="sm" onClick={() => openInboxConversation(prepConversationId)} data-testid="growth-meeting-prep-inbox" />
                    )}
                    {meetingDetail.meeting.status === 'scheduled' && (
                      <>
                        <Button label={meetingActionBusy === 'status-completed' ? 'Saving…' : 'Mark completed'} variant="ghost" size="sm" isDisabled={meetingActionBusy !== null} onClick={() => void setMeetingStatus('completed')} data-testid="growth-meeting-complete" />
                        <Button label={meetingActionBusy === 'status-cancelled' ? 'Cancelling…' : 'Cancel meeting'} variant="ghost" size="sm" isDisabled={meetingActionBusy !== null} onClick={() => void setMeetingStatus('cancelled')} data-testid="growth-meeting-cancel" />
                      </>
                    )}
                  </div>

                  <div className="ccx-growth__detail-grid">
                    <div className="ccx-growth__detail-main">
                      <div className="ccx-growth__section" data-testid="growth-meeting-customer-record">
                        <h4>Customer record</h4>
                        <div className="ccx-growth__prep-facts">
                          <span><em>Name</em><strong>{String(prepContact?.name || meetingDetail.meeting.contact_name || meetingDetail.meeting.booked_by_name || '—')}</strong></span>
                          <span><em>Email</em><strong>{prepEmail || '—'}</strong></span>
                          <span><em>Phone / WhatsApp</em><strong>{prepPhone || '—'}</strong></span>
                          <span><em>Company</em><strong>{String(prepLead?.company_name || meetingDetail.meeting.company_name || '—')}</strong></span>
                          <span><em>Lifecycle</em><strong>{String(prepContact?.lifecycle_stage || '—')}</strong></span>
                          <span><em>Lead status</em><strong>{String(prepLead?.status || meetingDetail.meeting.lead_status || '—')}</strong></span>
                          <span><em>Fit score</em><strong>{prepLead?.score != null ? String(prepLead.score) : '—'}</strong></span>
                          <span><em>Lead source</em><strong>{String(prepLead?.source || prepContact?.lead_source || '—')}</strong></span>
                        </div>
                        {meetingDetail.meeting.notes && <p className="ccx-growth__summary">Customer note: {meetingDetail.meeting.notes}</p>}
                      </div>

                      {(prepResearch?.summary || prepFitReasons.length > 0) && (
                        <div className="ccx-growth__section">
                          <h4>Why the agent picked this customer</h4>
                          {Boolean(prepResearch?.summary) && <p className="ccx-growth__summary">{String(prepResearch?.summary)}</p>}
                          {prepFitReasons.length > 0 && (
                            <ul className="ccx-growth__reasons">
                              {prepFitReasons.map((r, i) => <li key={i}>{r}</li>)}
                            </ul>
                          )}
                        </div>
                      )}

                      {meetingDetail.drafts.length > 0 && (
                        <div className="ccx-growth__section">
                          <h4>Outreach history</h4>
                          <ul className="ccx-growth__prep-drafts">
                            {meetingDetail.drafts.map((d) => (
                              <li key={d.id}>
                                <strong>{d.step === 1 ? 'Email 1' : `Follow-up ${d.step - 1}`}</strong>
                                <span>{d.subject}</span>
                                <span className="ccx-growth__muted">{d.status}{d.sent_at ? ` · ${timeAgo(d.sent_at)}` : d.scheduled_at ? ` · scheduled ${formatLocalDateTime(d.scheduled_at)}` : ''}</span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}

                      <div className="ccx-growth__section">
                        <h4>Recent activity</h4>
                        {meetingDetail.activities.length === 0 ? (
                          <p className="ccx-growth__muted">No activity yet.</p>
                        ) : (
                          <ul className="ccx-growth__activity ccx-growth__activity--compact" data-testid="growth-meeting-prep-activity">
                            {meetingDetail.activities.map((a) => (
                              <li key={a.id}>
                                <span className="ccx-growth__activity-dot" aria-hidden="true" />
                                <div>
                                  <span className="ccx-growth__activity-detail">{a.detail || a.type}</span>
                                  <span className="ccx-growth__activity-meta">{timeAgo(a.created_at)}</span>
                                </div>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    </div>

                    <aside className="ccx-growth__detail-side">
                      <div className="ccx-growth__section" data-testid="growth-meeting-reschedule-section">
                        <h4>Move meeting</h4>
                        <div className="ccx-growth__form-field">
                          <label className="ccx-templates__field-label" htmlFor="growth-meeting-reschedule">New date &amp; time</label>
                          <input id="growth-meeting-reschedule" type="datetime-local" className="ccx-growth__text-input" value={meetingRescheduleAt} onChange={(e) => setMeetingRescheduleAt(e.target.value)} data-testid="growth-meeting-reschedule-at" />
                        </div>
                        <Button label={meetingActionBusy === 'reschedule' ? 'Rescheduling…' : 'Reschedule meeting'} size="sm" variant="ghost" isDisabled={!meetingRescheduleAt || meetingActionBusy !== null} onClick={() => void rescheduleMeeting()} data-testid="growth-meeting-reschedule" />
                      </div>

                      <div className="ccx-growth__section" data-testid="growth-meeting-reassign-section">
                        <h4>Reassign meeting &amp; customer</h4>
                        <p className="ccx-growth__muted">Use this when an agent is sick, on leave or resigns. The meeting, CRM contact, lead owner and linked Inbox conversation move to the new agent; shared-mailbox replies will use the new owner’s display name.</p>
                        {canReassign ? (
                          <>
                            <div className="ccx-growth__form-field">
                              <label className="ccx-templates__field-label" htmlFor="growth-meeting-reassign-to">New agent</label>
                              <select id="growth-meeting-reassign-to" className="ccx-growth__select ccx-growth__select--full" value={reassignTo} onChange={(e) => setReassignTo(e.target.value)} data-testid="growth-meeting-reassign-to">
                                <option value="">Choose teammate</option>
                                {teamMembers.map((m) => (
                                  <option key={m.id} value={m.id}>{m.displayName || m.email}{m.email ? ` · ${m.email}` : ''}</option>
                                ))}
                              </select>
                            </div>
                            <div className="ccx-growth__form-field">
                              <label className="ccx-templates__field-label" htmlFor="growth-meeting-reassign-reason">Reason (optional)</label>
                              <input id="growth-meeting-reassign-reason" className="ccx-growth__text-input" value={reassignReason} onChange={(e) => setReassignReason(e.target.value)} placeholder="e.g. Agent on sick leave" data-testid="growth-meeting-reassign-reason" />
                            </div>
                            <Button label={meetingActionBusy === 'reassign' ? 'Reassigning…' : 'Reassign meeting'} size="sm" variant="primary" isDisabled={!reassignTo || meetingActionBusy !== null} onClick={() => void reassignCurrentMeeting()} data-testid="growth-meeting-reassign-submit" />
                          </>
                        ) : (
                          <p className="ccx-growth__muted" data-testid="growth-meeting-reassign-restricted">Only a supervisor or workspace admin can reassign this meeting and customer.</p>
                        )}
                      </div>
                    </aside>
                  </div>
                </div>
              )}
            </LayoutContent>
          }
        />
      </Dialog>

      {/* Lead review / sequence / activity dialog */}
      <Dialog
        isOpen={selectedLeadId != null}
        onOpenChange={(open) => { if (!open) { setSelectedLeadId(null); setDetail(null); } }}
        width={880}
      >
        <Layout
          header={<DialogHeader title={detail?.lead.company_name ? `Lead · ${detail.lead.company_name}` : 'Lead review'} onOpenChange={(open) => { if (!open) { setSelectedLeadId(null); setDetail(null); } }} />}
          content={
            <LayoutContent>
              {detailLoading && !detail ? (
                <div className="ccx-growth__state">Loading lead…</div>
              ) : !detail ? (
                <div className="ccx-growth__state">Could not load this lead.</div>
              ) : (
                <div className="ccx-growth__detail" data-testid="growth-lead-dialog">
                  <div className="ccx-growth__detail-head">
                    <div className="ccx-growth__detail-title">
                      <div>
                        <strong>{detail.lead.company_name}</strong>
                        <span>
                          {detail.lead.domain || detail.lead.website_url || 'No website'}
                          {detail.lead.website_url && (
                            <> · <a href={detail.lead.website_url} target="_blank" rel="noreferrer">Open site ↗</a></>
                          )}
                        </span>
                      </div>
                      <div className="ccx-growth__detail-score">
                        <span className="ccx-growth__score">{detail.lead.score ?? '—'}</span>
                        <small>fit score</small>
                      </div>
                    </div>
                    <div className="ccx-growth__detail-actions">
                      <StatusPill status={detail.lead.status} hot={detail.lead.is_hot} />
                      {detail.lead.status === 'qualified' && (
                        <>
                          <Button
                            label={busy === `approve-${detail.lead.id}` ? 'Approving…' : 'Approve & prepare sequence'}
                            variant="primary"
                            size="sm"
                            isDisabled={busy === `approve-${detail.lead.id}` || !detail.lead.contact_email}
                            onClick={() => void approveLead(detail.lead.id)}
                            data-testid="growth-approve-lead"
                          />
                          <Button
                            label="Dismiss"
                            variant="ghost"
                            size="sm"
                            isDisabled={busy === `reject-${detail.lead.id}`}
                            onClick={() => void rejectLead(detail.lead.id)}
                            data-testid="growth-reject-lead"
                          />
                        </>
                      )}
                      {detail.lead.status === 'approved' && (
                        <Button label="Dismiss" variant="ghost" size="sm" onClick={() => void rejectLead(detail.lead.id)} data-testid="growth-reject-lead" />
                      )}
                      {detail.lead.status === 'contacted' && (
                        <Button label="Unsubscribe" variant="ghost" size="sm" onClick={() => void unsubscribeLead(detail.lead.id)} data-testid="growth-unsubscribe-lead" />
                      )}
                      {detail.lead.conversation_id && (
                        <Button
                          label="Open in Inbox"
                          variant="ghost"
                          size="sm"
                          onClick={() => openInboxConversation(detail.lead.conversation_id)}
                          data-testid="growth-open-inbox"
                        />
                      )}
                    </div>
                  </div>

                  {detail.lead.status === 'replied' && (
                    <div className="ccx-growth__notice ccx-growth__notice--good" data-testid="growth-replied-notice">
                      Replied{detail.lead.is_hot ? ' · Hot lead' : ''} — follow-ups stopped. Continue the conversation in Inbox.
                      {detail.lead.conversation_id && (
                        <Button label="Answer in Inbox" variant="primary" size="sm" onClick={() => openInboxConversation(detail.lead.conversation_id)} data-testid="growth-answer-inbox" />
                      )}
                    </div>
                  )}
                  {detail.lead.status === 'unsubscribed' && (
                    <div className="ccx-growth__notice ccx-growth__notice--warn">Unsubscribed — no further sequence emails will be sent.</div>
                  )}
                  {detail.lead.bounce_paused_at && (
                    <div className="ccx-growth__notice ccx-growth__notice--warn" data-testid="growth-soft-bounce-paused-notice">
                      Sequence paused after {detail.lead.soft_bounce_count ?? 3} soft bounces in 14 days{detail.lead.bounce_note ? ` · ${detail.lead.bounce_note}` : ''}. Update the email address to reset the mailbox check and resume the sequence.
                    </div>
                  )}
                  {detail.lead.status === 'bounced' && (
                    <div className="ccx-growth__notice ccx-growth__notice--warn" data-testid="growth-bounced-notice">
                      Hard bounce{detail.lead.bounce_note ? ` · ${detail.lead.bounce_note}` : ''} — follow-ups stopped and the address was added to the do-not-contact list. Update the email and remove the suppression before contacting them again.
                    </div>
                  )}
                  {detail.lead.status === 'rejected' && (
                    <div className="ccx-growth__notice ccx-growth__notice--warn">Not a fit / dismissed. You can adjust the contact details and re-run research if needed.</div>
                  )}

                  <div className="ccx-growth__detail-grid">
                    <div className="ccx-growth__detail-main">
                      <div className="ccx-growth__section">
                        <h4>Why the agent picked it</h4>
                        {detail.lead.research?.summary && <p className="ccx-growth__summary">{String(detail.lead.research.summary)}</p>}
                        {(detail.lead.fit_reasons ?? []).length > 0 ? (
                          <ul className="ccx-growth__reasons">
                            {(detail.lead.fit_reasons ?? []).map((r, i) => <li key={i}>{r}</li>)}
                          </ul>
                        ) : (
                          <p className="ccx-growth__muted">No qualification reasons stored yet.</p>
                        )}
                        {detail.lead.research?.title && (
                          <p className="ccx-growth__research-meta">
                            Source: <a href={detail.lead.research.url || detail.lead.website_url || '#'} target="_blank" rel="noreferrer">{detail.lead.research.title}</a>
                          </p>
                        )}
                        {(detailResearchHeadings.length > 0 || detailResearchDescription || detailResearchExcerpt || detail.lead.research?.note || detailDecisionMakers.length > 0) && (
                          <div className="ccx-growth__research-box" data-testid="growth-research-facts">
                            <strong>Website research used for Email 1</strong>
                            {detailResearchHeadings.length > 0 ? (
                              <p><em>Headings:</em> {detailResearchHeadings.slice(0, 3).join(' · ')}</p>
                            ) : null}
                            {detailResearchDescription ? <p><em>Meta description:</em> {detailResearchDescription}</p> : null}
                            {detailResearchExcerpt ? <p><em>Page excerpt:</em> {detailResearchExcerpt.slice(0, 220)}…</p> : null}
                            {detail.lead.research?.note ? <p className="ccx-growth__warn-text" data-testid="growth-research-note">{detail.lead.research.note}</p> : null}
                            {detailDecisionMakers.length > 0 && (
                              <div className="ccx-growth__decision-makers" data-testid="growth-decision-makers">
                                <em>Decision makers found</em>
                                {detailDecisionMakers.slice(0, 5).map((dm, i) => (
                                  <div key={`${dm.name}-${i}`} data-testid={`growth-decision-maker-${i}`}>
                                    <span><strong>{dm.name}</strong> · {dm.title}</span>
                                    <a
                                      href={`https://www.linkedin.com/search/results/all/?keywords=${encodeURIComponent(`${dm.name} ${detail.lead.company_name}`)}`}
                                      target="_blank"
                                      rel="noreferrer"
                                    >Find on LinkedIn</a>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        )}
                        <details className="ccx-growth__score-breakdown" data-testid="growth-score-breakdown" open={Boolean(detailScoreBreakdown)}>
                          <summary>How this fit score was calculated</summary>
                          {detailScoreBreakdown && detailScoreBreakdown.length > 0 ? (
                            <ul>
                              {detailScoreBreakdown.map((r, i) => (
                                <li key={i}><span>{r.label}</span><strong>{r.points > 0 ? `+${r.points}` : String(r.points)}</strong></li>
                              ))}
                            </ul>
                          ) : (
                            <p className="ccx-growth__muted">The AI reviewer scored fit from 0 to 100 using the website research, contact details and playbook.</p>
                          )}
                          <p className="ccx-growth__muted" data-testid="growth-score-threshold">
                            Total fit score: {detail.lead.score ?? '—'}/100. Leads at {detailQualifyThreshold} or above qualify. Change the threshold, scoring context and first email template in Playbook.
                          </p>
                        </details>
                        {detail.lead.research_error && <p className="ccx-growth__warn-text">Research note: {detail.lead.research_error}</p>}
                      </div>

                      <div className="ccx-growth__section">
                        <div className="ccx-growth__section-head">
                          <h4>What this lead gets</h4>
                          <span className="ccx-growth__muted">
                            Editable 3-email sequence
                            {(detail.lead.status === 'new' || detail.lead.status === 'qualified' || detail.lead.status === 'rejected') && (
                              <Button
                                label={busy === `research-${detail.lead.id}` ? 'Researching…' : 'Refresh research & drafts'}
                                size="sm"
                                variant="ghost"
                                isDisabled={busy === `research-${detail.lead.id}`}
                                onClick={() => void refreshResearch(detail.lead.id)}
                                data-testid="growth-refresh-research"
                              />
                            )}
                          </span>
                        </div>
                        {detail.drafts.length === 0 ? (
                          <div className="ccx-growth__empty">
                            No drafts yet.{' '}
                            {(detail.lead.status === 'new' || detail.lead.status === 'qualified' || detail.lead.status === 'rejected') && (
                              <Button label="Run research & draft" size="sm" variant="primary" onClick={() => void refreshResearch(detail.lead.id)} data-testid="growth-run-lead" />
                            )}
                          </div>
                        ) : (
                          <>
                            <div className="ccx-growth__sequence-tabs" role="tablist" aria-label="Sequence drafts">
                              {detail.drafts.map((d) => (
                                <button
                                  key={d.id}
                                  type="button"
                                  role="tab"
                                  aria-selected={activeDraft?.id === d.id}
                                  className={`ccx-growth__sequence-tab${activeDraft?.id === d.id ? ' is-active' : ''}`}
                                  onClick={() => setActiveStep(d.step)}
                                  data-testid={`growth-draft-tab-${d.step}`}
                                >
                                  {d.step === 1 ? 'Email 1' : d.step === 2 ? 'Follow-up 1' : 'Follow-up 2'}
                                  <small>{d.status === 'sent' ? 'Sent' : d.status === 'approved' ? 'Approved' : d.status === 'skipped' ? 'Skipped' : 'Draft'}</small>
                                </button>
                              ))}
                            </div>
                            {activeDraft && (
                              <div className="ccx-growth__draft" data-testid="growth-draft-editor">
                                {activeDraft.step === 1 && isLegacyGenericDraft(activeDraft) && (
                                  <div className="ccx-growth__notice ccx-growth__notice--warn" data-testid="growth-legacy-draft-warning">
                                    This Email 1 uses the older generic template and does not mention a concrete website finding. Refresh research and drafts to replace it.
                                    <Button
                                      label={busy === `research-${detail.lead.id}` ? 'Researching…' : 'Refresh research & drafts'}
                                      size="sm"
                                      variant="primary"
                                      isDisabled={busy === `research-${detail.lead.id}`}
                                      onClick={() => void refreshResearch(detail.lead.id, 'Research refreshed and drafts regenerated')}
                                      data-testid="growth-legacy-refresh"
                                    />
                                  </div>
                                )}
                                {activeDraft.step === 1 && (detailResearchHeadings.length > 0 || detailResearchDescription || detailResearchExcerpt) && (
                                  <p className="ccx-growth__draft-research" data-testid="growth-draft-research-used">
                                    <strong>Research used:</strong>{' '}
                                    {[
                                      detailResearchHeadings[0] ? `heading “${detailResearchHeadings[0]}”` : '',
                                      detailResearchDescription || detailResearchExcerpt.slice(0, 140) || '',
                                    ].filter(Boolean).join(' · ')}
                                  </p>
                                )}
                                <TextInput
                                  autoComplete="off"
                                  label="Subject"
                                  value={activeEdit.subject}
                                  onChange={(v) => setDraftEdits((prev) => ({ ...prev, [activeDraft.id]: { ...activeEdit, subject: v } }))}
                                  isDisabled={activeDraft.status === 'sent' || activeDraft.status === 'skipped'}
                                  data-testid="growth-draft-subject"
                                />
                                <TextArea
                                  label="Body"
                                  value={activeEdit.body}
                                  onChange={(v) => setDraftEdits((prev) => ({ ...prev, [activeDraft.id]: { ...activeEdit, body: v } }))}
                                  rows={11}
                                  isDisabled={activeDraft.status === 'sent' || activeDraft.status === 'skipped'}
                                  data-testid="growth-draft-body"
                                />
                                <div className="ccx-growth__draft-actions">
                                  {activeDraft.status !== 'sent' && activeDraft.status !== 'skipped' && (
                                    <Button
                                      label={busy === `save-draft-${activeDraft.id}` ? 'Saving…' : 'Save draft'}
                                      variant="ghost"
                                      size="sm"
                                      isDisabled={busy === `save-draft-${activeDraft.id}`}
                                      onClick={() => void saveDraft(activeDraft)}
                                      data-testid="growth-draft-save"
                                    />
                                  )}
                                  {activeDraft.status === 'sent' && (
                                    <span className="ccx-growth__sent-note" data-testid="growth-draft-sent">
                                      Sent {timeAgo(activeDraft.sent_at)}{detail.lead.conversation_id ? ' · replies appear in Inbox' : ''}
                                    </span>
                                  )}
                                  {activeDraft.status === 'draft' && (
                                    <span className="ccx-growth__muted">
                                      {detail.lead.status === 'qualified' ? 'Approve this lead to unlock sending.' : 'Draft is ready to approve.'}
                                    </span>
                                  )}
                                  {activeDraft.status === 'approved' && (
                                    <span className="ccx-growth__draft-send">
                                      <select
                                        className="ccx-growth__select"
                                        value={mailboxId}
                                        onChange={(e) => setMailboxId(e.target.value)}
                                        aria-label="Send from mailbox"
                                        data-testid="growth-send-mailbox"
                                      >
                                        {mailboxes.length === 0 && <option value="">No mailbox connected</option>}
                                        {mailboxes.map((m) => (
                                          <option key={m.id} value={m.id} disabled={!m.connected}>{m.name}{m.connected ? '' : ' (reconnect)'}</option>
                                        ))}
                                      </select>
                                      <Button
                                        label={busy === `send-draft-${activeDraft.id}` ? 'Sending…' : `Send ${activeDraft.step === 1 ? 'Email 1' : activeDraft.step === 2 ? 'Follow-up 1' : 'Follow-up 2'}`}
                                        variant="primary"
                                        size="sm"
                                        isDisabled={!mailboxId || busy === `send-draft-${activeDraft.id}`}
                                        onClick={() => void sendDraft(activeDraft)}
                                        data-testid="growth-draft-send"
                                      />
                                    </span>
                                  )}
                                </div>
                                {activeDraft.status === 'approved' && (
                                  <div className="ccx-growth__draft-schedule" data-testid="growth-draft-schedule-row">
                                    <div className="ccx-growth__draft-schedule-head">
                                      <strong>Scheduled send</strong>
                                      {activeDraft.scheduled_at ? (
                                        <span className="ccx-growth__schedule-badge" data-testid="growth-draft-scheduled-note">
                                          Scheduled {formatLocalDateTime(activeDraft.scheduled_at)}
                                        </span>
                                      ) : (
                                        <span className="ccx-growth__muted">Book this approved email for later, or send it now.</span>
                                      )}
                                    </div>
                                    <div className="ccx-growth__draft-schedule-controls">
                                      <input
                                        type="datetime-local"
                                        className="ccx-growth__text-input ccx-growth__schedule-input"
                                        value={scheduleWhen}
                                        onChange={(e) => setScheduleWhen(e.target.value)}
                                        aria-label="Schedule date and time"
                                        data-testid="growth-draft-schedule-at"
                                      />
                                      <Button
                                        label={busy === `schedule-${activeDraft.id}` ? 'Scheduling…' : activeDraft.scheduled_at ? 'Reschedule' : 'Schedule send'}
                                        variant="ghost"
                                        size="sm"
                                        isDisabled={!scheduleWhen || busy === `schedule-${activeDraft.id}`}
                                        onClick={() => void scheduleDraft(activeDraft, scheduleWhen)}
                                        data-testid="growth-draft-schedule"
                                      />
                                      {activeDraft.scheduled_at && (
                                        <Button
                                          label="Cancel schedule"
                                          variant="ghost"
                                          size="sm"
                                          isDisabled={busy === `schedule-${activeDraft.id}`}
                                          onClick={() => void scheduleDraft(activeDraft, null)}
                                          data-testid="growth-draft-unschedule"
                                        />
                                      )}
                                    </div>
                                    {activeDraft.schedule_error && (
                                      <p className="ccx-growth__warn-text" data-testid="growth-draft-schedule-error">Last scheduled send error: {activeDraft.schedule_error}</p>
                                    )}
                                  </div>
                                )}
                                {!connectedMailbox && activeDraft.status === 'approved' && (
                                  <p className="ccx-growth__warn-text">
                                    No connected email mailbox. <a href="#/channels">Connect an email channel</a> before sending.
                                  </p>
                                )}
                              </div>
                            )}
                          </>
                        )}
                      </div>
                    </div>

                    <aside className="ccx-growth__detail-side">
                      <div className="ccx-growth__section">
                        <h4>Contact</h4>
                        <p className={`ccx-growth__sending-email${detail.lead.contact_email ? '' : ' is-missing'}`} data-testid="growth-sending-email">
                          {detail.lead.contact_email
                            ? <>Emails send to: <strong>{detail.lead.contact_email}</strong></>
                            : 'No business email found yet. Add the email below (or pick one found on the website) before approving and sending.'}
                        </p>
                        <div className={`ccx-growth__email-verify is-${emailStatus || 'unverified'}`} data-testid="growth-email-verification">
                          <span className="ccx-growth__verify-pill" data-testid="growth-email-status">{emailStatusLabel}</span>
                          {detail.lead.email_status_note && <small data-testid="growth-email-status-note">{detail.lead.email_status_note}</small>}
                          <Button
                            label={emailVerifying ? 'Verifying…' : 'Verify email'}
                            size="sm"
                            variant="ghost"
                            isDisabled={!detail.lead.contact_email || emailVerifying || emailDirtyForVerify}
                            onClick={() => void verifyLeadEmail()}
                            data-testid="growth-verify-email"
                          />
                          <Button
                            label={mailboxVerifying ? 'Checking mailbox…' : mailboxProviderLabel ? `Check mailbox (${mailboxProviderLabel})` : 'Check mailbox'}
                            size="sm"
                            variant="ghost"
                            isDisabled={!detail.lead.contact_email || mailboxVerifying || emailDirtyForVerify || !mailboxProvider}
                            onClick={() => void verifyLeadMailbox()}
                            data-testid="growth-verify-mailbox"
                          />
                          {mailboxProviders.length > 1 && (
                            <select
                              className="ccx-growth__select"
                              value={mailboxProvider}
                              onChange={(e) => setMailboxProviderChoice(e.target.value === 'hunter' ? 'hunter' : 'listclean')}
                              aria-label="Mailbox verification provider"
                              data-testid="growth-mailbox-provider"
                            >
                              <option value="listclean">Listclean</option>
                              <option value="hunter">Hunter.io</option>
                            </select>
                          )}
                          {emailDirtyForVerify && <small>Save lead details first to verify the new address.</small>}
                          <small data-testid="growth-mailbox-hint">
                            {mailboxProvider
                              ? `Free check tests format and mail server. Check mailbox asks ${mailboxProviderLabel} (your paid credits) whether the specific inbox is deliverable; catch-all domains stay risky.`
                              : 'Optional mailbox-level bounce check needs Hunter.io or Listclean connected in Playbook. Free check does not probe the specific inbox.'}
                          </small>
                        </div>
                        {detailResearchEmails.length > 0 && (
                          <div className="ccx-growth__found-emails" data-testid="growth-research-emails">
                            <span>Emails found on the public website (company domain and free inboxes):</span>
                            {detailResearchEmails.map((email) => (
                              <button
                                key={email}
                                type="button"
                                onClick={() => setEditContact((p) => ({ ...p, email }))}
                                data-testid={`growth-use-email-${email}`}
                              >
                                {email}{isFreeInboxEmail(email) ? ' · free inbox' : ''}
                              </button>
                            ))}
                            <small>Click one to fill the Email field, then save lead details. Free inboxes are kept because many genuine small businesses and email-service prospects use Gmail or Yahoo.</small>
                          </div>
                        )}
                        <div className="ccx-growth__enrich" data-testid="growth-enrich">
                          <Button
                            label={enrichBusy ? 'Searching Hunter.io…' : 'Find more contacts (Hunter.io)'}
                            size="sm"
                            variant="ghost"
                            isDisabled={enrichBusy || !hunterReady}
                            onClick={() => void enrichContacts()}
                            data-testid="growth-enrich-contacts"
                          />
                          {!hunterReady && (
                            <small data-testid="growth-enrich-not-configured">Connect and enable Hunter.io in Growth → Playbook to run paid contact search.</small>
                          )}
                          {hunterReady && <small>Uses your Hunter.io API key and your own Hunter plan credits.</small>}
                          {enrichError && <p className="ccx-growth__warn-text" role="alert" data-testid="growth-enrich-error">{enrichError}</p>}
                          {enrichCandidates.length > 0 && (
                            <div className="ccx-growth__enrich-candidates" data-testid="growth-enrich-candidates">
                              {enrichCandidates.map((c) => (
                                <div key={c.email} data-testid={`growth-enrich-candidate-${c.email}`}>
                                  <span>
                                    <strong>{c.name}</strong>
                                    {c.position ? ` · ${c.position}` : ''}
                                    {' · '}{c.email}
                                    {c.confidence != null ? ` · ${c.confidence}% confidence` : ''}
                                    {c.decisionMaker ? ' · Decision maker' : ''}
                                  </span>
                                  <Button
                                    label="Use"
                                    size="sm"
                                    variant="ghost"
                                    onClick={() => {
                                      setEditContact((p) => ({
                                        ...p,
                                        email: c.email,
                                        ...(c.firstName || c.lastName ? { name: [c.firstName, c.lastName].filter(Boolean).join(' ') } : {}),
                                        ...(c.position ? { title: c.position } : {}),
                                      }));
                                      toast({ body: 'Candidate filled below. Save lead details, then verify email.' });
                                    }}
                                    data-testid={`growth-enrich-use-${c.email}`}
                                  />
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                        <div className="ccx-growth__edit-grid">
                          <TextInput autoComplete="off" label="Name" value={editContact.name} onChange={(v) => setEditContact((p) => ({ ...p, name: v }))} data-testid="growth-edit-name" />
                          <TextInput autoComplete="off" label="Title" value={editContact.title} onChange={(v) => setEditContact((p) => ({ ...p, title: v }))} data-testid="growth-edit-title" />
                          <TextInput autoComplete="off" label="Email" value={editContact.email} onChange={(v) => setEditContact((p) => ({ ...p, email: v }))} data-testid="growth-edit-email" />
                          <TextInput autoComplete="off" label="Company" value={editContact.company} onChange={(v) => setEditContact((p) => ({ ...p, company: v }))} data-testid="growth-edit-company" />
                        </div>
                        <Button label={busy === 'save-contact' ? 'Saving…' : 'Save lead details'} size="sm" variant="ghost" isDisabled={busy === 'save-contact'} onClick={() => void saveContact()} data-testid="growth-contact-save" />
                        <div className="ccx-growth__linkedin-assist" data-testid="growth-linkedin-assist">
                          <strong>LinkedIn (manual outreach)</strong>
                          <div>
                            {detailLinkedInUrl && (
                              <a href={detailLinkedInUrl} target="_blank" rel="noreferrer" data-testid="growth-linkedin-company">Open company LinkedIn</a>
                            )}
                            {detailLinkedInSearch && (
                              <a href={detailLinkedInSearch} target="_blank" rel="noreferrer" data-testid="growth-linkedin-search">Find contact on LinkedIn</a>
                            )}
                          </div>
                          <small>LinkedIn does not allow automated cold DMs through its standard API. Use these links for manual outreach; email sequences stay in ConvoCX.</small>
                          <div className="ccx-growth__linkedin-log" data-testid="growth-linkedin-touch">
                            <div className="ccx-growth__linkedin-log-row">
                              <label>
                                <span>Method</span>
                                <select value={linkedinMethod} onChange={(e) => setLinkedinMethod(e.target.value as 'connection' | 'message' | 'inmail' | 'other')} data-testid="growth-linkedin-method">
                                  <option value="connection">Connection request</option>
                                  <option value="message">Message</option>
                                  <option value="inmail">InMail</option>
                                  <option value="other">Other</option>
                                </select>
                              </label>
                              <label>
                                <span>Follow-up reminder (optional)</span>
                                <input type="datetime-local" value={linkedinFollowUp} onChange={(e) => setLinkedinFollowUp(e.target.value)} data-testid="growth-linkedin-followup" />
                              </label>
                            </div>
                            <label>
                              <span>What did you send or say?</span>
                              <textarea rows={2} value={linkedinNote} onChange={(e) => setLinkedinNote(e.target.value)} placeholder="e.g. Sent connection note mentioning the clinic booking idea" data-testid="growth-linkedin-note" />
                            </label>
                            <Button
                              label={linkedinBusy ? 'Logging…' : 'Log LinkedIn touch'}
                              size="sm"
                              variant="primary"
                              isDisabled={linkedinBusy}
                              onClick={() => void logLinkedInTouch()}
                              data-testid="growth-linkedin-touch-save"
                            />
                          </div>
                        </div>
                        <div className="ccx-growth__registry-links" data-testid="growth-registry-links">
                          <strong>Business registration lookup</strong>
                          <div>
                            <a href="https://search.cac.gov.ng/" target="_blank" rel="noreferrer" data-testid="growth-registry-cac">CAC Nigeria</a>
                            <a href={`https://find-and-update.company-information.service.gov.uk/search?q=${registryQuery}`} target="_blank" rel="noreferrer" data-testid="growth-registry-uk">UK Companies House</a>
                            <a href={`https://opencorporates.com/companies?q=${registryQuery}`} target="_blank" rel="noreferrer" data-testid="growth-registry-open">OpenCorporates</a>
                            <a href={`https://www.sec.gov/cgi-bin/browse-edgar?company=${registryQuery}&type=10-K&action=getcompany`} target="_blank" rel="noreferrer" data-testid="growth-registry-sec">SEC EDGAR (US public)</a>
                          </div>
                          <div>
                            <Button
                              label={registrySearching ? 'Searching registry…' : 'Deep search UK registry'}
                              size="sm"
                              variant="ghost"
                              isDisabled={registrySearching}
                              onClick={() => void runRegistrySearch()}
                              data-testid="growth-registry-deep"
                            />
                          </div>
                          {registryError && <p className="ccx-growth__warn-text" role="alert" data-testid="growth-registry-error">{registryError}</p>}
                          {registryResult && (
                            <div className="ccx-growth__registry-results" data-testid="growth-registry-results">
                              {!registryResult.configured ? (
                                <p>{registryResult.notes?.[0] || 'Deep registry search needs a free Companies House API key.'}</p>
                              ) : registryResult.matches.length === 0 ? (
                                <p>No Companies House matches found. Try the official links above.</p>
                              ) : registryResult.matches.map((m) => (
                                <div key={`${m.number}-${m.name}`} className="ccx-growth__registry-match" data-testid={`growth-registry-match-${m.number}`}>
                                  <strong>{m.name}</strong>
                                  <span>{m.number}{m.status ? ` · ${m.status}` : ''}{m.incorporated ? ` · incorporated ${m.incorporated}` : ''}</span>
                                  {m.address && <span>{m.address}</span>}
                                  {(m.officers ?? []).length > 0 && (
                                    <ul>
                                      {m.officers.slice(0, 6).map((o, idx) => (
                                        <li key={`${o.name}-${idx}`}>{o.name}{o.role ? ` · ${o.role.replace(/_/g, ' ')}` : ''}{o.resigned_on ? ' · resigned' : ''}</li>
                                      ))}
                                    </ul>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}
                          <small>Free public search. Certified extracts or premium registry documents may carry small official or provider fees. UK deep search uses COMPANIES_HOUSE_API_KEY (free developer key). Confirm director names and roles before outreach.</small>
                        </div>
                      </div>

                      <div className="ccx-growth__section" data-testid="growth-lead-owner-section">
                        <h4>Owner &amp; reassignment</h4>
                        <p className="ccx-growth__muted">Move this customer, their conversation and future meetings if an agent is sick, resigns or is unavailable. Shared-mailbox replies will use the new owner’s display name.</p>
                        {canReassign ? (
                          <>
                            <div className="ccx-growth__edit-grid">
                              <label className="ccx-growth__form-field">
                                <span className="ccx-templates__field-label">Customer owner</span>
                                <select className="ccx-growth__select ccx-growth__select--full" value={leadOwnerId} onChange={(e) => setLeadOwnerId(e.target.value)} data-testid="growth-lead-owner">
                                  <option value="">Choose teammate</option>
                                  {teamMembers.map((m) => (
                                    <option key={m.id} value={m.id}>{m.displayName || m.email}{m.email ? ` · ${m.email}` : ''}</option>
                                  ))}
                                </select>
                              </label>
                              <TextInput autoComplete="off" label="Reason (optional)" value={leadReassignReason} onChange={setLeadReassignReason} data-testid="growth-lead-reassign-reason" />
                            </div>
                            <Button
                              label={leadReassignBusy ? 'Reassigning…' : 'Reassign customer'}
                              size="sm"
                              variant="ghost"
                              isDisabled={!leadOwnerId || leadReassignBusy}
                              onClick={() => void reassignLeadOwnerAction()}
                              data-testid="growth-lead-reassign"
                            />
                          </>
                        ) : (
                          <p className="ccx-growth__muted" data-testid="growth-lead-reassign-restricted">Only a supervisor or workspace admin can reassign customers.</p>
                        )}
                      </div>

                      <div className="ccx-growth__section" data-testid="growth-lead-meeting-section">
                        <h4>Book meeting</h4>
                        <p className="ccx-growth__muted">Book a call or appointment on the calendar. At meeting time the assigned agent is notified and can open the full customer record for prep.</p>
                        <div className="ccx-growth__edit-grid">
                          <div className="ccx-growth__form-field">
                            <label className="ccx-templates__field-label" htmlFor="growth-lead-meeting-when">Date &amp; time</label>
                            <input
                              id="growth-lead-meeting-when"
                              type="datetime-local"
                              className="ccx-growth__text-input"
                              value={meetingWhen}
                              onChange={(e) => setMeetingWhen(e.target.value)}
                              data-testid="growth-lead-meeting-when"
                            />
                          </div>
                          <div className="ccx-growth__form-field">
                            <label className="ccx-templates__field-label" htmlFor="growth-lead-meeting-duration">Duration (minutes)</label>
                            <input
                              id="growth-lead-meeting-duration"
                              type="number"
                              min={5}
                              max={240}
                              className="ccx-growth__text-input"
                              value={meetingDuration}
                              onChange={(e) => setMeetingDuration(Math.max(5, Math.min(240, Number(e.target.value) || 30)))}
                              data-testid="growth-lead-meeting-duration"
                            />
                          </div>
                        </div>
                        <TextInput autoComplete="off" label="Location / call details (optional)" value={meetingLocation} onChange={setMeetingLocation} placeholder="Phone, Zoom, office…" data-testid="growth-lead-meeting-location" />
                        <Button
                          label={creatingMeeting ? 'Booking…' : 'Book meeting'}
                          size="sm"
                          variant="primary"
                          isDisabled={!meetingWhen || creatingMeeting}
                          onClick={() => void createMeetingForLead()}
                          data-testid="growth-lead-meeting-book"
                        />
                      </div>

                      <div className="ccx-growth__section">
                        <h4>Activity</h4>
                        {detail.activities.length === 0 ? (
                          <p className="ccx-growth__muted">No activity yet.</p>
                        ) : (
                          <ul className="ccx-growth__activity ccx-growth__activity--compact" data-testid="growth-detail-activity">
                            {detail.activities.map((a) => (
                              <li key={a.id}>
                                <span className="ccx-growth__activity-dot" aria-hidden="true" />
                                <div>
                                  <span className="ccx-growth__activity-detail">{a.detail || a.type}</span>
                                  <span className="ccx-growth__activity-meta">{timeAgo(a.created_at)}</span>
                                </div>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    </aside>
                  </div>
                </div>
              )}
            </LayoutContent>
          }
        />
      </Dialog>
    </div>
  );
}

function uiSpark(): React.ReactNode {
  return <SparklesIcon />;
}
