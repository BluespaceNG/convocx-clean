/**
 * Web Push subscription client (VAPID) — used by NotificationsPage.
 *
 * Flow: fetch the server public key → ask Notification permission →
 * pushManager.subscribe({ userVisibleOnly, applicationServerKey }) →
 * POST the subscription to /api/push/subscribe (stored per user/device).
 * Everything is guarded: unsupported browsers (jsdom, older Safari) fail
 * with a readable message instead of throwing opaque errors.
 */
import { api } from './api';

export function pushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

/** Convert a URL-safe base64 VAPID public key to the Uint8Array subscribe() wants. */
export function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export async function getExistingSubscription(): Promise<PushSubscription | null> {
  if (!pushSupported()) return null;
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    if (!reg) return null;
    return await reg.pushManager.getSubscription();
  } catch {
    return null;
  }
}

/** Register Background Sync + Periodic Sync against the live registration. */
export async function registerBackgroundSync(): Promise<void> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    if (!reg) return;
    const wbSync = reg as ServiceWorkerRegistration & {
      sync?: { register(tag: string): Promise<void> };
      periodicSync?: { register(tag: string, opts?: { minInterval?: number }): Promise<void> };
    };
    if (wbSync.sync) {
      await wbSync.sync.register('convox-sync').catch(() => undefined);
    }
    if (wbSync.periodicSync && 'permissions' in navigator) {
      try {
        const status = await navigator.permissions.query({
          name: 'periodic-background-sync' as PermissionName,
        });
        if (status.state === 'granted') {
          await wbSync.periodicSync
            .register('convox-inbox', { minInterval: 24 * 60 * 60 * 1000 })
            .catch(() => undefined);
        }
      } catch {
        /* permission query unsupported — skip periodic sync */
      }
    }
  } catch {
    /* sync unavailable on this platform */
  }
}

/** Enable push on this device. Throws a readable Error on any failure path. */
export async function enablePush(): Promise<void> {
  if (!pushSupported()) {
    throw new Error('Push notifications are not supported in this browser.');
  }
  const { publicKey } = await api.getVapidPublicKey();
  if (!publicKey) {
    throw new Error('Push notifications are not configured on this server yet.');
  }
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    throw new Error('Notification permission was not granted.');
  }
  const reg = await navigator.serviceWorker.getRegistration();
  if (!reg) throw new Error('Service worker is not registered yet — reload the page and try again.');
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(publicKey) as BufferSource,
    });
  }
  const json = sub.toJSON();
  if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) {
    throw new Error('Browser returned an incomplete push subscription.');
  }
  await api.subscribePush({ endpoint: json.endpoint, keys: { p256dh: json.keys.p256dh, auth: json.keys.auth } });
  await registerBackgroundSync();
}

/** Disable push on this device (server row + browser subscription). */
export async function disablePush(): Promise<void> {
  const sub = await getExistingSubscription();
  if (sub) {
    await api.unsubscribePush(sub.endpoint).catch(() => undefined);
    await sub.unsubscribe().catch(() => undefined);
  }
}
