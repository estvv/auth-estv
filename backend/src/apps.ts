// The apps behind the single sign-on. An account opens the ones listed in its
// `apps`; an admin opens all of them.
export const APPS = [
  { id: 'piano', name: 'Piano', url: 'https://piano.estv.fr' },
  { id: 'learn', name: 'Learn', url: 'https://learn.estv.fr' },
  { id: 'music', name: 'Music', url: 'https://music.estv.fr' },
  { id: 'notes', name: 'Notes', url: 'https://notes.estv.fr' },
  { id: 'todo', name: 'Todo', url: 'https://todo.estv.fr' },
  { id: 'bookmarks', name: 'Bookmarks', url: 'https://bookmarks.estv.fr' },
  { id: 'calendar', name: 'Calendar', url: 'https://calendar.estv.fr' },
  { id: 'news', name: 'News', url: 'https://news.estv.fr' },
] as const;

export type AppId = (typeof APPS)[number]['id'];
export const APP_IDS = APPS.map((a) => a.id) as AppId[];

export function isAppId(value: string): value is AppId {
  return (APP_IDS as string[]).includes(value);
}
