// Unit tests for the AllPost SSO service (PRD B-1.1, M2-a).
// Pure helpers + mocked network/DB: no live Mixpost needed.
import { describe, it, expect, vi } from 'vitest';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import type { Pool } from 'pg';
import {
  buildAllpostAuthorizeUrl,
  createPkcePair,
  exchangeAllpostCode,
  fetchAllpostIdentity,
  linkOrCreateConvoxUser,
  signAllpostState,
  verifyAllpostAccessToken,
  verifyAllpostState,
} from './allpost';

function createPool(queryFn: ReturnType<typeof vi.fn>): Pool {
  return { query: queryFn } as unknown as Pool;
}

describe('allpost SSO service', () => {
  describe('PKCE (RFC 7636 Appendix B vector)', () => {
    it('derives the known S256 challenge', () => {
      const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
      const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
      expect(challenge).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
    });

    it('creates a verifiable verifier/challenge pair', () => {
      const { verifier, challenge } = createPkcePair();
      expect(verifier.length).toBeGreaterThanOrEqual(43);
      expect(crypto.createHash('sha256').update(verifier).digest('base64url')).toBe(challenge);
    });
  });

  describe('authorize URL', () => {
    it('builds a code + PKCE S256 request against the issuer', () => {
      const url = buildAllpostAuthorizeUrl({
        issuer: 'https://app.allpost.co/in',
        clientId: 'cid-1',
        redirectUri: 'https://inbox.allpost.co/api/auth/allpost/callback',
        state: 'st-1',
        challenge: 'ch-1',
      });
      const u = new URL(url);
      expect(u.origin + u.pathname).toBe('https://app.allpost.co/in/oauth/authorize');
      expect(u.searchParams.get('response_type')).toBe('code');
      expect(u.searchParams.get('client_id')).toBe('cid-1');
      expect(u.searchParams.get('scope')).toBe('api');
      expect(u.searchParams.get('code_challenge_method')).toBe('S256');
      expect(u.searchParams.get('state')).toBe('st-1');
    });
  });

  describe('per-host callback resolution', () => {
    it('resolves registered hosts and rejects the rest', async () => {
      const { resolveAllpostRedirectUri } = await import('./allpost');
      expect(resolveAllpostRedirectUri('inbox.allpost.co')).toBe(
        'https://inbox.allpost.co/api/auth/sso/allpost/callback',
      );
      expect(resolveAllpostRedirectUri('STAGING.CONVOCX.COM')).toBe(
        'https://staging.convocx.com/api/auth/sso/allpost/callback',
      );
      expect(resolveAllpostRedirectUri('staging.convocx.com:443')).toBe(
        'https://staging.convocx.com/api/auth/sso/allpost/callback',
      );
      expect(resolveAllpostRedirectUri('evil.example.com')).toBeNull();
      expect(resolveAllpostRedirectUri(undefined)).toBeNull();
      expect(resolveAllpostRedirectUri('')).toBeNull();
    });
  });

  describe('state round-trip', () => {
    it('signs and verifies, rejects tampering', () => {
      const token = signAllpostState({ nonce: 'n-1', verifier: 'v-1' });
      expect(verifyAllpostState(token)).toEqual({ nonce: 'n-1', verifier: 'v-1' });
      expect(verifyAllpostState(token.slice(0, -2) + 'xx')).toBeNull();
      expect(verifyAllpostState('not-a-jwt')).toBeNull();
    });
  });

  describe('access-token verification', () => {
    it('accepts RS256 from the configured key and rejects others', () => {
      const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
      const pub = publicKey.export({ type: 'spki', format: 'pem' }).toString();
      const priv = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
      const good = jwt.sign({ sub: '42' }, priv, { algorithm: 'RS256' });
      expect(verifyAllpostAccessToken(good, pub)).toBe('42');

      const { privateKey: other } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
      const bad = jwt.sign({ sub: '42' }, other.export({ type: 'pkcs8', format: 'pem' }).toString(), {
        algorithm: 'RS256',
      });
      expect(() => verifyAllpostAccessToken(bad, pub)).toThrow();

      const noSub = jwt.sign({}, priv, { algorithm: 'RS256' });
      expect(() => verifyAllpostAccessToken(noSub, pub)).toThrow(/subject/);
    });

    it('tolerates issuer clock skew (nbf slightly in the future)', () => {
      const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
      const pub = publicKey.export({ type: 'spki', format: 'pem' }).toString();
      const priv = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
      const skewed = jwt.sign({ sub: '7', nbf: Math.floor(Date.now() / 1000) + 60 }, priv, {
        algorithm: 'RS256',
      });
      expect(verifyAllpostAccessToken(skewed, pub)).toBe('7');
    });
  });

  describe('code exchange', () => {
    it('posts the PKCE code and returns the token', async () => {
      const fetchFn = vi.fn(async () =>
        new Response(JSON.stringify({ access_token: 'at-1', token_type: 'Bearer' }), { status: 200 }),
      ) as unknown as typeof fetch;
      const out = await exchangeAllpostCode('code-1', 'ver-1', 'https://x/cb', { fetchFn });
      expect(out.accessToken).toBe('at-1');
      expect(fetchFn).toHaveBeenCalledOnce();
      const [, init] = (fetchFn as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
      expect(String(init?.body)).toContain('code_verifier=ver-1');
      expect(String(init?.body)).toContain(encodeURIComponent('https://x/cb'));
    });

    it('throws on provider errors', async () => {
      const fetchFn = vi.fn(async () => new Response('bad', { status: 400 })) as unknown as typeof fetch;
      await expect(exchangeAllpostCode('code-1', 'ver-1', 'https://x/cb', { fetchFn })).rejects.toThrow(/HTTP 400/);
    });
  });

  describe('identity lookup', () => {
    it('maps sub → email/name/workspaces', async () => {
      const query = vi
        .fn()
        .mockResolvedValueOnce([{ id: 7, name: 'Ada', email: 'Ada@Example.Co' }])
        .mockResolvedValueOnce([{ uuid: 'ws-1', name: 'Acme', role: 'owner' }]);
      const id = await fetchAllpostIdentity('7', query);
      expect(id).toEqual({
        providerUserId: '7',
        email: 'ada@example.co',
        displayName: 'Ada',
        workspaces: [{ uuid: 'ws-1', name: 'Acme', role: 'owner' }],
      });
    });

    it('throws when the user is unknown', async () => {
      const query = vi.fn(async () => []);
      await expect(fetchAllpostIdentity('9', query)).rejects.toThrow(/not found/);
    });
  });

  describe('link-or-create', () => {
    it('links an existing email-matched user without creating', async () => {
      const query = vi.fn(async () => ({ rows: [{ id: 'u-1', account_id: 'a-1' }] }));
      const out = await linkOrCreateConvoxUser(
        createPool(query),
        { providerUserId: '7', email: 'ada@example.co', displayName: 'Ada', workspaces: [] },
      );
      expect(out).toEqual({ userId: 'u-1', email: 'ada@example.co', accountId: 'a-1', created: false });
      expect(query).toHaveBeenCalledTimes(2);
    });

    it('provisions a starter account for a new user', async () => {
      const clientQuery = vi
        .fn()
        .mockResolvedValueOnce(undefined) // BEGIN
        .mockResolvedValueOnce({ rows: [{ id: 'a-9' }] }) // account
        .mockResolvedValueOnce({ rows: [] }) // SELECT workspaces (ensureDefaultWorkspace)
        .mockResolvedValueOnce({ rows: [{ id: 'ws-9' }] }) // INSERT workspace
        .mockResolvedValueOnce({ rows: [] }) // UPDATE accounts.workspace_id
        .mockResolvedValueOnce({ rows: [{ id: 'u-9' }] }) // user
        .mockResolvedValueOnce({ rows: [] }) // sso_links
        .mockResolvedValueOnce(undefined); // COMMIT
      const pool = { query: vi.fn(async () => ({ rows: [] })), connect: vi.fn(async () => ({ query: clientQuery, release: vi.fn() })) } as unknown as Pool;
      const out = await linkOrCreateConvoxUser(
        pool,
        {
          providerUserId: '7',
          email: 'new@example.co',
          displayName: 'New',
          workspaces: [{ uuid: 'ws-1', name: 'Acme', role: 'owner' }],
        },
      );
      expect(out).toEqual({ userId: 'u-9', email: 'new@example.co', accountId: 'a-9', created: true });
    });
  });

  describe('borrow catalog helpers', () => {
    it('maps Mixpost provider strings to ConvoCX platforms, passing ours through', async () => {
      const { mixpostProviderToPlatform } = await import('./allpost');
      expect(mixpostProviderToPlatform('facebook_page')).toBe('facebook');
      expect(mixpostProviderToPlatform('instagram')).toBe('instagram');
      expect(mixpostProviderToPlatform('tiktok')).toBe('tiktok');
      expect(mixpostProviderToPlatform('youtube')).toBe('youtube');
      expect(mixpostProviderToPlatform('facebook_group')).toBe('facebook_group');
      expect(mixpostProviderToPlatform('linkedin_page')).toBe('linkedin_page');
      expect(mixpostProviderToPlatform('threads')).toBe('threads');
      expect(mixpostProviderToPlatform('email')).toBe('email');
      expect(mixpostProviderToPlatform('nope')).toBeNull();
    });

    it('flags inbox capability per platform (verified, not assumed)', async () => {
      const { inboxCapability, isBorrowable } = await import('./allpost');
      expect(inboxCapability('facebook')).toMatchObject({ messaging: true, comments: true });
      expect(inboxCapability('instagram')).toMatchObject({ messaging: true, comments: true });
      expect(inboxCapability('whatsapp')).toMatchObject({ messaging: true, comments: false });
      expect(inboxCapability('telegram')).toMatchObject({ messaging: true, comments: false });
      expect(inboxCapability('line')).toMatchObject({ messaging: true, comments: false });
      // Research-backed: X/TikTok/Threads/YouTube/Bluesky/GBP do have inbox APIs
      expect(inboxCapability('twitter')).toMatchObject({ messaging: true, comments: true });
      expect(inboxCapability('tiktok')).toMatchObject({ messaging: true, comments: true });
      expect(inboxCapability('threads')).toMatchObject({ messaging: false, comments: true });
      expect(inboxCapability('youtube')).toMatchObject({ messaging: false, comments: true });
      expect(inboxCapability('bluesky')).toMatchObject({ messaging: true, comments: false });
      expect(inboxCapability('gbp')).toMatchObject({ messaging: false, comments: true });
      expect(inboxCapability('linkedin')).toMatchObject({ messaging: false, comments: false });
      expect(inboxCapability('pinterest')).toMatchObject({ messaging: false, comments: false });
      expect(isBorrowable('facebook')).toBe(true);
      expect(isBorrowable('tiktok')).toBe(true);
      expect(isBorrowable('threads')).toBe(true);
      expect(isBorrowable('youtube')).toBe(true);
      expect(isBorrowable('linkedin_page')).toBe(false);
      expect(isBorrowable('pinterest')).toBe(false);
      expect(isBorrowable('mastodon')).toBe(false);
    });

    it('resolves the SSO caller Mixpost user id, null when never linked', async () => {
      const { providerUserIdForConvoxUser } = await import('./allpost');
      const hit = { query: vi.fn(async () => ({ rows: [{ provider_user_id: '42' }] })) } as unknown as Pool;
      expect(await providerUserIdForConvoxUser(hit, 'u-1')).toBe('42');
      const miss = { query: vi.fn(async () => ({ rows: [] })) } as unknown as Pool;
      expect(await providerUserIdForConvoxUser(miss, 'u-9')).toBeNull();
    });

    it('catalogs the user workspaces accounts with avatar + authorized flag', async () => {
      const { fetchAllpostSocialAccounts } = await import('./allpost');
      const query = vi.fn(async () => [
        {
          uuid: 'a-uuid',
          workspace_uuid: 'w-uuid',
          name: 'Bluespace',
          username: 'bluespace',
          provider: 'facebook_page',
          provider_id: '109',
          media: JSON.stringify({ thumb: 'https://x/t.jpg', url: 'https://x/u.jpg' }),
          authorized: 1,
        },
        {
          uuid: 'b-uuid',
          workspace_uuid: 'w-uuid',
          name: 'Plain',
          username: null,
          provider: 'tiktok',
          provider_id: '7',
          media: null,
          authorized: 0,
        },
      ]);
      const out = await fetchAllpostSocialAccounts('5', query);
      expect(out).toEqual([
        {
          uuid: 'a-uuid',
          workspaceUuid: 'w-uuid',
          name: 'Bluespace',
          username: 'bluespace',
          provider: 'facebook_page',
          providerId: '109',
          avatarUrl: 'https://x/t.jpg',
          authorized: true,
        },
        {
          uuid: 'b-uuid',
          workspaceUuid: 'w-uuid',
          name: 'Plain',
          username: null,
          provider: 'tiktok',
          providerId: '7',
          avatarUrl: null,
          authorized: false,
        },
      ]);
    });
  });
});

describe('borrowed inbound stub', () => {
  it('never serves: honest empty batches, never throws', async () => {
    const { fetchBorrowedInbound } = await import('./allpost');
    // Not linked at all:
    const unlinked = { query: vi.fn(async () => ({ rows: [] })) } as unknown as Pool;
    expect(await fetchBorrowedInbound(unlinked, 'u-9', null)).toEqual({
      served: false,
      reason: 'ALLPOST_NOT_LINKED',
      messages: [],
    });
    // Linked but no borrowed rows:
    const { providerUserIdForConvoxUser } = await import('./allpost');
    void providerUserIdForConvoxUser;
    const linkedNoRows = {
      query: vi.fn()
        .mockResolvedValueOnce({ rows: [{ provider_user_id: '5' }] })
        .mockResolvedValueOnce({ rows: [] }),
    } as unknown as Pool;
    expect(await fetchBorrowedInbound(linkedNoRows, 'u-1', null)).toEqual({
      served: false,
      reason: 'NO_BORROWED_CHANNELS',
      messages: [],
    });
    // Borrowed rows exist: pending bridge, still an honest empty batch.
    const linkedWithRows = {
      query: vi.fn()
        .mockResolvedValueOnce({ rows: [{ provider_user_id: '5' }] })
        .mockResolvedValueOnce({ rows: [{ id: 'ch-1' }] }),
    } as unknown as Pool;
    expect(await fetchBorrowedInbound(linkedWithRows, 'u-1', null)).toEqual({
      served: false,
      reason: 'BRIDGE_INBOUND_PENDING',
      messages: [],
    });
  });
});
