import { describe, it, expect, vi, afterEach } from 'vitest';
import { generateKeyPairSync } from 'crypto';
import { buildServiceAccountJwt, parseServiceAccountJson } from './dialogflow';
import { decodeHtmlEntities } from './googleTranslate';

function testSa() {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    client_email: 'agent@proj.iam.gserviceaccount.com',
    private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) as string,
  };
}

describe('dialogflow service account', () => {
  it('builds a signed RS256 JWT assertion', () => {
    const sa = testSa();
    const jwt = buildServiceAccountJwt({ ...sa }, 1700000000);
    const [h, c, s] = jwt.split('.');
    expect(h).toBeTruthy();
    expect(s.length).toBeGreaterThan(100);
    const claims = JSON.parse(Buffer.from(c, 'base64url').toString('utf8')) as Record<string, unknown>;
    expect(claims.iss).toBe(sa.client_email);
    expect(claims.scope).toContain('dialogflow');
    expect(claims.exp).toBe(1700003600);
  });

  it('parses SA JSON and rejects junk', () => {
    const sa = testSa();
    expect(parseServiceAccountJson(JSON.stringify(sa)).client_email).toContain('gserviceaccount');
    expect(() => parseServiceAccountJson('not json')).toThrow(/not valid JSON/);
    expect(() => parseServiceAccountJson('{"foo":1}')).toThrow(/client_email/);
  });

  it('decodes HTML entities from Translate responses', () => {
    expect(decodeHtmlEntities('Tom &amp; Jerry &#39;show&#39;')).toBe("Tom & Jerry 'show'");
  });
});
