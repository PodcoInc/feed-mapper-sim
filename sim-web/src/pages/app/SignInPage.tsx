import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { errorText, sim } from '../../api/client';
import type { AppUser } from '../../api/types';
import { Badge, Button, Card, ErrorBanner, Spinner } from '../../components/ui';

/**
 * The app's first screen: who is using it. Pick a user (a new one is made in the SIMULATOR panel
 * beside the app); Sign in has the app's backend (the sim-server) get their token. This tab then acts as them until Sign out;
 * to be two users at once, sign in as the other in another tab.
 */
export default function SignInPage() {
  const nav = useNavigate();
  const [users, setUsers] = useState<AppUser[] | null>(null);
  const [pick, setPick] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    sim
      .users()
      .then((list) => {
        setUsers(list);
        if (list.length > 0) setPick(list[0].id);
      })
      .catch((e) => setError(errorText(e)));
  }, []);

  const id = pick;
  const signIn = async () => {
    setBusy(true);
    setError(null);
    try {
      const u = users?.find((x) => x.id === id);
      await sim.issueToken(id, { ttl_s: u?.ttl_s, auto_renew: u?.auto_renew ?? true });
      nav(`/app/u/${encodeURIComponent(id)}/sites`);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-md space-y-4">
      <div>
        <h1 className="text-xl font-semibold text-gray-900 dark:text-white">Sign in</h1>
        <p className="text-sm text-gray-500 dark:text-gray-400">Who is using the app?</p>
      </div>
      {error && <ErrorBanner onClose={() => setError(null)}>{error}</ErrorBanner>}
      <Card>
        {users === null ? (
          <Spinner />
        ) : (
          <div className="space-y-2">
            {users.map((u) => (
              <label
                key={u.id}
                className={[
                  'flex cursor-pointer items-center gap-3 rounded-xl border px-3 py-2.5 text-sm',
                  pick === u.id ? 'border-brand-500 bg-brand-50 dark:bg-brand-500/10' : 'border-gray-200 dark:border-gray-700',
                ].join(' ')}
              >
                <input type="radio" name="user" checked={pick === u.id} onChange={() => setPick(u.id)} />
                <b>{u.name}</b>
                <span className="font-mono text-xs text-gray-500">{u.id}</span>
                {u.token && Date.parse(u.token.expires_at) > Date.now() && (
                  <Badge tone="success" className="ml-auto">
                    signed in
                  </Badge>
                )}
              </label>
            ))}
            <Button className="mt-2 w-full" loading={busy} disabled={!id} onClick={() => void signIn()}>
              {id ? `Sign in as ${users.find((u) => u.id === id)?.name ?? id}` : 'Sign in'}
            </Button>
          </div>
        )}
      </Card>
    </div>
  );
}
