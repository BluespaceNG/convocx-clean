const BASE = '/api';

export class ApiError extends Error {
  status: number;
  body: any;

  constructor(status: number, body: any) {
    super(typeof body === 'object' && body.error ? body.error : `API error ${status}`);
    this.status = status;
    this.body = body;
  }
}

function handleGlobalError(err: ApiError) {
  if (err.status === 401) {
    window.dispatchEvent(new CustomEvent('convox:auth-expired'));
  } else if (err.status === 0 || err.message === 'Failed to fetch') {
    window.dispatchEvent(new CustomEvent('convox:network-error'));
  }
}

async function request<T>(
  path: string,
  options: RequestInit = {},
  token?: string,
): Promise<T> {
  const headers: Record<string, string> = { ...(options.headers as Record<string, string> || {}) };
  if (token) headers['Authorization'] = `Bearer ${token}`;

  try {
    const res = await fetch(`${BASE}${path}`, { ...options, headers });
    const body = await res.json().catch(() => null);

    if (!res.ok) {
      const err = new ApiError(res.status, body);
      // A 401 on a request that carried no token (e.g. a failed login) is not
      // an expired session — don't trigger the global session-expired modal.
      if (!(err.status === 401 && !token)) {
        handleGlobalError(err);
      }
      throw err;
    }
    return body as T;
  } catch (err: any) {
    if (err instanceof ApiError) throw err;
    if (err.name === 'TypeError' || err.message === 'Failed to fetch') {
      const netErr = new ApiError(0, { error: 'Network error. Please check your connection.' });
      handleGlobalError(netErr);
      throw netErr;
    }
    throw err;
  }
}

export async function get<T = any>(path: string, token?: string): Promise<T> {
  return request<T>(path, {}, token);
}

export async function post<T = any>(path: string, data?: any, token?: string): Promise<T> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  return request<T>(path, {
    method: 'POST',
    headers,
    body: data ? JSON.stringify(data) : undefined,
  }, token);
}

export async function patch<T = any>(path: string, data?: any, token?: string): Promise<T> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  return request<T>(path, {
    method: 'PATCH',
    headers,
    body: data ? JSON.stringify(data) : undefined,
  }, token);
}

export async function put<T = any>(path: string, data?: any, token?: string): Promise<T> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  return request<T>(path, {
    method: 'PUT',
    headers,
    body: data ? JSON.stringify(data) : undefined,
  }, token);
}

export async function del<T = any>(path: string, token?: string): Promise<T> {
  return request<T>(path, { method: 'DELETE' }, token);
}
