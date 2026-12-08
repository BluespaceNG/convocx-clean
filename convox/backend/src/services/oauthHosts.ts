// Shared per-host OAuth callback resolution (Meta + Gmail channel OAuth,
// AllPost SSO uses its own equivalent in allpost.ts).
//
// The Host header selects the callback URL from an allowlist. Unknown hosts
// get null (callers must 400, never redirect — an authorize endpoint that
// echoes attacker hosts is an open redirector). When the host is not
// allowlisted, callers may fall back to the single configured redirectUri
// (legacy single-host deploys + supertest, whose host is 127.0.0.1).
export function resolveOAuthRedirectUri(
  host: string | undefined,
  allowedHosts: string[],
  callbackPath: string,
): string | null {
  const clean = (host ?? '').split(',')[0].trim().toLowerCase().split(':')[0];
  if (!clean) return null;
  if (!allowedHosts.map((h) => h.toLowerCase()).includes(clean)) return null;
  return `https://${clean}${callbackPath}`;
}
