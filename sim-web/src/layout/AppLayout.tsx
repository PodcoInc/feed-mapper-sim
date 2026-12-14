import { useEffect, useState } from 'react';
import { Link, Outlet, useLocation, useParams, useSearchParams } from 'react-router-dom';
import { UserMenu } from '../app/UserBar';
import { SimHintsProvider } from '../app/simHints';
import { useSim } from '../context/SimContext';
import { LoginPage } from '../pages/LoginPage';
import { FRAME_SIZE_KEY, SimPanel, type FrameSize } from './SimPanel';
import { ThemeButton } from './ThemeButton';

/**
 * The app's area. On a wide screen (lg up) the app is in a phone frame, centred in the room left of
 * the violet SIMULATOR panel: what is inside the frame is what a real partner app shows, everything
 * of the simulator (who the app acts as, the token, the portal, the messages) is in the panel. The
 * frame's `transform` makes the app's fixed sheets and bottom bars sit on the frame's bottom, and
 * `--app-h` gives them its height for theirs. On a phone there is no frame: a violet SIMULATOR bar
 * on top opens the same panel as a sheet.
 */
export function AppLayout() {
  const { me, reloadMe } = useSim();
  const signedOut = me?.auth === 'on' && !me.name;
  const { user, site, runId } = useParams();
  const [params] = useSearchParams();
  const { pathname } = useLocation();
  // On a run's page or a tail's page opened from a run: that run in the portal (the panel's).
  const run = runId ?? params.get('run');
  const [sheet, setSheet] = useState(false);
  // The frame's size on a wide screen (the panel's Screen size): a phone (390) by default, remembered.
  const [size, setSizeState] = useState<FrameSize>(() => {
    const v = localStorage.getItem(FRAME_SIZE_KEY);
    return v === 'tablet' || v === 'wide' ? v : 'phone';
  });
  const setSize = (v: FrameSize) => {
    localStorage.setItem(FRAME_SIZE_KEY, v);
    setSizeState(v);
  };
  useEffect(() => setSheet(false), [pathname]);
  // A site's map (its page, not its runs or settle list): /app/u/{user}/sites/{site}.
  const siteMap = /^\/app\/u\/[^/]+\/sites\/[^/]+\/?$/.test(pathname);
  // The app's pages name the app in the tab; the simulator's own pages keep "Feed Mapper Simulator".
  useEffect(() => {
    const before = document.title;
    document.title = 'Feed Mapper App Sim';
    return () => {
      document.title = before;
    };
  }, []);
  // The simulator's own sign-in (auth on) is not the app's: full page, no frame.
  if (signedOut)
    return (
      <div className="min-h-screen bg-gray-100 p-6 dark:bg-gray-950">
        <LoginPage onDone={reloadMe} />
      </div>
    );
  const panel = <SimPanel user={user} site={site} run={run} portal={me?.portal_url} size={size} setSize={setSize} />;
  return (
    <SimHintsProvider>
      <div className="min-h-screen bg-gray-100 lg:flex lg:h-[100dvh] lg:min-h-0 lg:gap-6 lg:overflow-hidden lg:bg-gray-200 lg:p-6 dark:bg-gray-950 lg:dark:bg-black">
        {/* A phone: the simulator as one violet bar on top, its panel as a sheet. */}
        <button
          type="button"
          onClick={() => setSheet(true)}
          className="sticky top-0 z-40 flex h-8 w-full cursor-pointer items-center gap-2 bg-violet-600 px-4 text-xs font-semibold tracking-wider text-white lg:hidden"
        >
          SIMULATOR <span className="font-normal tracking-normal text-violet-100">· acting as {user ?? 'nobody yet'}</span>
          <span className="ml-auto">▾</span>
        </button>
        <div className="lg:flex lg:min-w-0 lg:flex-1 lg:items-center lg:justify-center">
          <div
            data-app-frame
            data-size={size}
            className={[
              // `@container/frame`: sheets take their place by the frame's width (SheetDock).
              '@container/frame [--app-h:calc(100dvh-2rem)] lg:relative lg:shrink-0 lg:overflow-hidden lg:border-[10px] lg:border-gray-900 lg:bg-gray-100 lg:shadow-2xl lg:[transform:translateZ(0)] dark:lg:border-gray-700 dark:lg:bg-gray-950',
              // --app-h: the app's height inside the frame (less its two 10px borders), for its sheets.
              size === 'phone'
                ? 'lg:h-[min(844px,calc(100dvh-3rem))] lg:w-[390px] lg:rounded-[2.25rem] lg:[--app-h:min(824px,calc(100dvh-4.25rem))]'
                : size === 'tablet'
                  ? 'lg:h-[min(1024px,calc(100dvh-3rem))] lg:w-[min(768px,100%)] lg:rounded-[1.75rem] lg:[--app-h:min(1004px,calc(100dvh-4.25rem))]'
                  : 'lg:h-[calc(100dvh-3rem)] lg:w-full lg:rounded-[1.5rem] lg:[--app-h:calc(100dvh-4.25rem)]',
            ].join(' ')}
          >
            <div className="lg:h-full lg:overflow-y-auto" data-app-scroll>
              <header className="sticky top-8 z-20 flex h-14 items-center gap-2 border-b border-gray-200 bg-white/90 px-4 backdrop-blur lg:top-0 dark:border-gray-800 dark:bg-gray-900/90">
                <Link to={user ? `/app/u/${encodeURIComponent(user)}/sites` : '/app'} className="flex items-center gap-2 font-semibold whitespace-nowrap text-gray-900 dark:text-white/90">
                  <span className="grid size-7 place-items-center rounded-lg bg-brand-600 text-xs font-bold text-white">FM</span>
                  Feed Mapper App Sim
                </Link>
                <div className="ml-auto flex items-center gap-2">
                  {user && <UserMenu user={user} />}
                  <ThemeButton />
                </div>
              </header>
              {/* A site's map uses the frame's whole width (its board grows by container queries, a phone
                  as before); every other page keeps its column. */}
              <main
                className={[
                  'mx-auto p-4 pb-24',
                  size === 'phone' ? 'max-w-xl' : siteMap ? '@container lg:p-6 lg:pb-24' : 'max-w-xl lg:max-w-5xl lg:p-6 lg:pb-24',
                ].join(' ')}
              >
                <Outlet />
              </main>
            </div>
          </div>
        </div>
        <aside className="hidden lg:block lg:h-full lg:w-[400px] lg:shrink-0">{panel}</aside>
      </div>
      {sheet && (
        <div className="fixed inset-0 z-50 flex flex-col justify-end bg-black/40 lg:hidden" onClick={() => setSheet(false)}>
          <div className="h-[85dvh] p-2" onClick={(e) => e.stopPropagation()}>
            <SimPanel user={user} site={site} run={run} portal={me?.portal_url} onClose={() => setSheet(false)} />
          </div>
        </div>
      )}
    </SimHintsProvider>
  );
}
