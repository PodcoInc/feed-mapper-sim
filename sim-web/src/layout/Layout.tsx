import { NavLink, Outlet } from 'react-router-dom';
import { useSim } from '../context/SimContext';
import { useTheme } from '../context/ThemeContext';
import { LoginPage } from '../pages/LoginPage';
import { TraceDrawer } from '../trace/TraceDrawer';
import { sim } from '../api/client';

const NAV = [
  { to: '/', label: 'App users', end: true },
  { to: '/sites', label: 'Sites' },
  { to: '/devices', label: 'Devices' },
  { to: '/sources', label: 'Signal sources' },
];

export function Layout() {
  const { me, drawer, reloadMe } = useSim();
  const signedOut = me?.auth === 'on' && !me.name;
  const { theme, toggle } = useTheme();
  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-20 border-b border-gray-200 bg-white/90 backdrop-blur dark:border-gray-800 dark:bg-gray-900/90">
        <div className="flex items-center gap-6 px-6 py-3">
          <span className="text-base font-semibold text-gray-900 dark:text-white">Feed Mapper Sim</span>
          <nav className={['flex gap-1', signedOut ? 'invisible' : ''].join(' ')}>
            {NAV.map((n) => (
              <NavLink
                key={n.to}
                to={n.to}
                end={'end' in n}
                className={({ isActive }) =>
                  [
                    'rounded-lg px-3 py-1.5 text-sm font-medium',
                    isActive
                      ? 'bg-brand-50 text-brand-700 dark:bg-brand-500/[0.12] dark:text-brand-400'
                      : 'text-gray-700 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-800',
                  ].join(' ')
                }
              >
                {n.label}
              </NavLink>
            ))}
          </nav>
          <span className="ml-auto text-xs text-gray-500 dark:text-gray-400" title="The mapper-server this simulator talks to">
            {me ? `mapper-server: ${me.target}` : 'sim-server not reachable'}
          </span>
          {me?.auth === 'on' && me.name && (
            <button
              type="button"
              className="cursor-pointer text-xs text-gray-600 hover:underline dark:text-gray-300"
              onClick={() => void sim.logout().finally(reloadMe)}
              title="Sign out of the simulator"
            >
              {me.name} · sign out
            </button>
          )}
          <button
            type="button"
            onClick={toggle}
            className="cursor-pointer rounded-lg p-2 text-gray-500 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-gray-800"
            aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
          >
            {theme === 'dark' ? '☀' : '☾'}
          </button>
        </div>
      </header>
      <main className={['px-6 py-6', drawer.open ? 'pb-[46vh]' : 'pb-16'].join(' ')}>
        {signedOut ? <LoginPage onDone={reloadMe} /> : <Outlet />}
      </main>
      {!signedOut && <TraceDrawer />}
    </div>
  );
}
