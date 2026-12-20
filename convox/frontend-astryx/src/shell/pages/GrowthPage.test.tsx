import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { Theme } from '@astryxdesign/core';
import { convocx } from '../../theme/convocx';
import { GrowthPage } from './GrowthPage';

const mockOverview = vi.fn();
const mockListLeads = vi.fn();
const mockGetLead = vi.fn();
const mockImport = vi.fn();
const mockListInboxContacts = vi.fn();
const mockImportInboxContacts = vi.fn();
const mockRunCampaign = vi.fn();
const mockResearchLead = vi.fn();
const mockApproveLead = vi.fn();
const mockBulkApprove = vi.fn();
const mockRejectLead = vi.fn();
const mockUnsubLead = vi.fn();
const mockUpdateLead = vi.fn();
const mockUpdateDraft = vi.fn();
const mockSendLead = vi.fn();
const mockVerifyLeadEmail = vi.fn();
const mockVerifyMailbox = vi.fn();
const mockLogLinkedInTouch = vi.fn();
const mockGetProviders = vi.fn();
const mockSaveProviders = vi.fn();
const mockEnrichLead = vi.fn();
const mockRegistrySearch = vi.fn();
const mockDiscoverOutreach = vi.fn();
const mockDiscoverProviders = vi.fn();
const mockApplyAbWinner = vi.fn();
const mockSaveDiscoveryProviders = vi.fn();
const mockCleanListclean = vi.fn();
const mockStartListcleanBatch = vi.fn();
const mockGetListcleanBatchJob = vi.fn();
const mockGetPlaybook = vi.fn();
const mockSavePlaybook = vi.fn();
const mockGetInsights = vi.fn();
const mockListSuppressions = vi.fn();
const mockAddSuppression = vi.fn();
const mockDeleteSuppression = vi.fn();
const mockGetCalendar = vi.fn();
const mockScheduleDraft = vi.fn();
const mockUpdateCampaign = vi.fn();
const mockGetCampaignMailboxes = vi.fn();
const mockSaveCampaignMailboxes = vi.fn();
const mockGetBookingLink = vi.fn();
const mockUpdateBookingLink = vi.fn();
const mockListMeetings = vi.fn();
const mockGetUpcomingMeetings = vi.fn();
const mockGetMeeting = vi.fn();
const mockCreateMeeting = vi.fn();
const mockUpdateMeeting = vi.fn();
const mockReassignMeeting = vi.fn();
const mockReassignLead = vi.fn();
const mockListTeamMembers = vi.fn();
const mockListCalendarBlocks = vi.fn();
const mockCreateCalendarBlock = vi.fn();
const mockDeleteCalendarBlock = vi.fn();

vi.mock('../../inbox/api', () => ({
  api: {
    getOutreachOverview: (...a: unknown[]) => mockOverview(...a),
    listOutreachLeads: (...a: unknown[]) => mockListLeads(...a),
    getOutreachLead: (...a: unknown[]) => mockGetLead(...a),
    importOutreach: (...a: unknown[]) => mockImport(...a),
    listInboxContacts: (...a: unknown[]) => mockListInboxContacts(...a),
    importInboxContacts: (...a: unknown[]) => mockImportInboxContacts(...a),
    runOutreachCampaign: (...a: unknown[]) => mockRunCampaign(...a),
    researchOutreachLead: (...a: unknown[]) => mockResearchLead(...a),
    approveOutreachLead: (...a: unknown[]) => mockApproveLead(...a),
    bulkApproveOutreach: (...a: unknown[]) => mockBulkApprove(...a),
    rejectOutreachLead: (...a: unknown[]) => mockRejectLead(...a),
    unsubscribeOutreachLead: (...a: unknown[]) => mockUnsubLead(...a),
    updateOutreachLead: (...a: unknown[]) => mockUpdateLead(...a),
    updateOutreachDraft: (...a: unknown[]) => mockUpdateDraft(...a),
    sendOutreachLead: (...a: unknown[]) => mockSendLead(...a),
    verifyOutreachLeadEmail: (...a: unknown[]) => mockVerifyLeadEmail(...a),
    verifyOutreachLeadMailbox: (...a: unknown[]) => mockVerifyMailbox(...a),
    logOutreachLinkedInTouch: (...a: unknown[]) => mockLogLinkedInTouch(...a),
    getOutreachProviders: (...a: unknown[]) => mockGetProviders(...a),
    saveOutreachProviders: (...a: unknown[]) => mockSaveProviders(...a),
    enrichOutreachLead: (...a: unknown[]) => mockEnrichLead(...a),
    registrySearch: (...a: unknown[]) => mockRegistrySearch(...a),
    discoverOutreach: (...a: unknown[]) => mockDiscoverOutreach(...a),
    discoverProviders: (...a: unknown[]) => mockDiscoverProviders(...a),
    saveDiscoveryProviders: (...a: unknown[]) => mockSaveDiscoveryProviders(...a),
    applyOutreachAbWinner: (...a: unknown[]) => mockApplyAbWinner(...a),
    cleanOutreachLeadsWithListclean: (...a: unknown[]) => mockCleanListclean(...a),
    startListcleanBatchClean: (...a: unknown[]) => mockStartListcleanBatch(...a),
    getListcleanBatchCleanJob: (...a: unknown[]) => mockGetListcleanBatchJob(...a),
    getGrowthPlaybook: (...a: unknown[]) => mockGetPlaybook(...a),
    saveGrowthPlaybook: (...a: unknown[]) => mockSavePlaybook(...a),
    getOutreachInsights: (...a: unknown[]) => mockGetInsights(...a),
    listOutreachSuppressions: (...a: unknown[]) => mockListSuppressions(...a),
    addOutreachSuppression: (...a: unknown[]) => mockAddSuppression(...a),
    deleteOutreachSuppression: (...a: unknown[]) => mockDeleteSuppression(...a),
    getOutreachCalendar: (...a: unknown[]) => mockGetCalendar(...a),
    scheduleOutreachDraft: (...a: unknown[]) => mockScheduleDraft(...a),
    updateOutreachCampaign: (...a: unknown[]) => mockUpdateCampaign(...a),
    getOutreachCampaignMailboxes: (...a: unknown[]) => mockGetCampaignMailboxes(...a),
    saveOutreachCampaignMailboxes: (...a: unknown[]) => mockSaveCampaignMailboxes(...a),
    getBookingLink: (...a: unknown[]) => mockGetBookingLink(...a),
    updateBookingLink: (...a: unknown[]) => mockUpdateBookingLink(...a),
    listMeetings: (...a: unknown[]) => mockListMeetings(...a),
    getUpcomingMeetings: (...a: unknown[]) => mockGetUpcomingMeetings(...a),
    getMeeting: (...a: unknown[]) => mockGetMeeting(...a),
    createMeeting: (...a: unknown[]) => mockCreateMeeting(...a),
    updateMeeting: (...a: unknown[]) => mockUpdateMeeting(...a),
    reassignMeeting: (...a: unknown[]) => mockReassignMeeting(...a),
    reassignOutreachLead: (...a: unknown[]) => mockReassignLead(...a),
    listTeamMembers: (...a: unknown[]) => mockListTeamMembers(...a),
    listCalendarBlocks: (...a: unknown[]) => mockListCalendarBlocks(...a),
    createCalendarBlock: (...a: unknown[]) => mockCreateCalendarBlock(...a),
    deleteCalendarBlock: (...a: unknown[]) => mockDeleteCalendarBlock(...a),
  },
}));

let mockUser: Record<string, unknown> = {
  id: 'user-1', displayName: 'Jordan Lee', email: 'jordan@example.com',
  role: 'workspace_admin', permissions: ['growth.manage', 'growth.reassign'],
};
vi.mock('../../inbox/auth', () => ({
  useAuth: () => ({ user: mockUser }),
}));

function Harness({ children }: { children: React.ReactNode }) {
  return <Theme theme={convocx} mode="light">{children}</Theme>;
}

const lead = {
  id: 'lead-1', campaign_id: 'camp-1', campaign_name: 'Dental groups', company_name: 'Harbor Physio',
  domain: 'harborphysio.com', website_url: 'https://harborphysio.com', contact_name: 'Maya Chen', contact_title: 'Owner',
  contact_email: 'maya@harborphysio.com', location: 'Westfield', industry: 'Physio', source: 'import', status: 'qualified',
  score: 82, fit_reasons: ['Website reachable: Harbor Physio — Evening clinic', 'Contact email available'],
  research: { url: 'https://harborphysio.com', title: 'Harbor Physio', summary: 'Evening physiotherapy clinic in Westfield.' },
  owner_id: 'user-1', owner_name: 'Jordan Lee', is_hot: false, draft_count: 3, sent_count: 0, created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
};
const drafts = [1, 2, 3].map((step) => ({
  id: `draft-${step}`, lead_id: 'lead-1', step, kind: step === 1 ? 'email' : `follow_up_${step - 1}`,
  subject: step === 1 ? 'Quick idea for Harbor Physio' : `Follow-up ${step - 1}`,
  body: `Hi Maya, this is email ${step}.\n\nJordan`, status: step === 1 ? 'approved' : 'draft',
  approved_at: null, sent_at: null, conversation_id: null, provider_message_id: null,
  created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
}));

const overview = {
  metrics: { total_leads: 3, needs_review: 1, qualified: 1, approved: 1, contacted: 1, replies: 1, hot: 1, sent_total: 2, sent_7d: 2, sent_today: 1, pending_research: 0, rejected: 0, unsubscribed: 0 },
  campaigns: [{ id: 'camp-1', name: 'Dental groups', status: 'active', channel_name: 'hello@acme.com', lead_count: 3, pending_count: 0, qualified_count: 1, approved_count: 1, sent_count: 2, replied_count: 1, hot_count: 1, timezone: 'Africa/Lagos', send_window_start: '09:00', send_window_end: '17:00', send_days: [1, 2, 3, 4, 5], follow_up_delay_days: 3, auto_followups: false, created_at: new Date().toISOString(), updated_at: new Date().toISOString() }],
  recent_activity: [{ id: 'a1', type: 'lead.qualified', detail: 'Qualified Harbor Physio · score 82', created_at: new Date().toISOString() }],
  recent_replies: [{ id: 'lead-r', company_name: 'Harbor Physio', contact_name: 'Maya Chen', is_hot: true, conversation_id: 'conv-r', status: 'replied' }],
  review_leads: [{ id: lead.id, company_name: lead.company_name, domain: lead.domain, contact_name: lead.contact_name, contact_title: lead.contact_title, contact_email: lead.contact_email, score: lead.score, fit_reasons: lead.fit_reasons, status: lead.status, campaign_name: lead.campaign_name }],
  mailboxes: [{ id: 'ch-1', name: 'hello@acme.com', connected: true }],
  ai_configured: false,
  generated_at: new Date().toISOString(),
};

describe('GrowthPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUser = {
      id: 'user-1', displayName: 'Jordan Lee', email: 'jordan@example.com',
      role: 'workspace_admin', permissions: ['growth.manage', 'growth.reassign'],
    };
    mockOverview.mockResolvedValue(overview);
    mockListLeads.mockResolvedValue({ leads: [lead], total: 1 });
    mockGetLead.mockResolvedValue({
      lead,
      drafts,
      activities: [{ id: 'a1', type: 'lead.qualified', detail: 'Qualified Harbor Physio · score 82', created_at: new Date().toISOString() }],
    });
    mockApproveLead.mockResolvedValue({ lead: { ...lead, status: 'approved' }, drafts });
    mockImport.mockResolvedValue({ campaign: { id: 'camp-new', name: 'Dental groups' }, imported: 2, skipped: 0, leads: [] });
    mockListInboxContacts.mockResolvedValue({ contacts: [], total: 0 });
    mockImportInboxContacts.mockResolvedValue({ campaign: { id: 'camp-inbox', name: 'Inbox contacts' }, imported: 1, skipped: 0, leads: [] });
    mockRunCampaign.mockResolvedValue({ processed: 2, qualified: 2, rejected: 0, failed: 0, remaining: 0 });
    mockResearchLead.mockResolvedValue({ lead, drafts });
    mockSendLead.mockResolvedValue({ lead: { ...lead, status: 'contacted' }, draft: { ...drafts[0], status: 'sent' }, conversationId: 'conv-1', providerMessageId: 'm1' });
    mockVerifyLeadEmail.mockResolvedValue({ lead: { ...lead, email_status: 'valid', email_status_note: 'Mail server found for this business email.' }, verification: { status: 'valid', roleBased: false, reason: 'Mail server found for this business email.', mxHosts: ['mx.example.com'], checkedAt: new Date().toISOString() } });
    mockVerifyMailbox.mockResolvedValue({ lead: { ...lead, email_status: 'valid', email_status_note: 'Hunter.io mailbox check: mailbox appeared deliverable (score 95%).' }, verification: { status: 'valid', roleBased: false, freeEmail: false, reason: 'Hunter.io mailbox check: mailbox appeared deliverable (score 95%).', provider: 'hunter', mailboxResult: 'deliverable', score: 95, acceptAll: false, checkedAt: new Date().toISOString() } });
    mockLogLinkedInTouch.mockResolvedValue({ activity: { id: 'act-li-1', type: 'linkedin.touched' }, task: { id: 'task-li-1' } });
    mockGetProviders.mockResolvedValue({ providers: { hunter: { configured: false, enabled: false, keyHint: null }, listclean: { configured: false, enabled: false, keyHint: null } }, notes: [] });
    mockSaveProviders.mockImplementation(async (payload: { hunterApiKey?: string; hunterEnabled?: boolean; clearHunterKey?: boolean; listcleanApiKey?: string; listcleanEnabled?: boolean; clearListcleanKey?: boolean }) => ({
      providers: {
        hunter: payload.clearHunterKey
          ? { configured: false, enabled: false, keyHint: null }
          : payload.hunterApiKey
            ? { configured: true, enabled: Boolean(payload.hunterEnabled), keyHint: '3456' }
            : { configured: false, enabled: false, keyHint: null },
        listclean: payload.clearListcleanKey
          ? { configured: false, enabled: false, keyHint: null }
          : payload.listcleanApiKey
            ? { configured: true, enabled: Boolean(payload.listcleanEnabled), keyHint: '7890' }
            : { configured: false, enabled: false, keyHint: null },
      },
      notes: [],
    }));
    mockEnrichLead.mockResolvedValue({ provider: 'hunter', domain: 'harborphysio.com', candidates: [] });
    mockRegistrySearch.mockResolvedValue({ configured: true, provider: 'companies_house', jurisdiction: 'uk', query: 'Harbor Physio', matches: [], links: [], notes: [] });
    mockDiscoverProviders.mockResolvedValue({ providers: [
      { key: 'osm', label: 'OpenStreetMap', configured: true, source: 'workspace', workspaceConfigured: true, workspaceEnabled: true, note: 'Free public map data' },
      { key: 'google_places', label: 'Google Places', configured: false, source: 'none', workspaceConfigured: false, workspaceEnabled: false, keyHint: null, note: 'Google Places API' },
      { key: 'foursquare', label: 'Foursquare Places', configured: false, source: 'none', workspaceConfigured: false, workspaceEnabled: false, keyHint: null, note: 'Local business API' },
      { key: 'apollo', label: 'Apollo.io', configured: false, source: 'none', workspaceConfigured: false, workspaceEnabled: false, keyHint: null, note: 'B2B org search' },
      { key: 'brave_search', label: 'Brave Search', configured: false, source: 'none', workspaceConfigured: false, workspaceEnabled: false, keyHint: null, note: 'Web search' },
      { key: 'companies_house', label: 'Companies House', configured: false, source: 'none', workspaceConfigured: false, workspaceEnabled: false, keyHint: null, note: 'UK registry' },
    ], managed: { plan: 'growth', enabled: true, used: 4, limit: 100, remaining: 96, allowed: true } });
    mockSaveDiscoveryProviders.mockImplementation(async (payload: { providers: Record<string, { apiKey?: string }> }) => {
      const key = Object.keys(payload.providers)[0];
      const list = (await mockDiscoverProviders.mock.results.at(-1)?.value)?.providers ?? [];
      return { providers: list.map((p: Record<string, unknown>) => p.key === key ? { ...p, configured: true, source: 'workspace', workspaceConfigured: true, workspaceEnabled: true, keyHint: String(payload.providers[key]?.apiKey ?? '').slice(-4) || '3456' } : p) };
    });
    mockDiscoverOutreach.mockResolvedValue({ query: 'dentists', location: 'Lagos', radiusKm: 10, candidates: [], attribution: '' });
    mockApplyAbWinner.mockResolvedValue({ campaign: { ...lead, ab_winner: 'A' }, winner: 'A' });
    mockCleanListclean.mockResolvedValue({ processed: 2, valid: 1, role_based: 0, unknown: 0, invalid: 1, results: [] });
    mockStartListcleanBatch.mockResolvedValue({ job: { id: 'job-1', provider: 'listclean', kind: 'bulk_clean', status: 'completed', externalId: '123', emailCount: 25, summary: { total: 25, valid: 20, role_based: 0, unknown: 3, invalid: 2 }, error: null } });
    mockGetListcleanBatchJob.mockResolvedValue({ job: { id: 'job-1', provider: 'listclean', kind: 'bulk_clean', status: 'completed', externalId: '123', emailCount: 25, summary: { total: 25, valid: 20, role_based: 0, unknown: 3, invalid: 2 }, error: null } });
    mockGetPlaybook.mockResolvedValue({
      playbook: {
        idealCustomer: 'Dental groups', offer: 'Front-desk automation', proofPoints: 'Replies in 30s', tone: 'Direct',
        cta: 'Book a 15-minute call', bannedClaims: 'guaranteed results', language: 'English', aiMode: 'ai', dailySendLimit: 30,
      },
    });
    mockSavePlaybook.mockImplementation(async (patch: Record<string, unknown>) => ({
      playbook: {
        idealCustomer: 'Dental groups', offer: 'Front-desk automation', proofPoints: 'Replies in 30s', tone: 'Direct',
        cta: 'Book a 15-minute call', bannedClaims: 'guaranteed results', language: 'English', aiMode: 'ai', dailySendLimit: 30,
        ...patch,
      },
    }));
    mockListSuppressions.mockResolvedValue({
      suppressions: [{ id: 'sup-1', email: 'blocked@example.com', domain: null, reason: 'requested', source: 'growth_ui', created_at: new Date().toISOString() }],
    });
    mockAddSuppression.mockResolvedValue({
      suppression: { id: 'sup-2', email: 'new@example.com', domain: null, reason: 'requested', source: 'growth_ui', created_at: new Date().toISOString() },
    });
    mockDeleteSuppression.mockResolvedValue({ deleted: true });
    mockGetCalendar.mockResolvedValue({
      scheduled: [{
        id: 'draft-2', step: 2, subject: 'Re: Quick idea for Harbor Physio', status: 'approved',
        scheduled_at: new Date(Date.now() + 2 * 86_400_000).toISOString(),
        lead_id: 'lead-1', company_name: 'Harbor Physio', lead_status: 'contacted', campaign_id: 'camp-1',
        campaign_name: 'Dental groups', channel_name: 'hello@acme.com',
      }],
      from: new Date().toISOString(), to: new Date(Date.now() + 7 * 86_400_000).toISOString(),
    });
    mockScheduleDraft.mockResolvedValue({
      draft: { ...drafts[1], status: 'approved', scheduled_at: new Date(Date.now() + 2 * 86_400_000).toISOString() },
    });
    mockUpdateCampaign.mockResolvedValue({ campaign: overview.campaigns[0] });
    mockGetCampaignMailboxes.mockResolvedValue({ mailboxes: [
      { channelId: 'ch-1', name: 'hello@acme.com', selected: true, enabled: true, warmupEnabled: false, warmupStartedAt: null, warmupStartLimit: 5, warmupStep: 5, warmupMax: 30, warmupDay: 1, sentLast24h: 1, effectiveDailyCap: null },
      { channelId: 'ch-2', name: 'sales@acme.com', selected: false, enabled: false, warmupEnabled: false, warmupStartedAt: null, warmupStartLimit: 5, warmupStep: 5, warmupMax: 30, warmupDay: 1, sentLast24h: 0, effectiveDailyCap: null },
    ] });
    mockSaveCampaignMailboxes.mockImplementation(async (_id: string, mailboxes: unknown[]) => ({ mailboxes }));
    mockGetBookingLink.mockResolvedValue({
      bookingLink: { id: 'bl-1', token: 'booktok_abcdefghijklmnop', timezone: 'Africa/Lagos', avail_days: [1, 2, 3, 4, 5], window_start: '09:00', window_end: '17:00', slot_minutes: 30, active: true },
      urlPath: '/book/booktok_abcdefghijklmnop',
    });
    mockUpdateBookingLink.mockImplementation(async () => ({
      bookingLink: { id: 'bl-1', token: 'booktok_abcdefghijklmnop', timezone: 'Africa/Lagos', avail_days: [1, 2, 3, 4, 5], window_start: '09:00', window_end: '17:00', slot_minutes: 30, active: true },
      urlPath: '/book/booktok_abcdefghijklmnop',
    }));
    mockListMeetings.mockResolvedValue({ meetings: [] });
    mockGetUpcomingMeetings.mockResolvedValue({ meetings: [] });
    mockListCalendarBlocks.mockResolvedValue({ blocks: [] });
    mockCreateCalendarBlock.mockResolvedValue({ block: { id: 'blk-new', user_id: null, title: 'Christmas closure', kind: 'holiday', start_at: new Date().toISOString(), end_at: new Date(Date.now() + 86_400_000).toISOString(), timezone: 'Africa/Lagos', auto_reply_enabled: true } });
    mockDeleteCalendarBlock.mockResolvedValue({ deleted: true });
    mockListTeamMembers.mockResolvedValue({ members: [
      { id: 'user-1', email: 'jordan@example.com', displayName: 'Jordan Lee', role: 'workspace_admin', status: 'active', avatarUrl: null },
      { id: 'user-2', email: 'tola@example.com', displayName: 'Tola Ade', role: 'agent', status: 'active', avatarUrl: null },
    ] });
    mockGetMeeting.mockResolvedValue({
      meeting: {
        id: 'meet-1', title: 'Meeting with Ada Okafor', scheduled_at: new Date(Date.now() + 10 * 60_000).toISOString(),
        duration_minutes: 30, timezone: 'Africa/Lagos', status: 'scheduled', assigned_to: 'user-1', assigned_to_name: 'Jordan Lee',
        lead_id: 'lead-1', contact_id: 'ct-1', contact_name: 'Ada Okafor', contact_email: 'ada@example.com', contact_phone: '+2348012345678',
        company_name: 'Brightsmile Clinic', lead_status: 'contacted', source: 'booking_link', location: 'Call +2348012345678',
      },
      contact: { id: 'ct-1', name: 'Ada Okafor', email: 'ada@example.com', phone: '+2348012345678', lifecycle_stage: 'lead' },
      lead: { id: 'lead-1', company_name: 'Brightsmile Clinic', status: 'contacted', score: 88, fit_reasons: ['Website reachable', 'Clinic in Lagos'], research: { summary: 'Lagos dental clinic.' }, conversation_id: 'conv-1' },
      activities: [{ id: 'a-m1', type: 'meeting.booked', detail: 'New meeting booked', created_at: new Date().toISOString() }],
      drafts: [{ id: 'draft-1', step: 1, kind: 'email', subject: 'Quick idea', status: 'sent', sent_at: new Date().toISOString() }],
    });
    mockCreateMeeting.mockResolvedValue({ meeting: { id: 'meet-new', title: 'Meeting · Harbor Physio', scheduled_at: new Date(Date.now() + 86_400_000).toISOString(), duration_minutes: 30, timezone: 'UTC', status: 'scheduled' } });
    mockUpdateMeeting.mockResolvedValue({ meeting: { id: 'meet-1', title: 'Meeting with Ada Okafor', scheduled_at: new Date(Date.now() + 20 * 60_000).toISOString(), duration_minutes: 30, timezone: 'Africa/Lagos', status: 'completed' } });
    mockReassignMeeting.mockResolvedValue({ meeting: { id: 'meet-1', assigned_to: 'user-2' }, leadId: 'lead-1', contactId: 'ct-1' });
    mockReassignLead.mockResolvedValue({ lead: { ...lead, owner_id: 'user-2' }, meetingsMoved: 1 });
    mockGetInsights.mockResolvedValue({
      pipeline: { total_leads: 8, qualified: 5, approved: 4, contacted: 4, replied: 2, hot: 1, unsubscribed: 1, rejected: 1, bounced: 1, soft_bounced: 1, reply_rate: 0.5, hot_rate: 0.25, unsubscribe_rate: 0.25, bounce_rate: 0.5 },
      drafts: { total: 9, sent: 4, approved: 2, edited: 2, total_edits: 3, edit_rate: 0.222 },
      steps: [{ step: 1, leads_contacted: 4, replied: 2, hot: 1, unsubscribed: 1, bounced: 1 }],
      ab_test: { min_sample: 10, variants: [{ variant: 'A', leads: 5, sent: 4, replied: 2, hot: 1, bounced: 0, reply_rate: 0.5, bounce_rate: 0 }, { variant: 'B', leads: 5, sent: 4, replied: 1, hot: 0, bounced: 1, reply_rate: 0.25, bounce_rate: 0.25 }], campaigns: [{ campaign_id: 'camp-1', campaign_name: 'Dental groups', enabled: true, subject_b: 'Alt subject', has_body_b: true, winner: null, suggested_winner: 'A', can_apply_winner: true, variants: [{ variant: 'A', leads: 5, sent: 12, replied: 6, hot: 1, bounced: 0, reply_rate: 0.5, bounce_rate: 0 }, { variant: 'B', leads: 5, sent: 12, replied: 3, hot: 0, bounced: 1, reply_rate: 0.25, bounce_rate: 0.083 }] }] },
      deliverability: { sent: 4, hard_bounced: 1, soft_bounced: 1, bounce_rate: 0.5, hard_bounce_rate: 0.25, windows: { sent_7d: 6, sent_30d: 24, replied_30d: 6, bounced_30d: 1, bounce_rate_30d: 0.042, reply_rate_30d: 0.25 }, by_mailbox: [{ channel_id: 'ch-1', channel_name: 'hello@acme.com', sent_7d: 6, sent_30d: 20, replied_30d: 5, bounced_30d: 1, reply_rate_30d: 0.25, bounce_rate_30d: 0.05 }], daily: [{ day: '2026-12-19', sent: 4, replied: 2, bounced: 1 }], by_domain: [{ domain: 'harbor.example', reached: 4, replied: 2, bounced: 1, reply_rate: 0.5, bounce_rate: 0.25 }], by_campaign: [{ campaign_id: 'camp-1', campaign_name: 'Dental groups', reached: 4, replied: 2, reply_rate: 0.5, hard_bounced: 1, soft_bounced: 0, bounce_rate: 0.25 }], recent_bounces: [{ id: 'lead-b1', company_name: 'Hostlag', contact_email: 'support@hostlag.com', bounce_type: 'hard', bounce_note: 'Hard bounce: 550 User unknown', bounced_at: new Date().toISOString() }] },
      recent_replies: [{ id: 'lead-r', company_name: 'Harbor Physio', contact_name: 'Maya Chen', is_hot: true, first_subject: 'Quick idea for Harbor Physio', last_reply_at: new Date().toISOString() }],
      ai: { calls: 3, token_calls: 1, fallback_calls: 2, error_calls: 0, prompt_tokens: 900, completion_tokens: 400, total_tokens: 1300, credits_used: 1, credits_limit: 300 },
      safety: { suppressed: 1, sent_last_24h: 2, daily_send_limit: 30 },
      generated_at: new Date().toISOString(),
    });
  });

  it('renders the Growth home dashboard with pipeline, review queue, activity and setup', async () => {
    render(<Harness><GrowthPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('growth-home')).toBeTruthy());
    expect(screen.getByText(/Good (morning|afternoon|evening), Jordan/)).toBeTruthy();
    expect(screen.getByTestId('growth-metrics').textContent).toContain('Leads found');
    expect(screen.getByTestId('growth-review-banner').textContent).toContain('1 lead need review');
    expect(screen.getByTestId('growth-activity-list').textContent).toContain('Qualified Harbor Physio');
    expect(screen.getByTestId('growth-setup-card').textContent).toContain('hello@acme.com');
    expect(screen.getByTestId('growth-setup-card').textContent).toContain('Smart template mode');
  });

  it('imports pasted domains and runs the agent into the leads tab', async () => {
    render(<Harness><GrowthPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('growth-import-open')).toBeTruthy());
    fireEvent.click(screen.getByTestId('growth-import-open'));
    fireEvent.change(screen.getByTestId('growth-import-text'), { target: { value: 'harborphysio.com\nbrightsmile.co' } });
    expect(screen.getByTestId('growth-import-preview').textContent).toContain('2 leads detected');
    fireEvent.click(screen.getByTestId('growth-import-submit'));
    await waitFor(() => expect(mockImport).toHaveBeenCalledTimes(1));
    const payload = mockImport.mock.calls[0][0];
    expect(payload.rows).toHaveLength(2);
    expect(payload.rows[0].website).toBe('harborphysio.com');
    await waitFor(() => expect(mockRunCampaign).toHaveBeenCalledWith('camp-new'));
    await waitFor(() => expect(screen.getByTestId('growth-leads')).toBeTruthy());
  });

  it('discovers local businesses from OpenStreetMap and imports the selected leads', async () => {
    mockDiscoverOutreach.mockResolvedValueOnce({
      query: 'dentists', location: 'Lagos', radiusKm: 10,
      candidates: [
        { companyName: 'BrightSmile Dental', websiteUrl: 'https://brightsmile.example', domain: 'brightsmile.example', contactEmail: null, location: '12 Awolowo Rd, Lagos', industry: 'Dentist', source: 'osm', sourceRef: 'node/1', phone: null },
        { companyName: 'Harbor Physio', websiteUrl: null, domain: 'harborphysio.example', contactEmail: 'hello@harborphysio.example', location: 'Lagos', industry: 'Physiotherapist', source: 'osm', sourceRef: 'way/2', phone: null },
      ],
      attribution: '© OpenStreetMap contributors',
    });
    render(<Harness><GrowthPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('growth-import-open')).toBeTruthy());
    fireEvent.click(screen.getByTestId('growth-import-open'));
    fireEvent.click(screen.getByTestId('growth-import-mode-discover'));
    fireEvent.change(screen.getByTestId('growth-discover-query'), { target: { value: 'dentists' } });
    fireEvent.change(screen.getByTestId('growth-discover-location'), { target: { value: 'Lagos' } });
    fireEvent.click(screen.getByTestId('growth-discover-search'));
    await waitFor(() => expect(screen.getByTestId('growth-discover-results').textContent).toContain('BrightSmile Dental'), { timeout: 3000 });
    expect(screen.getByTestId('growth-discover-results').textContent).toContain('hello@harborphysio.example');
    expect(screen.getByTestId('growth-discover-attribution').textContent).toContain('© OpenStreetMap');
    fireEvent.click(screen.getByTestId('growth-discover-import'));
    await waitFor(() => expect(mockImport).toHaveBeenCalledWith(expect.objectContaining({
      rows: expect.arrayContaining([expect.objectContaining({ companyName: 'BrightSmile Dental', websiteUrl: 'https://brightsmile.example', domain: 'brightsmile.example' })]),
    })), { timeout: 3000 });
  });

  it('opens a lead, approves it, and can edit + send the first email', async () => {
    render(<Harness><GrowthPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('growth-home-review-open-lead-1')).toBeTruthy());
    fireEvent.click(screen.getByTestId('growth-home-review-open-lead-1'));
    await waitFor(() => expect(screen.getByTestId('growth-lead-dialog')).toBeTruthy());
    expect(screen.getByTestId('growth-lead-dialog').textContent).toContain('Why the agent picked it');
    fireEvent.click(screen.getByTestId('growth-approve-lead'));
    await waitFor(() => expect(mockApproveLead).toHaveBeenCalledWith('lead-1'));
    // Approved draft 1 exposes the send control
    await waitFor(() => expect(screen.getByTestId('growth-draft-send')).toBeTruthy());
    fireEvent.change(screen.getByTestId('growth-draft-body'), { target: { value: 'Edited body\n\nJordan' } });
    fireEvent.click(screen.getByTestId('growth-draft-save'));
    await waitFor(() => expect(mockUpdateDraft).toHaveBeenCalledWith('draft-1', { subject: 'Quick idea for Harbor Physio', body: 'Edited body\n\nJordan' }));
    fireEvent.click(screen.getByTestId('growth-draft-send'));
    await waitFor(() => expect(mockSendLead).toHaveBeenCalledWith('lead-1', { draftId: 'draft-1', channelId: 'ch-1' }));
  });

  it('loads, edits and saves the Growth playbook + do-not-contact list', async () => {
    render(<Harness><GrowthPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('growth-tab-playbook')).toBeTruthy());
    fireEvent.click(screen.getByTestId('growth-tab-playbook'));
    await waitFor(() => expect(screen.getByTestId('growth-playbook-card')).toBeTruthy());
    expect((screen.getByTestId('growth-playbook-offer') as HTMLTextAreaElement).value).toBe('Front-desk automation');
    fireEvent.change(screen.getByTestId('growth-playbook-offer'), { target: { value: 'AI front desk for clinics' } });
    fireEvent.change(screen.getByTestId('growth-playbook-cap'), { target: { value: '45' } });
    fireEvent.change(screen.getByTestId('growth-playbook-threshold'), { target: { value: '60' } });
    fireEvent.change(screen.getByTestId('growth-playbook-first-subject'), { target: { value: '{{company}}: note on {{finding}}' } });
    fireEvent.change(screen.getByTestId('growth-playbook-first-body'), { target: { value: 'Hi {{first_name}}, I noticed {{finding}}. {{cta}}' } });
    fireEvent.click(screen.getByTestId('growth-playbook-save'));
    await waitFor(() => expect(mockSavePlaybook).toHaveBeenCalledWith(expect.objectContaining({
      offer: 'AI front desk for clinics', dailySendLimit: 45, qualifyThreshold: 60,
      firstEmailSubject: '{{company}}: note on {{finding}}',
      firstEmailBody: 'Hi {{first_name}}, I noticed {{finding}}. {{cta}}',
    })));
    expect(screen.getByTestId('growth-suppression-list').textContent).toContain('blocked@example.com');
    fireEvent.change(screen.getByTestId('growth-suppression-email'), { target: { value: 'new@example.com' } });
    fireEvent.click(screen.getByTestId('growth-suppression-add'));
    await waitFor(() => expect(mockAddSuppression).toHaveBeenCalledWith(expect.objectContaining({ email: 'new@example.com', reason: 'requested' })));
    await waitFor(() => expect(screen.getByTestId('growth-suppression-sup-2')).toBeTruthy());
    expect(screen.getByTestId('growth-guide-card').textContent).toContain('never a ConvoCX address');
  });

  it('opens the calendar, lists scheduled sends and lets approved drafts be scheduled', async () => {
    render(<Harness><GrowthPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('growth-tab-calendar')).toBeTruthy());
    fireEvent.click(screen.getByTestId('growth-tab-calendar'));
    await waitFor(() => expect(screen.getByTestId('growth-calendar-upcoming')).toBeTruthy());
    expect(screen.getByTestId('growth-calendar-list').textContent).toContain('Harbor Physio');
    expect(screen.getByTestId('growth-calendar-list').textContent).toContain('Follow-up 1');
    expect(screen.getByTestId('growth-calendar-event-draft-2')).toBeTruthy();

    // Open an approved lead and schedule draft 1 for a future local time.
    fireEvent.click(screen.getByTestId('growth-tab-home'));
    await waitFor(() => expect(screen.getByTestId('growth-home-review-open-lead-1')).toBeTruthy());
    fireEvent.click(screen.getByTestId('growth-home-review-open-lead-1'));
    await waitFor(() => expect(screen.getByTestId('growth-lead-dialog')).toBeTruthy());
    fireEvent.click(screen.getByTestId('growth-approve-lead'));
    await waitFor(() => expect(screen.getByTestId('growth-draft-schedule')).toBeTruthy());
    const future = new Date(Date.now() + 2 * 86_400_000);
    const pad = (n: number) => String(n).padStart(2, '0');
    const local = `${future.getFullYear()}-${pad(future.getMonth() + 1)}-${pad(future.getDate())}T10:00`;
    fireEvent.change(screen.getByTestId('growth-draft-schedule-at'), { target: { value: local } });
    fireEvent.click(screen.getByTestId('growth-draft-schedule'));
    await waitFor(() => expect(mockScheduleDraft).toHaveBeenCalledWith('draft-1', new Date(local).toISOString()));
  });

  it('edits campaign send window, timezone, days and auto follow-ups', async () => {
    render(<Harness><GrowthPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('growth-tab-campaigns')).toBeTruthy());
    fireEvent.click(screen.getByTestId('growth-tab-campaigns'));
    await waitFor(() => expect(screen.getByTestId('growth-campaign-card-camp-1')).toBeTruthy());
    expect(screen.getByTestId('growth-campaign-schedule-summary-camp-1').textContent).toContain('Africa/Lagos');
    fireEvent.click(screen.getByTestId('growth-campaign-schedule-camp-1'));
    await waitFor(() => expect(screen.getByTestId('growth-campaign-schedule-dialog')).toBeTruthy());
    fireEvent.change(screen.getByTestId('growth-campaign-timezone'), { target: { value: 'Europe/London' } });
    fireEvent.click(screen.getByTestId('growth-campaign-auto-followups'));
    fireEvent.change(screen.getByTestId('growth-campaign-delay'), { target: { value: '4' } });
    fireEvent.click(screen.getByTestId('growth-campaign-schedule-save'));
    await waitFor(() => expect(mockUpdateCampaign).toHaveBeenCalledWith('camp-1', expect.objectContaining({
      timezone: 'Europe/London', autoFollowups: true, followUpDelayDays: 4,
    })));
  });

  it('configures campaign A/B subject test', async () => {
    render(<Harness><GrowthPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('growth-tab-campaigns')).toBeTruthy());
    fireEvent.click(screen.getByTestId('growth-tab-campaigns'));
    await waitFor(() => expect(screen.getByTestId('growth-campaign-schedule-camp-1')).toBeTruthy());
    fireEvent.click(screen.getByTestId('growth-campaign-schedule-camp-1'));
    await waitFor(() => expect(screen.getByTestId('growth-campaign-ab-enabled')).toBeTruthy());
    fireEvent.click(screen.getByTestId('growth-campaign-ab-enabled'));
    fireEvent.change(screen.getByTestId('growth-campaign-ab-subject'), { target: { value: 'Alt Email 1 subject' } });
    fireEvent.change(screen.getByTestId('growth-campaign-ab-body'), { target: { value: 'Hi {{first_name}}, alt body' } });
    fireEvent.change(screen.getByTestId('growth-campaign-ab-followup-subject'), { target: { value: 'Alt follow-up subject' } });
    fireEvent.change(screen.getByTestId('growth-campaign-ab-followup-body'), { target: { value: 'Follow-up alt body' } });
    fireEvent.change(screen.getByTestId('growth-campaign-ab-followup2-subject'), { target: { value: 'Alt follow-up 2 subject' } });
    fireEvent.change(screen.getByTestId('growth-campaign-ab-followup2-body'), { target: { value: 'Follow-up 2 alt body' } });
    fireEvent.click(screen.getByTestId('growth-campaign-ab-auto-winner'));
    fireEvent.change(screen.getByTestId('growth-campaign-ab-split'), { target: { value: '40' } });
    fireEvent.click(screen.getByTestId('growth-campaign-schedule-save'));
    await waitFor(() => expect(mockUpdateCampaign).toHaveBeenCalledWith('camp-1', expect.objectContaining({
      abTestEnabled: true, abSubjectB: 'Alt Email 1 subject', abBodyB: 'Hi {{first_name}}, alt body', abFollowupSubjectB: 'Alt follow-up subject', abFollowupBodyB: 'Follow-up alt body', abFollowup2SubjectB: 'Alt follow-up 2 subject', abFollowup2BodyB: 'Follow-up 2 alt body', abAutoWinner: false, abSplitPercent: 40,
    })));
  });

  it('configures campaign mailboxes, rotation and warm-up', async () => {
    render(<Harness><GrowthPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('growth-tab-campaigns')).toBeTruthy());
    fireEvent.click(screen.getByTestId('growth-tab-campaigns'));
    await waitFor(() => expect(screen.getByTestId('growth-campaign-schedule-camp-1')).toBeTruthy());
    fireEvent.click(screen.getByTestId('growth-campaign-schedule-camp-1'));
    await waitFor(() => expect(screen.getByTestId('growth-campaign-mailbox-ch-2')).toBeTruthy());
    expect(screen.getByTestId('growth-campaign-mailbox-ch-1').textContent).toContain('1 sent / 24h');
    fireEvent.click(screen.getByTestId('growth-campaign-mailbox-toggle-ch-2'));
    fireEvent.click(screen.getByTestId('growth-campaign-warmup-toggle-ch-1'));
    fireEvent.change(screen.getByTestId('growth-campaign-warmup-start-ch-1'), { target: { value: '10' } });
    fireEvent.change(screen.getByTestId('growth-campaign-warmup-step-ch-1'), { target: { value: '4' } });
    fireEvent.change(screen.getByTestId('growth-campaign-warmup-max-ch-1'), { target: { value: '50' } });
    fireEvent.click(screen.getByTestId('growth-campaign-schedule-save'));
    await waitFor(() => expect(mockSaveCampaignMailboxes).toHaveBeenCalledWith('camp-1', [
      { channelId: 'ch-1', enabled: true, warmupEnabled: true, warmupStartLimit: 10, warmupStep: 4, warmupMax: 50 },
      { channelId: 'ch-2', enabled: true, warmupEnabled: false, warmupStartLimit: 5, warmupStep: 5, warmupMax: 30 },
    ]));
  });

  it('shows booking link availability settings and saves them', async () => {
    render(<Harness><GrowthPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('growth-tab-calendar')).toBeTruthy());
    fireEvent.click(screen.getByTestId('growth-tab-calendar'));
    await waitFor(() => expect(screen.getByTestId('growth-booking-bar')).toBeTruthy());
    expect(screen.getByTestId('growth-booking-url').textContent).toContain('/#/book/booktok_');
    fireEvent.click(screen.getByTestId('growth-booking-settings'));
    await waitFor(() => expect(screen.getByTestId('growth-booking-dialog')).toBeTruthy());
    fireEvent.change(screen.getByTestId('growth-booking-timezone'), { target: { value: 'Africa/Lagos' } });
    fireEvent.click(screen.getByTestId('growth-booking-day-6'));
    fireEvent.change(screen.getByTestId('growth-booking-slot-minutes'), { target: { value: '45' } });
    fireEvent.click(screen.getByTestId('growth-booking-save'));
    await waitFor(() => expect(mockUpdateBookingLink).toHaveBeenCalledWith(expect.objectContaining({
      timezone: 'Africa/Lagos', availDays: [1, 2, 3, 4, 5, 6], slotMinutes: 45,
    })));
  });

  it('shows a meeting alert, opens the customer prep record and reassigns meeting/customer', async () => {
    mockGetUpcomingMeetings.mockResolvedValue({ meetings: [{
      id: 'meet-1', title: 'Meeting with Ada Okafor', scheduled_at: new Date(Date.now() + 10 * 60_000).toISOString(),
      duration_minutes: 30, timezone: 'Africa/Lagos', status: 'scheduled', assigned_to: 'user-1', assigned_to_name: 'Jordan Lee',
      contact_name: 'Ada Okafor', contact_email: 'ada@example.com', contact_phone: '+2348012345678', company_name: 'Brightsmile Clinic',
    }] });
    mockListMeetings.mockResolvedValue({ meetings: [{
      id: 'meet-1', title: 'Meeting with Ada Okafor', scheduled_at: new Date(Date.now() + 10 * 60_000).toISOString(),
      duration_minutes: 30, timezone: 'Africa/Lagos', status: 'scheduled', assigned_to: 'user-1', assigned_to_name: 'Jordan Lee',
      contact_name: 'Ada Okafor', contact_email: 'ada@example.com', contact_phone: '+2348012345678', company_name: 'Brightsmile Clinic',
    }] });
    render(<Harness><GrowthPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('growth-meeting-alert-meet-1')).toBeTruthy());
    expect(screen.getByTestId('growth-meeting-alert-meet-1').textContent).toContain('Meet');
    fireEvent.click(screen.getByTestId('growth-meeting-open-meet-1'));
    await waitFor(() => expect(screen.getByTestId('growth-meeting-prep')).toBeTruthy());
    expect(screen.getByTestId('growth-meeting-customer-record').textContent).toContain('Ada Okafor');
    expect(screen.getByTestId('growth-meeting-customer-record').textContent).toContain('+2348012345678');
    expect(screen.getByTestId('growth-meeting-customer-record').textContent).toContain('Brightsmile Clinic');
    expect(screen.getByTestId('growth-meeting-prep-call').textContent).toBe('Call +2348012345678');
    expect(screen.getByTestId('growth-meeting-prep-inbox')).toBeTruthy();
    fireEvent.change(screen.getByTestId('growth-meeting-reassign-to'), { target: { value: 'user-2' } });
    fireEvent.change(screen.getByTestId('growth-meeting-reassign-reason'), { target: { value: 'Agent on sick leave' } });
    fireEvent.click(screen.getByTestId('growth-meeting-reassign-submit'));
    await waitFor(() => expect(mockReassignMeeting).toHaveBeenCalledWith('meet-1', { assignedTo: 'user-2', reason: 'Agent on sick leave' }));
  });

  it('reassigns a lead owner and books a meeting from the lead dialog', async () => {
    render(<Harness><GrowthPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('growth-home-review-open-lead-1')).toBeTruthy());
    fireEvent.click(screen.getByTestId('growth-home-review-open-lead-1'));
    await waitFor(() => expect(screen.getByTestId('growth-lead-dialog')).toBeTruthy());
    await waitFor(() => expect(screen.getByTestId('growth-lead-owner')).toBeTruthy());
    fireEvent.change(screen.getByTestId('growth-lead-owner'), { target: { value: 'user-2' } });
    fireEvent.change(screen.getByTestId('growth-lead-reassign-reason'), { target: { value: 'Reassigning book of business' } });
    fireEvent.click(screen.getByTestId('growth-lead-reassign'));
    await waitFor(() => expect(mockReassignLead).toHaveBeenCalledWith('lead-1', { ownerId: 'user-2', reassignMeetings: true, reason: 'Reassigning book of business' }));
    const future = new Date(Date.now() + 2 * 86_400_000);
    const pad = (n: number) => String(n).padStart(2, '0');
    const when = `${future.getFullYear()}-${pad(future.getMonth() + 1)}-${pad(future.getDate())}T14:00`;
    fireEvent.change(screen.getByTestId('growth-lead-meeting-when'), { target: { value: when } });
    fireEvent.click(screen.getByTestId('growth-lead-meeting-book'));
    await waitFor(() => expect(mockCreateMeeting).toHaveBeenCalledWith(expect.objectContaining({ leadId: 'lead-1', scheduledAt: new Date(when).toISOString(), durationMinutes: 30 })));
  });

  it('creates and removes global/agent calendar blocks with OOO auto-reply settings', async () => {
    mockListCalendarBlocks.mockResolvedValue({ blocks: [{
      id: 'blk-1', user_id: null, user_name: null, title: 'Public holiday', kind: 'holiday',
      start_at: new Date(Date.now() + 3600_000).toISOString(), end_at: new Date(Date.now() + 7200_000).toISOString(),
      timezone: 'Africa/Lagos', auto_reply_enabled: true, backup_user_name: 'Tola Ade',
    }] });
    render(<Harness><GrowthPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('growth-tab-calendar')).toBeTruthy());
    fireEvent.click(screen.getByTestId('growth-tab-calendar'));
    await waitFor(() => expect(screen.getByTestId('growth-calendar-blocks')).toBeTruthy());
    expect(screen.getByTestId('growth-calendar-block-blk-1').textContent).toContain('Public holiday');
    expect(screen.getByTestId('growth-calendar-block-blk-1').textContent).toContain('Global (everyone)');
    fireEvent.click(screen.getByTestId('growth-calendar-block-open'));
    await waitFor(() => expect(screen.getByTestId('growth-block-dialog')).toBeTruthy());
    fireEvent.change(screen.getByTestId('growth-block-scope'), { target: { value: 'global' } });
    fireEvent.change(screen.getByTestId('growth-block-title'), { target: { value: 'Christmas closure' } });
    fireEvent.change(screen.getByTestId('growth-block-kind'), { target: { value: 'holiday' } });
    fireEvent.change(screen.getByTestId('growth-block-backup'), { target: { value: 'user-2' } });
    fireEvent.change(screen.getByTestId('growth-block-auto-message'), { target: { value: 'We are closed for the holidays — {{backup_name}} can help.' } });
    fireEvent.click(screen.getByTestId('growth-block-save'));
    await waitFor(() => expect(mockCreateCalendarBlock).toHaveBeenCalledWith(expect.objectContaining({
      userId: null, title: 'Christmas closure', kind: 'holiday', autoReplyEnabled: true, backupUserId: 'user-2',
      autoReplyMessage: 'We are closed for the holidays — {{backup_name}} can help.',
    })));
    await waitFor(() => expect(screen.getByTestId('growth-calendar-block-remove-blk-1')).toBeTruthy());
    fireEvent.click(screen.getByTestId('growth-calendar-block-remove-blk-1'));
    await waitFor(() => expect(mockDeleteCalendarBlock).toHaveBeenCalledWith('blk-1'));
  });

  it('hides reassignment controls for non-supervisors', async () => {
    mockUser = { id: 'user-9', displayName: 'Plain Agent', email: 'agent@example.com', role: 'agent', permissions: ['growth.manage'] };
    render(<Harness><GrowthPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('growth-home-review-open-lead-1')).toBeTruthy());
    fireEvent.click(screen.getByTestId('growth-home-review-open-lead-1'));
    await waitFor(() => expect(screen.getByTestId('growth-lead-dialog')).toBeTruthy());
    expect(screen.getByTestId('growth-lead-reassign-restricted')).toBeTruthy();
    expect(screen.queryByTestId('growth-lead-reassign')).toBeNull();
  });

  it('surfaces existing Inbox contacts not in Growth and adds them with one click', async () => {
    mockListInboxContacts.mockResolvedValue({
      contacts: [{
        id: 'ct-tobs', contact_name: 'Oluwatobi Owolabi', contact_email: 'tobsowo@gmail.com',
        company_name: 'Tobs Studio', conversation_id: 'conv-tobs', conversation_subject: 'Testing ConvoCX',
        conversation_count: 1, last_message_at: new Date().toISOString(),
      }],
      total: 1,
    });
    render(<Harness><GrowthPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('growth-tab-leads')).toBeTruthy());
    fireEvent.click(screen.getByTestId('growth-tab-leads'));
    await waitFor(() => expect(screen.getByTestId('growth-inbox-contacts')).toBeTruthy(), { timeout: 3000 });
    expect(screen.getByTestId('growth-leads-grid').className).toContain('has-inbox');
    expect(screen.getByTestId('growth-inbox-contact-ct-tobs').textContent).toContain('tobsowo@gmail.com');
    expect(screen.getByTestId('growth-inbox-contact-ct-tobs').textContent).toContain('Testing ConvoCX');
    fireEvent.click(screen.getByTestId('growth-inbox-import-ct-tobs'));
    await waitFor(() => expect(mockImportInboxContacts).toHaveBeenCalledWith({ contactIds: ['ct-tobs'] }));
  });

  it('prefills OOO reply templates by block type, signed by the agent, and offers supervisor calendar view', async () => {
    render(<Harness><GrowthPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('growth-tab-calendar')).toBeTruthy());
    fireEvent.click(screen.getByTestId('growth-tab-calendar'));
    await waitFor(() => expect(screen.getByTestId('growth-calendar-agent')).toBeTruthy(), { timeout: 3000 });
    expect(document.querySelector('.ccx-growth__calendar-layout')).toBeTruthy();
    fireEvent.change(screen.getByTestId('growth-calendar-agent'), { target: { value: 'user-2' } });
    await waitFor(() => expect(mockGetBookingLink).toHaveBeenLastCalledWith('user-2'));
    expect(screen.getAllByTestId('growth-calendar-blocks').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByTestId('growth-calendar-block-open'));
    await waitFor(() => expect(screen.getByTestId('growth-block-dialog')).toBeTruthy());
    const msg = screen.getByTestId('growth-block-auto-message') as HTMLTextAreaElement;
    expect(msg.value).toContain('I am on leave until {{return_date}}');
    expect(msg.value).toContain('{{agent_name}}');
    fireEvent.change(screen.getByTestId('growth-block-kind'), { target: { value: 'holiday' } });
    expect((screen.getByTestId('growth-block-auto-message') as HTMLTextAreaElement).value).toContain('Our team is closed until {{return_date}}');
    expect((screen.getByTestId('growth-block-title') as HTMLInputElement).value).toBe('Holiday closure');
    fireEvent.change(screen.getByTestId('growth-block-backup'), { target: { value: 'user-2' } });
    expect((screen.getByTestId('growth-block-auto-message') as HTMLTextAreaElement).value).toContain('{{backup_name}}');
    expect((screen.getByTestId('growth-block-scope') as HTMLSelectElement).value).toBe('user-2');
  });

  it('shows learning, AI token/credits and safety insights', async () => {
    render(<Harness><GrowthPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('growth-tab-insights')).toBeTruthy());
    fireEvent.click(screen.getByTestId('growth-tab-insights'));
    await waitFor(() => expect(screen.getByTestId('growth-insight-pipeline')).toBeTruthy());
    expect(screen.getByTestId('growth-insight-pipeline').textContent).toContain('50%');
    expect(screen.getByTestId('growth-insight-ai').textContent).toContain('1,300');
    expect(screen.getByTestId('growth-insight-ai').textContent).toContain('1 / 300');
    expect(screen.getByTestId('growth-insight-learning').textContent).toContain('3 human edits recorded');
    expect(screen.getByTestId('growth-insight-learning').textContent).toContain('Harbor Physio');
    expect(screen.getByTestId('growth-insight-safety').textContent).toContain('30');
    expect(screen.getByTestId('growth-insight-step-1').textContent).toContain('Email 1');
    expect(screen.getByTestId('growth-insight-deliverability').textContent).toContain('Dental groups');
    expect(screen.getByTestId('growth-insight-campaign-camp-1').textContent).toContain('25%');
    expect(screen.getByTestId('growth-insight-bounces').textContent).toContain('Hostlag');
    expect(screen.getByTestId('growth-insight-bounces').textContent).toContain('550 User unknown');
    expect(screen.getByTestId('growth-insight-ab-campaign-camp-1').textContent).toContain('Suggested winner: variant A');
    expect(screen.getByTestId('growth-insight-ab-camp-1-A').textContent).toContain('50%');
    expect(screen.getByTestId('growth-insight-ab-camp-1-B').textContent).toContain('25%');
    expect(screen.getByTestId('growth-insight-windows').textContent).toContain('Sent 7d');
    expect(screen.getByTestId('growth-insight-mailbox-ch-1').textContent).toContain('hello@acme.com');
    expect(screen.getByTestId('growth-insight-day-2026-12-19').textContent).toContain('2026-12-19');
    expect(screen.getByTestId('growth-insight-domain-harbor.example').textContent).toContain('harbor.example');
    fireEvent.click(screen.getByTestId('growth-insight-ab-apply-camp-1'));
    await waitFor(() => expect(mockApplyAbWinner).toHaveBeenCalledWith('camp-1'));
  });

  it('shows the fit-score breakdown and hides CSS leftovers from old research excerpts', async () => {
    mockGetLead.mockResolvedValueOnce({
      lead: {
        ...lead,
        research: {
          url: 'https://harborphysio.com', title: 'Harbor Physio', description: 'Evening clinic in Westfield',
          headings: ['Book an appointment'], textExcerpt: '.VfPpkd-dgl2Hf{display:inline}.GY1Nfe{display:inline-flex}',
          qualifyThreshold: 55,
          scoreBreakdown: [
            { label: 'Base score', points: 42 }, { label: 'Public website reachable', points: 18 },
            { label: 'Contact email available', points: 12 },
          ],
        },
      },
      drafts,
      activities: [],
    });
    render(<Harness><GrowthPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('growth-home-review-open-lead-1')).toBeTruthy(), { timeout: 3000 });
    fireEvent.click(screen.getByTestId('growth-home-review-open-lead-1'));
    await waitFor(() => expect(screen.getByTestId('growth-score-breakdown')).toBeTruthy(), { timeout: 3000 });
    const box = screen.getByTestId('growth-score-breakdown');
    expect(box.textContent).toContain('Base score');
    expect(box.textContent).toContain('+42');
    expect(box.textContent).toContain('Leads at 55 or above qualify');
    expect(screen.getByTestId('growth-research-facts').textContent).not.toContain('VfPpkd');
    expect(screen.getByTestId('growth-research-facts').textContent).not.toContain('display:inline');
  });

  it('shows the sending email, discovered emails and LinkedIn manual outreach links', async () => {
    mockGetLead.mockResolvedValueOnce({
      lead: {
        ...lead,
        contact_email: '',
        research: {
          url: 'https://harborphysio.com', title: 'Harbor Physio', description: 'Evening clinic in Westfield',
          headings: ['Book an appointment'], textExcerpt: 'Evening appointments and sports therapy.',
          emails: ['hello@harborphysio.com', 'maya@harborphysio.com', 'you@yourcompany.com', 'support@yourdomain.tld', 'emailhello@allpost.cosupport', 'customer@gmail.com', 'buyer@customer-company.com'],
          linkedinUrl: 'https://www.linkedin.com/company/harbor-physio',
        },
      },
      drafts,
      activities: [],
    });
    render(<Harness><GrowthPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('growth-home-review-open-lead-1')).toBeTruthy(), { timeout: 3000 });
    fireEvent.click(screen.getByTestId('growth-home-review-open-lead-1'));
    await waitFor(() => expect(screen.getByTestId('growth-sending-email')).toBeTruthy(), { timeout: 3000 });
    expect(screen.getByTestId('growth-sending-email').textContent).toContain('No business email found yet');
    expect((screen.getByTestId('growth-approve-lead') as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTestId('growth-research-emails').textContent).toContain('hello@harborphysio.com');
    expect(screen.getByTestId('growth-research-emails').textContent).not.toContain('you@yourcompany.com');
    expect(screen.getByTestId('growth-research-emails').textContent).not.toContain('yourdomain.tld');
    expect(screen.getByTestId('growth-research-emails').textContent).not.toContain('emailhello');
    expect(screen.getByTestId('growth-research-emails').textContent).toContain('customer@gmail.com');
    expect(screen.getByTestId('growth-research-emails').textContent).toContain('free inbox');
    expect(screen.getByTestId('growth-research-emails').textContent).not.toContain('buyer@customer-company.com');
    expect(screen.getByTestId('growth-use-email-customer@gmail.com').textContent).toContain('free inbox');
    fireEvent.click(screen.getByTestId('growth-use-email-hello@harborphysio.com'));
    expect((screen.getByTestId('growth-edit-email') as HTMLInputElement).value).toBe('hello@harborphysio.com');
    expect(screen.getByTestId('growth-linkedin-company').getAttribute('href')).toBe('https://www.linkedin.com/company/harbor-physio');
    expect(screen.getByTestId('growth-linkedin-search').getAttribute('href')).toContain('linkedin.com/search/results/all/?keywords=');
  });

  it('shows decision makers, verifies email, logs LinkedIn touches and shows registry links', async () => {
    mockGetLead.mockResolvedValueOnce({
      lead: {
        ...lead,
        contact_email: 'maya@harborphysio.com',
        email_status: null,
        research: {
          url: 'https://harborphysio.com', title: 'Harbor Physio', description: 'Evening clinic in Westfield',
          headings: ['Book an appointment'], textExcerpt: 'Evening appointments and sports therapy.',
          decisionMakers: [{ name: 'Ada Okafor', title: 'Managing Director', sourceUrl: 'https://harborphysio.com/team' }],
        },
      },
      drafts,
      activities: [],
    });
    render(<Harness><GrowthPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('growth-home-review-open-lead-1')).toBeTruthy(), { timeout: 3000 });
    fireEvent.click(screen.getByTestId('growth-home-review-open-lead-1'));
    await waitFor(() => expect(screen.getByTestId('growth-decision-makers').textContent).toContain('Ada Okafor'), { timeout: 3000 });
    expect(screen.getByTestId('growth-decision-maker-0').textContent).toContain('Managing Director');
    expect(screen.getByTestId('growth-decision-maker-0').querySelector('a')?.getAttribute('href')).toContain('linkedin.com/search');
    expect(screen.getByTestId('growth-email-status').textContent).toContain('Not verified');
    fireEvent.click(screen.getByTestId('growth-verify-email'));
    await waitFor(() => expect(screen.getByTestId('growth-email-status').textContent).toContain('Verified business email'), { timeout: 3000 });
    expect(mockVerifyLeadEmail).toHaveBeenCalledWith('lead-1');
    expect(screen.getByTestId('growth-email-status-note').textContent).toContain('Mail server found');
    expect(screen.getByTestId('growth-registry-links').textContent).toContain('CAC Nigeria');
    expect(screen.getByTestId('growth-registry-uk').getAttribute('href')).toContain('company-information.service.gov.uk');
    expect(screen.getByTestId('growth-registry-open').getAttribute('href')).toContain('opencorporates.com');
    fireEvent.change(screen.getByTestId('growth-linkedin-method'), { target: { value: 'connection' } });
    fireEvent.change(screen.getByTestId('growth-linkedin-note'), { target: { value: 'Sent connection request' } });
    fireEvent.change(screen.getByTestId('growth-linkedin-followup'), { target: { value: '2026-12-30T10:00' } });
    fireEvent.click(screen.getByTestId('growth-linkedin-touch-save'));
    await waitFor(() => expect(mockLogLinkedInTouch).toHaveBeenCalledWith('lead-1', {
      note: 'Sent connection request', method: 'connection',
      followUpAt: new Date('2026-12-30T10:00').toISOString(),
    }), { timeout: 3000 });
  });

  it('shows the hard bounce notice, bounced filter and skips sequence actions', async () => {
    mockGetLead.mockResolvedValueOnce({
      lead: { ...lead, status: 'bounced', bounce_type: 'hard', bounce_note: 'Hard bounce: 550 User unknown', bounced_at: new Date().toISOString() },
      drafts,
      activities: [],
    });
    render(<Harness><GrowthPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('growth-home-review-open-lead-1')).toBeTruthy(), { timeout: 3000 });
    fireEvent.click(screen.getByTestId('growth-home-review-open-lead-1'));
    await waitFor(() => expect(screen.getByTestId('growth-bounced-notice')).toBeTruthy(), { timeout: 3000 });
    expect(screen.getByTestId('growth-bounced-notice').textContent).toContain('550 User unknown');
    expect(screen.getByTestId('growth-bounced-notice').textContent).toContain('do-not-contact list');
    expect(screen.queryByTestId('growth-approve-lead')).toBeNull();
    fireEvent.click(screen.getByTestId('growth-tab-leads'));
    await waitFor(() => expect(screen.getByTestId('growth-filter-bounced')).toBeTruthy(), { timeout: 3000 });
    expect(screen.getByTestId('growth-filter-bounced').textContent).toContain('Bounced');
  });

  it('shows the soft-bounce pause notice when a sequence is paused', async () => {
    mockGetLead.mockResolvedValueOnce({
      lead: { ...lead, status: 'contacted', bounce_type: 'soft', soft_bounce_count: 3, bounce_paused_at: new Date().toISOString(), bounce_note: 'Soft bounce: 452 Mailbox full' },
      drafts,
      activities: [],
    });
    render(<Harness><GrowthPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('growth-home-review-open-lead-1')).toBeTruthy(), { timeout: 3000 });
    fireEvent.click(screen.getByTestId('growth-home-review-open-lead-1'));
    await waitFor(() => expect(screen.getByTestId('growth-soft-bounce-paused-notice')).toBeTruthy(), { timeout: 3000 });
    expect(screen.getByTestId('growth-soft-bounce-paused-notice').textContent).toContain('3 soft bounces');
    expect(screen.getByTestId('growth-soft-bounce-paused-notice').textContent).toContain('Update the email address');
  });

  it('keeps a free-inbox business email and labels verification as a free inbox', async () => {
    mockGetLead.mockResolvedValueOnce({
      lead: { ...lead, contact_email: 'owner@gmail.com', email_status: 'valid', email_status_note: 'Mail server found, but this is a free email address rather than a company domain.' },
      drafts,
      activities: [],
    });
    render(<Harness><GrowthPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('growth-home-review-open-lead-1')).toBeTruthy(), { timeout: 3000 });
    fireEvent.click(screen.getByTestId('growth-home-review-open-lead-1'));
    await waitFor(() => expect(screen.getByTestId('growth-sending-email').textContent).toContain('owner@gmail.com'), { timeout: 3000 });
    expect(screen.getByTestId('growth-email-status').textContent).toContain('Free inbox');
    expect((screen.getByTestId('growth-approve-lead') as HTMLButtonElement).disabled).toBe(false);
    expect(screen.getByTestId('growth-mailbox-hint').textContent).toContain('Hunter.io');
  });

  it('configures the paid Hunter.io provider in Playbook', async () => {
    render(<Harness><GrowthPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('growth-tab-playbook')).toBeTruthy());
    fireEvent.click(screen.getByTestId('growth-tab-playbook'));
    await waitFor(() => expect(screen.getByTestId('growth-provider-card')).toBeTruthy());
    expect(screen.getByTestId('growth-hunter-status').textContent).toContain('Not configured');
    fireEvent.change(screen.getByTestId('growth-hunter-key'), { target: { value: 'hunter-key-123456' } });
    fireEvent.click(screen.getByTestId('growth-hunter-enabled'));
    fireEvent.click(screen.getByTestId('growth-provider-save'));
    await waitFor(() => expect(mockSaveProviders).toHaveBeenCalledWith({ hunterApiKey: 'hunter-key-123456', hunterEnabled: true }));
    await waitFor(() => expect(screen.getByTestId('growth-hunter-status').textContent).toContain('Enabled'));
    expect((screen.getByTestId('growth-hunter-key') as HTMLInputElement).value).toBe('');
    expect(screen.getByTestId('growth-provider-card').textContent).toContain('Hunter.io is a separate paid subscription');
  });

  it('configures the paid Listclean mailbox verification provider in Playbook', async () => {
    render(<Harness><GrowthPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('growth-tab-playbook')).toBeTruthy());
    fireEvent.click(screen.getByTestId('growth-tab-playbook'));
    await waitFor(() => expect(screen.getByTestId('growth-listclean-card')).toBeTruthy());
    expect(screen.getByTestId('growth-listclean-status').textContent).toContain('Not configured');
    fireEvent.change(screen.getByTestId('growth-listclean-key'), { target: { value: 'listclean-key-7890' } });
    fireEvent.click(screen.getByTestId('growth-listclean-enabled'));
    fireEvent.click(screen.getByTestId('growth-listclean-save'));
    await waitFor(() => expect(mockSaveProviders).toHaveBeenCalledWith({ listcleanApiKey: 'listclean-key-7890', listcleanEnabled: true }));
    await waitFor(() => expect(screen.getByTestId('growth-listclean-status').textContent).toContain('Enabled'));
    expect((screen.getByTestId('growth-listclean-key') as HTMLInputElement).value).toBe('');
    expect(screen.getByTestId('growth-listclean-card').textContent).toContain('Listclean is a separate account');
    await waitFor(() => expect((screen.getByTestId('growth-listclean-clean-leads') as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByTestId('growth-listclean-clean-leads'));
    await waitFor(() => expect(mockCleanListclean).toHaveBeenCalledWith({ limit: 10 }));
    fireEvent.click(screen.getByTestId('growth-listclean-batch-start'));
    await waitFor(() => expect(mockStartListcleanBatch).toHaveBeenCalledWith({ limit: 3000 }));
    await waitFor(() => expect(screen.getByTestId('growth-listclean-batch-status').textContent).toContain('completed'));
    expect(screen.getByTestId('growth-listclean-batch-status').textContent).toContain('20 valid, 3 unknown, 2 invalid');
  });

  it('lets a workspace admin save and clear discovery provider keys', async () => {
    render(<Harness><GrowthPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('growth-tab-playbook')).toBeTruthy());
    fireEvent.click(screen.getByTestId('growth-tab-playbook'));
    await waitFor(() => expect(screen.getByTestId('growth-discovery-row-foursquare')).toBeTruthy());
    expect(screen.getByTestId('growth-discovery-status-foursquare').textContent).toContain('Not configured');
    expect(screen.getByTestId('growth-discovery-managed').textContent).toContain('4 of 100 searches used');
    fireEvent.change(screen.getByTestId('growth-discovery-key-foursquare'), { target: { value: 'fsq-secret-key-3456' } });
    fireEvent.click(screen.getByTestId('growth-discovery-save-foursquare'));
    await waitFor(() => expect(mockSaveDiscoveryProviders).toHaveBeenCalledWith({ providers: { foursquare: { apiKey: 'fsq-secret-key-3456', enabled: true } } }));
    await waitFor(() => expect(screen.getByTestId('growth-discovery-status-foursquare').textContent).toContain('Workspace key ending 3456'));
    expect((screen.getByTestId('growth-discovery-key-foursquare') as HTMLInputElement).value).toBe('');
    fireEvent.click(screen.getByTestId('growth-discovery-clear-foursquare'));
    await waitFor(() => expect(mockSaveDiscoveryProviders).toHaveBeenCalledWith({ providers: { foursquare: { clearKey: true, enabled: false } } }));
  });

  it('lets admins choose between enabled mailbox providers and calls Listclean explicitly', async () => {
    mockGetProviders.mockResolvedValueOnce({ providers: {
      hunter: { configured: true, enabled: true, keyHint: '3456' },
      listclean: { configured: true, enabled: true, keyHint: '7890' },
    }, notes: [] });
    render(<Harness><GrowthPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('growth-home-review-open-lead-1')).toBeTruthy(), { timeout: 3000 });
    fireEvent.click(screen.getByTestId('growth-home-review-open-lead-1'));
    await waitFor(() => expect(screen.getByTestId('growth-verify-mailbox')).toBeTruthy(), { timeout: 3000 });
    const providerSelect = screen.getByTestId('growth-mailbox-provider') as HTMLSelectElement;
    expect(providerSelect.value).toBe('listclean');
    expect(screen.getByTestId('growth-verify-mailbox').textContent).toContain('Listclean');
    expect(screen.getByTestId('growth-mailbox-hint').textContent).toContain('Listclean');
    mockVerifyMailbox.mockResolvedValueOnce({ lead: { ...lead, email_status: 'invalid', email_status_note: 'Listclean mailbox check: this specific mailbox is undeliverable and would likely bounce.' }, verification: { status: 'invalid', roleBased: false, freeEmail: false, reason: 'Listclean mailbox check: this specific mailbox is undeliverable and would likely bounce.', provider: 'listclean', mailboxResult: null, score: null, acceptAll: false, checkedAt: new Date().toISOString() } });
    fireEvent.click(screen.getByTestId('growth-verify-mailbox'));
    await waitFor(() => expect(mockVerifyMailbox).toHaveBeenCalledWith('lead-1', 'listclean'), { timeout: 3000 });
    await waitFor(() => expect(screen.getByTestId('growth-email-status-note').textContent).toContain('would likely bounce'), { timeout: 3000 });
    fireEvent.change(screen.getByTestId('growth-mailbox-provider'), { target: { value: 'hunter' } });
    expect(screen.getByTestId('growth-verify-mailbox').textContent).toContain('Hunter.io');
    fireEvent.click(screen.getByTestId('growth-verify-mailbox'));
    await waitFor(() => expect(mockVerifyMailbox).toHaveBeenCalledWith('lead-1', 'hunter'), { timeout: 3000 });
  });

  it('runs Hunter enrichment on explicit click and deep registry search', async () => {
    mockGetProviders.mockResolvedValueOnce({ providers: { hunter: { configured: true, enabled: true, keyHint: '3456' }, listclean: { configured: false, enabled: false, keyHint: null } }, notes: [] });
    mockEnrichLead.mockResolvedValueOnce({ provider: 'hunter', domain: 'harborphysio.com', candidates: [{
      email: 'maya@harborphysio.com', name: 'Maya Chen', firstName: 'Maya', lastName: 'Chen', position: 'Clinic Owner',
      confidence: 92, seniority: 'owner', department: 'management', linkedin: null, decisionMaker: true, verificationStatus: 'valid',
    }] });
    mockRegistrySearch.mockResolvedValueOnce({
      configured: true, provider: 'companies_house', jurisdiction: 'uk', query: 'Harbor Physio',
      matches: [{ name: 'HARBOR PHYSIO LTD', number: '12345678', status: 'active', address: '1 High St, London', incorporated: '2020-01-02',
        officers: [{ name: 'OKAFOR, Ada', role: 'director', occupation: 'Physiotherapist' }], officersUrl: 'https://example.test/company/12345678/officers' }],
      links: [], notes: [],
    });
    render(<Harness><GrowthPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('growth-home-review-open-lead-1')).toBeTruthy(), { timeout: 3000 });
    fireEvent.click(screen.getByTestId('growth-home-review-open-lead-1'));
    await waitFor(() => expect(screen.getByTestId('growth-enrich-contacts')).toBeTruthy(), { timeout: 3000 });
    await waitFor(() => expect((screen.getByTestId('growth-enrich-contacts') as HTMLButtonElement).disabled).toBe(false), { timeout: 3000 });
    fireEvent.click(screen.getByTestId('growth-enrich-contacts'));
    await waitFor(() => expect(screen.getByTestId('growth-enrich-candidates').textContent).toContain('Maya Chen'), { timeout: 3000 });
    expect(screen.getByTestId('growth-enrich-candidate-maya@harborphysio.com').textContent).toContain('Decision maker');
    expect(mockEnrichLead).toHaveBeenCalledWith('lead-1');
    fireEvent.click(screen.getByTestId('growth-enrich-use-maya@harborphysio.com'));
    expect((screen.getByTestId('growth-edit-email') as HTMLInputElement).value).toBe('maya@harborphysio.com');
    mockVerifyMailbox.mockResolvedValueOnce({ lead: { ...lead, email_status: 'unknown', email_status_note: 'Hunter.io could not confirm this specific mailbox because the domain is catch-all.' }, verification: { status: 'unknown', roleBased: false, freeEmail: false, reason: 'Hunter.io could not confirm this specific mailbox because the domain is catch-all.', provider: 'hunter', mailboxResult: 'risky', score: 40, acceptAll: true, checkedAt: new Date().toISOString() } });
    await waitFor(() => expect((screen.getByTestId('growth-verify-mailbox') as HTMLButtonElement).disabled).toBe(false), { timeout: 3000 });
    fireEvent.click(screen.getByTestId('growth-verify-mailbox'));
    await waitFor(() => expect(mockVerifyMailbox).toHaveBeenCalledWith('lead-1', 'hunter'), { timeout: 3000 });
    await waitFor(() => expect(screen.getByTestId('growth-email-status-note').textContent).toContain('catch-all'), { timeout: 3000 });
    expect(screen.getByTestId('growth-email-status').textContent).toContain('Mailbox not confirmed');
    fireEvent.click(screen.getByTestId('growth-registry-deep'));
    await waitFor(() => expect(screen.getByTestId('growth-registry-results').textContent).toContain('HARBOR PHYSIO LTD'), { timeout: 3000 });
    expect(screen.getByTestId('growth-registry-match-12345678').textContent).toContain('OKAFOR, Ada');
    expect(screen.getByTestId('growth-registry-match-12345678').textContent).toContain('director');
    expect(mockRegistrySearch).toHaveBeenCalledWith('Harbor Physio');
  });

  it('shows website research facts and warns before regenerating legacy generic Email 1 drafts', async () => {
    const legacy = {
      ...drafts[0],
      subject: 'Quick idea for Harbor Physio',
      body: 'Hi Maya,\n\nI came across Harbor Physio and thought this could be relevant.\n\nJordan',
    };
    mockGetLead.mockResolvedValueOnce({
      lead: { ...lead, research: { url: 'https://harborphysio.com', title: 'Harbor Physio', description: 'Evening clinic in Westfield', headings: ['Book an appointment'], textExcerpt: 'Evening appointments and sports therapy.' } },
      drafts: [legacy, drafts[1], drafts[2]],
      activities: [],
    });
    render(<Harness><GrowthPage /></Harness>);
    await waitFor(() => expect(screen.getByTestId('growth-home-review-open-lead-1')).toBeTruthy(), { timeout: 3000 });
    fireEvent.click(screen.getByTestId('growth-home-review-open-lead-1'));
    await waitFor(() => expect(screen.getByTestId('growth-research-facts').textContent).toContain('Book an appointment'), { timeout: 3000 });
    expect(screen.getByTestId('growth-legacy-draft-warning').textContent).toContain('older generic template');
    expect(screen.getByTestId('growth-refresh-research')).toBeTruthy();
    fireEvent.click(screen.getByTestId('growth-legacy-refresh'));
    await waitFor(() => expect(mockResearchLead).toHaveBeenCalledWith('lead-1'), { timeout: 3000 });
  });

});
