/**
 * Reports summary — server-side aggregation (was: browser fetched 3 pages
 * = latest 150 conversations and aggregated client-side, understating
 * every total for busy workspaces).
 */
import { Router, Response } from 'express';
import type { Pool } from 'pg';
import { authMiddleware } from '../middleware/auth';
import { moduleGate } from '../services/workspaceModules';
import { AuthenticatedRequest } from '../middleware/types';
import { logger } from '../config/logger';

export const reportsRouter: Router = Router();

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
reportsRouter.use(authMiddleware(true));
reportsRouter.use(moduleGate('reports'));

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
reportsRouter.get('/summary', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const pg = req.app.locals.pg as Pool;
  const accountId = req.auth!.accountId;
  const workspaceId = req.auth!.workspaceId ?? null;
  try {
    const scope = 'account_id = $1 AND workspace_id IS NOT DISTINCT FROM $2::uuid';
  const scopeC = 'c.account_id = $1 AND c.workspace_id IS NOT DISTINCT FROM $2::uuid';
    const [totals, byStatus, byChannel, byDay, byAgent, byTeam] = await Promise.all([
      pg.query<{ total: number; unassigned: number; unread: number; starred: number }>(
        `SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE assigned_to IS NULL)::int AS unassigned,
                COUNT(*) FILTER (WHERE is_starred)::int AS starred,
                COUNT(*) FILTER (WHERE EXISTS (
                  SELECT 1 FROM messages m WHERE m.conversation_id = conversations.id
                    AND m.direction = 'inbound'
                    AND (conversations.last_read_at IS NULL OR m.created_at > conversations.last_read_at)
                ))::int AS unread
         FROM conversations WHERE ${scope}`,
        [accountId, workspaceId],
      ),
      pg.query<{ status: string; count: number }>(
        `SELECT status, COUNT(*)::int AS count FROM conversations WHERE ${scope} GROUP BY status ORDER BY count DESC`,
        [accountId, workspaceId],
      ),
      pg.query<{ channel: string; count: number }>(
        `SELECT COALESCE(ch.platform, 'unknown') AS channel, COUNT(*)::int AS count
         FROM conversations c LEFT JOIN channels ch ON ch.id = c.channel_id
         WHERE ${scopeC} GROUP BY 1 ORDER BY count DESC`,
        [accountId, workspaceId],
      ),
      pg.query<{ day: string; count: number }>(
        `SELECT to_char(updated_at, 'YYYY-MM-DD') AS day, COUNT(*)::int AS count
         FROM conversations
         WHERE ${scope} AND updated_at >= CURRENT_DATE - INTERVAL '13 days'
         GROUP BY 1 ORDER BY 1`,
        [accountId, workspaceId],
      ),
      pg.query<{
        agent_id: string; agent_name: string; total: number; open: number; resolved: number; resolution_rate: number;
      }>(
        `SELECT COALESCE(u.id::text, 'unassigned') AS agent_id,
                COALESCE(NULLIF(u.display_name, ''), u.email, 'Unassigned') AS agent_name,
                COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE c.status = 'open')::int AS open,
                COUNT(*) FILTER (WHERE c.status = 'resolved')::int AS resolved,
                CASE WHEN COUNT(*) > 0
                  THEN ROUND((COUNT(*) FILTER (WHERE c.status = 'resolved'))::numeric * 100 / COUNT(*))::int
                  ELSE 0 END AS resolution_rate
         FROM conversations c
         LEFT JOIN users u ON u.id = c.assigned_to
         WHERE ${scopeC}
         GROUP BY u.id, u.display_name, u.email
         ORDER BY total DESC, agent_name ASC`,
        [accountId, workspaceId],
      ),
      pg.query<{
        team_id: string; team_name: string; total: number; open: number; resolved: number; resolution_rate: number;
      }>(
        `SELECT COALESCE(t.id::text, 'unassigned') AS team_id,
                COALESCE(t.name, 'Unassigned') AS team_name,
                COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE c.status = 'open')::int AS open,
                COUNT(*) FILTER (WHERE c.status = 'resolved')::int AS resolved,
                CASE WHEN COUNT(*) > 0
                  THEN ROUND((COUNT(*) FILTER (WHERE c.status = 'resolved'))::numeric * 100 / COUNT(*))::int
                  ELSE 0 END AS resolution_rate
         FROM conversations c
         LEFT JOIN LATERAL (
           SELECT tm.team_id FROM team_members tm
           JOIN teams tt ON tt.id = tm.team_id
           WHERE tm.user_id = c.assigned_to AND tt.workspace_id = c.workspace_id
           ORDER BY tt.name ASC LIMIT 1
         ) atm ON TRUE
         LEFT JOIN teams t ON t.id = COALESCE(c.team_id, atm.team_id)
         WHERE ${scopeC}
         GROUP BY t.id, t.name
         ORDER BY total DESC, team_name ASC`,
        [accountId, workspaceId],
      ),
    ]);

    const t = totals.rows[0] ?? { total: 0, unassigned: 0, unread: 0, starred: 0 };
    const statusCounts: Record<string, number> = {};
    for (const r of byStatus.rows) statusCounts[r.status] = r.count;
    const dayMap = new Map(byDay.rows.map((r) => [r.day, r.count]));
    const days: Array<{ label: string; iso: string; count: number }> = [];
    for (let i = 13; i >= 0; i--) {
      const d = new Date(Date.now() - i * 24 * 60 * 60 * 1000);
      const iso = d.toISOString().slice(0, 10);
      days.push({ label: d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' }), iso, count: dayMap.get(iso) ?? 0 });
    }
    const resolved = statusCounts.resolved ?? 0;
    res.json({
      total: t.total,
      statusCounts,
      channelCounts: Object.fromEntries(byChannel.rows.map((r) => [r.channel, r.count])),
      unassigned: t.unassigned,
      unread: t.unread,
      starred: t.starred,
      open: statusCounts.open ?? 0,
      resolved,
      resolutionRate: t.total ? Math.round((resolved / t.total) * 100) : 0,
      days,
      byAgent: byAgent.rows,
      byTeam: byTeam.rows,
    });
  } catch (err) {
    logger.error({ err }, 'Failed to load reports summary');
    res.status(500).json({ error: 'Failed to load report data' });
  }
});
