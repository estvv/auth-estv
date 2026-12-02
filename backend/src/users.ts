import { APP_IDS, isAppId, type AppId } from './apps.js';

export const USER_FIELDS_SQL = `u.id, u.username, COALESCE(u.display_name, u.username) AS display_name,
  u.is_admin, u.disabled, u.must_change_password, u.apps`;

export interface PublicUser {
  id: number;
  username: string;
  display_name: string;
  is_admin: boolean;
  disabled: boolean;
  must_change_password: boolean;
  // Apps this account opens (all of them for an admin).
  apps: AppId[];
}

export function parseApps(raw: unknown): AppId[] {
  try {
    const list = JSON.parse(String(raw ?? '[]'));
    return Array.isArray(list) ? list.filter((a): a is AppId => typeof a === 'string' && isAppId(a)) : [];
  } catch {
    return [];
  }
}

export function toPublicUser(row: Record<string, unknown>): PublicUser {
  const isAdmin = !!row.is_admin;
  return {
    id: row.id as number,
    username: row.username as string,
    display_name: row.display_name as string,
    is_admin: isAdmin,
    disabled: !!row.disabled,
    must_change_password: !!row.must_change_password,
    apps: isAdmin ? [...APP_IDS] : parseApps(row.apps),
  };
}

export function canOpen(user: PublicUser, app: string): boolean {
  return user.is_admin || (user.apps as string[]).includes(app);
}

export const usernameRule = /^[a-zA-Z0-9_.-]{2,32}$/;
