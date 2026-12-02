import type { NextFunction, Request, Response } from 'express';
import { config } from '../config.js';
import type { DB } from '../db/index.js';
import { toPublicUser, USER_FIELDS_SQL, type PublicUser } from '../users.js';
import { randomToken, sha256 } from './crypto.js';

// Shared by every *.estv.fr app (Domain=estv.fr). Apps never read the
// account from it: they ask /internal/session (clients/sso.ts).
export const SESSION_COOKIE = 'estv_session';
// A session lives 60 days after its last use.
export const SESSION_MS = 60 * 24 * 60 * 60 * 1000;
// The browser keeps the cookie as long as it allows; the server decides.
const COOKIE_MS = 400 * 24 * 60 * 60 * 1000;
// last_seen_at / expires_at are written at most this often.
const TOUCH_MS = 60 * 60 * 1000;

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: PublicUser;
    }
  }
}

function cookieOptions(maxAge?: number) {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: config.cookieSecure,
    path: '/',
    maxAge,
    ...(config.cookieDomain ? { domain: config.cookieDomain } : {}),
  };
}

export function createSession(db: DB, req: Request, res: Response, userId: number) {
  const token = randomToken();
  const now = Date.now();
  db.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at, last_seen_at, user_agent) VALUES (?, ?, ?, ?, ?, ?)')
    .run(sha256(token), userId, now, now + SESSION_MS, now, String(req.get('user-agent') ?? '').slice(0, 200));
  res.cookie(SESSION_COOKIE, token, cookieOptions(COOKIE_MS));
}

export function destroySession(db: DB, req: Request, res: Response) {
  const token = req.cookies?.[SESSION_COOKIE];
  if (typeof token === 'string') db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token));
  res.clearCookie(SESSION_COOKIE, cookieOptions());
}

export function destroyUserSessions(db: DB, userId: number, exceptReq?: Request) {
  const keep = exceptReq?.cookies?.[SESSION_COOKIE];
  if (typeof keep === 'string') {
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').run(userId, sha256(keep));
  } else {
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
  }
}

// The account behind a session token, or null. Keeps the session alive.
export function sessionFinder(db: DB) {
  const find = db.prepare(`
    SELECT ${USER_FIELDS_SQL}, s.last_seen_at
    FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ? AND s.expires_at > ? AND u.disabled = 0
  `);
  const touch = db.prepare('UPDATE sessions SET last_seen_at = ?, expires_at = ? WHERE token_hash = ?');
  return (token: unknown): PublicUser | null => {
    if (typeof token !== 'string' || !token) return null;
    const hash = sha256(token);
    const now = Date.now();
    const row = find.get(hash, now) as Record<string, unknown> | undefined;
    if (!row) return null;
    if (now - (row.last_seen_at as number) > TOUCH_MS) touch.run(now, now + SESSION_MS, hash);
    return toPublicUser(row);
  };
}

// Populates req.user when a valid session cookie is present. Never rejects:
// the routes that need an account say so (requireUser).
export function loadSession(db: DB) {
  const find = sessionFinder(db);
  return (req: Request, _res: Response, next: NextFunction) => {
    const user = find(req.cookies?.[SESSION_COOKIE]);
    if (user) req.user = user;
    next();
  };
}

export function requireUser(req: Request, res: Response, next: NextFunction) {
  if (!req.user) return void res.status(401).json({ success: false, error: 'Non connecté' });
  next();
}

export function requireAdmin(req: Request, res: Response, next: NextFunction) {
  requireUser(req, res, () => {
    if (!req.user!.is_admin) return void res.status(403).json({ success: false, error: 'Réservé à l’admin' });
    next();
  });
}

export function purgeExpiredSessions(db: DB) {
  db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(Date.now());
}
