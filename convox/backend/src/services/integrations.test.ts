import { describe, it, expect } from 'vitest';
import crypto from 'crypto';
import {
  extractCustomer,
  validateCredentials,
  verifyPaystackSignature,
  verifyPaystackSignedHeader,
  verifyShopifySignature,
  verifyWooSignature,
  verifyShopifyCallbackHmac,
  normalizeStoreUrl,
  buildWooAuthorizeUrl,
  buildSlackAuthorizeUrl,
  buildStripeConnectAuthorizeUrl,
  buildWordpressAuthorizeUrl,
  buildZohoAuthorizeUrl,
  verifyStripeSignature,
} from './integrations';

describe('extractCustomer', () => {
  it('extracts Paystack customer + reference', () => {
    const c = extractCustomer('paystack', {
      event: 'charge.success',
      data: { reference: 'ref_1', customer: { email: 'Ada@Example.com', phone: '+234 803 111 2233' } },
    });
    expect(c.email).toBe('ada@example.com');
    expect(c.phone).toContain('803');
    expect(c.externalRef).toBe('ref_1');
  });

  it('extracts Shopify order customer', () => {
    const c = extractCustomer('shopify', {
      id: 555,
      name: '#1001',
      email: 'shop@example.com',
      customer: { first_name: 'Ada', last_name: 'Obi', email: 'ada@shop.example', phone: '0803' },
    });
    expect(c.email).toBe('ada@shop.example');
    expect(c.name).toBe('Ada Obi');
  });

  it('extracts WooCommerce billing identity', () => {
    const c = extractCustomer('woocommerce', {
      id: 42,
      billing: { email: 'woo@example.com', phone: '0805', first_name: 'Tunde', last_name: 'Ade' },
    });
    expect(c.email).toBe('woo@example.com');
    expect(c.name).toBe('Tunde Ade');
    expect(c.externalRef).toBe('42');
  });

  it('extracts Flutterwave customer', () => {
    const c = extractCustomer('flutterwave', {
      event: 'charge.completed',
      data: { flw_ref: 'flw1', customer: { email: 'flw@example.com', phone_number: '0807' } },
    });
    expect(c.email).toBe('flw@example.com');
    expect(c.externalRef).toBe('flw1');
  });

  it('returns empty identity for unrelated payloads', () => {
    expect(extractCustomer('custom', { hello: 'world' })).toEqual({});
  });
});

describe('validateCredentials', () => {
  it('paystack/flutterwave/monnify connect webhook-only (secret optional)', () => {
    // No merchant OAuth exists for these — webhook-only connect shares NO
    // provider secret; the key is optional signature-verification only.
    expect(validateCredentials('paystack', {})).toBeNull();
    expect(validateCredentials('paystack', { secretKey: 'sk_test' })).toBeNull();
    expect(validateCredentials('flutterwave', {})).toBeNull();
    expect(validateCredentials('monnify', {})).toBeNull();
  });

  it('requires WooCommerce key pair + store url', () => {
    expect(validateCredentials('woocommerce', { storeUrl: 'https://x.co' })).toMatch(/Consumer key/);
    expect(validateCredentials('woocommerce', { storeUrl: 'https://x.co', consumerKey: 'ck', consumerSecret: 'cs' })).toBeNull();
  });

  it('shopify manual connect requires both store domain and access token', () => {
    expect(validateCredentials('shopify', { storeDomain: 'x.myshopify.com' })).toMatch(/access token/i);
    expect(validateCredentials('shopify', { storeDomain: 'x.myshopify.com', accessToken: 'shpat_x' })).toBeNull();
  });

  it('rejects unknown providers', () => {
    expect(validateCredentials('nope', {})).toMatch(/Unknown/);
  });
});

describe('signatures', () => {
  it('verifies Paystack HMAC-SHA512', () => {
    const body = '{"event":"charge.success"}';
    const sig = crypto.createHmac('sha512', 'sk_test_x').update(body).digest('hex');
    expect(verifyPaystackSignature(body, sig, 'sk_test_x')).toBe(true);
    expect(verifyPaystackSignature(body, 'deadbeef', 'sk_test_x')).toBe(false);
    expect(verifyPaystackSignature(body, undefined, 'sk_test_x')).toBe(false);
  });

  it('verifies Shopify/Woo base64 HMAC-SHA256', () => {
    const body = '{"id":1}';
    const sig = crypto.createHmac('sha256', 'shared').update(body, 'utf8').digest('base64');
    expect(verifyShopifySignature(body, sig, 'shared')).toBe(true);
    expect(verifyWooSignature(body, sig, 'shared')).toBe(true);
    expect(verifyShopifySignature(body, sig, 'wrong')).toBe(false);
  });

  it('verifies Shopify OAuth callback HMAC over sorted query', () => {
    const q = { shop: 'x.myshopify.com', state: 'abc', code: 'code1', timestamp: '1700000000' };
    const msg = Object.entries(q).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`).join('&');
    const hmac = crypto.createHmac('sha256', 'secret').update(msg, 'utf8').digest('hex');
    expect(verifyShopifyCallbackHmac({ ...q, hmac }, 'secret')).toBe(true);
    expect(verifyShopifyCallbackHmac({ ...q, hmac: 'bad' }, 'secret')).toBe(false);
  });
});

describe('WooCommerce one-click authorize URL', () => {
  it('normalizes store urls', () => {
    expect(normalizeStoreUrl('https://shop.example.com/')).toBe('https://shop.example.com');
    expect(normalizeStoreUrl('shop.example.com')).toBeNull();
    expect(normalizeStoreUrl('ftp://x.co')).toBeNull();
  });

  it('builds the wc-auth authorize URL with state + callback', () => {
    const url = buildWooAuthorizeUrl('https://shop.example.com', {
      state: 'STATE.JWT',
      returnUrl: 'https://staging.convocx.com/#/integrations?woocommerce=connected',
      callbackUrl: 'https://staging.convocx.com/api/integrations/woocommerce/callback',
    });
    const u = new URL(url);
    expect(u.pathname).toBe('/wc-auth/v1/authorize');
    expect(u.searchParams.get('app_name')).toBe('ConvoCX');
    expect(u.searchParams.get('scope')).toBe('read_write');
    expect(u.searchParams.get('user_id')).toBe('STATE.JWT');
    expect(u.searchParams.get('callback_url')).toContain('/api/integrations/woocommerce/callback');
  });
});

describe('verifyPaystackSignedHeader (new whsec_ scheme)', () => {
  const secret = 'whsec_test_abc123';
  const body = '{"event":"charge.success"}';
  const t0 = 1760270400;
  const sign = (ts: number, bodyStr: string, key = secret) =>
    crypto.createHmac('sha512', key).update(`${ts}.`).update(bodyStr).digest('hex');

  it('accepts a correctly signed header and checks every v1', () => {
    const good = sign(t0, body);
    const header = `t=${t0},v1=whk_dead:${'0'.repeat(128)},v1=whk_live:${good}`;
    expect(verifyPaystackSignedHeader(body, header, secret, t0 + 10)).toBe(true);
  });

  it('rejects tampered body, wrong secret, and stale timestamps', () => {
    const good = sign(t0, body);
    const header = `t=${t0},v1=whk_live:${good}`;
    expect(verifyPaystackSignedHeader('{"event":"charge.failed"}', header, secret, t0)).toBe(false);
    expect(verifyPaystackSignedHeader(body, header, 'whsec_wrong', t0)).toBe(false);
    expect(verifyPaystackSignedHeader(body, header, secret, t0 + 301)).toBe(false);
    expect(verifyPaystackSignedHeader(body, header, secret, t0 - 301)).toBe(false);
    expect(verifyPaystackSignedHeader(body, undefined, secret, t0)).toBe(false);
  });
});

describe('one-click authorize URL builders', () => {
  it('builds Slack OAuth v2 URL with bot scopes', () => {
    const u = new URL(buildSlackAuthorizeUrl('CID', 'https://h/api/integrations/slack/callback', 'STATE'));
    expect(u.host).toBe('slack.com');
    expect(u.pathname).toBe('/oauth/v2/authorize');
    expect(u.searchParams.get('scope')).toContain('chat:write');
    expect(u.searchParams.get('client_id')).toBe('CID');
  });

  it('builds WordPress.com OAuth URL', () => {
    const u = new URL(buildWordpressAuthorizeUrl('CID', 'https://h/cb', 'S'));
    expect(u.host).toBe('public-api.wordpress.com');
    expect(u.searchParams.get('response_type')).toBe('code');
  });

  it('builds Zoho authorize URL on the right data centre', () => {
    const u = new URL(buildZohoAuthorizeUrl('eu', 'CID', 'https://h/cb', 'S'));
    expect(u.host).toBe('accounts.zoho.eu');
    expect(u.searchParams.get('scope')).toContain('ZohoCRM.modules.READ');
    expect(u.searchParams.get('access_type')).toBe('offline');
  });
});

describe('verifyStripeSignature', () => {
  it('accepts a valid t/v1 signature within tolerance', () => {
    const body = '{"id":"evt_1"}';
    const t0 = 1760270400;
    const sig = crypto.createHmac('sha256', 'whsec_x').update(`${t0}.`).update(body).digest('hex');
    expect(verifyStripeSignature(body, `t=${t0},v1=${sig}`, 'whsec_x', t0 + 60)).toBe(true);
    expect(verifyStripeSignature(body, `t=${t0},v1=${sig}`, 'whsec_x', t0 + 3600)).toBe(false);
    expect(verifyStripeSignature('tampered', `t=${t0},v1=${sig}`, 'whsec_x', t0)).toBe(false);
  });
});

describe('extractCustomer (Stripe)', () => {
  it('extracts checkout session customer_details', () => {
    const c = extractCustomer('stripe', {
      id: 'evt_1',
      type: 'checkout.session.completed',
      data: { object: { id: 'cs_1', customer_details: { email: 'Buyer@Example.com', name: 'Probe Buyer' } } },
    });
    expect(c.email).toBe('buyer@example.com');
    expect(c.name).toBe('Probe Buyer');
  });
});

describe('buildStripeConnectAuthorizeUrl', () => {
  it('builds the Stripe Connect OAuth URL with read_only scope', () => {
    const u = new URL(buildStripeConnectAuthorizeUrl('ca_123', 'https://h/api/integrations/stripe/callback', 'STATE'));
    expect(u.host).toBe('connect.stripe.com');
    expect(u.pathname).toBe('/oauth/authorize');
    expect(u.searchParams.get('client_id')).toBe('ca_123');
    expect(u.searchParams.get('scope')).toBe('read_only');
    expect(u.searchParams.get('response_type')).toBe('code');
  });
});
