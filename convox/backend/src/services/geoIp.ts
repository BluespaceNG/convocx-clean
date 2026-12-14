/**
 * Best-effort IP → location lookup for widget visitors (IP discovery
 * instead of asking the customer to type a location manually).
 *
 * Uses the free ip-api.com JSON endpoint (no key). Private/loopback or
 * unparseable IPs return null immediately; failures are silent (location
 * is advisory context on the contact card, never a hard dependency).
 * Results are cached per-IP for the process lifetime (small Map, cleared
 * past 500 entries) so repeat visitors don't re-query.
 */
import { logger } from '../config/logger';

const cache = new Map<string, string | null>();

function isPrivateOrLocal(ip: string): boolean {
  return (
    ip === '::1' ||
    ip.startsWith('127.') ||
    ip.startsWith('10.') ||
    ip.startsWith('192.168.') ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(ip) ||
    ip.startsWith('fc') ||
    ip.startsWith('fd') ||
    ip.toLowerCase().startsWith('::ffff:192.168.') ||
    ip.toLowerCase().startsWith('::ffff:10.') ||
    ip.toLowerCase().startsWith('::ffff:127.')
  );
}

export async function lookupIpLocation(ip: string | null | undefined): Promise<string | null> {
  const clean = (ip ?? '').trim();
  if (!clean || isPrivateOrLocal(clean)) return null;
  const cached = cache.get(clean);
  if (cached !== undefined) return cached;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 2500);
    const res = await fetch(`http://ip-api.com/json/${encodeURIComponent(clean)}?fields=status,city,regionName,country`, {
      signal: ctrl.signal,
    });
    clearTimeout(timer);
    if (!res.ok) {
      cache.set(clean, null);
      return null;
    }
    const data = (await res.json().catch(() => null)) as
      | { status?: string; city?: string; regionName?: string; country?: string }
      | null;
    if (!data || data.status !== 'success') {
      cache.set(clean, null);
      return null;
    }
    const loc = [data.city, data.regionName, data.country].map((s) => s?.trim()).filter(Boolean).join(', ');
    const out = loc || null;
    if (cache.size > 500) cache.clear();
    cache.set(clean, out);
    return out;
  } catch (err) {
    logger.debug({ err, ip: clean }, 'IP location lookup failed');
    return null;
  }
}
