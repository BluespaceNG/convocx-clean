import type { Db } from './conversations';

// Labels + conversation_labels (PRD FR-2.10). The schema lives in migration
// 013 (labels, conversation_labels) with workspace-scoped RLS; these helpers
// are workspace-scoped CRUD + assignment used by routes/labels.ts.

export interface Label {
  id: string;
  workspace_id: string | null;
  name: string;
  color: string;
  kind: 'label' | 'tag';
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

interface LabelRow {
  id: string;
  workspace_id: string | null;
  name: string;
  color: string;
  kind: 'label' | 'tag';
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

function mapLabel(row: LabelRow): Label {
  return {
    id: row.id,
    workspace_id: row.workspace_id,
    name: row.name,
    color: row.color,
    kind: row.kind ?? 'label',
    created_by: row.created_by,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export async function listLabels(pg: Db, workspaceId: string | null, kind?: 'label' | 'tag'): Promise<Label[]> {
  // kind filter: 'label' = coloured conversation groups, 'tag' = plain
  // keyword chips. Undefined returns everything (back-compat).
  const result = kind
    ? await pg.query<LabelRow>(
        'SELECT * FROM labels WHERE workspace_id = $1 AND kind = $2 ORDER BY name ASC',
        [workspaceId, kind],
      )
    : await pg.query<LabelRow>(
        'SELECT * FROM labels WHERE workspace_id = $1 ORDER BY name ASC',
        [workspaceId],
      );
  return result.rows.map(mapLabel);
}

export async function getLabel(pg: Db, id: string, workspaceId: string | null): Promise<Label | null> {
  const result = await pg.query<LabelRow>(
    'SELECT * FROM labels WHERE id = $1 AND workspace_id = $2',
    [id, workspaceId],
  );
  return result.rows[0] ? mapLabel(result.rows[0]) : null;
}

export async function createLabel(
  pg: Db,
  workspaceId: string | null,
  name: string,
  color: string,
  userId: string,
  kind: 'label' | 'tag' = 'label',
): Promise<Label> {
  // Tags are plain keyword chips — force the neutral channel grey.
  const safeColor = kind === 'tag' ? '#6b6b80' : (color || '#6366f1');
  const result = await pg.query<LabelRow>(
    `INSERT INTO labels (workspace_id, name, color, created_by, kind)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING *`,
    [workspaceId, name, safeColor, userId, kind],
  );
  return mapLabel(result.rows[0]);
}

export async function updateLabel(
  pg: Db,
  id: string,
  workspaceId: string | null,
  patch: { name?: string; color?: string },
): Promise<Label | null> {
  const sets: string[] = ['updated_at = NOW()'];
  const values: unknown[] = [id, workspaceId];
  let paramIndex = 3;

  if (patch.name !== undefined) {
    sets.push(`name = $${paramIndex++}`);
    values.push(patch.name);
  }
  if (patch.color !== undefined) {
    sets.push(`color = $${paramIndex++}`);
    values.push(patch.color);
  }

  if (sets.length === 1) {
    return getLabel(pg, id, workspaceId);
  }

  const result = await pg.query<LabelRow>(
    `UPDATE labels SET ${sets.join(', ')} WHERE id = $1 AND workspace_id = $2 RETURNING *`,
    values,
  );
  return result.rows[0] ? mapLabel(result.rows[0]) : null;
}

export async function deleteLabel(pg: Db, id: string, workspaceId: string | null): Promise<boolean> {
  const result = await pg.query(
    'DELETE FROM labels WHERE id = $1 AND workspace_id = $2',
    [id, workspaceId],
  );
  return (result.rowCount ?? 0) > 0;
}

export async function getConversationLabels(pg: Db, conversationId: string): Promise<Label[]> {
  const result = await pg.query<LabelRow>(
    `SELECT l.*
     FROM labels l
     JOIN conversation_labels cl ON cl.label_id = l.id
     WHERE cl.conversation_id = $1
     ORDER BY l.name ASC`,
    [conversationId],
  );
  return result.rows.map(mapLabel);
}

export async function addLabelToConversation(
  pg: Db,
  conversationId: string,
  labelId: string,
  workspaceId: string | null,
): Promise<boolean> {
  const result = await pg.query(
    `INSERT INTO conversation_labels (conversation_id, label_id, workspace_id)
     VALUES ($1, $2, $3)
     ON CONFLICT (conversation_id, label_id) DO NOTHING`,
    [conversationId, labelId, workspaceId],
  );
  return (result.rowCount ?? 0) > 0;
}

export async function removeLabelFromConversation(
  pg: Db,
  conversationId: string,
  labelId: string,
): Promise<boolean> {
  const result = await pg.query(
    'DELETE FROM conversation_labels WHERE conversation_id = $1 AND label_id = $2',
    [conversationId, labelId],
  );
  return (result.rowCount ?? 0) > 0;
}

export async function getConversationLabelIds(pg: Db, conversationIds: string[]): Promise<Map<string, Label[]>> {
  if (conversationIds.length === 0) return new Map();
  const result = await pg.query<{ conversation_id: string; id: string; name: string; color: string }>(
    `SELECT cl.conversation_id, l.id, l.name, l.color
     FROM conversation_labels cl
     JOIN labels l ON l.id = cl.label_id
     WHERE cl.conversation_id = ANY($1)
     ORDER BY l.name ASC`,
    [conversationIds],
  );
  const map = new Map<string, Label[]>();
  for (const row of result.rows) {
    const list = map.get(row.conversation_id) ?? [];
    list.push({ id: row.id, workspace_id: null, name: row.name, color: row.color, kind: ((row as { kind?: 'label' | 'tag' }).kind ?? 'label'), created_by: null, created_at: '', updated_at: '' });
    map.set(row.conversation_id, list);
  }
  return map;
}