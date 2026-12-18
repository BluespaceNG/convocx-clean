import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { Theme } from '@astryxdesign/core';
import { convocx } from '../../theme/convocx';
import { GrowthPage } from './GrowthPage';

const mockOverview = vi.fn();
const mockListLeads = vi.fn();
const mockGetLead = vi.fn();
const mockImport = vi.fn();
const mockRunCampaign = vi.fn();
const mockApproveLead = vi.fn();
const mockBulkApprove = vi.fn();
const mockRejectLead = vi.fn();
const mockUnsubLead = vi.fn();
const mockUpdateLead = vi.fn();
const mockUpdateDraft = vi.fn();
const mockSendLead = vi.fn();
const mockGetPlaybook = vi.fn();
const mockSavePlaybook = vi.fn();
const mockGetInsights = vi.fn();
const mockListSuppressions = vi.fn();
const mockAddSuppression = vi.fn();
const mockDeleteSuppression = vi.fn();

vi.mock('../../inbox/api', () => ({
  api: {
    getOutreachOverview: (...a: unknown[]) => mockOverview(...a),
    listOutreachLeads: (...a: unknown[]) => mockListLeads(...a),
    getOutreachLead: (...a: unknown[]) => mockGetLead(...a),
    importOutreach: (...a: unknown[]) => mockImport(...a),
    runOutreachCampaign: (...a: unknown[]) => mockRunCampaign(...a),
    approveOutreachLead: (...a: unknown[]) => mockApproveLead(...a),
    bulkApproveOutreach: (...a: unknown[]) => mockBulkApprove(...a),
    rejectOutreachLead: (...a: unknown[]) => mockRejectLead(...a),
    unsubscribeOutreachLead: (...a: unknown[]) => mockUnsubLead(...a),
    updateOutreachLead: (...a: unknown[]) => mockUpdateLead(...a),
    updateOutreachDraft: (...a: unknown[]) => mockUpdateDraft(...a),
    sendOutreachLead: (...a: unknown[]) => mockSendLead(...a),
    getGrowthPlaybook: (...a: unknown[]) => mockGetPlaybook(...a),
    saveGrowthPlaybook: (...a: unknown[]) => mockSavePlaybook(...a),
    getOutreachInsights: (...a: unknown[]) => mockGetInsights(...a),
    listOutreachSuppressions: (...a: unknown[]) => mockListSuppressions(...a),
    addOutreachSuppression: (...a: unknown[]) => mockAddSuppression(...a),
    deleteOutreachSuppression: (...a: unknown[]) => mockDeleteSuppression(...a),
  },
}));

vi.mock('../../inbox/auth', () => ({
  useAuth: () => ({ user: { displayName: 'Jordan Lee', email: 'jordan@example.com' } }),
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
  is_hot: false, draft_count: 3, sent_count: 0, created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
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
  campaigns: [{ id: 'camp-1', name: 'Dental groups', status: 'active', channel_name: 'hello@acme.com', lead_count: 3, pending_count: 0, qualified_count: 1, approved_count: 1, sent_count: 2, replied_count: 1, hot_count: 1, created_at: new Date().toISOString(), updated_at: new Date().toISOString() }],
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
    mockOverview.mockResolvedValue(overview);
    mockListLeads.mockResolvedValue({ leads: [lead], total: 1 });
    mockGetLead.mockResolvedValue({
      lead,
      drafts,
      activities: [{ id: 'a1', type: 'lead.qualified', detail: 'Qualified Harbor Physio · score 82', created_at: new Date().toISOString() }],
    });
    mockApproveLead.mockResolvedValue({ lead: { ...lead, status: 'approved' }, drafts });
    mockImport.mockResolvedValue({ campaign: { id: 'camp-new', name: 'Dental groups' }, imported: 2, skipped: 0, leads: [] });
    mockRunCampaign.mockResolvedValue({ processed: 2, qualified: 2, rejected: 0, failed: 0, remaining: 0 });
    mockSendLead.mockResolvedValue({ lead: { ...lead, status: 'contacted' }, draft: { ...drafts[0], status: 'sent' }, conversationId: 'conv-1', providerMessageId: 'm1' });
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
    mockGetInsights.mockResolvedValue({
      pipeline: { total_leads: 8, qualified: 5, approved: 4, contacted: 4, replied: 2, hot: 1, unsubscribed: 1, rejected: 1, reply_rate: 0.5, hot_rate: 0.25, unsubscribe_rate: 0.25 },
      drafts: { total: 9, sent: 4, approved: 2, edited: 2, total_edits: 3, edit_rate: 0.222 },
      steps: [{ step: 1, leads_contacted: 4, replied: 2, hot: 1, unsubscribed: 1 }],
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
    fireEvent.click(screen.getByTestId('growth-playbook-save'));
    await waitFor(() => expect(mockSavePlaybook).toHaveBeenCalledWith(expect.objectContaining({ offer: 'AI front desk for clinics', dailySendLimit: 45 })));
    expect(screen.getByTestId('growth-suppression-list').textContent).toContain('blocked@example.com');
    fireEvent.change(screen.getByTestId('growth-suppression-email'), { target: { value: 'new@example.com' } });
    fireEvent.click(screen.getByTestId('growth-suppression-add'));
    await waitFor(() => expect(mockAddSuppression).toHaveBeenCalledWith(expect.objectContaining({ email: 'new@example.com', reason: 'requested' })));
    await waitFor(() => expect(screen.getByTestId('growth-suppression-sup-2')).toBeTruthy());
    expect(screen.getByTestId('growth-guide-card').textContent).toContain('never a ConvoCX address');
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
  });
});
