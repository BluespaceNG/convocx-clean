import { describe, it, expect } from 'vitest';
import { normalizeHostname, isAllPostBundleHostname } from './deploymentMode';

describe('deployment host mode', () => {
  it('normalizes host headers (case, ports, proxy lists)', () => {
    expect(normalizeHostname('INBOX.ALLPOST.CO:443')).toBe('inbox.allpost.co');
    expect(normalizeHostname('app.convocx.com, proxy.internal')).toBe('app.convocx.com');
    expect(normalizeHostname(undefined)).toBe('');
  });

  it('treats only inbox.allpost.co as the AllPost bundle host', () => {
    expect(isAllPostBundleHostname('inbox.allpost.co')).toBe(true);
    expect(isAllPostBundleHostname('inbox.allpost.co:443')).toBe(true);
    expect(isAllPostBundleHostname('app.convocx.com')).toBe(false);
    expect(isAllPostBundleHostname('staging.convocx.com')).toBe(false);
    expect(isAllPostBundleHostname('localhost')).toBe(false);
    expect(isAllPostBundleHostname(undefined)).toBe(false);
  });
});
