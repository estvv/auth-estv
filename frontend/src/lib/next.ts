// Where to go after signing in: only an estv app (https://estv.fr or a
// subdomain), or this site. Anything else is ignored (no open redirect).
export function safeNext(raw: string | null): string | null {
  if (!raw) return null;
  try {
    const url = new URL(raw, window.location.origin);
    if (url.origin === window.location.origin) return url.pathname.startsWith('/login') ? null : url.href;
    const host = url.hostname;
    const estv = url.protocol === 'https:' && (host === 'estv.fr' || host.endsWith('.estv.fr'));
    const dev = import.meta.env.DEV && (host === 'localhost' || host === '127.0.0.1');
    return estv || dev ? url.href : null;
  } catch {
    return null;
  }
}

export function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}
