import { describe, it, expect, vi } from 'vitest';
import { verifyEmailAddress } from './emailVerification';

const mx = vi.fn(async () => [{ exchange: 'mx1.example.com', priority: 10 }]);

describe('business email verification', () => {
  it('marks a named business email on a domain with MX records as valid', async () => {
    const res = await verifyEmailAddress('Ada@HarborPhysio.example', { resolveMx: mx });
    expect(res.status).toBe('valid');
    expect(res.roleBased).toBe(false);
    expect(res.mxHosts).toEqual(['mx1.example.com']);
    expect(res.reason).toContain('Mail server found');
  });

  it('flags role inboxes as role_based while keeping them usable', async () => {
    for (const email of ['info@clinic.example', 'support@clinic.example', 'sales@clinic.example']) {
      const res = await verifyEmailAddress(email, { resolveMx: mx });
      expect(res.status).toBe('role_based');
      expect(res.roleBased).toBe(true);
      expect(res.reason).toContain('shared role inbox');
    }
  });

  it('rejects invalid syntax, disposable domains and domains with no MX', async () => {
    expect((await verifyEmailAddress('not-an-email', { resolveMx: mx })).status).toBe('invalid');
    expect((await verifyEmailAddress('ada@mailinator.com', { resolveMx: mx })).status).toBe('invalid');
    const noMx = await verifyEmailAddress('ada@nomx.example', { resolveMx: vi.fn(async () => []) });
    expect(noMx.status).toBe('invalid');
    expect(noMx.reason).toContain('no mail server');
    const notFound = await verifyEmailAddress('ada@missing.example', {
      resolveMx: vi.fn(async () => { throw Object.assign(new Error('queryMx ENOTFOUND'), { code: 'ENOTFOUND' }); }),
    });
    expect(notFound.status).toBe('invalid');
  });

  it('returns unknown when DNS times out instead of falsely rejecting', async () => {
    const res = await verifyEmailAddress('ada@slow.example', {
      resolveMx: vi.fn(async () => { throw Object.assign(new Error('timeout'), { code: 'ETIMEOUT' }); }),
      timeoutMs: 50,
    });
    expect(res.status).toBe('unknown');
    expect(res.reason).toContain('Could not confirm');
  });
});

describe('placeholder and malformed public emails', () => {
  it('rejects placeholder/example addresses and concatenated fake endings', async () => {
    const resolver = vi.fn(async () => [{ exchange: 'mx.example.net', priority: 10 }]);
    for (const email of ['you@yourcompany.com', 'support@yourdomain.tld', 'hello@yourdomain.tld', 'emailhello@allpost.cosupport', 'emailhello@allpost.co', 'name@example.com']) {
      const res = await verifyEmailAddress(email, { resolveMx: resolver });
      expect(res.status, email).toBe('invalid');
    }
    const tld = await verifyEmailAddress('hello@allpost.cosupport', { resolveMx: resolver });
    expect(tld.reason).toMatch(/placeholder|invalid or incomplete ending/i);
  });
});
