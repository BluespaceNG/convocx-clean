import { get, post, patch, del } from './client';
import type {
  AdminAccount,
  AdminAccountDetail,
  AdminAccountStats,
  AdminUser,
  AdminUserStats,
  AdminTeam,
  PaginatedResponse,
} from './types';

function buildQuery(params: Record<string, string | number | undefined>): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') {
      query.set(key, String(value));
    }
  }
  const qs = query.toString();
  return qs ? `?${qs}` : '';
}

export function getAccounts(
  params?: { status?: string; plan?: string; search?: string; limit?: number; offset?: number },
  token?: string,
): Promise<PaginatedResponse<AdminAccount>> {
  return get<PaginatedResponse<AdminAccount>>(`/admin/accounts${buildQuery(params ?? {})}`, token);
}

export function getAccountStats(token?: string): Promise<AdminAccountStats> {
  return get<AdminAccountStats>('/admin/accounts/stats', token);
}

export function getAccount(id: string, token?: string): Promise<AdminAccountDetail> {
  return get<AdminAccountDetail>(`/admin/accounts/${id}`, token);
}

export function suspendAccount(id: string, token?: string): Promise<{ suspended: boolean; name: string }> {
  return post<{ suspended: boolean; name: string }>(`/admin/accounts/${id}/suspend`, undefined, token);
}

export function reactivateAccount(id: string, token?: string): Promise<{ reactivated: boolean; name: string }> {
  return post<{ reactivated: boolean; name: string }>(`/admin/accounts/${id}/reactivate`, undefined, token);
}

export function deleteAccount(id: string, token?: string): Promise<{ deleted: boolean; name: string }> {
  return del<{ deleted: boolean; name: string }>(`/admin/accounts/${id}`, token);
}

export function impersonateAccount(
  id: string,
  token?: string,
): Promise<{ token: string; accountId: string; userName: string; userEmail: string }> {
  return post(`/admin/accounts/${id}/impersonate`, undefined, token);
}

export function getUsers(
  params?: { role?: string; search?: string; limit?: number; offset?: number },
  token?: string,
): Promise<PaginatedResponse<AdminUser>> {
  return get<PaginatedResponse<AdminUser>>(`/admin/users${buildQuery(params ?? {})}`, token);
}

export function getUserStats(token?: string): Promise<AdminUserStats> {
  return get<AdminUserStats>('/admin/users/stats', token);
}

export function getTeams(token?: string): Promise<{ data: AdminTeam[] }> {
  return get<{ data: AdminTeam[] }>('/admin/teams', token);
}

export function getSettings(token?: string): Promise<Record<string, unknown>> {
  return get<Record<string, unknown>>('/admin/settings', token);
}

export function updateSettings(
  settings: Record<string, unknown>,
  token?: string,
): Promise<{ updated: boolean; keys: string[] }> {
  return patch<{ updated: boolean; keys: string[] }>('/admin/settings', settings, token);
}
