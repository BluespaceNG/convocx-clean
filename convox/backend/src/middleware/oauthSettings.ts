/**
 * OAuth settings middleware — hydrates admin-managed OAuth credentials from
 * platform_settings onto the config singleton before request handling
 * (Mixpost parity: ServiceManager consults DB-stored service config at
 * connect time; env vars are only the bootstrap fallback).
 *
 * Mounted once, before the OAuth/webhook routers. Errors are swallowed:
 * a settings-store problem must degrade to env credentials, never 500 the
 * OAuth surface.
 */
import type { RequestHandler } from 'express';
import type { Pool } from 'pg';
import { hydrateOAuthConfig } from '../services/oauthSettings';

export const oauthSettingsMiddleware: RequestHandler = async (req, _res, next) => {
  // Request augmentation (req.db) lives in middleware/types; cast instead of
  // importing the augmented interface into a bare middleware module.
  const pg = ((req as unknown as { db?: Pool }).db ?? req.app?.locals?.pg) as Pool | undefined;
  if (pg) {
    try {
      await hydrateOAuthConfig(pg);
    } catch {
      // Degrade to env credentials; hydration must never 500 the OAuth surface.
    }
  }
  next();
};
