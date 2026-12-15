import { describe, it, expect } from 'vitest';
import crypto from 'crypto';
import {
  extractCustomer,
  validateCredentials,
  verifyPaystackSignature,
  verifyShopifySignature,
  verifyWooSignature,
  verifyShopifyCallbackHmac,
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
  it('requires Paystack secret key', () => {
    expect(validateCredentials('paystack', {})).toMatch(/Secret key/);
    expect(validateCredentials('paystack', { secretKey: 'sk_test' })).toBeNull();
  });

  it('requires WooCommerce key pair + store url', () => {
    expect(validateCredentials('woocommerce', { storeUrl: 'https://x.co' })).toMatch(/Consumer key/);
    expect(validateCredentials('woocommerce', { storeUrl: 'https://x.co', consumerKey: 'ck', consumerSecret: 'cs' })).toBeNull();
  });

  it('shopify token connect needs only the domain (one-click fills the token)', () => {
    expect(validateCredentials('shopify', { storeDomain: 'x.myshopify.com' })).toBeNull();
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
