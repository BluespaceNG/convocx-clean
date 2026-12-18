/**
 * Growth Agent Phase 3A — scheduled email worker.
 *
 * Finds approved drafts whose scheduled_at is due, claims a short DB lease
 * (schedule_lock_until) so overlapping workers cannot double-send, sends
 * through the existing sendOutreachDraft guardrails/mailbox, and reports
 * per-item results. Retryable failures (daily cap, mailbox/temporary send)
 * retry up to 3 times; permanent failures clear the schedule and record a
 * schedule_error + activity for human review.
 */
import type { Db } from './conversations';
import { logger } from '../config/logger';
import { OutreachError, sendOutreachDraft } from './outreachAgent';
import {
  nextAutoFollowUpAt,
  scheduleFromCampaignRow,
} from './outreachSchedule';

export interface ScheduledSendOutcome {
  draftId: string;
  leadId: string;
  status: 'sent' | 'retried' | 'failed' | 'skipped';
  code?: string | null;
  error?: string | null;
}

export interface ScheduledSendSummary {
  due: number;
  sent: number;
  retried: number;
  failed: number;
  skipped: number;
  outcomes: ScheduledSendOutcome[];
}

interface DueRow {
  id: string;
  lead_id: string;
  step: number;
  account_id: string;
  workspace_id: string | null;
  actor_user_id: string | null;
  schedule_attempts: number | null;
  company_name: string;
  campaign_id: string;
  timezone?: string | null;
  send_window_start?: string | null;
  send_window_end?: string | null;
  send_days?: number[] | null;
  follow_up_delay_days?: number | null;
  auto_followups?: boolean | null;
}

export async function processDueOutreachSchedules(
  pg: Db,
  opts: {
    limit?: number;
    now?: Date;
    sendDraft?: typeof sendOutreachDraft;
  } = {},
): Promise<ScheduledSendSummary> {
  const limit = Math.max(1, Math.min(100, Math.floor(Number(opts.limit) || 25)));
  const now = opts.now ?? new Date();
  const sendDraft = opts.sendDraft ?? sendOutreachDraft;
  const lockUntil = new Date(now.getTime() + 5 * 60_000);
  const summary: ScheduledSendSummary = { due: 0, sent: 0, retried: 0, failed: 0, skipped: 0, outcomes: [] };

  const dueRes = await pg.query<DueRow>(
    `SELECT d.id, d.lead_id, d.step, d.schedule_attempts,
            l.account_id, l.workspace_id, l.company_name, l.campaign_id,
            COALESCE(l.approved_by, l.created_by, c.created_by) AS actor_user_id,
            c.timezone, c.send_window_start, c.send_window_end,
            c.send_days, c.follow_up_delay_days, c.auto_followups
     FROM outreach_drafts d
     JOIN outreach_leads l ON l.id = d.lead_id
     JOIN outreach_campaigns c ON c.id = l.campaign_id
     WHERE d.status = 'approved'
       AND d.scheduled_at IS NOT NULL AND d.scheduled_at <= $1
       AND l.status IN ('approved', 'contacted')
       AND COALESCE(l.approved_by, l.created_by, c.created_by) IS NOT NULL
       AND (d.schedule_lock_until IS NULL OR d.schedule_lock_until < $1)
     ORDER BY d.scheduled_at ASC
     LIMIT $2`,
    [now, limit],
  );
  summary.due = dueRes.rows.length;

  for (const row of dueRes.rows) {
    // Atomic-ish claim: only one worker gets the row while the lease holds.
    const claim = await pg.query<{ id: string }>(
      `UPDATE outreach_drafts
       SET schedule_lock_until = $3, updated_at = NOW()
       WHERE id = $1
         AND status = 'approved'
         AND scheduled_at IS NOT NULL AND scheduled_at <= $2
         AND (schedule_lock_until IS NULL OR schedule_lock_until < $2)
       RETURNING id`,
      [row.id, now, lockUntil],
    );
    if (!claim.rows[0]) {
      summary.skipped += 1;
      summary.outcomes.push({ draftId: row.id, leadId: row.lead_id, status: 'skipped' });
      continue;
    }

    try {
      await sendDraft(pg, {
        accountId: row.account_id,
        workspaceId: row.workspace_id,
        userId: row.actor_user_id as string,
        leadId: row.lead_id,
        draftId: row.id,
      });
      await pg.query(
        `UPDATE outreach_drafts
         SET schedule_lock_until = NULL, schedule_error = NULL, schedule_attempts = 0, updated_at = NOW()
         WHERE id = $1`,
        [row.id],
      ).catch(() => undefined);
      summary.sent += 1;
      summary.outcomes.push({ draftId: row.id, leadId: row.lead_id, status: 'sent' });
    } catch (err) {
      const attempts = Number(row.schedule_attempts ?? 0) + 1;
      const status = err instanceof OutreachError ? err.status : 500;
      const code = err instanceof OutreachError ? err.code : 'OUTREACH_SCHEDULE_SEND_FAILED';
      const message = (err instanceof Error ? err.message : 'Scheduled send failed').slice(0, 500);
      // Retry transient conditions (daily cap, mailbox temporarily absent, 5xx).
      const retryable = status === 429 || status >= 500 || code === 'OUTREACH_MAILBOX_REQUIRED';
      if (retryable && attempts < 3) {
        const schedule = scheduleFromCampaignRow(row);
        const retryFrom = new Date(now.getTime() + 30 * 60_000);
        const nextAt = nextAutoFollowUpAt({ from: retryFrom, delayDays: 0, schedule });
        await pg.query(
          `UPDATE outreach_drafts
           SET scheduled_at = $2, schedule_error = $3, schedule_attempts = $4,
               schedule_lock_until = NULL, updated_at = NOW()
           WHERE id = $1`,
          [row.id, nextAt, message, attempts],
        ).catch(() => undefined);
        summary.retried += 1;
        summary.outcomes.push({ draftId: row.id, leadId: row.lead_id, status: 'retried', code, error: message });
        logger.warn({ draftId: row.id, attempts, code, nextAt }, 'Scheduled outreach send failed — will retry');
      } else {
        await pg.query(
          `UPDATE outreach_drafts
           SET scheduled_at = NULL, schedule_error = $2, schedule_attempts = $3,
               schedule_lock_until = NULL, updated_at = NOW()
           WHERE id = $1`,
          [row.id, message, attempts],
        ).catch(() => undefined);
        await pg.query(
          `INSERT INTO outreach_activities (account_id, workspace_id, campaign_id, lead_id, actor_user_id, type, detail, metadata)
           VALUES ($1, $2, $3, $4, NULL, 'send.schedule_failed', $5, $6::jsonb)`,
          [
            row.account_id, row.workspace_id, row.campaign_id, row.lead_id,
            `Scheduled Email ${row.step} for ${row.company_name} failed: ${message}`.slice(0, 500),
            JSON.stringify({ draftId: row.id, step: row.step, code, attempts }),
          ],
        ).catch(() => undefined);
        summary.failed += 1;
        summary.outcomes.push({ draftId: row.id, leadId: row.lead_id, status: 'failed', code, error: message });
        logger.warn({ draftId: row.id, attempts, code }, 'Scheduled outreach send failed permanently');
      }
    }
  }
  return summary;
}
