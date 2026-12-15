import { describe, it, expect } from 'vitest';
import { urlBase64ToUint8Array, pushSupported } from './pushSubscribe';

describe('urlBase64ToUint8Array', () => {
  it('decodes URL-safe base64 with padding restored', () => {
    // "hello?" -> aGVsbG8_
    const bytes = urlBase64ToUint8Array('aGVsbG8_');
    expect(Array.from(bytes)).toEqual([104, 101, 108, 108, 111, 63]);
  });

  it('decodes a realistic 65-byte uncompressed-point VAPID key length', () => {
    const key = 'BDbVDGhc7xit2f7ixhEEp79STgMDS7Fgj80y9rfAqfEiSHAb8wbF2qAH-uVa2r6GV__pVnAVtgVLCv2Y4tGUNL8';
    expect(urlBase64ToUint8Array(key).length).toBe(65);
  });
});

describe('pushSupported', () => {
  it('is false in jsdom (no PushManager)', () => {
    expect(pushSupported()).toBe(false);
  });
});
