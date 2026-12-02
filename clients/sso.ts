// Single sign-on of the estv apps: who is signed in, asked to auth-estv.
// Copied as is in each app (backend/src/auth/sso.ts); the original lives in
// auth-estv/clients/sso.ts. No dependency beyond Express' types.
//
//   app.use('/api', sso('notes'));              sets req.sso (never rejects)
//   app.use('/api/notes', requireSso, routes);  401/403 with { login } otherwise
//   const check = ssoChecker('notes');          outside Express (WebSocket upgrade):
//   await check(req.headers.cookie)             → SsoState
//
// The browser holds the estv_session cookie (Domain=estv.fr); this backend
// passes it to auth-estv over the Docker network and keeps the answer 30 s.
//
// Env: AUTH_INTERNAL_URL (default http://auth-backend-estv:8080),
//      AUTH_URL (login page, default https://auth.estv.fr),
//      AUTH_DEV_USER (dev only, NODE_ENV != production: signed in as this admin).
import type { NextFunction, Request, Response } from 'express';

export interface SsoUser {
  id: number;
  username: string;
  display_name: string;
  is_admin: boolean;
  must_change_password: boolean;
}

export interface SsoState {
  // 200 signed in and allowed, 401 not signed in, 403 not allowed here,
  // 503 auth-estv did not answer.
  status: 200 | 401 | 403 | 503;
  user: SsoUser | null;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      sso?: SsoState;
    }
  }
}

const COOKIE = 'estv_session';
const CACHE_MS = 30_000;
const CACHE_MAX = 1000;

export const authUrl = () => process.env.AUTH_URL || 'https://auth.estv.fr';

function readCookie(header: string | undefined, name: string): string | null {
  for (const part of (header ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}

// Who the Cookie header belongs to, for this app.
export function ssoChecker(app: string): (cookieHeader: string | undefined) => Promise<SsoState> {
  const internal = process.env.AUTH_INTERNAL_URL || 'http://auth-backend-estv:8080';
  const devUser = process.env.NODE_ENV !== 'production' ? process.env.AUTH_DEV_USER : undefined;
  const cache = new Map<string, { state: SsoState; at: number }>();

  async function ask(token: string): Promise<SsoState> {
    const hit = cache.get(token);
    if (hit && Date.now() - hit.at < CACHE_MS) return hit.state;
    let state: SsoState;
    try {
      const res = await fetch(`${internal}/internal/session?app=${encodeURIComponent(app)}`, {
        headers: { 'x-estv-session': token },
        signal: AbortSignal.timeout(3000),
      });
      if (res.status === 200) state = { status: 200, user: ((await res.json()) as { data: SsoUser }).data };
      else state = { status: res.status === 403 ? 403 : res.status === 401 ? 401 : 503, user: null };
    } catch {
      state = { status: 503, user: null };
    }
    // A failure is not remembered: the next request asks again.
    if (state.status !== 503) {
      if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value as string);
      cache.set(token, { state, at: Date.now() });
    }
    return state;
  }

  return async (cookieHeader) => {
    if (devUser) {
      return { status: 200, user: { id: 0, username: devUser, display_name: devUser, is_admin: true, must_change_password: false } };
    }
    const token = readCookie(cookieHeader, COOKIE);
    return token ? ask(token) : { status: 401, user: null };
  };
}

// Sets req.sso on every request. Never rejects (see requireSso).
export function sso(app: string) {
  const check = ssoChecker(app);
  return async (req: Request, _res: Response, next: NextFunction) => {
    try {
      req.sso = await check(req.headers.cookie);
      next();
    } catch (err) {
      next(err);
    }
  };
}

const errors = { 401: 'Non connecté', 403: 'Ton compte n’a pas accès à cette app', 503: 'Service de connexion indisponible' };

// After sso(): lets signed-in, allowed accounts through. Otherwise answers
// { login } so the frontend can send the browser to the sign-in page.
export function requireSso(req: Request, res: Response, next: NextFunction) {
  const state = req.sso ?? { status: 401, user: null };
  if (state.status === 200 && state.user) return next();
  res.status(state.status).json({ success: false, error: errors[state.status as 401 | 403 | 503], login: `${authUrl()}/login` });
}
