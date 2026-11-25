import { Link, Outlet, useNavigate, useParams } from 'react-router-dom';
import { sim } from '../api/client';
import { useAppUser } from '../app/UserBar';
import { useSim } from '../context/SimContext';
import { LoginPage } from '../pages/LoginPage';
import { TraceDrawer } from '../trace/TraceDrawer';
import { ThemeButton } from './ThemeButton';

/**
 * The app's area, like the portal's Feed Operation: a top bar and one column, from signing in on.
 * Its pages show only what the app sees; the simulator's own parts (where the CTs are, the
 * verdicts) are in violet "Simulator" boxes.
 */
export function AppLayout() {
  const { me, drawer, reloadMe } = useSim();
  const signedOut = me?.auth === 'on' && !me.name;
  const { user } = useParams();
  return (
    <div className="min-h-screen bg-gray-100 dark:bg-gray-950">
      <header className="sticky top-0 z-20 flex h-14 items-center gap-3 border-b border-gray-200 bg-white/90 px-4 backdrop-blur dark:border-gray-800 dark:bg-gray-900/90">
        <Link to="/sites" className="text-sm text-gray-500 hover:underline" title="Back to the simulator">
          ← Simulator
        </Link>
        <Link to={user ? `/app/u/${encodeURIComponent(user)}/sites` : '/app'} className="font-semibold text-gray-900 dark:text-white/90">
          Feed Mapper
        </Link>
        <span className="hidden text-xs text-gray-500 sm:inline dark:text-gray-400">the app, as a field user sees it</span>
        <div className="ml-auto flex items-center gap-2">
          {user && <SignedIn user={user} />}
          <ThemeButton />
        </div>
      </header>
      <main className={['mx-auto max-w-5xl p-4 md:p-6', drawer.open ? 'pb-[46vh]' : 'pb-16'].join(' ')}>{signedOut ? <LoginPage onDone={reloadMe} /> : <Outlet />}</main>
      {!signedOut && <TraceDrawer />}
    </div>
  );
}

function SignedIn({ user }: { user: string }) {
  const { appUser } = useAppUser(user);
  const nav = useNavigate();
  return (
    <span className="flex items-center gap-2 text-sm">
      <span className="font-medium text-gray-800 dark:text-gray-100">{appUser?.name ?? user}</span>
      <button
        type="button"
        className="cursor-pointer text-xs text-gray-500 hover:underline"
        title="Sign out: the app's backend drops this user's token"
        onClick={() => void sim.dropToken(user).finally(() => nav('/app'))}
      >
        Sign out
      </button>
    </span>
  );
}
