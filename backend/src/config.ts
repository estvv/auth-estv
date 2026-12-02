import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const production = process.env.NODE_ENV === 'production';

export const config = {
  // Deployed commit, shown by /health so a deploy can check itself.
  commit: process.env.APP_COMMIT || 'dev',
  port: Number(process.env.PORT ?? 3020),
  dbPath: process.env.DB_PATH ?? path.join(repoRoot, 'data/auth.db'),
  cookieSecure: process.env.COOKIE_SECURE !== '0' && production,
  // The session cookie is shared by every *.estv.fr app. Empty in dev: the
  // cookie stays on localhost.
  cookieDomain: process.env.COOKIE_DOMAIN ?? (production ? 'estv.fr' : ''),
};
