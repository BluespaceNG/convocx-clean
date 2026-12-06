import { describe, it, expect } from 'vitest';
import { ErrorCode, categorizeError, errorResponse } from './errors';

describe('ErrorCode', () => {
  it('has all expected error codes', () => {
    expect(ErrorCode.SERVICE_UNAVAILABLE).toBe('SERVICE_UNAVAILABLE');
    expect(ErrorCode.NETWORK_ERROR).toBe('NETWORK_ERROR');
    expect(ErrorCode.AUTH_INVALID).toBe('AUTH_INVALID');
    expect(ErrorCode.VALIDATION_ERROR).toBe('VALIDATION_ERROR');
    expect(ErrorCode.NOT_FOUND).toBe('NOT_FOUND');
    expect(ErrorCode.PAYMENT_FAILED).toBe('PAYMENT_FAILED');
    expect(ErrorCode.INBOX_UNREACHABLE).toBe('INBOX_UNREACHABLE');
    expect(ErrorCode.INTERNAL_ERROR).toBe('INTERNAL_ERROR');
  });
});

describe('categorizeError', () => {
  it('maps ECONNREFUSED to SERVICE_UNAVAILABLE', () => {
    const err = new Error('connection refused') as NodeJS.ErrnoException;
    err.code = 'ECONNREFUSED';
    const result = categorizeError(err);
    expect(result.code).toBe('SERVICE_UNAVAILABLE');
    expect(result.error).toBe('Service temporarily unavailable. Please try again.');
  });

  it('maps ENOTFOUND to SERVICE_UNAVAILABLE', () => {
    const err = new Error('not found') as NodeJS.ErrnoException;
    err.code = 'ENOTFOUND';
    const result = categorizeError(err);
    expect(result.code).toBe('SERVICE_UNAVAILABLE');
  });

  it('maps ETIMEDOUT to NETWORK_ERROR', () => {
    const err = new Error('ETIMEDOUT') as NodeJS.ErrnoException;
    err.code = 'ETIMEDOUT';
    const result = categorizeError(err);
    expect(result.code).toBe('NETWORK_ERROR');
    expect(result.error).toBe('Connection timed out. Check your internet connection.');
  });

  it('maps timeout in message to NETWORK_ERROR', () => {
    const err = new Error('Operation timeout after 30s');
    const result = categorizeError(err);
    expect(result.code).toBe('NETWORK_ERROR');
  });

  it('maps timed out in message to NETWORK_ERROR', () => {
    const err = new Error('Connection timed out');
    const result = categorizeError(err);
    expect(result.code).toBe('NETWORK_ERROR');
    expect(result.error).toBe('Connection timed out. Check your internet connection.');
  });

  it('maps certificate errors to INTERNAL_ERROR', () => {
    const err = new Error('certificate has expired');
    const result = categorizeError(err);
    expect(result.code).toBe('INTERNAL_ERROR');
    expect(result.error).toBe('An unexpected error occurred. Please try again.');
  });

  it('maps TLS errors to INTERNAL_ERROR', () => {
    const err = new Error('TLS handshake failed');
    const result = categorizeError(err);
    expect(result.code).toBe('INTERNAL_ERROR');
  });

  it('falls back to INTERNAL_ERROR with original message', () => {
    const err = new Error('something unexpected broke');
    const result = categorizeError(err);
    expect(result.code).toBe('INTERNAL_ERROR');
    expect(result.error).toBe('something unexpected broke');
  });

  it('handles non-Error inputs gracefully', () => {
    const result = categorizeError('plain string error');
    expect(result.code).toBe('INTERNAL_ERROR');
    expect(result.error).toBe('An unexpected error occurred. Please try again.');
  });

  it('handles null/undefined gracefully', () => {
    const result = categorizeError(null);
    expect(result.code).toBe('INTERNAL_ERROR');
    expect(result.error).toBe('An unexpected error occurred. Please try again.');
  });

  it('returns structured ErrorResponse format', () => {
    const err = new Error('test');
    const result = categorizeError(err);
    expect(result).toHaveProperty('code');
    expect(result).toHaveProperty('error');
    expect(typeof result.code).toBe('string');
    expect(typeof result.error).toBe('string');
  });

  it('maps invalid email/password messages to AUTH_INVALID', () => {
    const result = categorizeError(new Error('Invalid email or password'));
    expect(result.code).toBe('AUTH_INVALID');
    expect(result.error).toBe('Email or password is incorrect.');
  });

  it('maps token expired messages to AUTH_INVALID', () => {
    const result = categorizeError(new Error('jwt expired'));
    expect(result.code).toBe('AUTH_INVALID');
  });

  it('maps authentication error messages to AUTH_INVALID', () => {
    const result = categorizeError(new Error('Authentication failed'));
    expect(result.code).toBe('AUTH_INVALID');
  });

  it('maps validation error messages to VALIDATION_ERROR', () => {
    const result = categorizeError(new Error('name and platform are required'));
    expect(result.code).toBe('VALIDATION_ERROR');
    expect(result.error).toBe('Please check your input and try again.');
  });

  it('maps unsupported platform messages to VALIDATION_ERROR', () => {
    const result = categorizeError(new Error('Unsupported platform: myspace'));
    expect(result.code).toBe('VALIDATION_ERROR');
  });

  it('maps invalid conversation ID messages to VALIDATION_ERROR', () => {
    const result = categorizeError(new Error('Invalid conversation ID'));
    expect(result.code).toBe('VALIDATION_ERROR');
  });

  it('maps not found messages to NOT_FOUND', () => {
    const result = categorizeError(new Error('Conversation not found'));
    expect(result.code).toBe('NOT_FOUND');
    expect(result.error).toBe('The requested resource was not found.');
  });

  it('maps channel not found to NOT_FOUND', () => {
    const result = categorizeError(new Error('Channel not found'));
    expect(result.code).toBe('NOT_FOUND');
  });

  it('maps payment/subscription messages to PAYMENT_FAILED', () => {
    const result = categorizeError(new Error('Payment processing failed'));
    expect(result.code).toBe('PAYMENT_FAILED');
    expect(result.error).toBe('Payment processing failed. Please try again.');
  });

  it('maps plan upgrade required to PAYMENT_FAILED', () => {
    const result = categorizeError(new Error('Plan upgrade required'));
    expect(result.code).toBe('PAYMENT_FAILED');
  });

  it('maps inbox unreachable messages to INBOX_UNREACHABLE', () => {
    const result = categorizeError(new Error('Inbox not reachable'));
    expect(result.code).toBe('INBOX_UNREACHABLE');
    expect(result.error).toBe('Messaging service is temporarily unreachable.');
  });

  it('maps inbox unavailable messages to INBOX_UNREACHABLE', () => {
    const result = categorizeError(new Error('Inbox unavailable'));
    expect(result.code).toBe('INBOX_UNREACHABLE');
  });

  it('prioritizes AUTH over VALIDATION for auth messages with required keywords', () => {
    const result = categorizeError(new Error('Invalid email or password is required'));
    expect(result.code).toBe('AUTH_INVALID');
  });

  it('prioritizes PAYMENT over VALIDATION for payment messages', () => {
    const result = categorizeError(new Error('Subscription required'));
    expect(result.code).toBe('PAYMENT_FAILED');
  });

  it('prioritizes INBOX over NOT_FOUND for inbox not found messages', () => {
    const result = categorizeError(new Error('Inbox not found'));
    expect(result.code).toBe('INBOX_UNREACHABLE');
  });

  it('falls back to INTERNAL_ERROR for unrecognized messages', () => {
    const result = categorizeError(new Error('something unexpected broke'));
    expect(result.code).toBe('INTERNAL_ERROR');
    expect(result.error).toBe('something unexpected broke');
  });
});

describe('errorResponse', () => {
  it('returns user-friendly message for known code', () => {
    const result = errorResponse(ErrorCode.NOT_FOUND);
    expect(result.code).toBe('NOT_FOUND');
    expect(result.error).toBe('The requested resource was not found.');
  });

  it('prefers fallback message over USER_MESSAGES for known code', () => {
    const result = errorResponse(ErrorCode.VALIDATION_ERROR, 'Email and password are required');
    expect(result.code).toBe('VALIDATION_ERROR');
    expect(result.error).toBe('Email and password are required');
  });

  it('uses fallback message when code has no mapping', () => {
    const result = errorResponse('UNKNOWN_CODE' as any, 'Something went wrong');
    expect(result.code).toBe('UNKNOWN_CODE');
    expect(result.error).toBe('Something went wrong');
  });

  it('falls back to default message when no fallback provided', () => {
    const result = errorResponse('UNKNOWN_CODE' as any);
    expect(result.code).toBe('UNKNOWN_CODE');
    expect(result.error).toBe('An error occurred.');
  });

  it('returns correct message for every ErrorCode', () => {
    const codes = Object.entries(ErrorCode) as [string, string][];
    for (const [, value] of codes) {
      const result = errorResponse(value as any);
      expect(result.code).toBe(value);
      expect(result.error).toBeTruthy();
    }
  });
});
