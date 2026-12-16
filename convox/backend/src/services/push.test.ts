import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { pushConfigured, vapidPublicKey } from './push';

describe('push VAPID config', () => {
  const env = { ...process.env };
  beforeEach(() => {
    delete process.env.VAPID_PUBLIC_KEY;
    delete process.env.VAPID_PRIVATE_KEY;
  });
  afterEach(() => {
    process.env = { ...env };
  });

  it('reports unconfigured when keys are absent', () => {
    expect(pushConfigured()).toBe(false);
    expect(vapidPublicKey()).toBeNull();
  });

  it('reports configured when both keys are present', () => {
    process.env.VAPID_PUBLIC_KEY = 'BTestPublic';
    process.env.VAPID_PRIVATE_KEY = 'TestPrivate';
    expect(pushConfigured()).toBe(true);
    expect(vapidPublicKey()).toBe('BTestPublic');
  });
});
