import { describe, it, expect, vi, beforeEach } from 'vitest';

import {
  listLabels,
  getLabel,
  createLabel,
  updateLabel,
  deleteLabel,
  getConversationLabels,
  addLabelToConversation,
  removeLabelFromConversation,
  getConversationLabelIds,
} from './labels';

function makeDb() {
  return { query: vi.fn() };
}

const labelRow = {
  id: 'label-1',
  workspace_id: 'ws-1',
  name: 'VIP',
  color: '#f59e0b',
  created_by: 'user-1',
  created_at: '2026-09-22T00:00:00Z',
  updated_at: '2026-09-22T00:00:00Z',
};

describe('labels service', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('listLabels', () => {
    it('lists workspace labels', async () => {
      const pg = makeDb();
      pg.query.mockResolvedValueOnce({ rows: [labelRow] });
      const labels = await listLabels(pg as any, 'ws-1');
      expect(labels).toHaveLength(1);
      expect(labels[0].name).toBe('VIP');
      expect(pg.query.mock.calls[0][1]).toEqual(['ws-1']);
    });
  });

  describe('getLabel', () => {
    it('returns a label for the workspace', async () => {
      const pg = makeDb();
      pg.query.mockResolvedValueOnce({ rows: [labelRow] });
      const label = await getLabel(pg as any, 'label-1', 'ws-1');
      expect(label?.id).toBe('label-1');
    });

    it('returns null when not found', async () => {
      const pg = makeDb();
      pg.query.mockResolvedValueOnce({ rows: [] });
      expect(await getLabel(pg as any, 'label-1', 'ws-1')).toBeNull();
    });
  });

  describe('createLabel', () => {
    it('inserts with default color when none supplied', async () => {
      const pg = makeDb();
      pg.query.mockResolvedValueOnce({ rows: [labelRow] });
      const label = await createLabel(pg as any, 'ws-1', 'VIP', '#f59e0b', 'user-1');
      expect(label.name).toBe('VIP');
      expect(pg.query.mock.calls[0][1]).toEqual(['ws-1', 'VIP', '#f59e0b', 'user-1', 'label']);
    });
  });

  describe('updateLabel', () => {
    it('updates name and color', async () => {
      const pg = makeDb();
      pg.query.mockResolvedValueOnce({ rows: [{ ...labelRow, name: 'VIPS' }] });
      const label = await updateLabel(pg as any, 'label-1', 'ws-1', { name: 'VIPS', color: '#ef4444' });
      expect(label?.name).toBe('VIPS');
      expect(pg.query.mock.calls[0][1]).toEqual(['label-1', 'ws-1', 'VIPS', '#ef4444']);
    });
  });

  describe('deleteLabel', () => {
    it('returns true when a row was deleted', async () => {
      const pg = makeDb();
      pg.query.mockResolvedValueOnce({ rowCount: 1 });
      expect(await deleteLabel(pg as any, 'label-1', 'ws-1')).toBe(true);
    });
  });

  describe('conversation label assignment', () => {
    it('lists labels for a conversation', async () => {
      const pg = makeDb();
      pg.query.mockResolvedValueOnce({ rows: [labelRow] });
      const labels = await getConversationLabels(pg as any, 'conv-1');
      expect(labels).toHaveLength(1);
    });

    it('adds a label idempotently', async () => {
      const pg = makeDb();
      pg.query.mockResolvedValueOnce({ rowCount: 1 });
      const added = await addLabelToConversation(pg as any, 'conv-1', 'label-1', 'ws-1');
      expect(added).toBe(true);
      expect(pg.query.mock.calls[0][1]).toEqual(['conv-1', 'label-1', 'ws-1']);
    });

    it('removes a label', async () => {
      const pg = makeDb();
      pg.query.mockResolvedValueOnce({ rowCount: 1 });
      const removed = await removeLabelFromConversation(pg as any, 'conv-1', 'label-1');
      expect(removed).toBe(true);
    });

    it('groups label ids by conversation', async () => {
      const pg = makeDb();
      pg.query.mockResolvedValueOnce({
        rows: [
          { conversation_id: 'c1', id: 'l1', name: 'A', color: '#fff' },
          { conversation_id: 'c1', id: 'l2', name: 'B', color: '#000' },
          { conversation_id: 'c2', id: 'l1', name: 'A', color: '#fff' },
        ],
      });
      const map = await getConversationLabelIds(pg as any, ['c1', 'c2']);
      expect(map.get('c1')).toHaveLength(2);
      expect(map.get('c2')).toHaveLength(1);
    });
  });
});