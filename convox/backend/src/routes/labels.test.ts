import { describe, it, expect, vi, beforeEach } from 'vitest';
import express, { Express } from 'express';
import request from 'supertest';

vi.mock('../config/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

vi.mock('../middleware/auth', () => ({
  authMiddleware: () => (req: any, _res: any, next: any) => {
    req.auth = { userId: 'user-1', accountId: 'acct-1', workspaceId: 'ws-1' };
    next();
  },
}));

vi.mock('../services/labels', () => ({
  listLabels: vi.fn(),
  getLabel: vi.fn(),
  createLabel: vi.fn(),
  updateLabel: vi.fn(),
  deleteLabel: vi.fn(),
  addLabelToConversation: vi.fn(),
  removeLabelFromConversation: vi.fn(),
}));

vi.mock('../services/conversations', () => ({
  getConversation: vi.fn(),
}));

import * as labelsSvc from '../services/labels';
import * as conversationsSvc from '../services/conversations';
import { labelsRouter } from './labels';

function createApp(): Express {
  const app = express();
  app.use(express.json());
  app.locals.pg = { query: vi.fn() };
  app.use('/api/labels', labelsRouter);
  return app;
}

describe('labels routes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('GET /api/labels', () => {
    it('lists workspace labels', async () => {
      (labelsSvc.listLabels as any).mockResolvedValue([{ id: 'l1', name: 'VIP', color: '#f59e0b' }]);
      const app = createApp();
      const res = await request(app).get('/api/labels');
      expect(res.status).toBe(200);
      expect(res.body.labels).toHaveLength(1);
      expect(labelsSvc.listLabels).toHaveBeenCalledWith(expect.anything(), 'ws-1', undefined);
    });
  });

  describe('POST /api/labels', () => {
    it('creates a label', async () => {
      (labelsSvc.createLabel as any).mockResolvedValue({ id: 'l1', name: 'VIP', color: '#f59e0b' });
      const app = createApp();
      const res = await request(app).post('/api/labels').send({ name: 'VIP', color: '#f59e0b' });
      expect(res.status).toBe(201);
      expect(res.body.label.name).toBe('VIP');
    });

    it('rejects a label without a name', async () => {
      const app = createApp();
      const res = await request(app).post('/api/labels').send({ color: '#f59e0b' });
      expect(res.status).toBe(422);
    });
  });

  describe('PATCH /api/labels/:id', () => {
    it('updates a label', async () => {
      (labelsSvc.updateLabel as any).mockResolvedValue({ id: 'l1', name: 'VIPS', color: '#ef4444' });
      const app = createApp();
      const res = await request(app).patch('/api/labels/l1').send({ name: 'VIPS' });
      expect(res.status).toBe(200);
      expect(res.body.label.name).toBe('VIPS');
    });

    it('returns 404 when the label is not found', async () => {
      (labelsSvc.updateLabel as any).mockResolvedValue(null);
      const app = createApp();
      const res = await request(app).patch('/api/labels/l1').send({ name: 'X' });
      expect(res.status).toBe(404);
    });
  });

  describe('DELETE /api/labels/:id', () => {
    it('deletes a label', async () => {
      (labelsSvc.deleteLabel as any).mockResolvedValue(true);
      const app = createApp();
      const res = await request(app).delete('/api/labels/l1');
      expect(res.status).toBe(200);
      expect(res.body.deleted).toBe(true);
    });
  });

  describe('POST /api/labels/assign/:conversationId', () => {
    it('assigns a label to a conversation', async () => {
      (conversationsSvc.getConversation as any).mockResolvedValue({ id: 'conv-1' });
      (labelsSvc.getLabel as any).mockResolvedValue({ id: 'label-uuid-1', name: 'VIP', color: '#f59e0b' });
      (labelsSvc.addLabelToConversation as any).mockResolvedValue(true);
      const app = createApp();
      const res = await request(app).post('/api/labels/assign/conv-1').send({ labelId: '11111111-1111-4111-8111-111111111111' });
      expect(res.status).toBe(200);
      expect(res.body.assigned).toBe(true);
    });

    it('returns 404 when the conversation is missing', async () => {
      (conversationsSvc.getConversation as any).mockResolvedValue(null);
      const app = createApp();
      const res = await request(app).post('/api/labels/assign/conv-1').send({ labelId: '11111111-1111-4111-8111-111111111111' });
      expect(res.status).toBe(404);
    });

    it('rejects a missing labelId', async () => {
      const app = createApp();
      const res = await request(app).post('/api/labels/assign/conv-1').send({});
      expect(res.status).toBe(422);
    });
  });

  describe('DELETE /api/labels/:labelId/assign/:conversationId', () => {
    it('removes a label from a conversation', async () => {
      (labelsSvc.removeLabelFromConversation as any).mockResolvedValue(true);
      const app = createApp();
      const res = await request(app).delete('/api/labels/l1/assign/conv-1');
      expect(res.status).toBe(200);
      expect(res.body.removed).toBe(true);
    });
  });
});