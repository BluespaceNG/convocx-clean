export const ErrorCode = Object.freeze({
  SERVICE_UNAVAILABLE: 'SERVICE_UNAVAILABLE',
  NETWORK_ERROR: 'NETWORK_ERROR',
  AUTH_INVALID: 'AUTH_INVALID',
  VALIDATION_ERROR: 'VALIDATION_ERROR',
  NOT_FOUND: 'NOT_FOUND',
  PAYMENT_FAILED: 'PAYMENT_FAILED',
  INBOX_UNREACHABLE: 'INBOX_UNREACHABLE',
  INTERNAL_ERROR: 'INTERNAL_ERROR',
  RESET_TOKEN_INVALID: 'RESET_TOKEN_INVALID',
  RESET_TOKEN_EXPIRED: 'RESET_TOKEN_EXPIRED',
} as const);

type ErrorCodeStr = (typeof ErrorCode)[keyof typeof ErrorCode];

export interface ErrorResponse {
  code: string;
  error: string;
}

const USER_MESSAGES: Record<string, string> = {
  [ErrorCode.SERVICE_UNAVAILABLE]: 'Service temporarily unavailable. Please try again.',
  [ErrorCode.NETWORK_ERROR]: 'Connection timed out. Check your internet connection.',
  [ErrorCode.AUTH_INVALID]: 'Email or password is incorrect.',
  [ErrorCode.VALIDATION_ERROR]: 'Please check your input and try again.',
  [ErrorCode.NOT_FOUND]: 'The requested resource was not found.',
  [ErrorCode.PAYMENT_FAILED]: 'Payment processing failed. Please try again.',
  [ErrorCode.INBOX_UNREACHABLE]: 'Messaging service is temporarily unreachable.',
  [ErrorCode.INTERNAL_ERROR]: 'An unexpected error occurred. Please try again.',
  [ErrorCode.RESET_TOKEN_INVALID]: 'Reset link is invalid or has already been used.',
  [ErrorCode.RESET_TOKEN_EXPIRED]: 'Reset link has expired. Please request a new one.',
};

const SYSTEM_PATTERNS = [
  /connect ECONNREFUSED/i,
  /ETIMEDOUT/i,
  /ENOTFOUND/i,
  /DNS/i,
  /timeout/i,
  /certificate/i,
  /TLS/i,
  /getaddrinfo/i,
];

const AUTH_PATTERNS = [
  /invalid (email|password|credentials|token)/i,
  /incorrect (email|password)/i,
  /authentication (failed|required|error)/i,
  /unauthorized/i,
  /jwt expired/i,
  /jwt malformed/i,
  /invalid signature/i,
  /token (expired|invalid)/i,
  /account not found/i,
  /must be logged in/i,
];

const VALIDATION_PATTERNS = [
  /(is|are) required/i,
  /must be/i,
  /cannot be (empty|null)/i,
  /invalid (input|format|field|value)/i,
  /missing required/i,
  /unsupported platform/i,
  /invalid (plan|conversation|channel)/i,
  /too many/i,
];

const NOT_FOUND_PATTERNS = [
  /not found/i,
  /no .* found/i,
  /does not exist/i,
  /doesn't exist/i,
];

const PAYMENT_PATTERNS = [
  /payment/i,
  /paystack/i,
  /transaction/i,
  /subscription (required|expired|cancelled)/i,
  /plan (upgrade|limit)/i,
  /billing/i,
  /invoice/i,
  /charge/i,
];

const INBOX_PATTERNS = [
  /inbox not reachable/i,
  /inbox not found/i,
  /inbox.*(unavailable|unreachable)/i,
];

export function categorizeError(err: unknown): ErrorResponse {
  const e = err as NodeJS.ErrnoException | Error | undefined;
  const syscode = (e as NodeJS.ErrnoException)?.code || '';
  const message = e?.message || '';

  if (syscode === 'ECONNREFUSED' || syscode === 'ENOTFOUND') {
    return { code: ErrorCode.SERVICE_UNAVAILABLE, error: USER_MESSAGES[ErrorCode.SERVICE_UNAVAILABLE] };
  }
  if (syscode === 'ETIMEDOUT' || message?.toLowerCase().includes('timeout') || message?.toLowerCase().includes('timed out')) {
    return { code: ErrorCode.NETWORK_ERROR, error: USER_MESSAGES[ErrorCode.NETWORK_ERROR] };
  }

  if (AUTH_PATTERNS.some((p) => p.test(message))) {
    return { code: ErrorCode.AUTH_INVALID, error: USER_MESSAGES[ErrorCode.AUTH_INVALID] };
  }

  if (PAYMENT_PATTERNS.some((p) => p.test(message))) {
    return { code: ErrorCode.PAYMENT_FAILED, error: USER_MESSAGES[ErrorCode.PAYMENT_FAILED] };
  }

  if (INBOX_PATTERNS.some((p) => p.test(message))) {
    return { code: ErrorCode.INBOX_UNREACHABLE, error: USER_MESSAGES[ErrorCode.INBOX_UNREACHABLE] };
  }

  if (NOT_FOUND_PATTERNS.some((p) => p.test(message))) {
    return { code: ErrorCode.NOT_FOUND, error: USER_MESSAGES[ErrorCode.NOT_FOUND] };
  }

  if (VALIDATION_PATTERNS.some((p) => p.test(message))) {
    return { code: ErrorCode.VALIDATION_ERROR, error: USER_MESSAGES[ErrorCode.VALIDATION_ERROR] };
  }

  const isSystemErr = SYSTEM_PATTERNS.some((p) => p.test(message));
  if (isSystemErr) {
    return { code: ErrorCode.INTERNAL_ERROR, error: USER_MESSAGES[ErrorCode.INTERNAL_ERROR] };
  }

  return { code: ErrorCode.INTERNAL_ERROR, error: message || USER_MESSAGES[ErrorCode.INTERNAL_ERROR] };
}

export function errorResponse(code: ErrorCodeStr, fallbackMessage?: string): ErrorResponse {
  return {
    code,
    error: fallbackMessage || USER_MESSAGES[code] || 'An error occurred.',
  };
}
