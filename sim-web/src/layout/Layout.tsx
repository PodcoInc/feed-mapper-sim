import { useState } from 'react';
import { Link, NavLink, Outlet } from 'react-router-dom';
import { sim } from '../api/client';
import { useSim } from '../context/SimContext';
import { LoginPage } from '../pages/LoginPage';
import { TraceDrawer } from '../trace/TraceDrawer';
import { ThemeButton } from './ThemeButton';

const NAV = [
  { to: '/sites', label: 'Sites' },
  { to: '/sources', label: 'Signal sources' },
  { to: '/devices', label: 'Devices' },
  { to: '/users', label: 'App users' },
];

/** The simulator's area, like the portal's Feed Mapping: sidebar and top bar. */
export function Layout() {
  const { me, drawer, reloadMe } = useSim();
  const [open, setOpen] = useState(false);
  const signedOut = me?.auth === 'on' && !me.name;
  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-950">
      {open && <div className="fixed inset-0 z-30 bg-gray-900/40 lg:hidden" onClick={() => setOpen(false)} />}
      <aside
        className={[
          'fixed inset-y-0 left-0 z-40 flex w-60 flex-col border-r border-gray-200 bg-white transition-transform dark:border-gray-800 dark:bg-gray-900',
          open ? 'translate-x-0' : '-translate-x-full lg:translate-x-0',
        ].join(' ')}
      >
        <div className="flex h-16 items-center gap-2 border-b border-gray-100 px-5 dark:border-gray-800">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand-500 text-sm font-bold text-white">FS</div>
          <span className="text-base font-semibold text-gray-800 dark:text-white/90">Feed Mapper Sim</span>
        </div>
        <nav className={['flex-1 space-y-1 p-3', signedOut ? 'invisible' : ''].join(' ')}>
          {NAV.map((n) => (
            <NavLink key={n.to} to={n.to} onClick={() => setOpen(false)} className={({ isActive }) => `menu-item ${isActive ? 'menu-item-active' : 'menu-item-inactive'}`}>
              {n.label}
            </NavLink>
          ))}
        </nav>
        {!signedOut && (
          <div className="border-t border-gray-100 p-3 dark:border-gray-800">
            <Link to="/app" className="menu-item menu-item-inactive" title="The app, as a field user sees it">
              Open the app →
            </Link>
          </div>
        )}
      </aside>
      <div className="lg:pl-60">
        <header className="sticky top-0 z-20 flex h-16 items-center gap-3 border-b border-gray-200 bg-white/90 px-4 backdrop-blur dark:border-gray-800 dark:bg-gray-900/90">
          <button
            type="button"
            className="rounded-lg p-2 text-gray-500 hover:bg-gray-100 lg:hidden dark:text-gray-400 dark:hover:bg-gray-800"
            onClick={() => setOpen(true)}
            aria-label="Open menu"
          >
            ☰
          </button>
          <span className="truncate text-xs text-gray-500 dark:text-gray-400" title="The mapper-server this simulator talks to">
            {me ? `mapper-server: ${me.target}` : 'sim-server not reachable'}
          </span>
          <div className="ml-auto flex items-center gap-2">
            {me?.auth === 'on' && me.name && (
              <button type="button" className="cursor-pointer text-xs text-gray-600 hover:underline dark:text-gray-300" onClick={() => void sim.logout().finally(reloadMe)} title="Sign out of the simulator">
                Tester: {me.name} · sign out
              </button>
            )}
            <ThemeButton />
          </div>
        </header>
        <main className={['p-4 md:p-6', drawer.open ? 'pb-[46vh]' : 'pb-16'].join(' ')}>{signedOut ? <LoginPage onDone={reloadMe} /> : <Outlet />}</main>
      </div>
      {!signedOut && <TraceDrawer inset="lg:left-60" />}
    </div>
  );
}
