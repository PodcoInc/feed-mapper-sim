import { useState, type ReactNode } from 'react';
import { Link, NavLink, Outlet } from 'react-router-dom';
import { sim } from '../api/client';
import { shortWhen } from '../components/ui';
import { useSim } from '../context/SimContext';
import { LoginPage } from '../pages/LoginPage';
import { TraceDrawer } from '../trace/TraceDrawer';
import { ThemeButton } from './ThemeButton';
import { simVersion } from '../version';

/** 18 px line icons, drawn in the text colour. */
const Icon = ({ children }: { children: ReactNode }) => (
  <svg viewBox="0 0 24 24" className="h-[18px] w-[18px] shrink-0" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
    {children}
  </svg>
);

const NAV: { to: string; label: string; icon: ReactNode }[] = [
  {
    to: '/sites',
    label: 'Sites',
    icon: (
      <Icon>
        <path d="M12 21s-7-6.1-7-11.5A7 7 0 0 1 19 9.5C19 14.9 12 21 12 21z" />
        <circle cx="12" cy="9.5" r="2.5" />
      </Icon>
    ),
  },
  {
    to: '/sources',
    label: 'Signal sources',
    icon: (
      <Icon>
        <path d="M2 12c2-6 4-6 6 0s4 6 6 0 4-6 6 0 2 3 2 3" />
      </Icon>
    ),
  },
  {
    to: '/devices',
    label: 'Devices',
    icon: (
      <Icon>
        <rect x="6" y="6" width="12" height="12" rx="2" />
        <path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4" />
      </Icon>
    ),
  },
  {
    to: '/users',
    label: 'App users',
    icon: (
      <Icon>
        <circle cx="12" cy="8" r="4" />
        <path d="M4 21c0-4 4-6 8-6s8 2 8 6" />
      </Icon>
    ),
  },
];

const FOLD_KEY = 'feed_mapper_sim_nav_folded';
function readFolded(): boolean {
  try {
    return localStorage.getItem(FOLD_KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * The simulator's area, like the Feed Mapper Portal: sidebar and top bar. On a wide screen the
 * sidebar folds to its icons (☰ in the top bar, remembered); on a narrow one it slides in.
 */
export function Layout() {
  const { me, drawer, reloadMe } = useSim();
  const [open, setOpen] = useState(false);
  const [folded, setFolded] = useState(readFolded);
  const signedOut = me?.auth === 'on' && !me.name;
  const fold = (f: boolean) => {
    setFolded(f);
    try {
      localStorage.setItem(FOLD_KEY, f ? '1' : '0');
    } catch {
      // Remembered only while the page is open.
    }
  };
  // Folded: icons only, on a wide screen (the narrow-screen menu always shows the names).
  const short = folded ? 'lg:hidden' : '';
  const build = simVersion();
  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-950">
      {open && <div className="fixed inset-0 z-30 bg-gray-900/40 lg:hidden" onClick={() => setOpen(false)} />}
      <aside
        className={[
          'fixed inset-y-0 left-0 z-40 flex w-60 flex-col border-r border-gray-200 bg-white transition-[transform,width] dark:border-gray-800 dark:bg-gray-900',
          open ? 'translate-x-0' : '-translate-x-full lg:translate-x-0',
          folded ? 'lg:w-[72px]' : '',
        ].join(' ')}
      >
        <div className={['flex h-16 items-center gap-2 border-b border-gray-100 dark:border-gray-800', folded ? 'px-5 lg:justify-center lg:px-0' : 'px-5'].join(' ')}>
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-brand-500 text-sm font-bold text-white">FS</div>
          <span className={`text-base font-semibold whitespace-nowrap text-gray-800 dark:text-white/90 ${short}`}>Feed Mapper Simulator</span>
        </div>
        <nav className={['flex-1 space-y-1 p-3', signedOut ? 'invisible' : ''].join(' ')}>
          {NAV.map((n) => (
            <NavLink
              key={n.to}
              to={n.to}
              title={folded ? n.label : undefined}
              onClick={() => setOpen(false)}
              className={({ isActive }) => `menu-item ${isActive ? 'menu-item-active' : 'menu-item-inactive'} ${folded ? 'lg:justify-center lg:px-0' : ''}`}
            >
              {n.icon}
              <span className={`whitespace-nowrap ${short}`}>{n.label}</span>
            </NavLink>
          ))}
        </nav>
        {!signedOut && (
          <div className="border-t border-gray-100 p-3 dark:border-gray-800">
            <Link to="/app" target="_blank" rel="noreferrer" className={`menu-item menu-item-inactive ${folded ? 'lg:justify-center lg:px-0' : ''}`} title="The app, as a field user sees it">
              <Icon>
                <rect x="7" y="2" width="10" height="20" rx="2" />
                <path d="M11 18h2" />
              </Icon>
              <span className={`whitespace-nowrap ${short}`}>Open the app ↗</span>
            </Link>
            {/* The portal. Everyone sees it for now; later only admins will. */}
            {me?.portal_url && (
              <a
                href={`${me.portal_url.replace(/\/$/, '')}/`}
                target="_blank"
                rel="noreferrer"
                className={`menu-item menu-item-inactive ${folded ? 'lg:justify-center lg:px-0' : ''}`}
                title="The Feed Portal: the sites, runs and results on the mapper-server"
              >
                <Icon>
                  <rect x="3" y="4" width="18" height="14" rx="2" />
                  <path d="M8 21h8M12 18v3" />
                </Icon>
                <span className={`whitespace-nowrap ${short}`}>Open the portal ↗</span>
              </a>
            )}
          </div>
        )}
        {/* Which build this is, small, at the very bottom (as the portal's). Folded: the version alone. */}
        <div className={`px-6 pt-1 pb-3 font-mono text-[11px] text-gray-500 dark:text-gray-400 ${folded ? 'lg:px-0 lg:text-center' : ''}`} title="Version and commit of this build">
          <span className={short}>{build.full}</span>
          {folded && <span className="hidden lg:inline">{build.short}</span>}
        </div>
      </aside>
      <div className={['transition-[padding]', folded ? 'lg:pl-[72px]' : 'lg:pl-60'].join(' ')}>
        <header className="sticky top-0 z-20 flex h-16 items-center gap-3 border-b border-gray-200 bg-white/90 px-4 backdrop-blur dark:border-gray-800 dark:bg-gray-900/90">
          <button
            type="button"
            className="cursor-pointer rounded-lg p-2 text-gray-500 hover:bg-gray-100 lg:hidden dark:text-gray-400 dark:hover:bg-gray-800"
            onClick={() => setOpen(true)}
            aria-label="Open menu"
          >
            ☰
          </button>
          <button
            type="button"
            className="hidden cursor-pointer rounded-lg border border-gray-200 p-2 text-gray-500 hover:bg-gray-100 lg:block dark:border-gray-800 dark:text-gray-400 dark:hover:bg-gray-800"
            onClick={() => fold(!folded)}
            aria-label={folded ? 'Show the menu names' : 'Fold the menu to icons'}
            title={folded ? 'Show the menu names' : 'Fold the menu to icons'}
          >
            ☰
          </button>
          {me && me.target_ok === false ? (
            // mapper-server does not answer: said where every page shows it.
            <span className="truncate rounded-md bg-error-50 px-2 py-0.5 text-xs font-medium text-error-700 dark:bg-error-500/15 dark:text-error-300" title={me.target}>
              mapper-server not reachable{me.target_down_since ? ` since ${shortWhen(me.target_down_since)}` : ''}
            </span>
          ) : (
            <span className="truncate text-xs text-gray-500 dark:text-gray-400" title="The mapper-server this simulator talks to">
              {me ? `mapper-server: ${me.target}` : 'sim-server not reachable'}
            </span>
          )}
          <div className="ml-auto flex items-center gap-2">
            {me?.auth === 'on' && me.name && (
              // Who is signed in, where and as the portal's "Acting as" shows it: a label, then a box.
              <span className="flex items-center gap-2 text-sm">
                <span className="hidden text-gray-500 sm:inline dark:text-gray-400">Signed in as</span>
                <span className="flex items-center gap-2 rounded-lg border border-gray-300 px-3 py-1.5 dark:border-gray-700">
                  <span className="font-medium text-gray-800 dark:text-gray-100">{me.name}</span>
                  <button type="button" className="cursor-pointer text-xs text-brand-600 hover:underline dark:text-brand-400" onClick={() => void sim.logout().finally(reloadMe)} title="Sign out of the simulator">
                    Sign out
                  </button>
                </span>
              </span>
            )}
            <ThemeButton />
          </div>
        </header>
        <main className={['p-4 md:p-6', drawer.open ? 'pb-[46vh]' : 'pb-16'].join(' ')}>{signedOut ? <LoginPage onDone={reloadMe} /> : <Outlet />}</main>
      </div>
      {!signedOut && <TraceDrawer inset={folded ? 'lg:left-[72px]' : 'lg:left-60'} />}
    </div>
  );
}
