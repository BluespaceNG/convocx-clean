import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { Pool } from 'pg';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { v4 as uuidv4 } from 'uuid';
import { config } from '../config';
import { logger } from '../config/logger';
import { authMiddleware } from '../middleware/auth';
import { ensureDefaultWorkspace } from '../services/workspaceProvision';
import { getPlanLimits } from '../services/planLimits';
import { recordTrialUsage } from '../services/trialUsage';
import { authLoginLimiter, authRegisterLimiter } from '../middleware/rateLimit';
import { AuthenticatedRequest, PLAN_LIMITS } from '../middleware/types';
import { getUserRbac, SSO_PROVIDERS, type SsoProvider, type UserRbac } from '../services/rbac';
import {
  allpostEnabled,
  buildAllpostAuthorizeUrl,
  createMixpostQueryFn,
  createPkcePair,
  exchangeAllpostCode,
  fetchAllpostIdentity,
  linkOrCreateConvoxUser,
  resolveAllpostRedirectUri,
  signAllpostState,
  verifyAllpostAccessToken,
  verifyAllpostState,
} from '../services/allpost';
import { isAllPostBundleHostname } from '../services/deploymentMode';
import { getEffectiveDisabledModules } from '../services/workspaceModules';
import { validate } from '../validation';
import { registerSchema, loginSchema, createWorkspaceSchema, forgotPasswordSchema, resetPasswordSchema } from '../validation/auth';
import nodemailer from 'nodemailer';
import { createHash } from 'crypto';

export const authRouter: Router = Router();

function generateToken(userId: string, email: string, accountId: string, workspaceId?: string): string {
  return jwt.sign(
    { userId, email, accountId, ...(workspaceId ? { workspaceId } : {}) },
    config.jwt.secret,
    { expiresIn: config.jwt.expiresIn } as jwt.SignOptions,
  );
}

function roleResponse(rbac: UserRbac) {
  return {
    role: rbac.role,
    roleLabel: rbac.roleLabel,
    permissions: rbac.permissions,
    superAdminStage: rbac.superAdminStage,
    isSuperAdmin: rbac.isSuperAdmin,
    canImpersonate: rbac.canImpersonate,
  };
}

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
authRouter.post('/register', authRegisterLimiter, validate(registerSchema), async (req: Request, res: Response): Promise<void> => {
  const { accountName, email, password, displayName } = req.body;

  const pg: Pool = req.app.locals.pg;

  try {
    const client = await pg.connect();

    try {
      await client.query('BEGIN');

    const existing = await client.query<{ id: string }>(
      'SELECT id FROM users WHERE email = $1',
      [email.toLowerCase().trim()],
    );

    if (existing.rows.length > 0) {
      await client.query('ROLLBACK');
      res.status(409).json({ error: 'An account with this email already exists' });
      return;
    }

    const passwordHash = await bcrypt.hash(password, 12);
    const verificationToken = uuidv4();

    const accountResult = await client.query<{
      id: string;
      name: string;
      plan: string;
      plan_status: string;
      created_at: string;
    }>(
      `INSERT INTO accounts (name, plan, plan_status)
       VALUES ($1, 'starter', 'active')
       RETURNING id, name, plan, plan_status, created_at`,
      [accountName],
    );

    const account = accountResult.rows[0];

    // Provision the default workspace row immediately — without it every
    // workspace-scoped insert (labels, contacts…) gets a NULL workspace.
    const workspaceId = await ensureDefaultWorkspace(client, account.id, account.name);

    const userResult = await client.query<{
      id: string;
      email: string;
      display_name: string;
      role: string;
    }>(
      `INSERT INTO users (email, password_hash, display_name, role, account_id, workspace_id, verification_token)
       VALUES ($1, $2, $3, 'workspace_admin', $4, $6, $5)
       RETURNING id, email, display_name, role`,
      [email.toLowerCase().trim(), passwordHash, displayName || accountName, account.id, verificationToken, workspaceId],
    );

    // One free trial per owner: registration burns the owner's trial, so
    // the same person can't farm trials via fresh enterprise workspaces.
    await recordTrialUsage(client, userResult.rows[0].id, account.id);

    await client.query('COMMIT');

    const user = userResult.rows[0];
    const token = generateToken(user.id, user.email, account.id);

    const rbac = await getUserRbac(client as unknown as Pool, user.id);
    const limits = PLAN_LIMITS.starter;

    res.status(201).json({
      token,
      user: {
        id: user.id,
        email: user.email,
        displayName: user.display_name,
        ...roleResponse(rbac),
      },
      account: {
        id: account.id,
        name: account.name,
        plan: account.plan,
        planStatus: account.plan_status,
        limits: {
          channels: limits.channels,
          conversationsPerDay: limits.conversationsPerDay,
          users: limits.users,
          departments: limits.departments,
          templates: limits.templates,
          aiCredits: limits.aiCredits,
          storageMb: limits.storageMb,
          csvImportRows: limits.csvImportRows,
          features: limits.features,
        },
      },
    });
    } catch (err: unknown) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  } catch (err: unknown) {
    logger.error({ err }, 'Registration failed');
    res.status(500).json({ error: 'Registration failed' });
  }
});

// POST /forgot-password — anti-enumeration: always 200 generic. When the
// account exists we mint a hashed, expiring token and email the reset link
// (SMTP env); without SMTP the link is logged server-side for ops.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
authRouter.post('/forgot-password', authLoginLimiter, validate(forgotPasswordSchema), async (req: Request, res: Response): Promise<void> => {
  const { email } = req.body as { email: string };
  const pg: Pool = req.app.locals.pg as Pool;
  try {
    const found = await pg.query<{ id: string }>(
      'SELECT id FROM users WHERE email = $1 LIMIT 1',
      [email.toLowerCase().trim()],
    );
    const user = found.rows[0];
    if (user) {
      const token = uuidv4();
      const tokenHash = createHash('sha256').update(token).digest('hex');
      await pg.query(
        `UPDATE password_reset_tokens SET used_at = NOW() WHERE user_id = $1 AND used_at IS NULL`,
        [user.id],
      );
      await pg.query(
        `INSERT INTO password_reset_tokens (user_id, token_hash, expires_at)
         VALUES ($1, $2, NOW() + INTERVAL '1 hour')`,
        [user.id, tokenHash],
      );
      const link = `${config.frontendUrl}/#/reset-password?token=${token}`;
      if (process.env.SMTP_HOST) {
        try {
          const port = Number(process.env.SMTP_PORT ?? 587);
          const transporter = nodemailer.createTransport({
            host: process.env.SMTP_HOST,
            port,
            secure: port === 465,
            requireTLS: port !== 465,
            auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD ?? '' } : undefined,
            connectionTimeout: 10_000,
          });
          await transporter.sendMail({
            from: process.env.MAIL_FROM || 'ConvoCX <no-reply@convocx.com>',
            to: email,
            subject: 'Reset your ConvoCX password',
            text: `We received a request to reset your password.\n\n${link}\n\nThis link expires in 1 hour. If you did not request this, ignore this email.`,
          });
        } catch (err) {
          logger.warn({ err }, 'Password reset email failed (link logged)');
          logger.info({ email, resetLink: link }, 'Password reset link (SMTP unavailable)');
        }
      } else {
        logger.info({ email, resetLink: link }, 'Password reset link (SMTP not configured)');
      }
    }
  } catch (err) {
    logger.error({ err }, 'Forgot-password failed');
  }
  res.json({ ok: true, message: 'If an account exists for that email, a reset link is on its way.' });
});

// POST /reset-password — consume a reset token and set a new password.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
authRouter.post('/reset-password', authLoginLimiter, validate(resetPasswordSchema), async (req: Request, res: Response): Promise<void> => {
  const { token, password } = req.body as { token: string; password: string };
  const pg: Pool = req.app.locals.pg as Pool;
  const tokenHash = createHash('sha256').update(token).digest('hex');
  try {
    const found = await pg.query<{ id: string; user_id: string; expires_at: string }>(
      `SELECT id, user_id, expires_at FROM password_reset_tokens
       WHERE token_hash = $1 AND used_at IS NULL LIMIT 1`,
      [tokenHash],
    );
    const row = found.rows[0];
    if (!row || new Date(row.expires_at).getTime() < Date.now()) {
      res.status(400).json({ error: 'This password reset link is invalid or has expired.' });
      return;
    }
    const passwordHash = await bcrypt.hash(password, 12);
    await pg.query('UPDATE users SET password_hash = $1, verified = true, updated_at = NOW() WHERE id = $2', [passwordHash, row.user_id]);
    await pg.query('UPDATE password_reset_tokens SET used_at = NOW() WHERE id = $1', [row.id]);
    res.json({ ok: true });
  } catch (err) {
    logger.error({ err }, 'Reset-password failed');
    res.status(500).json({ error: 'Failed to reset password' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
authRouter.post('/login', authLoginLimiter, validate(loginSchema), async (req: Request, res: Response): Promise<void> => {
  try {
    const { email, password } = req.body;

    const pg: Pool = req.app.locals.pg;

    const result = await pg.query<{
      id: string;
      email: string;
      password_hash: string;
      display_name: string;
      role: string;
      account_id: string;
      account_name: string;
      plan: string;
      plan_status: string;
      created_at: string;
      next_payment_date: string | null;
      subscription_code: string | null;
    }>(
      `SELECT u.id, u.email, u.password_hash, u.display_name, u.role,
              a.id AS account_id, a.name AS account_name, a.plan, a.plan_status,
              a.created_at, a.next_payment_date, a.subscription_code
       FROM users u
       JOIN accounts a ON a.id = u.account_id
       WHERE u.email = $1`,
      [email.toLowerCase().trim()],
    );

    if (result.rows.length === 0) {
      res.status(401).json({ error: 'Invalid email or password' });
      return;
    }

    const user = result.rows[0];
    const valid = await bcrypt.compare(password, user.password_hash);

    if (!valid) {
      res.status(401).json({ error: 'Invalid email or password' });
      return;
    }

    const token = generateToken(user.id, user.email, user.account_id);

    const rbac = await getUserRbac(pg, user.id);
    const limits = await getPlanLimits(pg, user.plan, user.account_id);

    res.json({
      token,
      user: {
        id: user.id,
        email: user.email,
        displayName: user.display_name,
        ...roleResponse(rbac),
      },
      account: {
        id: user.account_id,
        name: user.account_name,
        plan: user.plan,
        planStatus: user.plan_status,
        limits: {
          channels: limits.channels,
          conversationsPerDay: limits.conversationsPerDay,
          users: limits.users,
          departments: limits.departments,
          templates: limits.templates,
          aiCredits: limits.aiCredits,
          storageMb: limits.storageMb,
          csvImportRows: limits.csvImportRows,
          features: limits.features,
        },
      },
    });
  } catch (err: unknown) {
    logger.error({ err }, 'Login failed');
    res.status(500).json({ error: 'Login failed' });
  }
});


// @ts-expect-error TS2769 — Express v5 router overload incompatibility
authRouter.get('/verify', async (req: Request, res: Response): Promise<void> => {
  const { token } = req.query;

  if (!token || typeof token !== 'string') {
    res.status(400).json({ error: 'Verification token is required' });
    return;
  }

  const pg: Pool = req.app.locals.pg;

  try {
    const result = await pg.query<{ id: string; email: string }>(
      `UPDATE users
       SET verified = TRUE, verification_token = NULL
       WHERE verification_token = $1 AND verified = FALSE
       RETURNING id, email`,
      [token],
    );

    if (result.rows.length === 0) {
      res.status(404).json({ error: 'Invalid or expired verification token' });
      return;
    }

    const user = result.rows[0];
    res.json({ message: 'Email verified successfully', email: user.email });
  } catch (err: unknown) {
    logger.error({ err }, 'Email verification failed');
    res.status(500).json({ error: 'Verification failed' });
  }
});

// PATCH /api/auth/me — user settings (display name; avatar optional data URL).
// GET/PUT /api/auth/me/notification-prefs — server-persisted per-user
// notification preferences (replaces browser-localStorage-only prefs).
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
authRouter.get('/me/notification-prefs', authMiddleware(true), async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const pg: Pool = req.app.locals.pg;
  try {
    const { rows } = await pg.query<{ prefs: Record<string, unknown> }>(
      'SELECT prefs FROM user_prefs WHERE user_id = $1',
      [req.auth!.userId],
    );
    res.json({ prefs: rows[0]?.prefs ?? {} });
  } catch (err: unknown) {
    logger.error({ err }, 'Failed to load notification prefs');
    res.status(500).json({ error: 'Failed to load notification preferences' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
authRouter.put('/me/notification-prefs', authMiddleware(true), async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const pg: Pool = req.app.locals.pg;
  const prefs = (req.body as { prefs?: Record<string, unknown> }).prefs;
  if (!prefs || typeof prefs !== 'object' || Array.isArray(prefs)) {
    res.status(422).json({ error: 'prefs object is required' });
    return;
  }
  try {
    await pg.query(
      `INSERT INTO user_prefs (user_id, prefs) VALUES ($1, $2::jsonb)
       ON CONFLICT (user_id) DO UPDATE SET prefs = $2::jsonb, updated_at = NOW()`,
      [req.auth!.userId, JSON.stringify(prefs)],
    );
    res.json({ prefs });
  } catch (err: unknown) {
    logger.error({ err }, 'Failed to save notification prefs');
    res.status(500).json({ error: 'Failed to save notification preferences' });
  }
});

authRouter.patch(
  '/me',
  // @ts-expect-error TS2769 — Express v5 router overload incompatibility
  authMiddleware(true),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const pg: Pool = req.app.locals.pg;
    const { displayName, avatar } = req.body as { displayName?: string; avatar?: string | null };
    try {
      const sets: string[] = ['updated_at = NOW()'];
      const values: unknown[] = [];
      let i = 1;
      if (displayName !== undefined) {
        const trimmed = String(displayName).trim();
        if (!trimmed || trimmed.length > 120) {
          res.status(422).json({ error: 'Display name is required (max 120 chars)' });
          return;
        }
        sets.push(`display_name = $${i++}`);
        values.push(trimmed);
      }
      if (avatar !== undefined) {
        if (avatar === null || avatar === '') {
          sets.push(`avatar_url = NULL`);
        } else if (typeof avatar === 'string' && avatar.startsWith('data:image/') && avatar.length <= 1_500_000) {
          sets.push(`avatar_url = $${i++}`);
          values.push(avatar);
        } else {
          res.status(422).json({ error: 'Avatar must be an image data URL up to ~1.5MB' });
          return;
        }
      }
      values.push(req.auth!.userId);
      const { rows } = await pg.query<{ id: string; email: string; display_name: string; avatar_url: string | null }>(
        `UPDATE users SET ${sets.join(', ')} WHERE id = $${i++} RETURNING id, email, display_name, avatar_url`,
        values,
      );
      if (rows.length === 0) {
        res.status(404).json({ error: 'User not found' });
        return;
      }
      res.json({ user: rows[0] });
    } catch (err: unknown) {
      logger.error({ err }, 'Failed to update user settings');
      res.status(500).json({ error: 'Failed to update profile' });
    }
  },
);

// POST /api/auth/change-password — user settings (requires the current one).
authRouter.post(
  '/change-password',
  // @ts-expect-error TS2769 — Express v5 router overload incompatibility
  authMiddleware(true),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const pg: Pool = req.app.locals.pg;
    const { currentPassword, newPassword } = req.body as { currentPassword?: string; newPassword?: string };
    if (!newPassword || String(newPassword).length < 8) {
      res.status(422).json({ error: 'New password must be at least 8 characters' });
      return;
    }
    try {
      const row = await pg.query<{ password_hash: string }>(
        'SELECT password_hash FROM users WHERE id = $1',
        [req.auth!.userId],
      );
      const valid = row.rows[0] ? await bcrypt.compare(String(currentPassword ?? ''), row.rows[0].password_hash) : false;
      if (!valid) {
        res.status(401).json({ error: 'Current password is incorrect' });
        return;
      }
      const hash = await bcrypt.hash(String(newPassword), 12);
      await pg.query('UPDATE users SET password_hash = $2, updated_at = NOW() WHERE id = $1', [req.auth!.userId, hash]);
      logger.info({ userId: req.auth!.userId }, 'Password changed');
      res.json({ changed: true });
    } catch (err: unknown) {
      logger.error({ err }, 'Failed to change password');
      res.status(500).json({ error: 'Failed to change password' });
    }
  },
);

authRouter.get(
  '/me',
  // @ts-expect-error TS2769 — Express v5 router overload incompatibility
  authMiddleware(true),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const auth = req.auth!;
    const pg: Pool = req.app.locals.pg;

    try {
      const result = await pg.query<{
        id: string;
        email: string;
        display_name: string;
        role: string;
        avatar_url: string | null;
        created_at: string;
      }>(
        'SELECT id, email, display_name, role, avatar_url, created_at FROM users WHERE id = $1',
        [auth.userId],
      );

      if (result.rows.length === 0) {
        res.status(404).json({ error: 'User not found' });
        return;
      }

      const user = result.rows[0];
      const limits = await getPlanLimits(pg, auth.plan.tier, auth.accountId);
      const disabledModules = await getEffectiveDisabledModules(pg, auth.workspaceId ?? null, req.hostname || req.headers?.host);
      let csatVisibleToAgents = false;
      try {
        if (auth.workspaceId) {
          const csatRow = await pg.query<{ value: unknown }>(
            "SELECT value FROM workspace_settings WHERE workspace_id = $1 AND key = 'csat' LIMIT 1",
            [auth.workspaceId],
          );
          const raw = csatRow?.rows?.[0]?.value;
          const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
          csatVisibleToAgents = Boolean(parsed && typeof parsed === 'object' && (parsed as { visibleToAgents?: unknown }).visibleToAgents === true);
        }
      } catch {
        /* workspace CSAT visibility defaults off */
      }

      res.json({
        disabledModules,
        csatVisibleToAgents,
        user: {
          id: user.id,
          email: user.email,
          displayName: user.display_name,
          // Effective role (super_admin_s1/s2 from the stage row), NOT the
          // raw users.role column — returning the raw column made the FE
          // hide Admin/Enterprise consoles on every reload ("disappear
          // after some time") while login (roleResponse) showed them.
          role: auth.role,
          roleLabel: auth.roleLabel,
          permissions: auth.permissions,
          superAdminStage: auth.superAdminStage,
          isSuperAdmin: auth.isSuperAdmin,
          canImpersonate: auth.canImpersonate,
          avatarUrl: user.avatar_url,
          createdAt: user.created_at,
        },
        account: {
          id: auth.accountId,
          name: auth.accountName,
          plan: auth.plan.tier,
          planStatus: auth.plan.status,
          limits: {
            channels: limits.channels,
            conversationsPerDay: limits.conversationsPerDay,
            users: limits.users,
            features: limits.features,
          },
        },
      });
    } catch (err) {
      logger.error({ err }, 'Failed to fetch current user');
      res.status(500).json({ error: 'Failed to fetch user info' });
    }
  },
);

// ── Workspace creation (FR-1.3) ──────────────────────────────────
// A signed-in user may create an additional workspace. The creator is made the
// workspace admin of the new workspace. A workspace maps to an account record.
authRouter.post(
  '/workspaces',
  // @ts-expect-error TS2769 — Express v5 router overload incompatibility
  authMiddleware(true),
  validate(createWorkspaceSchema),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const auth = req.auth!;
    const pg: Pool = req.app.locals.pg;
    const { name } = req.body;

    try {
      const client = await pg.connect();
      try {
        await client.query('BEGIN');
        const accountResult = await client.query<{ id: string; name: string }>(
          `INSERT INTO accounts (name, plan, plan_status)
           VALUES ($1, 'starter', 'active')
           RETURNING id, name`,
          [name],
        );
        const account = accountResult.rows[0];

        const newWorkspaceId = await ensureDefaultWorkspace(client, account.id, account.name);

        // Membership, not a move: the creator keeps their existing
        // workspace(s) and gains access to the new one as its admin.
        // (Previously this UPDATE relocated the user, which read as the
        // current workspace being renamed/replaced.)
        const creatorRole = auth.role === 'workspace_admin' ? 'workspace_admin' : 'agent';
        if (auth.workspaceId) {
          await client.query(
            `INSERT INTO workspace_members (workspace_id, user_id, role_key, status, joined_at)
             VALUES ($1, $2, $3, 'active', NOW())
             ON CONFLICT (workspace_id, user_id) DO NOTHING`,
            [auth.workspaceId, auth.userId, creatorRole],
          );
        }
        await client.query(
          `INSERT INTO workspace_members (workspace_id, user_id, role_key, status, joined_at)
           VALUES ($1, $2, 'workspace_admin', 'active', NOW())
           ON CONFLICT (workspace_id, user_id) DO NOTHING`,
          [newWorkspaceId, auth.userId],
        );
        // One trial per owner across all their workspaces.
        const eligible = await recordTrialUsage(client, auth.userId, account.id);
        if (!eligible) {
          await client.query("UPDATE accounts SET trial_ends_at = NOW() - INTERVAL '1 second' WHERE id = $1", [account.id]);
        }
        await client.query('COMMIT');

        const rbac = await getUserRbac(pg, auth.userId);
        const token = generateToken(auth.userId, auth.userEmail, account.id, newWorkspaceId);

        res.status(201).json({
          token,
          workspace: {
            id: account.id,
            name: account.name,
          },
          user: {
            id: auth.userId,
            email: auth.userEmail,
            displayName: auth.userEmail,
            ...roleResponse(rbac),
          },
        });
      } catch (err: unknown) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        client.release();
      }
    } catch (err) {
      logger.error({ err }, 'Workspace creation failed');
      res.status(500).json({ error: 'Workspace creation failed' });
    }
  },
);

// POST /workspaces/switch — switch the session into another workspace the
// user belongs to (home account or an active workspace_members row).
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
authRouter.post('/workspaces/switch', authMiddleware(true), validate(z.object({ accountId: z.string().uuid() })), async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const auth = req.auth!;
    const pg: Pool = req.app.locals.pg;
    const { accountId } = req.body as { accountId: string };
    try {
      const target = await pg.query<{ id: string; name: string; workspace_id: string | null }>(
        `SELECT a.id, a.name, a.workspace_id,
                EXISTS (SELECT 1 FROM users u WHERE u.id = $2 AND u.account_id = a.id) AS is_home,
                EXISTS (
                  SELECT 1 FROM workspace_members wm
                  JOIN workspaces w ON w.id = wm.workspace_id
                  WHERE wm.user_id = $2 AND wm.status = 'active' AND w.account_id = a.id
                ) AS is_member
         FROM accounts a WHERE a.id = $1`,
        [accountId, auth.userId],
      );
      const row = target.rows[0] as { id: string; name: string; workspace_id: string | null; is_home: boolean; is_member: boolean } | undefined;
      if (!row || (!row.is_home && !row.is_member)) {
        res.status(403).json({ error: 'You do not belong to that workspace' });
        return;
      }
      // Resolve the workspace to land in: membership row's workspace when
      // present (multi-workspace accounts), else the account home workspace.
      let workspaceId = row.workspace_id;
      if (!row.is_home) {
        const m = await pg.query<{ workspace_id: string }>(
          `SELECT wm.workspace_id FROM workspace_members wm
           JOIN workspaces w ON w.id = wm.workspace_id
           WHERE wm.user_id = $1 AND wm.status = 'active' AND w.account_id = $2
           ORDER BY wm.joined_at ASC NULLS LAST LIMIT 1`,
          [auth.userId, accountId],
        );
        workspaceId = m.rows[0]?.workspace_id ?? workspaceId;
      }
      const token = generateToken(auth.userId, auth.userEmail, accountId, workspaceId ?? undefined);
      res.json({ token, workspace: { id: accountId, workspaceId, name: row.name } });
    } catch (err) {
      logger.error({ err }, 'Workspace switch failed');
      res.status(500).json({ error: 'Workspace switch failed' });
    }
  },
);

// ── SSO stubs (FR-1.5): Google / Microsoft / OIDC ────────────────
// These return deterministic stub responses. Real OAuth handshakes land in a
// later phase; the shape of the contract (provider start + callback) is fixed
// now so the frontend can wire buttons and the token flow stays stable.
const SSO_PROVIDER_META: Record<SsoProvider, { name: string; authUrl: string }> = {
  google: {
    name: 'Google',
    authUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
  },
  microsoft: {
    name: 'Microsoft Entra ID',
    authUrl: 'https://login.microsoftonline.com/organizations/oauth2/v2.0/authorize',
  },
  oidc: {
    name: 'Generic OIDC',
    authUrl: 'https://oidc.example.com/authorize',
  },
  allpost: {
    name: 'AllPost',
    authUrl: 'https://app.allpost.co/in/oauth/authorize',
  },
};

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
authRouter.get('/sso/:provider/start', async (req: Request, res: Response): Promise<void> => {
  const { provider } = req.params;
  if (!SSO_PROVIDERS.includes(provider as SsoProvider)) {
    res.status(400).json({ error: `Unsupported SSO provider: ${provider}` });
    return;
  }

  // AllPost is the one live provider (bundle SSO, PRD B-1.1): Mixpost ships a
  // native OAuth2 server (authorize + token, PKCE S256, scope `api`). The
  // other three remain stubs until their integrations land.
  if (provider === 'allpost') {
    // AllPost SSO belongs to the bundle host only. Standalone ConvoCX
    // (app.convocx.com / staging) signs in with its own email + password.
    if (!isAllPostBundleHostname(req.hostname || req.get('host'))) {
      res.json({
        provider,
        configured: false,
        message: 'AllPost SSO is only available in the AllPost bundle. Sign in with email and password.',
        authUrl: `${config.allpost.issuer}/oauth/authorize`,
        clientId: null,
        redirectUri: null,
        state: null,
      });
      return;
    }
    if (!allpostEnabled()) {
      res.json({
        provider,
        configured: false,
        message: 'AllPost SSO is not configured yet — set ALLPOST_* env.',
        authUrl: `${config.allpost.issuer}/oauth/authorize`,
        clientId: null,
        redirectUri: null,
        state: null,
      });
      return;
    }
    // Per-host callback: the Host header decides the redirect URI (allowlisted,
    // must match a URI registered on the Mixpost client exactly). This keeps
    // the token + linked mark on the origin the user started from — a static
    // single-host URI would strand inbox.allpost.co users on staging.
    const redirectUri = resolveAllpostRedirectUri(req.get('host'));
    if (!redirectUri) {
      res.status(400).json({ provider, error: 'Unknown host for AllPost SSO' });
      return;
    }
    const { verifier, challenge } = createPkcePair();
    const state = signAllpostState({ nonce: uuidv4(), verifier });
    const authUrl = buildAllpostAuthorizeUrl({
      issuer: config.allpost.issuer,
      clientId: config.allpost.clientId,
      redirectUri,
      state,
      challenge,
    });
    res.json({
      provider,
      configured: true,
      message: 'Redirect to AllPost to sign in.',
      authUrl,
      clientId: config.allpost.clientId,
      redirectUri,
      state,
    });
    return;
  }

  const meta = SSO_PROVIDER_META[provider as SsoProvider];
  res.json({
    provider,
    configured: false,
    message: `${meta.name} SSO is not configured yet — stub only.`,
    authUrl: meta.authUrl,
    clientId: null,
    redirectUri: `${config.frontendUrl}/auth/sso/callback`,
    state: uuidv4(),
  });
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
authRouter.get('/sso/:provider/callback', async (req: Request, res: Response): Promise<void> => {
  const { provider } = req.params;
  const { code, state } = req.query;

  if (!SSO_PROVIDERS.includes(provider as SsoProvider)) {
    res.status(400).json({ error: `Unsupported SSO provider: ${provider}` });
    return;
  }

  // AllPost live callback: code + PKCE verifier → Mixpost token → verify →
  // read-only identity lookup → find-or-create ConvoCX user → redirect to the
  // SPA with the session token in the hash (never in server logs). Start and
  // finish stay on the same host (per-host registered callbacks) so the token
  // and linked mark land on the origin the user is actually browsing.
  if (provider === 'allpost') {
    if (!isAllPostBundleHostname(req.hostname || req.get('host'))) {
      res.status(400).json({ provider, error: 'AllPost SSO is only available in the AllPost bundle.' });
      return;
    }
    if (!allpostEnabled()) {
      res.status(501).json({ provider, message: 'AllPost SSO is not configured yet — set ALLPOST_* env.' });
      return;
    }
    const redirectUri = resolveAllpostRedirectUri(req.get('host'));
    const finishHost = redirectUri ? new URL(redirectUri).host : null;
    const finish = (hash: string) =>
      finishHost
        ? res.redirect(`https://${finishHost}/#${hash}`)
        : res.status(400).json({ provider, error: 'Unknown host for AllPost SSO' });
    if (!redirectUri) {
      res.status(400).json({ provider, error: 'Unknown host for AllPost SSO' });
      return;
    }
    const { code, state, error, error_description } = req.query;
    if (error) {
      finish(`sso=error&reason=${encodeURIComponent(String(error_description || error))}`);
      return;
    }
    if (!code || !state) {
      res.status(400).json({ error: 'Missing OAuth code or state' });
      return;
    }
    const oauth = verifyAllpostState(String(state));
    if (!oauth) {
      res.status(400).json({ error: 'Invalid or expired OAuth state' });
      return;
    }
    try {
      const { accessToken } = await exchangeAllpostCode(String(code), oauth.verifier, redirectUri);
      const sub = verifyAllpostAccessToken(accessToken);
      const identity = await fetchAllpostIdentity(sub, await createMixpostQueryFn());
      const pg: Pool = req.app.locals.pg;
      const linked = await linkOrCreateConvoxUser(pg, identity);
      const token = generateToken(linked.userId, linked.email, linked.accountId);
      await pg.query('UPDATE users SET updated_at = NOW() WHERE id = $1', [linked.userId]);
      finish(`sso=done&token=${token}`);
    } catch (err) {
      logger.error({ err }, 'AllPost SSO callback failed');
      finish('sso=error&reason=' + encodeURIComponent('AllPost sign-in failed — please try again or use email sign-in.'));
    }
    return;
  }

  if (!code) {
    res.status(400).json({ error: 'Missing OAuth code' });
    return;
  }

  // Stub: we do not exchange the code yet. A real integration would exchange
  // code→token→userinfo and upsert the user. Returning 501 documents the seam.
  res.status(501).json({
    provider,
    message: 'SSO callback is a stub — real token exchange is not implemented yet.',
    received: { code: String(code), state: state ? String(state) : null },
  });
});
