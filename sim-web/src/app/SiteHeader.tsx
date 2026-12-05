import { type ReactNode, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { appApi, type RunSummary } from '../api/app';
import { sim } from '../api/client';
import type { Site } from '../api/types';
import { BlockedBanner } from './Blocked';
import { useSite } from './SiteLayout';
import { ago, appBase, runStateLabel, toSettle, when, who } from './results';

/** A time for a tile: how long ago within a day, else its date and time without the year (12-04 00:58). */
const short = (iso: string) => (Date.now() - Date.parse(iso) < 86_400_000 ? ago(iso) : when(iso).slice(5, 16));

/** 'results' is the old Results tab's name, kept for pages that still say it: shown as Map. */
export type SiteTab = 'map' | 'runs' | 'results';

/** Which of the three tiles the page shows: the not-installed list, the runs, or the tails to settle. */
export type SiteTile = 'install' | 'measure' | 'settle' | null;

/**
 * The top of a site's pages in the app: back to the sites, the site's name, three tiles that say
 * where the site stands (① Install, ② Measure, ③ Settle: each opens what it counts), and Map · Runs.
 * The tiles are not steps to go through in order: a run can be made again at any time.
 */
export function SiteHeader({
  user,
  site,
  tab,
  tile = null,
  badge,
  refresh,
  banner = true,
}: {
  user: string;
  site: string;
  tab: SiteTab;
  /** The tile whose list the page shows now (outlined). */
  tile?: SiteTile;
  badge?: ReactNode;
  refresh?: unknown;
  /** Off when the page says it in its own box instead (BlockedBox). */
  banner?: boolean;
}) {
  const api = useMemo(() => appApi(user), [user]);
  const [rec, setRec] = useState<Site | null>(null);
  const [waiting, setWaiting] = useState<number | null>(null);
  const [last, setLast] = useState<RunSummary | null | undefined>(undefined);
  const { blocked, state, run } = useSite();
  useEffect(() => {
    // Again when the server answers again.
    if (blocked) return;
    sim
      .site(site)
      .then(setRec)
      .catch(() => undefined);
  }, [site, blocked]);
  const runState = run?.run.state;
  useEffect(() => {
    api
      .results(site, { user })
      .then((r) => setWaiting(toSettle(r.ends, user)))
      .catch(() => setWaiting(null));
    api
      .runs(site, { limit: 1 })
      .then((r) => setLast(r[0] ?? null))
      .catch(() => setLast(undefined));
  }, [api, site, user, refresh, runState]);

  const base = appBase(user, site);
  const tabs: [SiteTab, string, string][] = [
    ['map', 'Map', base],
    ['runs', 'Runs', `${base}/runs`],
  ];

  // ① Install: your tails with a device; the site's cable ends with one, of all its terminals.
  const ends = state?.cable_ends ?? [];
  const mine = ends.filter((c) => c.side === 'tail' && c.user?.id === user).length;
  const total = Math.max(rec?.terminals.length ?? 0, ends.length);
  const left = total - ends.length;
  // ② Measure: a run going (yours queued, with its place), else the last run.
  const active = state?.active_run;
  const queued = state?.queue.find((q) => q.user.id === user);
  const measure: { title: string; text: string; tone: 'brand' | 'plain' } = active
    ? { title: 'Measuring', text: `${active.user.id === user ? 'Your run' : `${who(active.user)}'s run`}${runState && run?.run.id === active.run_id ? ` · ${runStateLabel(runState)}` : ''}`, tone: 'brand' }
    : queued
      ? { title: 'Queued', text: `Your run · ${queued.position} in line`, tone: 'brand' }
      : last
        ? { title: 'Measure', text: `Last ${short(last.queued_at)} · ${last.user.id === user ? 'you' : who(last.user)}`, tone: 'plain' }
        : { title: 'Measure', text: last === null ? 'No run yet' : '…', tone: 'plain' };

  return (
    <div className="mb-3">
      <Link to={`/app/u/${encodeURIComponent(user)}/sites`} className="text-sm text-brand-600 hover:underline dark:text-brand-400">
        ‹ Sites
      </Link>
      <div className="flex items-center gap-2">
        <h1 className="truncate text-xl font-semibold text-gray-900 dark:text-white">{rec?.name ?? site}</h1>
        {badge}
      </div>
      <div className="font-mono text-xs text-gray-500 dark:text-gray-400">
        {site}
        {rec ? ` · ${rec.terminals.length} cable end${rec.terminals.length === 1 ? '' : 's'}` : ''}
      </div>
      <div className="mt-2.5 grid grid-cols-3 gap-1.5">
        <Tile
          to={`${base}?show=out`}
          on={tile === 'install'}
          done={total > 0 && left === 0}
          title="① Install"
          lines={[`Yours ${mine}`, `Site ${ends.length} / ${total}`]}
          hint={left > 0 ? `${left} cable end${left === 1 ? '' : 's'} without a device: open the list` : 'Every cable end has a device'}
        />
        <Tile to={`${base}/runs`} on={tile === 'measure'} live={measure.tone === 'brand'} title={`② ${measure.title}`} lines={[measure.text]} hint="Open the runs" />
        <Tile
          to={`${base}?show=settle`}
          on={tile === 'settle'}
          warn={!!waiting}
          title="③ Settle"
          lines={[waiting === null ? '…' : waiting ? `${waiting} of yours` : 'Nothing of yours']}
          hint="Your tails a run tested that are not settled yet: confirm, choose, or run again"
        />
      </div>
      <div className="mt-2 flex rounded-xl border border-gray-200 bg-gray-50 p-[3px] dark:border-gray-800 dark:bg-gray-900">
        {tabs.map(([k, label, to]) => (
          <Link
            key={k}
            to={to}
            className={[
              'flex-1 rounded-[9px] py-1.5 text-center text-sm',
              (tab === 'results' ? 'map' : tab) === k ? 'bg-white font-semibold text-gray-900 shadow-sm dark:bg-gray-800 dark:text-white' : 'text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200',
            ].join(' ')}
          >
            {label}
          </Link>
        ))}
      </div>
      {/* Signed out or no server: said on every site page, above what is still on screen. */}
      {banner && (
        <div className="mt-3 empty:hidden">
          <BlockedBanner user={user} />
        </div>
      )}
    </div>
  );
}

/** One of the three tiles: its title, a line or two of numbers; a tap opens what it counts. */
function Tile({
  to,
  on,
  title,
  lines,
  hint,
  done = false,
  live = false,
  warn = false,
}: {
  to: string;
  on: boolean;
  title: string;
  lines: string[];
  hint: string;
  done?: boolean;
  live?: boolean;
  warn?: boolean;
}) {
  return (
    <Link
      to={to}
      title={hint}
      className={[
        'min-w-0 rounded-xl border-[1.5px] px-2 py-1.5 text-[11px] leading-snug',
        warn
          ? 'border-warning-300 bg-warning-50 dark:border-warning-500/50 dark:bg-warning-500/10'
          : live
            ? 'border-brand-300 bg-brand-50 dark:border-brand-500/50 dark:bg-brand-500/10'
            : done
              ? 'border-success-300 bg-success-50 dark:border-success-500/40 dark:bg-success-500/10'
              : 'border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800',
        on ? 'ring-2 ring-brand-500 ring-offset-1 dark:ring-offset-gray-900' : '',
      ].join(' ')}
    >
      <b className="flex items-center gap-1 text-[13px] text-gray-900 dark:text-white">
        {live && <span className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-brand-500" />}
        <span className="truncate">{title}</span>
        {done && <span className="text-success-600 dark:text-success-400">✓</span>}
      </b>
      {lines.map((l) => (
        <span key={l} className={['block truncate', warn ? 'font-semibold text-warning-700 dark:text-warning-300' : 'text-gray-600 dark:text-gray-300'].join(' ')}>
          {l}
        </span>
      ))}
    </Link>
  );
}
