import { useEffect } from 'react';
import { useSearchParams } from 'react-router';
import { api } from '../lib/api';
import { safeNext } from '../lib/next';

// Signs out of every estv app (the cookie is shared), then goes back.
export function LogoutPage() {
  const [params] = useSearchParams();
  useEffect(() => {
    const next = safeNext(params.get('next'));
    api('/auth/logout', { body: {} })
      .catch(() => {})
      .finally(() => window.location.replace(next ? `/login?next=${encodeURIComponent(next)}` : '/login'));
  }, [params]);
  return null;
}
