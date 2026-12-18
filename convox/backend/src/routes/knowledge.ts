/**
 * Knowledge base articles — workspace-scoped CRUD (was localStorage-only;
 * articles vanished on any other device/browser).
 */
import { Router, Response } from 'express';
import type { Pool } from 'pg';
import { authMiddleware } from '../middleware/auth';
import { moduleGate } from '../services/workspaceModules';
import { AuthenticatedRequest } from '../middleware/types';
import { logger } from '../config/logger';
import { validate } from '../validation';
import { z } from 'zod';

export const knowledgeRouter: Router = Router();

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
knowledgeRouter.use(authMiddleware(true));
knowledgeRouter.use(moduleGate('knowledge'));

const articleSchema = z.object({
  title: z.string().min(1).max(255),
  category: z.string().max(120).default('General'),
  body: z.string().min(1).max(50000),
});

interface ArticleRow {
  id: string; title: string; category: string; body: string; created_at: string; updated_at: string;
}

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
knowledgeRouter.get('/', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const pg = req.app.locals.pg as Pool;
  try {
    const { rows } = await pg.query<ArticleRow>(
      `SELECT id, title, category, body, created_at, updated_at FROM knowledge_articles
       WHERE account_id = $1 AND workspace_id IS NOT DISTINCT FROM $2::uuid
       ORDER BY updated_at DESC`,
      [req.auth!.accountId, req.auth!.workspaceId ?? null],
    );
    res.json({ articles: rows });
  } catch (err) {
    logger.error({ err }, 'Failed to list knowledge articles');
    res.status(500).json({ error: 'Failed to list knowledge articles' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
knowledgeRouter.post('/', validate(articleSchema), async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const pg = req.app.locals.pg as Pool;
  const { title, category, body } = req.body as { title: string; category: string; body: string };
  if (!req.auth!.workspaceId) {
    res.status(422).json({ error: 'No workspace on this session — re-login to provision one.' });
    return;
  }
  try {
    const { rows } = await pg.query<ArticleRow>(
      `INSERT INTO knowledge_articles (account_id, workspace_id, title, category, body, created_by)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, title, category, body, created_at, updated_at`,
      [req.auth!.accountId, req.auth!.workspaceId, title.slice(0, 255), (category || 'General').slice(0, 120), body, req.auth!.userId],
    );
    res.status(201).json({ article: rows[0] });
  } catch (err) {
    logger.error({ err }, 'Failed to create knowledge article');
    res.status(500).json({ error: 'Failed to create knowledge article' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
knowledgeRouter.patch('/:id', validate(articleSchema.partial()), async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const pg = req.app.locals.pg as Pool;
  const { title, category, body } = req.body as { title?: string; category?: string; body?: string };
  try {
    const { rows } = await pg.query<ArticleRow>(
      `UPDATE knowledge_articles SET
         title = COALESCE($3, title), category = COALESCE($4, category), body = COALESCE($5, body),
         updated_at = NOW()
       WHERE id = $1 AND account_id = $2
       RETURNING id, title, category, body, created_at, updated_at`,
      [req.params.id, req.auth!.accountId, title?.slice(0, 255) ?? null, category?.slice(0, 120) ?? null, body ?? null],
    );
    if (!rows[0]) {
      res.status(404).json({ error: 'Article not found' });
      return;
    }
    res.json({ article: rows[0] });
  } catch (err) {
    logger.error({ err }, 'Failed to update knowledge article');
    res.status(500).json({ error: 'Failed to update knowledge article' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
knowledgeRouter.delete('/:id', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const pg = req.app.locals.pg as Pool;
  try {
    const { rowCount } = await pg.query(
      'DELETE FROM knowledge_articles WHERE id = $1 AND account_id = $2',
      [req.params.id, req.auth!.accountId],
    );
    if (rowCount === 0) {
      res.status(404).json({ error: 'Article not found' });
      return;
    }
    res.json({ deleted: true });
  } catch (err) {
    logger.error({ err }, 'Failed to delete knowledge article');
    res.status(500).json({ error: 'Failed to delete knowledge article' });
  }
});
