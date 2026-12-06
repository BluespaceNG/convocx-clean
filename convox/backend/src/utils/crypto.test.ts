import { describe, it, expect, beforeEach, vi } from 'vitest';

const ENCRYPTION_KEY = 'a'.repeat(64);

beforeEach(() => {
  vi.resetModules();
  process.env.ENCRYPTION_KEY = ENCRYPTION_KEY;
});

vi.mock('dotenv', () => ({
  default: { config: vi.fn() },
  config: vi.fn(),
}));

describe('encrypt / decrypt', () => {
  it('roundtrips a simple string', async () => {
    const { encrypt, decrypt } = await import('./crypto');
    const plaintext = 'hello world';
    const encrypted = encrypt(plaintext);
    expect(encrypted).not.toBe(plaintext);
    expect(encrypted).toContain(':');
    const decrypted = decrypt(encrypted);
    expect(decrypted).toBe(plaintext);
  });

  it('roundtrips JSON', async () => {
    const { encrypt, decrypt } = await import('./crypto');
    const json = JSON.stringify({ email: 'test@example.com', password: 's3cret!' });
    const encrypted = encrypt(json);
    expect(encrypted).toContain(':');
    const decrypted = decrypt(encrypted);
    expect(decrypted).toBe(json);
  });

  it('produces different ciphertexts for the same plaintext', async () => {
    const { encrypt } = await import('./crypto');
    const plaintext = 'same text';
    const a = encrypt(plaintext);
    const b = encrypt(plaintext);
    expect(a).not.toBe(b);
  });

  it('produces decryptable results each time', async () => {
    const { encrypt, decrypt } = await import('./crypto');
    const plaintext = 'consistent';
    for (let i = 0; i < 5; i++) {
      expect(decrypt(encrypt(plaintext))).toBe(plaintext);
    }
  });

  it('throws on tampered auth tag', async () => {
    const { encrypt, decrypt } = await import('./crypto');
    const encrypted = encrypt('secret');
    const [iv, authTag, ciphertext] = encrypted.split(':');
    const tampered = `${iv}:${'f'.repeat(32)}:${ciphertext}`;
    expect(() => decrypt(tampered)).toThrow();
  });

  it('throws on wrong key', async () => {
    const { encrypt } = await import('./crypto');
    const encrypted = encrypt('secret');

    process.env.ENCRYPTION_KEY = 'b'.repeat(64);
    vi.resetModules();
    const { decrypt } = await import('./crypto');

    expect(() => decrypt(encrypted)).toThrow();
  });

  it('handles Unicode', async () => {
    const { encrypt, decrypt } = await import('./crypto');
    const plaintext = 'héllo 🚀 世界';
    expect(decrypt(encrypt(plaintext))).toBe(plaintext);
  });

  it('handles empty string', async () => {
    const { encrypt, decrypt } = await import('./crypto');
    expect(decrypt(encrypt(''))).toBe('');
  });
});

describe('isEncrypted', () => {
  it('returns true for encrypted data', async () => {
    const { encrypt, isEncrypted } = await import('./crypto');
    const encrypted = encrypt('test');
    expect(isEncrypted(encrypted)).toBe(true);
  });

  it('returns false for plaintext JSON', async () => {
    const { isEncrypted } = await import('./crypto');
    expect(isEncrypted('{"email":"test@example.com"}')).toBe(false);
  });

  it('returns false for plain text', async () => {
    const { isEncrypted } = await import('./crypto');
    expect(isEncrypted('hello world')).toBe(false);
  });

  it('returns false for empty string', async () => {
    const { isEncrypted } = await import('./crypto');
    expect(isEncrypted('')).toBe(false);
  });

  it('returns false for wrong-format hex', async () => {
    const { isEncrypted } = await import('./crypto');
    expect(isEncrypted('dead:beef')).toBe(false);
  });
});

describe('encryptCredentials / decryptCredentials', () => {
  it('roundtrips a credentials object', async () => {
    const { encryptCredentials, decryptCredentials } = await import('./crypto');
    const creds = { email: 'test@example.com', imapPassword: 's3cret!' };
    const encrypted = encryptCredentials(creds);
    expect(encrypted._enc).toBeDefined();
    expect(typeof encrypted._enc).toBe('string');

    const decrypted = decryptCredentials(encrypted);
    expect(decrypted).toEqual(creds);
  });

  it('passes through already-plaintext credentials (backward compat)', async () => {
    const { decryptCredentials } = await import('./crypto');
    const plaintext = { email: 'test@example.com' };
    const result = decryptCredentials(plaintext);
    expect(result).toEqual(plaintext);
    expect(result).toBe(plaintext);
  });

  it('handles empty credentials', async () => {
    const { encryptCredentials, decryptCredentials } = await import('./crypto');
    const encrypted = encryptCredentials({});
    const decrypted = decryptCredentials(encrypted);
    expect(decrypted).toEqual({});
  });

  it('handles complex nested credentials', async () => {
    const { encryptCredentials, decryptCredentials } = await import('./crypto');
    const creds = {
      phoneNumber: '+1234567890',
      twilioAccountSid: 'ACxxxx',
      twilioAuthToken: 'token123',
    };
    const encrypted = encryptCredentials(creds);
    const decrypted = decryptCredentials(encrypted);
    expect(decrypted).toEqual(creds);
  });
});
