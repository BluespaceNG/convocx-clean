import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const originalEnv = { ...process.env };

function resetEnv() {
  process.env = { ...originalEnv };
}

vi.mock('dotenv', () => ({
  default: { config: vi.fn() },
  config: vi.fn(),
}));

describe('validateConfig', () => {
  beforeEach(() => {
    vi.resetModules();
    resetEnv();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    resetEnv();
  });

  describe('production environment', () => {
    it('exits with error when JWT_SECRET is empty', async () => {
      process.env.NODE_ENV = 'production';
      process.env.REDIS_PASSWORD = 'testredispw';
      delete process.env.JWT_SECRET;

      const mockExit = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never);
      const mockConsoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

      const { validateConfig } = await import('./index');
      validateConfig();

      expect(mockExit).toHaveBeenCalledWith(1);
      const message = mockConsoleError.mock.calls[0][0] as string;
      expect(message).toContain('JWT_SECRET must be');
    });

    it('exits with error when JWT_SECRET is too short', async () => {
      process.env.NODE_ENV = 'production';
      process.env.REDIS_PASSWORD = 'testredispw';
      process.env.JWT_SECRET = 'short';

      const mockExit = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never);
      const mockConsoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

      const { validateConfig } = await import('./index');
      validateConfig();

      expect(mockExit).toHaveBeenCalledWith(1);
      const message = mockConsoleError.mock.calls[0][0] as string;
      expect(message).toContain('at least 32 characters');
    });

    it('does not exit when JWT_SECRET is valid', async () => {
      process.env.NODE_ENV = 'production';
      process.env.REDIS_PASSWORD = 'testredispw';
      process.env.JWT_SECRET = 'a'.repeat(32);
      process.env.ENCRYPTION_KEY = 'e'.repeat(64);

      const mockExit = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never);

      const { validateConfig } = await import('./index');
      validateConfig();

      expect(mockExit).not.toHaveBeenCalled();
    });

    it('exits with error when ENCRYPTION_KEY is missing', async () => {
      process.env.NODE_ENV = 'production';
      process.env.REDIS_PASSWORD = 'testredispw';
      process.env.JWT_SECRET = 'a'.repeat(32);
      delete process.env.ENCRYPTION_KEY;

      const mockExit = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never);
      const mockConsoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

      const { validateConfig } = await import('./index');
      validateConfig();

      expect(mockExit).toHaveBeenCalledWith(1);
      expect(mockConsoleError).toHaveBeenCalledWith(
        expect.stringContaining('ENCRYPTION_KEY'),
      );
    });

    it('exits with error when ENCRYPTION_KEY is wrong length', async () => {
      process.env.NODE_ENV = 'production';
      process.env.REDIS_PASSWORD = 'testredispw';
      process.env.JWT_SECRET = 'a'.repeat(32);
      process.env.ENCRYPTION_KEY = 'too-short';

      const mockExit = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never);
      const mockConsoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

      const { validateConfig } = await import('./index');
      validateConfig();

      expect(mockExit).toHaveBeenCalledWith(1);
      expect(mockConsoleError).toHaveBeenCalledWith(
        expect.stringContaining('ENCRYPTION_KEY'),
      );
    });
  });

  describe('staging environment', () => {
    it('exits with error when JWT_SECRET is empty', async () => {
      process.env.NODE_ENV = 'staging';
      process.env.REDIS_PASSWORD = 'testredispw';
      process.env.ENCRYPTION_KEY = 'e'.repeat(64);
      process.env.JWT_SECRET = '';

      const mockExit = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never);
      const mockConsoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

      const { validateConfig } = await import('./index');
      validateConfig();

      expect(mockExit).toHaveBeenCalledWith(1);
      const message = mockConsoleError.mock.calls[0][0] as string;
      expect(message).toContain('JWT_SECRET is required');
    });
  });

  describe('development environment', () => {
    it('warns but does not exit when JWT_SECRET is empty', async () => {
      process.env.NODE_ENV = 'development';
      process.env.ENCRYPTION_KEY = 'e'.repeat(64);
      process.env.JWT_SECRET = '';

      const mockExit = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never);
      const mockConsoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {});

      const { validateConfig } = await import('./index');
      validateConfig();

      expect(mockExit).not.toHaveBeenCalled();
      const message = mockConsoleWarn.mock.calls[0][0] as string;
      expect(message).toContain('JWT_SECRET is required');
    });

    it('warns but does not exit when JWT_SECRET is too short', async () => {
      process.env.NODE_ENV = 'development';
      process.env.JWT_SECRET = 'short';

      const mockExit = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never);
      const mockConsoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {});

      const { validateConfig } = await import('./index');
      validateConfig();

      expect(mockExit).not.toHaveBeenCalled();
      const message = mockConsoleWarn.mock.calls[0][0] as string;
      expect(message).toContain('at least 32 characters');
    });

    it('does not warn when JWT_SECRET is valid', async () => {
      process.env.NODE_ENV = 'development';
      process.env.JWT_SECRET = 'a'.repeat(32);
      process.env.ENCRYPTION_KEY = 'e'.repeat(64);

      const mockExit = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never);
      const mockConsoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {});

      const { validateConfig } = await import('./index');
      validateConfig();

      expect(mockExit).not.toHaveBeenCalled();
      expect(mockConsoleWarn).not.toHaveBeenCalled();
    });

    it('warns but does not exit when ENCRYPTION_KEY is missing', async () => {
      process.env.NODE_ENV = 'development';
      process.env.JWT_SECRET = 'a'.repeat(32);
      delete process.env.ENCRYPTION_KEY;

      const mockExit = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never);
      const mockConsoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {});

      const { validateConfig } = await import('./index');
      validateConfig();

      expect(mockExit).not.toHaveBeenCalled();
      expect(mockConsoleWarn).toHaveBeenCalledWith(
        expect.stringContaining('ENCRYPTION_KEY'),
      );
    });
  });

  describe('default environment (unset NODE_ENV)', () => {
    it('warns but does not exit when JWT_SECRET is empty', async () => {
      delete process.env.NODE_ENV;
      process.env.ENCRYPTION_KEY = 'e'.repeat(64);
      process.env.JWT_SECRET = '';

      const mockExit = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never);
      const mockConsoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {});

      const { validateConfig } = await import('./index');
      validateConfig();

      expect(mockExit).not.toHaveBeenCalled();
      const message = mockConsoleWarn.mock.calls[0][0] as string;
      expect(message).toContain('JWT_SECRET is required');
    });
  });
});
