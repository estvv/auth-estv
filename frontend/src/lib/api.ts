export interface App {
  id: string;
  name: string;
  url: string;
}

export interface User {
  id: number;
  username: string;
  display_name: string;
  is_admin: boolean;
  disabled: boolean;
  must_change_password: boolean;
  apps: string[];
}

export async function api<T = unknown>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method: init.method ?? (init.body === undefined ? 'GET' : 'POST'),
    headers: init.body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    credentials: 'same-origin',
  });
  const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string; data?: T };
  if (!res.ok || json.success === false) throw new Error(json.error ?? `Erreur ${res.status}`);
  return json as T;
}

export async function getMe(): Promise<{ user: User | null; apps: App[] }> {
  const res = await api<{ data: User | null; apps?: App[] }>('/auth/me');
  return { user: res.data, apps: res.apps ?? [] };
}
