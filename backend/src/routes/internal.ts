import { Router } from 'express';
import { sessionFinder } from '../auth/session.js';
import type { DB } from '../db/index.js';
import { canOpen } from '../users.js';

// Asked by the apps' backends over the Docker network (clients/sso.ts), never
// by browsers: nginx does not forward /internal.
//
//   GET /internal/session?app=notes   X-Estv-Session: <cookie value>
//   200 { user }   401 not signed in (or the password given by the admin is
//   not changed yet: the sign-in page asks for it)   403 not allowed in this app
export function internalRoutes(db: DB) {
  const router = Router();
  const find = sessionFinder(db);

  router.get('/session', (req, res) => {
    res.set('Cache-Control', 'no-store');
    const user = find(req.get('x-estv-session'));
    if (!user || user.must_change_password) return void res.status(401).json({ success: false, error: 'Non connecté' });
    const app = String(req.query.app ?? '');
    if (!canOpen(user, app)) return void res.status(403).json({ success: false, error: 'Pas accès à cette app' });
    const { id, username, display_name, is_admin, must_change_password } = user;
    res.json({ success: true, data: { id, username, display_name, is_admin, must_change_password } });
  });

  return router;
}
