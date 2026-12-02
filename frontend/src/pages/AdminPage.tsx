import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import type { Session } from '../App';
import { ErrorText, inputClass, Section, smallButtonClass } from '../components';
import { api, type App, type User } from '../lib/api';

type Row = User & { granted: string[]; last_seen_at: number | null };

const date = (ms: number | null) => (ms ? new Date(ms).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' }) : 'jamais');

export function AdminPage({ session }: { session: Session }) {
  const [apps, setApps] = useState<App[]>([]);
  const [users, setUsers] = useState<Row[]>([]);
  const [error, setError] = useState('');
  // Shown once: the generated password of a created or reset account.
  const [secret, setSecret] = useState<{ username: string; password: string } | null>(null);

  const load = async () => {
    const [a, u] = await Promise.all([api<{ data: App[] }>('/admin/apps'), api<{ data: Row[] }>('/admin/users')]);
    setApps(a.data);
    setUsers(u.data);
  };
  useEffect(() => {
    load().catch((e) => setError((e as Error).message));
  }, []);

  const run = async (action: () => Promise<unknown>) => {
    setError('');
    try {
      await action();
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const update = (u: Row, body: Partial<{ apps: string[]; is_admin: boolean; disabled: boolean }>) =>
    run(() => api(`/admin/users/${u.id}`, { method: 'PATCH', body }));

  const toggleApp = (u: Row, app: string) =>
    update(u, { apps: u.granted.includes(app) ? u.granted.filter((a) => a !== app) : [...u.granted, app] });

  const reset = (u: Row) =>
    run(async () => {
      if (!window.confirm(`Nouveau mot de passe pour ${u.username} ? Il sera déconnecté partout.`)) return;
      const r = await api<{ data: { password: string } }>(`/admin/users/${u.id}/reset-password`, { body: {} });
      setSecret({ username: u.username, password: r.data.password });
    });

  const remove = (u: Row) =>
    run(async () => {
      if (!window.confirm(`Supprimer le compte ${u.username} ? Ses données dans les apps restent, mais il ne pourra plus se connecter.`)) return;
      await api(`/admin/users/${u.id}`, { method: 'DELETE' });
    });

  return (
    <div className="mx-auto max-w-4xl space-y-4 px-4 py-10">
      <header className="mb-6 flex items-center justify-between gap-4">
        <h1 className="text-2xl font-bold">Comptes</h1>
        <Link to="/" className={smallButtonClass}>Mon compte</Link>
      </header>

      {secret && (
        <div className="rounded-2xl border border-green-300 bg-green-50 p-4 text-sm text-green-900 dark:border-green-800 dark:bg-green-950 dark:text-green-200">
          Mot de passe de <b>{secret.username}</b> : <code className="select-all rounded bg-white px-1.5 py-0.5 font-mono dark:bg-neutral-900">{secret.password}</code>
          <span className="block pt-1 opacity-80">Affiché une seule fois. Il devra le changer à sa première connexion sur auth.estv.fr.</span>
          <button className="mt-2 underline" onClick={() => setSecret(null)}>C’est noté</button>
        </div>
      )}
      <ErrorText>{error}</ErrorText>

      <CreateForm apps={apps} onCreated={(username, password) => run(async () => setSecret({ username, password }))} />

      <Section title={`${users.length} compte${users.length > 1 ? 's' : ''}`}>
        <div className="-mx-2 overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-neutral-500">
              <tr>
                <th className="px-2 py-2 font-medium">Compte</th>
                {apps.map((a) => <th key={a.id} className="px-1 py-2 text-center font-medium">{a.name}</th>)}
                <th className="px-2 py-2 font-medium">Vu</th>
                <th />
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800">
              {users.map((u) => {
                const self = u.id === session.user!.id;
                return (
                  <tr key={u.id} className={u.disabled ? 'opacity-50' : ''}>
                    <td className="px-2 py-2.5">
                      <div className="font-medium">{u.username}</div>
                      <label className="flex items-center gap-1.5 text-xs text-neutral-500">
                        <input type="checkbox" checked={u.is_admin} disabled={self} onChange={() => update(u, { is_admin: !u.is_admin })} /> admin
                      </label>
                    </td>
                    {apps.map((a) => (
                      <td key={a.id} className="px-1 text-center">
                        <input
                          type="checkbox"
                          aria-label={`${u.username} · ${a.name}`}
                          checked={u.is_admin || u.granted.includes(a.id)}
                          disabled={u.is_admin}
                          onChange={() => toggleApp(u, a.id)}
                        />
                      </td>
                    ))}
                    <td className="px-2 whitespace-nowrap text-neutral-500">{date(u.last_seen_at)}</td>
                    <td className="px-2">
                      {!self && (
                        <div className="flex justify-end gap-1.5 whitespace-nowrap">
                          <button className={smallButtonClass} onClick={() => reset(u)}>Mot de passe</button>
                          <button className={smallButtonClass} onClick={() => update(u, { disabled: !u.disabled })}>{u.disabled ? 'Réactiver' : 'Désactiver'}</button>
                          <button className={smallButtonClass} onClick={() => remove(u)}>Supprimer</button>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Section>
    </div>
  );
}

function CreateForm({ apps, onCreated }: { apps: App[]; onCreated: (username: string, password: string) => void }) {
  const [username, setUsername] = useState('');
  const [granted, setGranted] = useState<string[]>([]);
  const [error, setError] = useState('');

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      const r = await api<{ data: { password: string } }>('/admin/users', { body: { username, apps: granted } });
      onCreated(username, r.data.password);
      setUsername('');
      setGranted([]);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <Section title="Nouveau compte">
      <form onSubmit={submit} className="space-y-3">
        <input value={username} onChange={(e) => setUsername(e.target.value)} placeholder="Identifiant" autoCapitalize="none" className={inputClass} />
        <div className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
          {apps.map((a) => (
            <label key={a.id} className="flex items-center gap-1.5">
              <input type="checkbox" checked={granted.includes(a.id)} onChange={() => setGranted(granted.includes(a.id) ? granted.filter((x) => x !== a.id) : [...granted, a.id])} />
              {a.name}
            </label>
          ))}
        </div>
        <ErrorText>{error}</ErrorText>
        <button type="submit" disabled={!username} className={smallButtonClass}>Créer, avec un mot de passe généré</button>
      </form>
    </Section>
  );
}
