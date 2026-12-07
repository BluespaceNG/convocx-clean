// ConvoCX web chat widget service (FR-3.2.1)
//
// The embeddable widget posts visitor messages to a public endpoint. Writes go
// through the `widget_ingest_message` SECURITY DEFINER function (migration 016)
// so tenant RLS policies are satisfied with the owning workspace's context
// rather than bypassed. This service resolves branding config for the widget
// and exposes typed helpers for the route layer.
import type { Pool } from 'pg';
import { logger } from '../config/logger';

export interface WidgetVisitor {
  name?: string;
  email?: string;
  externalId?: string;
}

export interface WidgetMessageInput {
  siteKey: string;
  visitor?: WidgetVisitor;
  body: string;
  metadata?: Record<string, unknown>;
}

export interface WidgetIngestResult {
  conversation_id: string;
  message_id: string;
  workspace_id: string;
  account_id: string;
}

interface IngestRow {
  conversation_id: string;
  message_id: string;
  workspace_id: string;
  account_id: string;
}

export interface WidgetConfigResult {
  enabled: boolean;
  name: string;
  greeting: string;
  primaryColor: string;
  chatBubble: string;
  siteKey: string;
}

interface ConfigRow {
  channel_id: string;
  channel_name: string;
  greeting: string;
  primary_color: string;
  is_active: boolean;
}

/** Resolve branding config for a widget site key (public, no auth). */
export async function getWidgetConfig(
  pg: Pool,
  siteKey: string,
): Promise<WidgetConfigResult | null> {
  const result = await pg.query<ConfigRow>(
    `SELECT * FROM widget_get_config($1)`,
    [siteKey],
  );

  const row = result.rows[0];
  if (!row) return null;

  return {
    enabled: row.is_active,
    name: row.channel_name || 'ConvoCX',
    greeting: row.greeting || 'Hi there! How can we help?',
    primaryColor: row.primary_color || '#1db954', // Allpost brand default
    chatBubble: '/chat-bubble.svg',
    siteKey,
  };
}

/**
 * Ingest a widget inbound message via the SECURITY DEFINER function.
 * Throws { statusCode } on invalid site key so the route can map to 404/422.
 */
export async function ingestWidgetMessage(
  pg: Pool,
  input: WidgetMessageInput,
): Promise<WidgetIngestResult> {
  const siteKey = input.siteKey.trim();
  if (!siteKey) {
    const err = new Error('siteKey is required');
    (err as { statusCode?: number }).statusCode = 400;
    throw err;
  }

  const result = await pg.query<IngestRow>(
    `SELECT * FROM widget_ingest_message(
       $1, $2, $3, $4, $5, $6
     )`,
    [
      siteKey,
      input.visitor?.externalId ?? null,
      input.visitor?.name ?? '',
      input.visitor?.email ?? '',
      input.body,
      JSON.stringify(input.metadata ?? {}),
    ],
  );

  const row = result.rows[0];
  if (!row) {
    const err = new Error('Invalid widget site key');
    (err as { statusCode?: number }).statusCode = 404;
    throw err;
  }

  logger.info(
    { conversationId: row.conversation_id, siteKey },
    'Widget message ingested into inbox queue',
  );
  return row;
}