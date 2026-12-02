import { useCallback, useEffect, useState } from 'react';
import { Navigate, Route, Routes } from 'react-router';
import { getMe, type App as EstvApp, type User } from './lib/api';
import { AccountPage } from './pages/AccountPage';
import { AdminPage } from './pages/AdminPage';
import { LoginPage } from './pages/LoginPage';
import { LogoutPage } from './pages/LogoutPage';

export interface Session {
  user: User | null;
  apps: EstvApp[];
  refresh: () => Promise<{ user: User | null; apps: EstvApp[] }>;
}

export function App() {
  const [state, setState] = useState<{ user: User | null; apps: EstvApp[] } | null>(null);
  const refresh = useCallback(async () => {
    const next = await getMe().catch(() => ({ user: null, apps: [] }));
    setState(next);
    return next;
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  if (!state) return null;
  const session: Session = { ...state, refresh };

  return (
    <Routes>
      <Route path="/login" element={<LoginPage session={session} />} />
      <Route path="/logout" element={<LogoutPage />} />
      <Route path="/" element={state.user ? <AccountPage session={session} /> : <Navigate to="/login" replace />} />
      <Route path="/admin" element={state.user?.is_admin ? <AdminPage session={session} /> : <Navigate to="/" replace />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
