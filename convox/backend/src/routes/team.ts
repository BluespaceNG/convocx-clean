import { Router, Request, Response } from 'express';
import { Pool } from 'pg';
import { v4 as uuidv4 } from 'uuid';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { config } from '../config';
import { logger } from '../config/logger';
import { authMiddleware } from '../middleware/auth';
import { AuthenticatedRequest, PLAN_LIMITS } from '../middleware/types';
import { validate } from '../validation';
import { inviteSchema, joinSchema } from '../validation/team';

export const teamRouter: Router = Router();

function generateToken(userId: string, email: string, accountId: string): string {
  return jwt.sign({ userId, email, accountId }, config.jwt.secret, {
    expiresIn: config.jwt.expiresIn,
  } as jwt.SignOptions);
}

// ── Public join endpoints (invitee has no session yet) — registered BEFORE
// the auth middleware below. The legacy app had these behind auth too, so
// invite links never actually worked; astryx ports the join page here.
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
teamRouter.post('/join', validate(joinSchema), async (req: Request, res: Response): Promise<void> => {
  const { token, password, displayName } = req.body;

  const pg: Pool = req.app.locals.pg;

  try {
    const inviteResult = await pg.query<{
      id: string;
      account_id: string;
      email: string;
      role: string;
      expires_at: string;
      workspace_id: string | null;
    }>(
      `SELECT ti.id, ti.account_id, ti.email, ti.role, ti.expires_at, a.workspace_id
       FROM team_invites ti JOIN accounts a ON a.id = ti.account_id
       WHERE ti.token = $1 AND ti.accepted_at IS NULL`,
      [token],
    );

    if (inviteResult.rows.length === 0) {
      res.status(404).json({ error: 'Invalid or expired invite link' });
      return;
    }

    const invite = inviteResult.rows[0];

    if (new Date(invite.expires_at) < new Date()) {
      res.status(410).json({ error: 'This invite has expired' });
      return;
    }

    const passwordHash = await bcrypt.hash(password, 12);

    const userResult = await pg.query<{ id: string; email: string }>(
      `INSERT INTO users (email, password_hash, display_name, role, account_id, workspace_id)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, email`,
      [invite.email, passwordHash, displayName || invite.email.split('@')[0], invite.role, invite.account_id, invite.workspace_id],
    );

    await pg.query(
      'UPDATE team_invites SET accepted_at = NOW() WHERE id = $1',
      [invite.id],
    );

    const user = userResult.rows[0];
    const jwtToken = generateToken(user.id, user.email, invite.account_id);

    logger.info({ userId: user.id, email: invite.email }, 'Team invite accepted');

    res.status(201).json({
      token: jwtToken,
      user: {
        id: user.id,
        email: user.email,
        displayName: displayName || invite.email.split('@')[0],
        role: invite.role,
      },
    });
  } catch (err: any) {
    if (err.code === '23505') {
      res.status(409).json({ error: 'A user with this email already exists' });
      return;
    }
    logger.error({ err }, 'Failed to accept invite');
    res.status(500).json({ error: 'Failed to accept invite' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
teamRouter.get('/join/:token', async (req: Request, res: Response): Promise<void> => {
  const { token } = req.params;
  const pg: Pool = req.app.locals.pg;

  try {
    const result = await pg.query<{
      account_name: string;
      email: string;
      role: string;
      expires_at: string;
    }>(
      `SELECT a.name AS account_name, ti.email, ti.role, ti.expires_at
       FROM team_invites ti
       JOIN accounts a ON a.id = ti.account_id
       WHERE ti.token = $1 AND ti.accepted_at IS NULL`,
      [token],
    );

    if (result.rows.length === 0) {
      res.status(404).json({ error: 'Invalid or expired invite link' });
      return;
    }

    const invite = result.rows[0];

    if (new Date(invite.expires_at) < new Date()) {
      res.status(410).json({ error: 'This invite has expired' });
      return;
    }

    res.json({
      accountName: invite.account_name,
      email: invite.email,
      role: invite.role,
    });
  } catch (err) {
    logger.error({ err }, 'Failed to look up invite');
    res.status(500).json({ error: 'Failed to look up invite' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
teamRouter.use(authMiddleware(true));

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
teamRouter.get('/members', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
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
      'SELECT id, email, display_name, role, avatar_url, created_at FROM users WHERE account_id = $1 ORDER BY created_at ASC',
      [auth.accountId],
    );

    res.json({
      members: result.rows.map((r) => ({
        id: r.id,
        email: r.email,
        displayName: r.display_name,
        role: r.role,
        avatarUrl: r.avatar_url,
        createdAt: r.created_at,
      })),
    });
  } catch (err) {
    logger.error({ err }, 'Failed to fetch team members');
    res.status(500).json({ error: 'Failed to fetch team members' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
teamRouter.get('/invites', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const auth = req.auth!;
  const pg: Pool = req.app.locals.pg;

  try {
    const result = await pg.query<{
      id: string;
      email: string;
      role: string;
      token: string;
      expires_at: string;
      accepted_at: string | null;
      created_at: string;
    }>(
      `SELECT id, email, role, token, expires_at, accepted_at, created_at
       FROM team_invites
       WHERE account_id = $1 AND accepted_at IS NULL AND expires_at > NOW()
       ORDER BY created_at DESC`,
      [auth.accountId],
    );

    res.json({
      invites: result.rows.map((r) => ({
        id: r.id,
        email: r.email,
        role: r.role,
        expiresAt: r.expires_at,
        acceptedAt: r.accepted_at,
        createdAt: r.created_at,
      })),
    });
  } catch (err) {
    logger.error({ err }, 'Failed to fetch invites');
    res.status(500).json({ error: 'Failed to fetch invites' });
  }
});

// @ts-expect-error TS2769 — Express v5 router overload incompatibility
teamRouter.post('/invite', validate(inviteSchema), async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const auth = req.auth!;
  const { email, role } = req.body;
  const inviteRole = role || 'agent';

  const pg: Pool = req.app.locals.pg;

  try {
    const limits = PLAN_LIMITS[auth.plan.tier];
    const countResult = await pg.query<{ count: number }>(
      'SELECT COUNT(*)::int AS count FROM users WHERE account_id = $1',
      [auth.accountId],
    );
    const currentUsers = countResult.rows[0]?.count ?? 0;

    const pendingResult = await pg.query<{ count: number }>(
      `SELECT COUNT(*)::int AS count FROM team_invites
       WHERE account_id = $1 AND accepted_at IS NULL AND expires_at > NOW()`,
      [auth.accountId],
    );
    const pendingInvites = pendingResult.rows[0]?.count ?? 0;

    if (limits.users !== Infinity && (currentUsers + pendingInvites) >= limits.users) {
      res.status(402).json({
        error: `Your ${auth.plan.tier} plan allows up to ${limits.users} user(s). Upgrade to add more team members.`,
      });
      return;
    }

    const existingUser = await pg.query<{ id: string }>(
      'SELECT id FROM users WHERE email = $1',
      [email.toLowerCase().trim()],
    );
    if (existingUser.rows.length > 0) {
      res.status(409).json({ error: 'A user with this email already exists' });
      return;
    }

    const existingInvite = await pg.query<{ id: string }>(
      `SELECT id FROM team_invites
       WHERE email = $1 AND account_id = $2 AND accepted_at IS NULL AND expires_at > NOW()`,
      [email.toLowerCase().trim(), auth.accountId],
    );
    if (existingInvite.rows.length > 0) {
      res.status(409).json({ error: 'An active invite already exists for this email' });
      return;
    }

    const inviteToken = uuidv4();
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

    await pg.query(
      `INSERT INTO team_invites (account_id, email, role, token, invited_by, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [auth.accountId, email.toLowerCase().trim(), inviteRole, inviteToken, auth.userId, expiresAt],
    );

    logger.info({ inviteToken, email }, 'Team invite created');

    res.status(201).json({
      invite: {
        email: email.toLowerCase().trim(),
        role: inviteRole,
        expiresAt,
        inviteLink: `${config.frontendUrl}/#/join?token=${inviteToken}`,
      },
    });
  } catch (err) {
    logger.error({ err }, 'Failed to create invite');
    res.status(500).json({ error: 'Failed to create invite' });
  }
});


teamRouter.delete(
  '/invites/:inviteId',
  // @ts-expect-error TS2769 — Express v5 router overload incompatibility
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const auth = req.auth!;
    const { inviteId } = req.params;
    const pg: Pool = req.app.locals.pg;

    try {
      const result = await pg.query(
        `DELETE FROM team_invites WHERE id = $1 AND account_id = $2 RETURNING id`,
        [inviteId, auth.accountId],
      );

      if (result.rows.length === 0) {
        res.status(404).json({ error: 'Invite not found' });
        return;
      }

      res.json({ deleted: true });
    } catch (err) {
      logger.error({ err }, 'Failed to delete invite');
      res.status(500).json({ error: 'Failed to delete invite' });
    }
  },
);

teamRouter.delete(
  '/members/:userId',
  // @ts-expect-error TS2769 — Express v5 router overload incompatibility
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const auth = req.auth!;
    const { userId } = req.params;
    const pg: Pool = req.app.locals.pg;

    if (userId === auth.userId) {
      res.status(400).json({ error: 'You cannot remove yourself' });
      return;
    }

    try {
      const result = await pg.query(
        `DELETE FROM users WHERE id = $1 AND account_id = $2 RETURNING id`,
        [userId, auth.accountId],
      );

      if (result.rows.length === 0) {
        res.status(404).json({ error: 'Team member not found' });
        return;
      }

      res.json({ removed: true });
    } catch (err) {
      logger.error({ err }, 'Failed to remove team member');
      res.status(500).json({ error: 'Failed to remove team member' });
    }
  },
);
