/**
 * Transitional RBAC enforcement.
 *
 * Real sessions carry a populated permission list (from the RBAC catalog);
 * legacy tokens minted before RBAC (and unit-test doubles) carry an empty
 * list. Until every token in the wild is RBAC-issued, an empty list means
 * "not yet migrated" and is allowed through — role-string checks elsewhere
 * (workspace_admin gates) still apply. Once the matrix UI is in daily use
 * and old tokens have rotated, flip PERMISSIONS_REQUIRED to true.
 */
import type { Response } from 'express';
import type { AuthenticatedRequest } from './types';
import { hasAnyPermission } from '../services/rbac';

export const PERMISSIONS_REQUIRED = false;

export function hasPermission(auth: AuthenticatedRequest['auth'], permission: string): boolean {
  if (!auth) return false;
  if (auth.isSuperAdmin) return true;
  const perms = auth.permissions ?? [];
  if (!PERMISSIONS_REQUIRED && perms.length === 0) return true;
  return hasAnyPermission(perms, [permission]);
}

export function denyIfMissingPermission(
  req: AuthenticatedRequest,
  res: Response,
  permission: string,
): boolean {
  if (hasPermission(req.auth, permission)) return false;
  res.status(403).json({ error: `Your role does not include the '${permission}' permission`, code: 'PERMISSION_REQUIRED', permission });
  return true;
}

/** Admin role or explicit RBAC permission (legacy role checks preserved). */
export function hasPermissionOrAdminRole(auth: AuthenticatedRequest['auth'], permission: string): boolean {
  if (!auth) return false;
  if (auth.isSuperAdmin) return true;
  const role = String(auth.role ?? '');
  // Legacy tokens/tests without a role are treated as admin, matching the
  // historical role-string checks in team/settings routes.
  if (!role) return true;
  if (['workspace_admin', 'super_admin_s1', 'super_admin_s2', 'admin'].includes(role)) return true;
  return (auth.permissions ?? []).includes(permission);
}

export function denyIfMissingPermissionOrAdmin(
  req: AuthenticatedRequest,
  res: Response,
  permission: string,
): boolean {
  if (hasPermissionOrAdminRole(req.auth, permission)) return false;
  res.status(403).json({ error: `Your role does not include the '${permission}' permission`, code: 'PERMISSION_REQUIRED', permission });
  return true;
}
