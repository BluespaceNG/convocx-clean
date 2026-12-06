/**
 * CON-835 — client error forwarding tests.
 * Verifies window errors and unhandled rejections are POSTed (via beacon or
 * fetch) to /api/errors/client, with PII redacted.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { initErrorForwarder } from './errorForwarder';

describe('initErrorForwarder (CON-835)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  function mockBeacon() {
    const sendBeacon = vi.fn().mockReturnValue(true);
    Object.defineProperty(navigator, 'sendBeacon', { configurable: true, value: sendBeacon });
    return sendBeacon;
  }

  function dispatchError(message: string, filename = 'https://app.convocx.com/?token=abc') {
    const event = new ErrorEvent('error', {
      message,
      filename,
      lineno: 10,
      colno: 5,
      error: new Error(message),
    });
    window.dispatchEvent(event);
  }

  it('forwards window errors to /api/errors/client via beacon', () => {
    const sendBeacon = mockBeacon();
    const cleanup = initErrorForwarder();

    dispatchError('boom');

    expect(sendBeacon).toHaveBeenCalledTimes(1);
    const [url, blob] = sendBeacon.mock.calls[0] as [string, Blob];
    expect(url).toBe('/api/errors/client');

    return blob.text().then((body) => {
      const payload = JSON.parse(body);
      expect(payload.type).toBe('error');
      expect(payload.message).toBe('boom');
      expect(payload.url).toContain('app.convocx.com');
      // PII: query string stripped from URL.
      expect(payload.url).not.toContain('token=abc');
    }).finally(() => cleanup());
  });

  it('forwards unhandled promise rejections', async () => {
    const sendBeacon = mockBeacon();
    const cleanup = initErrorForwarder();

    window.dispatchEvent(new PromiseRejectionEvent('unhandledrejection', {
      reason: new Error('async failure'),
      promise: Promise.resolve(),
    }));

    expect(sendBeacon).toHaveBeenCalledTimes(1);
    const [, blob] = sendBeacon.mock.calls[0] as [string, Blob];
    const body = await blob.text();
    expect(JSON.parse(body).type).toBe('unhandledrejection');
    expect(JSON.parse(body).message).toBe('async failure');
    cleanup();
  });

  it('redacts email addresses from error messages', () => {
    const sendBeacon = mockBeacon();
    const cleanup = initErrorForwarder();

    dispatchError('failed for alice@example.com at 10:00');

    const [, blob] = sendBeacon.mock.calls[0] as [string, Blob];
    return blob.text().then((body) => {
      const payload = JSON.parse(body);
      expect(payload.message).toContain('[email]');
      expect(payload.message).not.toContain('alice@example.com');
    }).finally(() => cleanup());
  });

  it('falls back to fetch when sendBeacon is unavailable', async () => {
    Object.defineProperty(navigator, 'sendBeacon', { configurable: true, value: undefined });
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 204 }));
    const cleanup = initErrorForwarder();

    dispatchError('fetch fallback');

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe('/api/errors/client');
    const options = fetchMock.mock.calls[0][1] as RequestInit;
    expect((options.method as string).toUpperCase()).toBe('POST');
    cleanup();
  });

  it('returns a cleanup that removes the handlers', () => {
    const sendBeacon = mockBeacon();
    const cleanup = initErrorForwarder();
    cleanup();

    // jsdom reports window `error` events carrying an `error` object as an
    // uncaught exception when no listener handles them, so omit `error` here.
    window.dispatchEvent(
      new ErrorEvent('error', { message: 'ignored', filename: 'https://app.convocx.com' }),
    );
    expect(sendBeacon).not.toHaveBeenCalled();
  });
});