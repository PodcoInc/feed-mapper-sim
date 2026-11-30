import { Link, Outlet, useParams, useSearchParams } from 'react-router-dom';
import { UserMenu } from '../app/UserBar';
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
  const { user, runId } = useParams();
  const [params] = useSearchParams();
  // On a run's page or a tail's page opened from a run: that run in the portal, to check the
  // server's mapping (waveforms, scores). A simulator tool: on this bar, not in the app's pages.
  const run = runId ?? params.get('run');
  return (
    <div className="min-h-screen bg-gray-100 dark:bg-gray-950">
      <header className="sticky top-0 z-20 flex h-14 items-center gap-2 sm:gap-3 border-b border-gray-200 bg-white/90 px-4 backdrop-blur dark:border-gray-800 dark:bg-gray-900/90">
        <Link to="/sites" className="text-sm whitespace-nowrap text-gray-500 hover:underline" title="Back to the simulator">
          ←<span className="hidden sm:inline"> Simulator</span>
        </Link>
        <Link to={user ? `/app/u/${encodeURIComponent(user)}/sites` : '/app'} className="font-semibold whitespace-nowrap text-gray-900 dark:text-white/90">
          Feed Mapper
        </Link>
        <span className="hidden text-xs text-gray-500 sm:inline dark:text-gray-400">the app, as a field user sees it</span>
        {run && me?.portal_url && (
          <a
            href={`${me.portal_url}/runs/${run}`}
            target="_blank"
            rel="noreferrer"
            title="This run in the Feed Portal: its waveforms, scores and match graph (simulator only; the real app has no portal)"
            className="rounded-full border border-violet-300 px-2 py-0.5 text-xs whitespace-nowrap text-violet-700 hover:bg-violet-50 dark:border-violet-500/50 dark:text-violet-300 dark:hover:bg-violet-500/10"
          >
            <span className="hidden sm:inline">Run in </span>portal ↗
          </a>
        )}
        <div className="ml-auto flex items-center gap-2">
          {user && <UserMenu user={user} />}
          <ThemeButton />
        </div>
      </header>
      <main className={['mx-auto max-w-5xl p-4 md:p-6', drawer.open ? 'pb-[46vh]' : 'pb-16'].join(' ')}>{signedOut ? <LoginPage onDone={reloadMe} /> : <Outlet />}</main>
      {!signedOut && <TraceDrawer />}
    </div>
  );
}

