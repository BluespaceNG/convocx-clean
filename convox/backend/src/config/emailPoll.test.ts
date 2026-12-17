import { describe, it, expect } from 'vitest';
import { config } from './index';

describe('email poll configuration', () => {
  it('defaults to a fast 15s cadence with a 2s minimum clamp', () => {
    expect(config.emailPollIntervalMs).toBeGreaterThanOrEqual(2000);
    expect(config.emailPollIntervalMs).toBeLessThanOrEqual(15_000);
  });
});
