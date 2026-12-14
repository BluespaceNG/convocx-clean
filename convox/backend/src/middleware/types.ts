import { type Request } from 'express';
import { type PoolClient } from 'pg';
import { type PlanTier, type PlanStatus } from '../services/paystack';

export interface PlanInfo {
  tier: PlanTier;
  status: PlanStatus;
  level: number;
}

export interface AuthInfo {
  userId: string;
  userEmail: string;
  accountId: string;
  accountName: string;
  workspaceId: string | null;
  plan: PlanInfo;
  createdAt: string;
  nextPaymentDate: string | null;
  subscriptionCode: string | null;
  role: string;
  roleLabel: string;
  permissions: string[];
  superAdminStage: number | null;
  isSuperAdmin: boolean;
  canImpersonate: boolean;
  impersonatedBy: string | null;
  impersonatedAt: string | null;
}

export const PLAN_LEVEL: Record<PlanTier, number> = {
  starter: 0,
  growth: 1,
  business: 2,
  unlimited: 3,
};

export const PLAN_LIMITS: Record<PlanTier, {
  level: number;
  channels: number;
  conversationsPerDay: number;
  users: number;
  features: string[];
}> = {
  starter: {
    level: 0,
    channels: 1,
    conversationsPerDay: 50,
    users: 1,
    features: ['unified_inbox'],
  },
  growth: {
    level: 1,
    channels: 5,
    conversationsPerDay: 500,
    users: 5,
    features: ['unified_inbox', 'analytics', 'canned_responses'],
  },
  business: {
    level: 2,
    channels: Infinity,
    conversationsPerDay: Infinity,
    users: Infinity,
    features: ['unified_inbox', 'analytics', 'canned_responses', 'custom_branding', 'priority_support', 'api_access'],
  },
  unlimited: {
    level: 3,
    channels: Infinity,
    conversationsPerDay: Infinity,
    users: Infinity,
    features: ['unified_inbox', 'analytics', 'canned_responses', 'custom_branding', 'priority_support', 'api_access'],
  },
};

export interface AuthenticatedRequest extends Request {
  auth?: AuthInfo;
  db?: PoolClient;
}
