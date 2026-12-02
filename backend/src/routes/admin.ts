import { Router } from 'express';
import { z } from 'zod';
import { APP_IDS, APPS } from '../apps.js';
import { generatePassword, hashPassword } from '../auth/crypto.js';
import { destroyUserSessions, requireAdmin } from '../auth/session.js';
import type { DB } from '../db/index.js';
import { toPublicUser, USER_FIELDS_SQL, usernameRule } from '../users.js';

const apps = z.array(z.enum(APP_IDS as [string, ...string[]])).max(APP_IDS.length);
const createBody = z.object({
  username: z.string().regex(usernameRule, 'Identifiant : 2 à 32 lettres, chiffres, . _ -'),
  display_name: z.string().trim().max(40).optional(),
  is_admin: z.boolean().optional(),
  apps: apps.optional(),
});
const updateBody = z.object({
  display_name: z.string().trim().min(1).max(40).optional(),
  is_admin: z.boolean().optional(),
  disabled: z.boolean().optional(),
  apps: apps.optional(),
});

export function adminRoutes(db: DB) {
  const router = Router();
  router.use(requireAdmin);

  const byId = (id: number) => {
    const row = db.prepare(`SELECT ${USER_FIELDS_SQL} FROM users u WHERE u.id = ?`).get(id) as Record<string, unknown> | undefined;
    return row ? toPublicUser(row) : null;
  };
  const rawApps = (id: number) => (db.prepare('SELECT apps FROM users WHERE id = ?').get(id) as { apps: string }).apps;

  router.get('/apps', (_req, res) => void res.json({ success: true, data: APPS }));

  router.get('/users', (_req, res) => {
    const rows = db.prepare(`
      SELECT ${USER_FIELDS_SQL}, (SELECT MAX(last_seen_at) FROM sessions s WHERE s.user_id = u.id) AS last_seen_at
      FROM users u ORDER BY lower(u.username)
    `).all() as Record<string, unknown>[];
    // The apps as stored (an admin opens all, but keeps their list).
    res.json({
      success: true,
      data: rows.map((r) => ({ ...toPublicUser(r), granted: toPublicUser({ ...r, is_admin: 0 }).apps, last_seen_at: r.last_seen_at ?? null })),
    });
  });

  router.post('/users', async (req, res) => {
    const parsed = createBody.safeParse(req.body);
    if (!parsed.success) return void res.status(400).json({ success: false, error: parsed.error.issues[0].message });
    const { username, display_name, is_admin = false, apps: granted = [] } = parsed.data;
    if (db.prepare('SELECT 1 FROM users WHERE lower(username) = lower(?)').get(username)) {
      return void res.status(409).json({ success: false, error: 'Cet identifiant existe déjà' });
    }
    const password = generatePassword();
    const { lastInsertRowid } = db.prepare(`
      INSERT INTO users (username, display_name, password_hash, is_admin, must_change_password, apps, created_at)
      VALUES (?, ?, ?, ?, 1, ?, ?)
    `).run(username, display_name || null, await hashPassword(password), is_admin ? 1 : 0, JSON.stringify(granted), Date.now());
    res.status(201).json({ success: true, data: { user: byId(Number(lastInsertRowid)), password } });
  });

  router.patch('/users/:id', (req, res) => {
    const id = Number(req.params.id);
    const parsed = updateBody.safeParse(req.body);
    if (!parsed.success) return void res.status(400).json({ success: false, error: parsed.error.issues[0].message });
    if (!byId(id)) return void res.status(404).json({ success: false, error: 'Compte introuvable' });
    const d = parsed.data;
    if (id === req.user!.id && (d.is_admin === false || d.disabled === true)) {
      return void res.status(400).json({ success: false, error: 'Pas sur ton propre compte' });
    }
    db.prepare(`
      UPDATE users SET display_name = COALESCE(?, display_name), is_admin = COALESCE(?, is_admin),
        disabled = COALESCE(?, disabled), apps = ? WHERE id = ?
    `).run(d.display_name ?? null, d.is_admin === undefined ? null : Number(d.is_admin),
      d.disabled === undefined ? null : Number(d.disabled), d.apps ? JSON.stringify(d.apps) : rawApps(id), id);
    if (d.disabled) destroyUserSessions(db, id);
    res.json({ success: true, data: byId(id) });
  });

  // A new generated password, to be changed at the next sign-in. Signs out everywhere.
  router.post('/users/:id/reset-password', async (req, res) => {
    const id = Number(req.params.id);
    if (!byId(id)) return void res.status(404).json({ success: false, error: 'Compte introuvable' });
    const password = generatePassword();
    db.prepare('UPDATE users SET password_hash = ?, must_change_password = 1 WHERE id = ?').run(await hashPassword(password), id);
    destroyUserSessions(db, id);
    res.json({ success: true, data: { password } });
  });

  router.delete('/users/:id', (req, res) => {
    const id = Number(req.params.id);
    if (id === req.user!.id) return void res.status(400).json({ success: false, error: 'Pas sur ton propre compte' });
    db.prepare('DELETE FROM users WHERE id = ?').run(id);
    res.json({ success: true });
  });

  return router;
}
