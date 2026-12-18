import { describe, it, expect, vi } from 'vitest';
import type { Pool } from 'pg';
import {
  getUserRbac,
  hasAnyPermission,
  hasAllPermissions,
  setRolePermission,
  setSuperAdminStage,
  SSO_PROVIDERS,
  WORKSPACE_ROLES,
  SUPER_ADMIN_ROLES,
  canReviewQa,
  canManagePhone,
  canManageGrowth,
  canReassignGrowth,
} from './rbac';

type MockQuery = ReturnType<typeof vi.fn>;

function createPool(queryFn: MockQuery): Pool {
  return { query: queryFn } as unknown as Pool;
}

describe('rbac service', () => {
  describe('getUserRbac', () => {
    it('resolves workspace role + permissions for a plain agent', async () => {
      const query = vi
        .fn()
        .mockResolvedValueOnce({ rows: [{ role: 'agent' }] }) // users.role
        .mockResolvedValueOnce({ rows: [] }) // super_admins
        .mockResolvedValueOnce({ rows: [{ permission_key: 'inbox.view' }, { permission_key: 'inbox.respond' }] });

      const rbac = await getUserRbac(createPool(query), 'user-1');

      expect(rbac.role).toBe('agent');
      expect(rbac.roleLabel).toBe('Agent');
      expect(rbac.isSuperAdmin).toBe(false);
      expect(rbac.superAdminStage).toBeNull();
      expect(rbac.canImpersonate).toBe(false);
      expect(rbac.permissions).toEqual(['inbox.view', 'inbox.respond']);
    });

    it('resolves workspace_admin role + permissions', async () => {
      const query = vi
        .fn()
        .mockResolvedValueOnce({ rows: [{ role: 'workspace_admin' }] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [{ permission_key: 'team.manage' }, { permission_key: 'billing.manage' }] });

      const rbac = await getUserRbac(createPool(query), 'user-1');
      expect(rbac.role).toBe('workspace_admin');
      expect(rbac.roleLabel).toBe('Workspace Admin');
    });

    it('maps super admin stage 1 to impersonation-capable platform role', async () => {
      const query = vi
        .fn()
        .mockResolvedValueOnce({ rows: [{ role: 'agent' }] })
        .mockResolvedValueOnce({ rows: [{ stage: 1 }] })
        .mockResolvedValueOnce({ rows: [{ permission_key: 'platform.manage' }, { permission_key: 'impersonate' }] });

      const rbac = await getUserRbac(createPool(query), 'user-1');
      expect(rbac.role).toBe('super_admin_s1');
      expect(rbac.roleLabel).toBe('Super Admin (Stage 1)');
      expect(rbac.isSuperAdmin).toBe(true);
      expect(rbac.superAdminStage).toBe(1);
      expect(rbac.canImpersonate).toBe(true);
    });

    it('maps super admin stage 2 to non-impersonating platform role', async () => {
      const query = vi
        .fn()
        .mockResolvedValueOnce({ rows: [{ role: 'workspace_admin' }] })
        .mockResolvedValueOnce({ rows: [{ stage: 2 }] })
        .mockResolvedValueOnce({ rows: [{ permission_key: 'platform.manage' }] });

      const rbac = await getUserRbac(createPool(query), 'user-1');
      expect(rbac.role).toBe('super_admin_s2');
      expect(rbac.isSuperAdmin).toBe(true);
      expect(rbac.superAdminStage).toBe(2);
      expect(rbac.canImpersonate).toBe(false);
    });
  });

  describe('hasAnyPermission / hasAllPermissions', () => {
    const perms = ['inbox.view', 'team.manage'];

    it('hasAnyPermission returns true when any match', () => {
      expect(hasAnyPermission(perms, ['inbox.view'])).toBe(true);
      expect(hasAnyPermission(perms, ['none', 'team.manage'])).toBe(true);
      expect(hasAnyPermission(perms, ['none', 'also-none'])).toBe(false);
    });

    it('hasAllPermissions returns true only when all match', () => {
      expect(hasAllPermissions(perms, ['inbox.view', 'team.manage'])).toBe(true);
      expect(hasAllPermissions(perms, ['inbox.view', 'missing'])).toBe(false);
    });
  });

  describe('setRolePermission', () => {
    it('inserts when no toggle exists', async () => {
      const query = vi
        .fn()
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [] });

      await setRolePermission(createPool(query), 'agent', 'billing.manage', true);
      expect(query).toHaveBeenCalledTimes(2);
      expect(query.mock.calls[1][0]).toContain('INSERT INTO role_permissions');
    });

    it('updates when toggle exists', async () => {
      const query = vi
        .fn()
        .mockResolvedValueOnce({ rows: [{ role_key: 'agent', permission_key: 'inbox.view', enabled: true }] })
        .mockResolvedValueOnce({ rows: [] });

      await setRolePermission(createPool(query), 'agent', 'inbox.view', false);
      expect(query.mock.calls[1][0]).toContain('UPDATE role_permissions');
    });
  });

  describe('setSuperAdminStage', () => {
    it('deletes membership when stage is null', async () => {
      const query = vi.fn().mockResolvedValue({ rows: [] });
      await setSuperAdminStage(createPool(query), 'user-1', null);
      expect(query.mock.calls[0][0]).toContain('DELETE FROM super_admins');
    });

    it('upserts stage when provided', async () => {
      const query = vi.fn().mockResolvedValue({ rows: [] });
      await setSuperAdminStage(createPool(query), 'user-1', 2);
      expect(query.mock.calls[0][0]).toContain('ON CONFLICT');
    });
  });

  it('exports the expected role and provider sets', () => {
    expect(WORKSPACE_ROLES).toEqual(['agent', 'qa_reviewer', 'workspace_admin']);
    expect(SUPER_ADMIN_ROLES).toEqual(['super_admin_s1', 'super_admin_s2']);
    expect(SSO_PROVIDERS).toEqual(['google', 'microsoft', 'oidc', 'allpost']);
  });

  it('derives QA and phone management capabilities from role + permissions', () => {
    // QA Reviewers can review QA but cannot manage numbers/outbound.
    expect(canReviewQa({ role: 'qa_reviewer', permissions: ['phone.view', 'qa.review'] })).toBe(true);
    expect(canManagePhone({ role: 'qa_reviewer', permissions: ['phone.view', 'qa.review'] })).toBe(false);
    // Agents only view their phone scope.
    expect(canReviewQa({ role: 'agent', permissions: ['phone.view'] })).toBe(false);
    expect(canManagePhone({ role: 'agent', permissions: ['phone.view'] })).toBe(false);
    // Admins and custom permission grants.
    expect(canReviewQa({ role: 'workspace_admin' })).toBe(true);
    expect(canManagePhone({ role: 'workspace_admin' })).toBe(true);
    expect(canReviewQa({ role: 'custom_qa', permissions: ['qa.review'] })).toBe(true);
    expect(canManagePhone({ role: 'custom_phone', permissions: ['phone.manage'] })).toBe(true);
    expect(canReviewQa(null)).toBe(false);
    // Growth: admins + explicit growth.manage grants only; plain agents stay read-only.
    expect(canManageGrowth({ role: 'workspace_admin' })).toBe(true);
    expect(canManageGrowth({ role: 'super_admin_s1' })).toBe(true);
    expect(canManageGrowth({ role: 'agent', permissions: ['growth.manage'] })).toBe(true);
    expect(canManageGrowth({ role: 'agent', permissions: [] })).toBe(false);
    expect(canManageGrowth({ role: 'qa_reviewer' })).toBe(false);
    expect(canManageGrowth(null)).toBe(false);
    // Reassignment is supervisor-only: admin or explicit growth.reassign — growth.manage alone is not enough.
    expect(canReassignGrowth({ role: 'workspace_admin' })).toBe(true);
    expect(canReassignGrowth({ role: 'super_admin_s1' })).toBe(true);
    expect(canReassignGrowth({ role: 'agent', permissions: ['growth.manage'] })).toBe(false);
    expect(canReassignGrowth({ role: 'agent', permissions: ['growth.manage', 'growth.reassign'] })).toBe(true);
    expect(canReassignGrowth({ role: 'agent', permissions: [] })).toBe(false);
    expect(canReassignGrowth(null)).toBe(false);
  });
});