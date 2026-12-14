import { Pool } from 'pg';
import { AuthInfo } from '../middleware/types';

export const WORKSPACE_ROLES = ['agent', 'workspace_admin'] as const;
export const SUPER_ADMIN_ROLES = ['super_admin_s1', 'super_admin_s2'] as const;
export type WorkspaceRole = (typeof WORKSPACE_ROLES)[number];
export type SuperAdminRole = (typeof SUPER_ADMIN_ROLES)[number];

export const ROLE_LABELS: Record<string, string> = {
  agent: 'Agent',
  workspace_admin: 'Workspace Admin',
  super_admin_s1: 'Super Admin (Stage 1)',
  super_admin_s2: 'Super Admin (Stage 2)',
};

export const SSO_PROVIDERS = ['google', 'microsoft', 'oidc', 'allpost'] as const;
export type SsoProvider = (typeof SSO_PROVIDERS)[number];

export interface RoleSummary {
  key: string;
  name: string;
  description: string | null;
  scope: 'workspace' | 'platform';
  isSystem: boolean;
  permissions: { key: string; name: string; category: string; enabled: boolean }[];
}

export interface UserRbac {
  role: string;
  roleLabel: string;
  superAdminStage: number | null;
  isSuperAdmin: boolean;
  canImpersonate: boolean;
  permissions: string[];
}

/** Load the effective role + permission set for a user. */
export async function getUserRbac(pg: Pool, userId: string): Promise<UserRbac> {
  const [roleRow, saRow] = await Promise.all([
    pg.query<{ role: string }>('SELECT role FROM users WHERE id = $1', [userId]),
    pg.query<{ stage: number }>('SELECT stage FROM super_admins WHERE user_id = $1', [userId]),
  ]);

  const workspaceRole = roleRow.rows[0]?.role ?? 'agent';
  const superAdminStage = saRow.rows.length > 0 ? saRow.rows[0].stage : null;

  // A super admin is identified by platform role membership (stages 1/2), which
  // maps directly onto the super_admin_s1/super_admin_s2 role keys.
  const platformRole = superAdminStage === 1 ? 'super_admin_s1' : superAdminStage === 2 ? 'super_admin_s2' : null;
  const effectiveRole = platformRole ?? workspaceRole;

  const permsResult = await pg.query<{ permission_key: string }>(
    `SELECT rp.permission_key
     FROM role_permissions rp
     WHERE rp.role_key = $1 AND rp.enabled = TRUE`,
    [effectiveRole],
  );

  const permissions = permsResult.rows.map((r) => r.permission_key);

  return {
    role: effectiveRole,
    roleLabel: ROLE_LABELS[effectiveRole] ?? effectiveRole,
    superAdminStage,
    isSuperAdmin: superAdminStage !== null,
    canImpersonate: permissions.includes('impersonate'),
    permissions,
  };
}

/** True when the user holds any of the given permission keys. */
export function hasAnyPermission(permissions: string[], required: string[]): boolean {
  return required.some((p) => permissions.includes(p));
}

/** True when the user holds every required permission. */
export function hasAllPermissions(permissions: string[], required: string[]): boolean {
  return required.every((p) => permissions.includes(p));
}

export interface RolePermissionRow {
  roleKey: string;
  permissionKey: string;
  enabled: boolean;
}

export interface PermissionRow {
  key: string;
  name: string;
  description: string | null;
  category: string;
}

/** List roles with their permission toggles (RBAC management). */
export async function listRolesWithPermissions(pg: Pool): Promise<RoleSummary[]> {
  const { rows: roles } = await pg.query<{
    key: string;
    name: string;
    description: string | null;
    scope: string;
    is_system: boolean;
  }>('SELECT key, name, description, scope, is_system FROM roles ORDER BY scope, key');

  const { rows: perms } = await pg.query<PermissionRow>(
    'SELECT key, name, description, category FROM permissions ORDER BY category, key',
  );

  const { rows: toggles } = await pg.query<RolePermissionRow>(
    'SELECT role_key AS "roleKey", permission_key AS "permissionKey", enabled FROM role_permissions',
  );

  const toggleMap = new Map(toggles.map((t) => [`${t.roleKey}:${t.permissionKey}`, t.enabled]));

  return roles.map((r) => ({
    key: r.key,
    name: r.name,
    description: r.description,
    scope: r.scope as 'workspace' | 'platform',
    isSystem: r.is_system,
    permissions: perms.map((p) => ({
      key: p.key,
      name: p.name,
      category: p.category,
      enabled: toggleMap.get(`${r.key}:${p.key}`) ?? false,
    })),
  }));
}

/** Flip a single role permission toggle (workspace/super admin RBAC management). */
export async function setRolePermission(
  pg: Pool,
  roleKey: string,
  permissionKey: string,
  enabled: boolean,
): Promise<void> {
  const existing = await pg.query(
    'SELECT 1 FROM role_permissions WHERE role_key = $1 AND permission_key = $2',
    [roleKey, permissionKey],
  );

  if (existing.rows.length === 0) {
    await pg.query(
      `INSERT INTO role_permissions (role_key, permission_key, enabled)
       VALUES ($1, $2, $3)
       ON CONFLICT (role_key, permission_key) DO UPDATE SET enabled = EXCLUDED.enabled, updated_at = NOW()`,
      [roleKey, permissionKey, enabled],
    );
    return;
  }

  await pg.query(
    'UPDATE role_permissions SET enabled = $3, updated_at = NOW() WHERE role_key = $1 AND permission_key = $2',
    [roleKey, permissionKey, enabled],
  );
}

/** Promote/demote a super admin between stages, or remove super admin status. */
export async function setSuperAdminStage(
  pg: Pool,
  userId: string,
  stage: number | null,
): Promise<void> {
  if (stage === null) {
    await pg.query('DELETE FROM super_admins WHERE user_id = $1', [userId]);
    return;
  }
  await pg.query(
    `INSERT INTO super_admins (user_id, stage)
     VALUES ($1, $2)
     ON CONFLICT (user_id) DO UPDATE SET stage = EXCLUDED.stage`,
    [userId, stage],
  );
}

export function authHasPermission(auth: AuthInfo, permission: string): boolean {
  return (auth.permissions ?? []).includes(permission);
}