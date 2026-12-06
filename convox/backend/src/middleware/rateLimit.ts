import rateLimit from 'express-rate-limit';

// The E2E suite exercises auth endpoints many times per minute (multiple spec
// files, several projects, plus CI retries), so production-tight limits cause
// the suite to DoS itself with 429s. CI/local E2E runs raise the limits via
// these env vars (see ci.yml and playwright.config.ts); production keeps the
// tight defaults.
function limitMax(envKey: string, defaultMax: number): number {
  const fromEnv = parseInt(process.env[envKey] ?? '', 10);
  return Number.isFinite(fromEnv) && fromEnv > 0 ? fromEnv : defaultMax;
}

export const authLoginLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: limitMax('RATE_LIMIT_LOGIN_MAX', 5),
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many login attempts. Please try again in a minute.' },
  keyGenerator: (req) => {
    return (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim()
      ?? req.socket.remoteAddress
      ?? 'unknown';
  },
});

export const authRegisterLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: limitMax('RATE_LIMIT_REGISTER_MAX', 3),
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many registration attempts. Please try again in a minute.' },
  keyGenerator: (req) => {
    return (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim()
      ?? req.socket.remoteAddress
      ?? 'unknown';
  },
});

export const generalLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: limitMax('RATE_LIMIT_GENERAL_MAX', 100),
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests. Please try again in a minute.' },
  keyGenerator: (req) => {
    return (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim()
      ?? req.socket.remoteAddress
      ?? 'unknown';
  },
});
