/**
 * Deployment host mode.
 *
 * ConvoCX runs on two surfaces:
 *  - inbox.allpost.co — bundled inside AllPost/Mixpost (AllPost SSO, shared
 *    billing, account borrowing and the AllPost back-nav are enabled).
 *  - app.convocx.com / staging.convocx.com — standalone ConvoCX (email +
 *    password login, local Paystack billing, ConvoCX branding only, same
 *    Chat Bubble logo).
 *
 * Everything bundle-specific is gated on this helper so standalone hosts
 * never advertise or call AllPost login/billing/borrow flows.
 */

export const ALLPOST_BUNDLE_HOST = 'inbox.allpost.co';

let testHostOverride: string | null = null;

/** Test seam: force the host used by isAllPostBundleHost(). Pass null to reset. */
export function setHostModeForTests(host: string | null): void {
  testHostOverride = host;
}

export function currentHostname(): string {
  if (testHostOverride !== null) return testHostOverride;
  return typeof window !== 'undefined' ? window.location.hostname : '';
}

export function isAllPostBundleHost(hostname?: string | null): boolean {
  const raw = hostname ?? currentHostname();
  const clean = String(raw).split(',')[0].trim().toLowerCase().split(':')[0];
  return clean === ALLPOST_BUNDLE_HOST;
}

export function brandName(): 'AllPost x ConvoCX' | 'ConvoCX' {
  return isAllPostBundleHost() ? 'AllPost x ConvoCX' : 'ConvoCX';
}
