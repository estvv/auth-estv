import { useEffect, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import type { Session } from '../App';
import { buttonClass, ErrorText, inputClass, Section, smallButtonClass } from '../components';
import { api } from '../lib/api';
import { safeNext } from '../lib/next';

interface Device {
  current: boolean;
  created_at: number;
  last_seen_at: number;
  user_agent: string | null;
}

const date = (ms: number) => new Date(ms).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });

function deviceName(ua: string | null) {
  if (!ua) return 'Appareil inconnu';
  const os = /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Mac OS/.test(ua) ? 'macOS' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : '';
  const browser = /Firefox\//.test(ua) ? 'Firefox' : /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : '';
  return [browser, os].filter(Boolean).join(' · ') || 'Appareil inconnu';
}

export function AccountPage({ session }: { session: Session }) {
  const user = session.user!;
  const [params] = useSearchParams();
  const next = safeNext(params.get('next'));
  const mustChange = user.must_change_password;

  return (
    <div className="mx-auto max-w-2xl space-y-4 px-4 py-10">
      <header className="mb-6 flex items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">{user.display_name}</h1>
          <p className="text-sm text-neutral-500 dark:text-neutral-400">{user.username}{user.is_admin ? ' · admin' : ''}</p>
        </div>
        <div className="flex gap-2">
          {user.is_admin && <Link to="/admin" className={smallButtonClass}>Comptes</Link>}
          <Link to="/logout" className={smallButtonClass}>Se déconnecter</Link>
        </div>
      </header>

      {mustChange && (
        <p className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">
          Ce mot de passe t’a été donné par l’admin : choisis le tien pour continuer.
        </p>
      )}

      <PasswordForm session={session} next={next} highlight={mustChange || params.get('change') === '1'} />
      {!mustChange && <AppsList session={session} />}
      {!mustChange && <ProfileForm session={session} />}
      {!mustChange && <Devices />}
    </div>
  );
}

function AppsList({ session }: { session: Session }) {
  return (
    <Section title="Tes apps">
      {session.apps.length ? (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {session.apps.map((a) => (
            <a key={a.id} href={a.url} className="rounded-lg border border-neutral-200 px-3 py-2.5 text-sm font-medium transition-colors hover:bg-neutral-100 dark:border-neutral-800 dark:hover:bg-neutral-800">
              {a.name}
            </a>
          ))}
        </div>
      ) : (
        <p className="text-sm text-neutral-500">Aucune app pour l’instant : demande à l’admin.</p>
      )}
    </Section>
  );
}

function PasswordForm({ session, next, highlight }: { session: Session; next: string | null; highlight: boolean }) {
  const [current, setCurrent] = useState('');
  const [fresh, setFresh] = useState('');
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const [loading, setLoading] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      await api('/auth/password', { body: { current, next: fresh } });
      setCurrent('');
      setFresh('');
      setDone(true);
      await session.refresh();
      if (next) window.location.replace(next);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <Section title="Mot de passe">
      <form onSubmit={submit} className={`space-y-3 ${highlight ? '' : 'sm:max-w-sm'}`}>
        <input type="password" value={current} onChange={(e) => setCurrent(e.target.value)} placeholder="Mot de passe actuel" autoComplete="current-password" className={inputClass} autoFocus={highlight} />
        <input type="password" value={fresh} onChange={(e) => setFresh(e.target.value)} placeholder="Nouveau (8 caractères minimum)" autoComplete="new-password" className={inputClass} />
        <ErrorText>{error}</ErrorText>
        {done && <p className="text-sm text-green-700 dark:text-green-400">Mot de passe changé. Tes autres appareils sont déconnectés.</p>}
        <button type="submit" disabled={loading || !current || fresh.length < 8} className={buttonClass}>
          {loading ? 'Enregistrement…' : 'Changer le mot de passe'}
        </button>
      </form>
    </Section>
  );
}

function ProfileForm({ session }: { session: Session }) {
  const [name, setName] = useState(session.user!.display_name);
  const [error, setError] = useState('');
  const changed = name.trim() !== session.user!.display_name;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      await api('/auth/profile', { method: 'PATCH', body: { display_name: name } });
      await session.refresh();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <Section title="Nom affiché">
      <form onSubmit={submit} className="flex gap-2">
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} className={inputClass} />
        <button type="submit" disabled={!changed || !name.trim()} className={`${smallButtonClass} shrink-0`}>Enregistrer</button>
      </form>
      <ErrorText>{error}</ErrorText>
    </Section>
  );
}

function Devices() {
  const [devices, setDevices] = useState<Device[] | null>(null);
  const load = () => api<{ data: Device[] }>('/auth/sessions').then((r) => setDevices(r.data)).catch(() => setDevices([]));
  useEffect(() => {
    void load();
  }, []);
  const others = devices?.filter((d) => !d.current).length ?? 0;

  return (
    <Section
      title="Appareils connectés"
      action={others > 0 && (
        <button className={smallButtonClass} onClick={() => api('/auth/sessions/others/logout', { body: {} }).then(load)}>
          Déconnecter les autres
        </button>
      )}
    >
      <ul className="divide-y divide-neutral-200 text-sm dark:divide-neutral-800">
        {devices?.map((d, i) => (
          <li key={i} className="flex justify-between gap-4 py-2.5">
            <span>{deviceName(d.user_agent)}{d.current && <span className="ml-2 text-neutral-500">· cet appareil</span>}</span>
            <span className="shrink-0 text-neutral-500">vu le {date(d.last_seen_at)}</span>
          </li>
        ))}
      </ul>
    </Section>
  );
}
