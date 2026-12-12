/**
 * Attachment object store — SeaweedFS (S3-compatible, CT116).
 *
 * Chatwoot stores every attachment in object storage and serves it via a
 * URL; storing base64 data URLs in Postgres bloats rows and slows the
 * timeline. This service PUTs attachment bytes to the SeaweedFS filer
 * (LAN-only, no signing needed: PUT http://<filer>/<bucket>/<key>) and
 * serves them back through an authed backend proxy route
 * (GET /api/attachments/<key>) so the browser never needs LAN access.
 *
 * Fallback: when the filer is unreachable/unconfigured, callers keep the
 * inline data URL (previous behaviour) — attachments never get lost.
 */
import { logger } from '../config/logger';

const FILER_URL = process.env.S3_FILER_URL || 'http://192.168.1.92:8888';
const BUCKET = process.env.S3_BUCKET || 'convox-attachments';
// SeaweedFS S3 API keeps buckets under /buckets/<name> on the filer — the
// same data plane the S3 browser lists. Writing to /<name> would be
// invisible to S3 tooling (and vice versa).
const bucketPath = () => `/buckets/${BUCKET}`;

export function objectStoreConfigured(): boolean {
  return Boolean(process.env.S3_FILER_URL || process.env.S3_BUCKET);
}

export type FileKind = 'image' | 'audio' | 'video' | 'file';

export interface StoredAttachment {
  fileType: FileKind;
  /** Backend proxy path (or inline data URL fallback) used by the browser. */
  dataUrl: string;
  name?: string;
  extension?: string;
  fileSize?: number;
}

export function kindForContentType(contentType: string): FileKind {
  if (contentType.startsWith('image/')) return 'image';
  if (contentType.startsWith('audio/')) return 'audio';
  if (contentType.startsWith('video/')) return 'video';
  return 'file';
}

/** Store raw bytes; returns the proxied URL. Throws when storage fails. */
export async function putAttachment(key: string, body: Buffer, contentType: string): Promise<void> {
  const res = await fetch(`${FILER_URL}${bucketPath()}/${key}`, {
    method: 'PUT',
    headers: { 'Content-Type': contentType },
    body: new Uint8Array(body),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) {
    throw new Error(`Object store PUT failed: ${res.status}`);
  }
}

export async function getAttachment(key: string): Promise<{ body: Buffer; contentType: string } | null> {
  const res = await fetch(`${FILER_URL}${bucketPath()}/${key}`, { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) return null;
  const body = Buffer.from(await res.arrayBuffer());
  return { body, contentType: res.headers.get('Content-Type') ?? 'application/octet-stream' };
}

/**
 * Best-effort store: returns a proxied URL on success, or the original
 * data URL when the object store is down (graceful degradation).
 */
export async function storeAttachmentBestEffort(
  key: string,
  body: Buffer,
  contentType: string,
  fallbackDataUrl: string,
  name?: string,
): Promise<StoredAttachment> {
  const base: StoredAttachment = {
    fileType: kindForContentType(contentType),
    dataUrl: fallbackDataUrl,
    name,
    extension: name?.includes('.') ? name.split('.').pop() : undefined,
    fileSize: body.length,
  };
  try {
    await putAttachment(key, body, contentType);
    return { ...base, dataUrl: `/api/attachments/${key}` };
  } catch (err) {
    logger.warn({ err, key }, 'Attachment object store unavailable — keeping inline data URL');
    return base;
  }
}
