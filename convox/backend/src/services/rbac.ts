import { Pool } from 'pg';
import { AuthInfo } from '../middleware/types';

export const WORKSPACE_ROLES = ['agent', 'qa_reviewer', 'workspace_admin'] as const;
export const SUPER_ADMIN_ROLES = ['super_admin_s1', 'super_admin_s2'] as const;
export type WorkspaceRole = (typeof WORKSPACE_ROLES)[number];
export type SuperAdminRole = (typeof SUPER_ADMIN_ROLES)[number];

export const QA_REVIEWER_ROLE = 'qa_reviewer';

export const ROLE_LABELS: Record<string, string> = {
  agent: 'Agent',
  qa_reviewer: 'QA Reviewer',
  workspace_admin: 'Workspace Admin',
  super_admin_s1: 'Super Admin (Stage 1)',
  super_admin_s2: 'Super Admin (Stage 2)',
};

const ADMIN_ROLES = new Set(['workspace_admin', 'super_admin_s1', 'super_admin_s2', 'admin']);

export function isAdminRoleKey(role: string | null | undefined): boolean {
  return Boolean(role && ADMIN_ROLES.has(role));
}

export function isQaReviewerRoleKey(role: string | null | undefined): boolean {
  return role === QA_REVIEWER_ROLE;
}

/** QA access: workspace admins, super admins, QA Reviewers, or a custom role
 *  whose permission matrix includes `qa.review`. */
export function canReviewQa(auth: {
  role?: string | null;
  permissions?: string[] | null;
  isSuperAdmin?: boolean | null;
} | null | undefined): boolean {
  if (!auth) return false;
  if (auth.isSuperAdmin || isAdminRoleKey(auth.role)) return true;
  if ((auth.permissions ?? []).includes('qa.review')) return true;
  return isQaReviewerRoleKey(auth.role);
}

/** Phone management: adding numbers, outbound calls and live transfers. */
export function canManagePhone(auth: {
  role?: string | null;
  permissions?: string[] | null;
  isSuperAdmin?: boolean | null;
} | null | undefined): boolean {
  if (!auth) return false;
  if (auth.isSuperAdmin || isAdminRoleKey(auth.role)) return true;
  return (auth.permissions ?? []).includes('phone.manage');
}

/** Growth management: playbook/suppressions, approvals and sending outreach.
 *  Workspace admins + super admins by default, or custom roles explicitly
 *  granted `growth.manage` in the RBAC matrix. */
export function canManageGrowth(auth: {
  role?: string | null;
  permissions?: string[] | null;
  isSuperAdmin?: boolean | null;
} | null | undefined): boolean {
  if (!auth) return false;
  if (auth.isSuperAdmin || isAdminRoleKey(auth.role)) return true;
  return (auth.permissions ?? []).includes('growth.manage');
}

/** Supervisor-only reassignment: moving customers/meetings/conversations to
 *  another agent requires admin/super-admin or the dedicated `growth.reassign`
 *  permission. `growth.manage` alone does NOT grant reassignment. */
export function canReassignGrowth(auth: {
  role?: string | null;
  permissions?: string[] | null;
  isSuperAdmin?: boolean | null;
} | null | undefined): boolean {
  if (!auth) return false;
  if (auth.isSuperAdmin || isAdminRoleKey(auth.role)) return true;
  return (auth.permissions ?? []).includes('growth.reassign');
}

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

/** Load the effective role + permission set for a user. When a workspace is
 *  given, an active workspace_members role_key (custom roles included) wins
 *  over the legacy users.role home role. */
export async function getUserRbac(pg: Pool, userId: string, workspaceId?: string | null): Promise<UserRbac> {
  const [roleRow, saRow, memberRow] = await Promise.all([
    pg.query<{ role: string }>('SELECT role FROM users WHERE id = $1', [userId]),
    pg.query<{ stage: number }>('SELECT stage FROM super_admins WHERE user_id = $1', [userId]),
    workspaceId
      ? pg.query<{ role_key: string }>(
          "SELECT role_key FROM workspace_members WHERE workspace_id = $1::uuid AND user_id = $2 AND status = 'active' LIMIT 1",
          [workspaceId, userId],
        ).catch(() => ({ rows: [] as Array<{ role_key: string }> }))
      : Promise.resolve({ rows: [] as Array<{ role_key: string }> }),
  ]);

  const workspaceRole = memberRow.rows[0]?.role_key || roleRow.rows[0]?.role || 'agent';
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

  let roleLabel = ROLE_LABELS[effectiveRole] ?? effectiveRole;
  if (!ROLE_LABELS[effectiveRole]) {
    try {
      const named = await pg.query<{ name: string }>('SELECT name FROM roles WHERE key = $1 LIMIT 1', [effectiveRole]);
      if (named.rows[0]?.name) roleLabel = named.rows[0].name;
    } catch { /* keep key */ }
  }
  return {
    role: effectiveRole,
    roleLabel,
    superAdminStage,
    isSuperAdmin: superAdminStage !== null,
    canImpersonate: permissions.includes('impersonate'),
    permissions,
  };
}

/** Validate that roleKey is a known role (system or custom). scope 'workspace' optional. */
export async function roleExists(pg: Pool | { query: Pool['query'] }, roleKey: string, scope?: 'workspace'): Promise<boolean> {
  const { rows } = await (pg as Pool).query<{ key: string }>(
    `SELECT key FROM roles WHERE key = $1 ${scope ? 'AND scope = $2' : ''} LIMIT 1`,
    scope ? [roleKey, scope] : [roleKey],
  );
  return rows.length > 0;
}

function slugKey(name: string): string {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 32) || 'role';
  return `custom_${base}_${Math.random().toString(36).slice(2, 7)}`;
}

export interface CustomRoleInput {
  name: string;
  description?: string | null;
  permissions?: string[];
  baseRole?: string;
}

/** Create a custom workspace role with selected permissions (defaults copy a base role). */
export async function createCustomRole(pg: Pool, input: CustomRoleInput): Promise<RoleSummary> {
  const key = slugKey(input.name);
  const allPerms = await pg.query<{ key: string }>('SELECT key FROM permissions');
  const allKeys = allPerms.rows.map((r) => r.key);
  let enabledKeys: string[];
  if (Array.isArray(input.permissions)) {
    enabledKeys = input.permissions.filter((k) => allKeys.includes(k));
  } else {
    const base = input.baseRole && (await roleExists(pg, input.baseRole, 'workspace')) ? input.baseRole : 'agent';
    const basePerms = await pg.query<{ permission_key: string }>(
      'SELECT permission_key FROM role_permissions WHERE role_key = $1 AND enabled = TRUE',
      [base],
    );
    enabledKeys = basePerms.rows.map((r) => r.permission_key);
  }
  // Custom workspace roles never get platform-level impersonation/permission.
  enabledKeys = enabledKeys.filter((k) => k !== 'impersonate' && k !== 'platform.manage');
  await pg.query(
    `INSERT INTO roles (key, name, description, scope, is_system)
     VALUES ($1, $2, $3, 'workspace', FALSE)`,
    [key, input.name.trim().slice(0, 100), (input.description ?? '').trim().slice(0, 500) || null],
  );
  for (const permKey of allKeys) {
    await pg.query(
      `INSERT INTO role_permissions (role_key, permission_key, enabled)
       VALUES ($1, $2, $3) ON CONFLICT (role_key, permission_key) DO UPDATE SET enabled = EXCLUDED.enabled, updated_at = NOW()`,
      [key, permKey, enabledKeys.includes(permKey)],
    );
  }
  const roles = await listRolesWithPermissions(pg);
  return roles.find((r) => r.key === key)!;
}

/** Update a custom role (name/description/permissions or base-copy). */
export async function updateCustomRole(pg: Pool, key: string, input: Partial<CustomRoleInput>): Promise<RoleSummary | null> {
  const existing = await pg.query<{ is_system: boolean; scope: string }>('SELECT is_system, scope FROM roles WHERE key = $1', [key]);
  const row = existing.rows[0];
  if (!row || row.is_system || row.scope !== 'workspace') return null;
  const sets: string[] = [];
  const values: unknown[] = [];
  let i = 1;
  if (input.name !== undefined) { sets.push(`name = $${i++}`); values.push(input.name.trim().slice(0, 100)); }
  if (input.description !== undefined) { sets.push(`description = $${i++}`); values.push((input.description ?? '').trim().slice(0, 500) || null); }
  if (sets.length > 0) {
    values.push(key);
    await pg.query(`UPDATE roles SET ${sets.join(', ')} WHERE key = $${i}`, values);
  }
  if (Array.isArray(input.permissions)) {
    const allPerms = await pg.query<{ key: string }>('SELECT key FROM permissions');
    const allKeys = allPerms.rows.map((r) => r.key);
    const enabledKeys = input.permissions.filter((k) => allKeys.includes(k) && k !== 'impersonate' && k !== 'platform.manage');
    for (const permKey of allKeys) {
      await pg.query(
        `INSERT INTO role_permissions (role_key, permission_key, enabled)
         VALUES ($1, $2, $3) ON CONFLICT (role_key, permission_key) DO UPDATE SET enabled = EXCLUDED.enabled, updated_at = NOW()`,
        [key, permKey, enabledKeys.includes(permKey)],
      );
    }
  }
  const roles = await listRolesWithPermissions(pg);
  return roles.find((r) => r.key === key) ?? null;
}

/** Delete a custom workspace role; members fall back to 'agent'. */
export async function deleteCustomRole(pg: Pool, key: string): Promise<'deleted' | 'not_found' | 'system'> {
  const existing = await pg.query<{ is_system: boolean }>('SELECT is_system FROM roles WHERE key = $1', [key]);
  const row = existing.rows[0];
  if (!row) return 'not_found';
  if (row.is_system) return 'system';
  await pg.query("UPDATE workspace_members SET role_key = 'agent', updated_at = NOW() WHERE role_key = $1", [key]);
  await pg.query("UPDATE users SET role = 'agent' WHERE role = $1", [key]);
  await pg.query('DELETE FROM roles WHERE key = $1', [key]);
  return 'deleted';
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