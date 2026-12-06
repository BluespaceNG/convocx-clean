// ConvoCX web chat widget — offline capture queue (FR-3.2.1)
//
// When the visitor's browser is offline (or a send fails), outbound messages
// are persisted to localStorage and flushed in order once connectivity returns
// or a retry succeeds. The queue is keyed per site key so multiple widgets on
// one page (or across sessions) do not clobber each other.

export interface QueuedWidgetMessage {
  id: string;
  siteKey: string;
  visitor?: { name?: string; email?: string; externalId?: string };
  body: string;
  queuedAt: string;
}

const PREFIX = 'convocx.widget.queue.';

export function queueKey(siteKey: string): string {
  return `${PREFIX}${siteKey}`;
}

export function readQueue(siteKey: string): QueuedWidgetMessage[] {
  try {
    const raw = localStorage.getItem(queueKey(siteKey));
    const parsed = raw ? (JSON.parse(raw) as QueuedWidgetMessage[]) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function appendToQueue(msg: QueuedWidgetMessage): void {
  try {
    const queue = readQueue(msg.siteKey);
    queue.push(msg);
    localStorage.setItem(queueKey(msg.siteKey), JSON.stringify(queue));
  } catch {
    // localStorage unavailable (private mode / quota) — best-effort only.
  }
}

export function removeFromQueue(siteKey: string, id: string): void {
  try {
    const next = readQueue(siteKey).filter((m) => m.id !== id);
    localStorage.setItem(queueKey(siteKey), JSON.stringify(next));
  } catch {
    // ignore
  }
}

export function flushQueue(
  siteKey: string,
  send: (msg: QueuedWidgetMessage) => Promise<unknown>,
): Promise<void> {
  return (async () => {
    const queue = readQueue(siteKey);
    if (queue.length === 0) return;

    for (const msg of queue) {
      try {
        await send(msg);
        removeFromQueue(siteKey, msg.id);
      } catch {
        // Stop at the first failure; the rest stay queued for the next retry.
        break;
      }
    }
  })();
}

export function isOnline(): boolean {
  return typeof navigator === 'undefined' ? true : navigator.onLine !== false;
}