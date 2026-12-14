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
