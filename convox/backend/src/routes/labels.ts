import { Router, Response } from 'express';
import type { Pool } from 'pg';
import { authMiddleware } from '../middleware/auth';
import { moduleGate } from '../services/workspaceModules';
import { AuthenticatedRequest } from '../middleware/types';
import { logger } from '../config/logger';
import {
  listLabels,
  getLabel,
  createLabel,
  updateLabel,
  deleteLabel,
  addLabelToConversation,
  removeLabelFromConversation,
} from '../services/labels';
import { getConversation } from '../services/conversations';
import type { Db } from '../services/conversations';
import { validate } from '../validation';
import { createLabelSchema, updateLabelSchema, assignLabelSchema } from '../validation/labels';

export const labelsRouter: Router = Router();

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
labelsRouter.use(authMiddleware(true));
labelsRouter.use(moduleGate('labels'));

// GET /api/labels — list workspace labels (FR-2.10)
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
labelsRouter.get('/', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const pg: Db = req.db ?? (req.app.locals.pg as Pool);
    const kind = req.query.kind === 'tag' ? 'tag' : req.query.kind === 'label' ? 'label' : undefined;
    const labels = await listLabels(pg, req.auth!.workspaceId ?? null, kind);
    res.json({ labels });
  } catch (err: any) {
    logger.error({ err }, 'Failed to list labels');
    res.status(500).json({ error: err.message || 'Failed to list labels' });
  }
});

// POST /api/labels — create a label
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
labelsRouter.post('/', validate(createLabelSchema), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const pg: Db = req.db ?? (req.app.locals.pg as Pool);
    if (!req.auth!.workspaceId) {
      res.status(422).json({ error: 'No workspace on this session — re-login to provision one.' });
      return;
    }
    const { name, color, kind } = req.body;
    const label = await createLabel(pg, req.auth!.workspaceId ?? null, name, color ?? '#6366f1', req.auth!.userId, kind === 'tag' ? 'tag' : 'label');
    res.status(201).json({ label });
  } catch (err: any) {
    logger.error({ err }, 'Failed to create label');
    res.status(500).json({ error: err.message || 'Failed to create label' });
  }
});

// PATCH /api/labels/:id — rename / recolor
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
labelsRouter.patch('/:id', validate(updateLabelSchema), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const pg: Db = req.db ?? (req.app.locals.pg as Pool);
    const { name, color } = req.body;
    const label = await updateLabel(pg, req.params.id, req.auth!.workspaceId ?? null, { name, color });
    if (!label) {
      res.status(404).json({ error: 'Label not found' });
      return;
    }
    res.json({ label });
  } catch (err: any) {
    logger.error({ err }, 'Failed to update label');
    res.status(500).json({ error: err.message || 'Failed to update label' });
  }
});

// DELETE /api/labels/:id — delete a label (conversation_labels cascade)
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
labelsRouter.delete('/:id', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const pg: Db = req.db ?? (req.app.locals.pg as Pool);
    const deleted = await deleteLabel(pg, req.params.id, req.auth!.workspaceId ?? null);
    if (!deleted) {
      res.status(404).json({ error: 'Label not found' });
      return;
    }
    res.json({ deleted: true });
  } catch (err: any) {
    logger.error({ err }, 'Failed to delete label');
    res.status(500).json({ error: err.message || 'Failed to delete label' });
  }
});

// POST /api/labels/assign/:conversationId — assign a label to a conversation
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
labelsRouter.post('/assign/:conversationId', validate(assignLabelSchema), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const pg: Db = req.db ?? (req.app.locals.pg as Pool);
    const workspaceId = req.auth!.workspaceId ?? null;
    const conversationId = req.params.conversationId;

    const convo = await getConversation(pg, conversationId, req.auth!.accountId, workspaceId);
    if (!convo) {
      res.status(404).json({ error: 'Conversation not found' });
      return;
    }
    const label = await getLabel(pg, req.body.labelId, workspaceId);
    if (!label) {
      res.status(404).json({ error: 'Label not found' });
      return;
    }

    await addLabelToConversation(pg, conversationId, label.id, workspaceId);
    res.json({ assigned: true, conversation_id: conversationId, label });
  } catch (err: any) {
    logger.error({ err }, 'Failed to assign label');
    res.status(500).json({ error: err.message || 'Failed to assign label' });
  }
});

// DELETE /api/labels/:labelId/assign/:conversationId — remove a label
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
labelsRouter.delete('/:labelId/assign/:conversationId', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const pg: Db = req.db ?? (req.app.locals.pg as Pool);
    const removed = await removeLabelFromConversation(pg, req.params.conversationId, req.params.labelId);
    res.json({ removed });
  } catch (err: any) {
    logger.error({ err }, 'Failed to remove label');
    res.status(500).json({ error: err.message || 'Failed to remove label' });
  }
});