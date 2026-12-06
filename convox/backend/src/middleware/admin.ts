import { Response, NextFunction } from 'express';
import { Pool } from 'pg';
import { AuthenticatedRequest } from './types';
import { logger } from '../config/logger';

export function superAdminMiddleware() {
  return async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
    const auth = req.auth;
    if (!auth) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }

    if (auth.isSuperAdmin) {
      next();
      return;
    }

    const pg: Pool = req.app.locals.pg;
    try {
      const result = await pg.query<{ user_id: string }>(
        'SELECT user_id FROM super_admins WHERE user_id = $1',
        [auth.userId],
      );

      if (result.rows.length === 0) {
        res.status(403).json({ error: 'Super admin access required' });
        return;
      }

      next();
    } catch (err) {
      logger.error({ err }, 'Super admin middleware database error');
      res.status(500).json({ error: 'Authorization error' });
    }
  };
}

/** Require a super admin of a specific stage (used for impersonation = stage 1 only). */
export function superAdminStageMiddleware(stage: number) {
  return async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
    const auth = req.auth;
    if (!auth) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }

    if (auth.isSuperAdmin && auth.superAdminStage === stage) {
      next();
      return;
    }

    res.status(403).json({ error: `Super admin stage ${stage} access required` });
  };
}

export async function isSuperAdmin(pg: Pool, userId: string): Promise<boolean> {
  try {
    const result = await pg.query<{ user_id: string }>(
      'SELECT user_id FROM super_admins WHERE user_id = $1',
      [userId],
    );
    return result.rows.length > 0;
  } catch {
    return false;
  }
}
