// Frontend half of the estv single sign-on. Copied as is in each app
// (frontend/src/lib/sso.ts); the original lives in auth-estv/clients.
//
// The backend answers 401/403 with { login } when the browser has no valid
// estv_session, or one that does not open this app: send the visitor to the
// sign-in page, they come back here (to `next`, default: this page) once
// signed in.

export const DEFAULT_LOGIN = 'https://auth.estv.fr/login';

export function goToLogin({ login = DEFAULT_LOGIN, denied = false, next = window.location.href } = {}) {
  window.location.assign(`${login}?next=${encodeURIComponent(next)}${denied ? '&denied=1' : ''}`);
}

// Call on every API response: true when it redirected (stop there).
export async function redirectIfSignedOut(res: Response): Promise<boolean> {
  if (res.status !== 401 && res.status !== 403) return false;
  const body = (await res.clone().json().catch(() => null)) as { login?: string } | null;
  if (!body?.login) return false;
  goToLogin({ login: body.login, denied: res.status === 403 });
  return true;
}

// Signs out of every estv app, then comes back here.
export function logoutUrl() {
  return `https://auth.estv.fr/logout?next=${encodeURIComponent(window.location.origin)}`;
}

// Password, devices, other apps: the account page of auth-estv.
export const ACCOUNT_URL = 'https://auth.estv.fr/';
export const ADMIN_URL = 'https://auth.estv.fr/admin';
