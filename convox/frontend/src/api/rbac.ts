import { get, put, post } from './client';
import type { RbacRolesResponse, SuperAdminInfo } from './types';

export function getRoles(token?: string): Promise<RbacRolesResponse> {
  return get<RbacRolesResponse>('/rbac/roles', token);
}

export function setRolePermission(
  roleKey: string,
  permissionKey: string,
  enabled: boolean,
  token?: string,
): Promise<{ roleKey: string; permissionKey: string; enabled: boolean }> {
  return put(`/rbac/roles/${roleKey}/permissions/${permissionKey}`, { enabled }, token);
}

export function getSuperAdmins(token?: string): Promise<{ superAdmins: SuperAdminInfo[] }> {
  return get<{ superAdmins: SuperAdminInfo[] }>('/rbac/super-admins', token);
}

export function setSuperAdminStage(
  userId: string,
  stage: number | null,
  token?: string,
): Promise<{ userId: string; stage: number | null }> {
  return put(`/rbac/super-admins/${userId}`, { stage }, token);
}

export function impersonateUser(
  userId: string,
  token?: string,
): Promise<{ token: string; impersonating: boolean; user: { id: string; email: string; role: string; permissions: string[] } }> {
  return post('/rbac/impersonate', { userId }, token);
}

export function ssoStart(provider: string): Promise<{ provider: string; configured: boolean; message: string; authUrl: string }> {
  return get(`/auth/sso/${provider}/start`);
}