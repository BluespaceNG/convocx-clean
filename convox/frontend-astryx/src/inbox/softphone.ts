/**
 * In-app softphone launcher.
 *
 * Phone numbers in Contacts and meeting prep used to be `tel:` links, which
 * hand the call to the OS and pop a "choose an app" picker on desktop. The
 * workspace already has an in-app dialpad (Phone & QA), so we route the
 * number there instead and open the dialpad prefilled.
 */
const PENDING_DIAL_KEY = 'convox:softphone:pending-dial';
export const SOFTPHONE_DIAL_EVENT = 'convox:softphone-dial';

export function launchSoftphone(number: string): void {
  const target = String(number ?? '').trim();
  if (!target) return;
  const hash = window.location.hash || '';
  if (hash.startsWith('#/phone')) {
    window.dispatchEvent(new CustomEvent(SOFTPHONE_DIAL_EVENT, { detail: { number: target } }));
    return;
  }
  try {
    window.sessionStorage.setItem(PENDING_DIAL_KEY, target);
  } catch {
    // Storage can be blocked; the hash change still opens Phone & QA.
  }
  window.location.hash = '#/phone';
}

/** Read and clear the pending dial target when Phone & QA mounts. */
export function consumePendingSoftphoneDial(): string | null {
  try {
    const value = window.sessionStorage.getItem(PENDING_DIAL_KEY);
    if (value) window.sessionStorage.removeItem(PENDING_DIAL_KEY);
    return value;
  } catch {
    return null;
  }
}
