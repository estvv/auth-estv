import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { APPS } from '../apps.js';
import { hashPassword, verifyPassword } from '../auth/crypto.js';
import { createSession, destroySession, destroyUserSessions, requireUser, SESSION_COOKIE } from '../auth/session.js';
import { sha256 } from '../auth/crypto.js';
import type { DB } from '../db/index.js';

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  message: { success: false, error: 'Trop de tentatives, réessaie plus tard' },
});

const loginBody = z.object({ username: z.string().min(1).max(64), password: z.string().min(1).max(256) });
const passwordBody = z.object({ current: z.string().min(1).max(256), next: z.string().min(8).max(256) });
const profileBody = z.object({ display_name: z.string().trim().min(1, 'Le nom affiché est vide').max(40, 'Nom affiché : 40 caractères maximum') });

export function authRoutes(db: DB) {
  const router = Router();
  // Computed once so an unknown username costs as much as a wrong password.
  const dummyHash = hashPassword('dummy-password-for-timing');

  router.post('/login', loginLimiter, async (req, res) => {
    const parsed = loginBody.safeParse(req.body);
    if (!parsed.success) return void res.status(400).json({ success: false, error: 'Identifiant ou mot de passe incorrect' });
    const user = db.prepare('SELECT id, password_hash, disabled FROM users WHERE lower(username) = lower(?)').get(parsed.data.username) as
      | { id: number; password_hash: string; disabled: number }
      | undefined;
    const ok = await verifyPassword(parsed.data.password, user?.password_hash ?? await dummyHash);
    if (!user || !ok || user.disabled) return void res.status(401).json({ success: false, error: 'Identifiant ou mot de passe incorrect' });
    createSession(db, req, res, user.id);
    res.json({ success: true });
  });

  router.post('/logout', (req, res) => {
    destroySession(db, req, res);
    res.json({ success: true });
  });

  router.get('/me', (req, res) => {
    if (!req.user) return void res.json({ success: true, data: null });
    const apps = APPS.filter((a) => (req.user!.apps as string[]).includes(a.id));
    res.json({ success: true, data: { ...req.user, apps: apps.map((a) => a.id) }, apps });
  });

  router.patch('/profile', requireUser, (req, res) => {
    const parsed = profileBody.safeParse(req.body);
    if (!parsed.success) return void res.status(400).json({ success: false, error: parsed.error.issues[0].message });
    db.prepare('UPDATE users SET display_name = ? WHERE id = ?').run(parsed.data.display_name, req.user!.id);
    res.json({ success: true });
  });

  router.post('/password', requireUser, async (req, res) => {
    const parsed = passwordBody.safeParse(req.body);
    if (!parsed.success) return void res.status(400).json({ success: false, error: 'Le nouveau mot de passe doit faire au moins 8 caractères' });
    const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(req.user!.id) as { password_hash: string };
    if (!(await verifyPassword(parsed.data.current, row.password_hash))) {
      return void res.status(400).json({ success: false, error: 'Mot de passe actuel incorrect' });
    }
    db.prepare('UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?').run(await hashPassword(parsed.data.next), req.user!.id);
    destroyUserSessions(db, req.user!.id, req);
    res.json({ success: true });
  });

  // This account's sessions (devices), the current one first.
  router.get('/sessions', requireUser, (req, res) => {
    const current = typeof req.cookies?.[SESSION_COOKIE] === 'string' ? sha256(req.cookies[SESSION_COOKIE]) : '';
    const rows = db.prepare('SELECT token_hash, created_at, last_seen_at, user_agent FROM sessions WHERE user_id = ? ORDER BY last_seen_at DESC')
      .all(req.user!.id) as { token_hash: string; created_at: number; last_seen_at: number; user_agent: string | null }[];
    res.json({
      success: true,
      data: rows
        .map((r) => ({ current: r.token_hash === current, created_at: r.created_at, last_seen_at: r.last_seen_at, user_agent: r.user_agent }))
        .sort((a, b) => Number(b.current) - Number(a.current)),
    });
  });

  // Signs out every other device.
  router.post('/sessions/others/logout', requireUser, (req, res) => {
    destroyUserSessions(db, req.user!.id, req);
    res.json({ success: true });
  });

  return router;
}
