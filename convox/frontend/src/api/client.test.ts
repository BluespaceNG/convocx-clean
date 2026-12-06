import { describe, it, expect, vi, beforeEach } from 'vitest';
import { get, post, patch, del, ApiError } from './client';

const BASE = '/api';

describe('API client', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('get', () => {
    it('fetches with optional Bearer token', async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ data: 'hello' }),
      });

      const result = await get<{ data: string }>('/test', 'test-jwt');
      expect(result).toEqual({ data: 'hello' });
      expect(global.fetch).toHaveBeenCalledWith(`${BASE}/test`, {
        headers: { Authorization: 'Bearer test-jwt' },
      });
    });

    it('fetches without token when not provided', async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve({}),
      });

      await get('/public');
      expect(global.fetch).toHaveBeenCalledWith(`${BASE}/public`, {
        headers: {},
      });
    });

    it('throws ApiError on non-2xx response', async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 401,
        json: () => Promise.resolve({ error: 'Unauthorized' }),
      });

      await expect(get('/protected')).rejects.toThrow(ApiError);
      await expect(get('/protected')).rejects.toMatchObject({
        status: 401,
        message: 'Unauthorized',
      });
    });

    it('throws ApiError with fallback when response has no error field', async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 500,
        json: () => Promise.resolve({ foo: 'bar' }),
      });

      await expect(get('/fail')).rejects.toThrow(ApiError);
      await expect(get('/fail')).rejects.toMatchObject({
        status: 500,
        message: 'API error 500',
      });
    });

    it('handles error responses without error field', async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 502,
        json: () => Promise.resolve({ not_error: true }),
      });

      await expect(get('/no-error-field')).rejects.toThrow(ApiError);
      await expect(get('/no-error-field')).rejects.toMatchObject({
        status: 502,
      });
    });
  });

  describe('post', () => {
    it('sends JSON body with content-type header', async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 201,
        json: () => Promise.resolve({ id: '123' }),
      });

      const result = await post<{ id: string }>('/create', { name: 'Test' }, 'jwt');
      expect(result).toEqual({ id: '123' });
      expect(global.fetch).toHaveBeenCalledWith(`${BASE}/create`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer jwt',
        },
        body: JSON.stringify({ name: 'Test' }),
      });
    });

    it('sends no body when data is undefined', async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve({}),
      });

      await post('/empty');
      expect(global.fetch).toHaveBeenCalledWith(
        `${BASE}/empty`,
        expect.objectContaining({ body: undefined }),
      );
    });

    it('throws ApiError on failure', async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 400,
        json: () => Promise.resolve({ error: 'Bad request' }),
      });

      await expect(post('/bad', {})).rejects.toThrow(ApiError);
      await expect(post('/bad', {})).rejects.toMatchObject({
        status: 400,
        message: 'Bad request',
      });
    });
  });

  describe('patch', () => {
    it('sends PATCH request with body', async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ updated: true }),
      });

      const result = await patch('/update', { key: 'val' });
      expect(result).toEqual({ updated: true });
      expect(global.fetch).toHaveBeenCalledWith(
        `${BASE}/update`,
        expect.objectContaining({ method: 'PATCH' }),
      );
    });
  });

  describe('del', () => {
    it('sends DELETE request', async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ deleted: true }),
      });

      const result = await del('/remove', 'jwt');
      expect(result).toEqual({ deleted: true });
      expect(global.fetch).toHaveBeenCalledWith(`${BASE}/remove`, {
        method: 'DELETE',
        headers: { Authorization: 'Bearer jwt' },
      });
    });
  });
});
