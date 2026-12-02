import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import type { Session } from '../App';
import { buttonClass, Card, ErrorText, inputClass } from '../components';
import { api } from '../lib/api';
import { hostOf, safeNext } from '../lib/next';

export function LoginPage({ session }: { session: Session }) {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const next = safeNext(params.get('next'));
  const denied = params.get('denied') === '1';
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const { user } = session;

  // Already signed in: straight back to the app (unless it refused this account,
  // or the password must be changed first).
  const goOn = !!user && !denied && !user.must_change_password;
  useEffect(() => {
    if (!goOn) return;
    if (next) window.location.replace(next);
    else navigate('/', { replace: true });
  }, [goOn, next, navigate]);

  const continueAfterLogin = (mustChange: boolean) => {
    if (mustChange) navigate(`/?change=1${next ? `&next=${encodeURIComponent(next)}` : ''}`, { replace: true });
    else if (next) window.location.replace(next);
    else navigate('/', { replace: true });
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      await api('/auth/login', { body: { username, password } });
      const { user: signed } = await session.refresh();
      continueAfterLogin(!!signed?.must_change_password);
    } catch (err) {
      setError((err as Error).message);
      setLoading(false);
    }
  };

  const switchAccount = async () => {
    await api('/auth/logout', { body: {} }).catch(() => {});
    await session.refresh();
  };

  if (goOn) return null;

  if (user) {
    return (
      <Card
        title={denied ? 'Accès refusé' : 'Connecté'}
        subtitle={
          denied ? (
            <>Ton compte <b>{user.username}</b> n’a pas accès à {next ? <b>{hostOf(next)}</b> : 'cette app'}. Demande à l’admin, ou change de compte.</>
          ) : (
            <>Tu dois d’abord choisir un nouveau mot de passe.</>
          )
        }
      >
        <div className="space-y-3">
          {user.must_change_password ? (
            <button className={buttonClass} onClick={() => continueAfterLogin(true)}>Choisir mon mot de passe</button>
          ) : (
            <button className={buttonClass} onClick={switchAccount}>Changer de compte</button>
          )}
          <Link to="/" className="block text-center text-sm text-neutral-500 underline-offset-2 hover:text-neutral-900 hover:underline dark:hover:text-neutral-100">
            Mon compte
          </Link>
        </div>
      </Card>
    );
  }

  return (
    <Card
      title="Connexion"
      subtitle={next ? <>pour continuer sur <b>{hostOf(next)}</b>. Un seul compte pour toutes les apps estv.</> : 'Un seul compte pour toutes les apps estv. Les comptes sont créés par l’admin.'}
    >
      <form onSubmit={submit} className="space-y-3">
        <input
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          placeholder="Identifiant"
          autoComplete="username"
          autoCapitalize="none"
          className={inputClass}
          autoFocus
        />
        <input
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="Mot de passe"
          autoComplete="current-password"
          className={inputClass}
        />
        <ErrorText>{error}</ErrorText>
        <button type="submit" disabled={loading || !username || !password} className={buttonClass}>
          {loading ? 'Connexion…' : 'Se connecter'}
        </button>
      </form>
    </Card>
  );
}
