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
  departments: number;
  templates: number;
  aiCredits: number;
  storageMb: number;
  csvImportRows: number;
  features: string[];
}> = {
  starter: {
    level: 0,
    channels: 1,
    conversationsPerDay: 50,
    users: 1,
    departments: 1,
    templates: 10,
    aiCredits: 0,
    storageMb: 500,
    csvImportRows: 0,
    features: ['unified_inbox'],
  },
  growth: {
    level: 1,
    channels: 5,
    conversationsPerDay: 500,
    users: 5,
    departments: 10,
    templates: 100,
    aiCredits: 300,
    storageMb: 2048,
    csvImportRows: 1000,
    features: ['unified_inbox', 'analytics', 'canned_responses', 'webhooks', 'csat', 'campaigns', 'ai_assist', 'integrations', 'csv_import', 'voice_calls', 'managed_discovery'],
  },
  business: {
    level: 2,
    channels: Infinity,
    conversationsPerDay: Infinity,
    users: Infinity,
    departments: Infinity,
    templates: Infinity,
    aiCredits: Infinity,
    storageMb: Infinity,
    csvImportRows: 5000,
    features: ['unified_inbox', 'analytics', 'canned_responses', 'custom_branding', 'priority_support', 'api_access', 'webhooks', 'csat', 'campaigns', 'ai_assist', 'integrations', 'csv_import', 'voice_calls', 'managed_discovery'],
  },
  unlimited: {
    level: 3,
    channels: Infinity,
    conversationsPerDay: Infinity,
    users: Infinity,
    departments: Infinity,
    templates: Infinity,
    aiCredits: Infinity,
    storageMb: Infinity,
    csvImportRows: Infinity,
    features: ['unified_inbox', 'analytics', 'canned_responses', 'custom_branding', 'priority_support', 'api_access', 'webhooks', 'csat', 'campaigns', 'ai_assist', 'integrations', 'csv_import', 'voice_calls', 'managed_discovery'],
  },
};

export interface AuthenticatedRequest extends Request {
  auth?: AuthInfo;
  db?: PoolClient;
}
