/** Workspace audit logging — best-effort, never blocks the request path. */
import type { Pool } from 'pg';
import type { Request, Response, NextFunction } from 'express';
import { logger } from '../config/logger';
import type { AuthInfo } from '../middleware/types';

const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const SKIP_PREFIXES = ['/api/internal', '/api/deploy', '/api/health'];

/** Turn `POST /api/companies/:id/contacts` into a stable audit action. */
export function deriveAuditAction(method: string, rawPath: string): { action: string; entityType: string; entityId: string | null; cleanPath: string } {
  const path = rawPath.split('?')[0];
  const idMatch = path.match(UUID_RE);
  const entityId = idMatch ? idMatch[0] : null;
  const cleanPath = path.replace(UUID_RE, ':id');
  const parts = cleanPath.replace(/^\/api\//, '').split('/').filter(Boolean);
  const entityType = parts[0] || 'system';
  const second = parts[1] || '';
  const third = parts[2] || '';
  const m = method.toUpperCase();
  let verb = m === 'POST' ? 'create' : m === 'PATCH' || m === 'PUT' ? 'update' : m === 'DELETE' ? 'delete' : m.toLowerCase();
  if (m === 'POST' && second && !second.startsWith(':')) verb = second.replace(/-/g, '_');
  if (m === 'POST' && second === ':id' && third) verb = `add_${third.replace(/-/g, '_')}`;
  if (m === 'DELETE' && second === ':id' && third) verb = `remove_${third.replace(/-/g, '_')}`;
  // A few nicer names for common composite routes.
  if (cleanPath === '/api/settings/workspace' && m === 'PATCH') { verb = 'update'; }
  if (cleanPath === '/api/auth/login' && m === 'POST') { verb = 'login'; }
  if (cleanPath === '/api/auth/register' && m === 'POST') { verb = 'register'; }
  if (cleanPath.includes('/messages') && m === 'POST') verb = 'message_sent';
  if (cleanPath.endsWith('/read') && m === 'POST') verb = 'read';
  if (cleanPath.endsWith('/bulk-status') && m === 'POST') verb = 'bulk_status';
  if (cleanPath.endsWith('/sync/email') && m === 'POST') verb = 'sync_email';
  return { action: `${entityType}.${verb}`, entityType, entityId, cleanPath };
}

export async function writeAuditLog(
  pg: Pool | undefined,
  auth: Partial<AuthInfo> | undefined,
  req: Pick<Request, 'ip' | 'headers'>,
  entry: { action: string; entityType?: string | null; entityId?: string | null; summary?: string | null; metadata?: Record<string, unknown> },
): Promise<void> {
  if (!pg || !auth?.accountId) return;
  try {
    const ua = String(req.headers?.['user-agent'] ?? '').slice(0, 500);
    const forwarded = req.headers?.['x-forwarded-for'];
    const forwardedIp = Array.isArray(forwarded) ? forwarded[0] : forwarded;
    const ip = String(forwardedIp || req.ip || '').split(',')[0].trim().slice(0, 120) || null;
    await pg.query(
      `INSERT INTO audit_logs (
         account_id, workspace_id, actor_user_id, actor_email, actor_role, impersonated_by,
         action, entity_type, entity_id, summary, metadata, ip_address, user_agent
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, $12, $13)`,
      [
        auth.accountId,
        auth.workspaceId ?? null,
        auth.userId ?? null,
        auth.userEmail ?? null,
        auth.role ?? null,
        auth.impersonatedBy ?? null,
        entry.action.slice(0, 120),
        entry.entityType?.slice(0, 80) ?? null,
        entry.entityId?.slice(0, 255) ?? null,
        entry.summary?.slice(0, 2000) ?? null,
        JSON.stringify(entry.metadata ?? {}),
        ip,
        ua || null,
      ],
    );
  } catch (err) {
    logger.warn({ err }, 'Audit log write failed');
  }
}

/** Express middleware: logs successful mutating API requests once the response
 *  finishes (by then the route's auth middleware has populated req.auth). */
export function auditMiddleware(req: Request, res: Response, next: NextFunction): void {
  const method = req.method.toUpperCase();
  if (!['POST', 'PATCH', 'PUT', 'DELETE'].includes(method)) return next();
  const rawPath = req.originalUrl.split('?')[0];
  if (SKIP_PREFIXES.some((p) => rawPath.startsWith(p))) return next();
  if (rawPath === '/api/auth/me/notification-prefs') return next();
  res.on('finish', () => {
    if (res.statusCode >= 400) return;
    const auth = (req as unknown as { auth?: AuthInfo }).auth;
    if (!auth?.accountId) return;
    const derived = deriveAuditAction(method, rawPath);
    const pg = (req.app?.locals?.pg as Pool | undefined);
    void writeAuditLog(pg, auth, req, {
      action: derived.action,
      entityType: derived.entityType,
      entityId: derived.entityId,
      summary: `${method} ${derived.cleanPath}`,
      metadata: {
        method,
        path: derived.cleanPath,
        query: req.query,
        statusCode: res.statusCode,
      },
    });
  });
  next();
}
