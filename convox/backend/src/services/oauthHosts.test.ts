import { describe, it, expect } from 'vitest';
import { resolveOAuthRedirectUri } from './oauthHosts';

describe('resolveOAuthRedirectUri', () => {
  const allowed = ['staging.convocx.com', 'inbox.allpost.co'];
  const path = '/api/channels/oauth/callback';

  it('resolves allowlisted hosts to https callbacks', () => {
    expect(resolveOAuthRedirectUri('inbox.allpost.co', allowed, path)).toBe(
      'https://inbox.allpost.co/api/channels/oauth/callback',
    );
    expect(resolveOAuthRedirectUri('STAGING.CONVOCX.COM', allowed, path)).toBe(
      'https://staging.convocx.com/api/channels/oauth/callback',
    );
    expect(resolveOAuthRedirectUri('staging.convocx.com:443', allowed, path)).toBe(
      'https://staging.convocx.com/api/channels/oauth/callback',
    );
  });

  it('rejects unknown hosts, ports aside', () => {
    expect(resolveOAuthRedirectUri('evil.example.com', allowed, path)).toBeNull();
    expect(resolveOAuthRedirectUri('staging.convocx.com.evil.com', allowed, path)).toBeNull();
    expect(resolveOAuthRedirectUri(undefined, allowed, path)).toBeNull();
    expect(resolveOAuthRedirectUri('', allowed, path)).toBeNull();
  });
});
