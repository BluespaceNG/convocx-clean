// Deployment host mode — mirrors frontend-astryx/src/brand/hostMode.ts.
//
// AllPost-bundle behavior (AllPost SSO, shared Mixpost billing/plan
// resolution, account borrowing) is only active on the bundle host
// inbox.allpost.co. Standalone ConvoCX hosts (app.convocx.com,
// staging.convocx.com) use local email/password login and local billing.
import { config } from '../config';

export function normalizeHostname(host?: string | null): string {
  return String(host ?? '')
    .split(',')[0]
    .trim()
    .toLowerCase()
    .split(':')[0];
}

export function isAllPostBundleHostname(host?: string | null): boolean {
  const clean = normalizeHostname(host);
  if (!clean) return false;
  const hosts = config.allpost?.bundleHosts ?? ['inbox.allpost.co'];
  return hosts.includes(clean);
}
