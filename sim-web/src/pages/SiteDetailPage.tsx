import { CopyButton } from '../components/ui/CopyButton';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { errorText, sim } from '../api/client';
import type { AppUser, Site, SiteDomain } from '../api/types';
import { when } from '../app/results';
import { ErrorBanner, inputClass, Spinner } from '../components/ui';
import { useConfirm } from '../components/ui/Confirm';
import { useSim } from '../context/SimContext';
import { useSources } from '../context/useSources';
import { SiteRuns } from './site/SiteRuns';
import { SiteSummary } from './site/SiteSummary';
import { Workspace } from './site/Workspace';

export type SiteTab = 'summary' | 'map' | 'runs';

/** The tab in the address: ?tab=map (the old ?tab=workspace too) or ?tab=runs; else Overview. */
export const tabOf = (t: string | null): SiteTab => (t === 'runs' ? 'runs' : t === 'map' || t === 'workspace' ? 'map' : 'summary');

/** The links across (Portal ↗, App ↗): one violet look, as the mockup's. */
const ACROSS =
  'inline-flex h-8 items-center rounded-lg border border-violet-200 bg-violet-50 px-2.5 text-[13px] font-semibold text-violet-700 hover:bg-violet-100 dark:border-violet-500/40 dark:bg-violet-500/15 dark:text-violet-300 dark:hover:bg-violet-500/25';
const ICON_BTN =
  'flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-gray-200 bg-white text-sm text-gray-600 hover:border-brand-500 hover:text-brand-600 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-300';

/**
 * One site (design §6, §10), the right side of the Sites page. Its header: the site (a list to
 * switch to another), ✎ to rename it in place, whether it is on the portal, the links across, and
 * ⋯ (Rename, Delete site…); under it the id and what is on the site. Then the tabs: Overview (what
 * a run should find beside the portal's results, how the runs went), Map (the terminals and lines,
 * edited here) and Runs. No "‹ Sites": the list is on the left.
 */
export function SiteDetail({
  site,
  sites,
  tab,
  switcher,
  onShowList,
  onSwitch,
  onSaved,
  onDeleted,
}: {
  site: Site;
  sites: Site[];
  tab: SiteTab;
  switcher: boolean;
  /** With switcher: show the folded-away site list. */
  onShowList?: () => void;
  onSwitch: (id: string) => void;
  onSaved: (s: Site) => void;
  onDeleted: () => void;
}) {
  const id = site.external_id;
  const [params, setParams] = useSearchParams();
  // Where on the site the page is: a tail lit up on the map, a run opened on the Runs tab.
  const tail = tab === 'map' ? params.get('tail') : null;
  const run = tab === 'runs' ? params.get('run') : null;
  // That tail's cable end id on mapper-server (the portal and the app open a tail by it).
  const [tailEnd, setTailEnd] = useState<string | null>(null);
  useEffect(() => {
    setTailEnd(null);
    if (!tail) return;
    sim
      .siteResults(id)
      .then((r) => setTailEnd(r.ends.find((e) => e.cable_end.side === 'tail' && e.cable_end.external_id === tail)?.cable_end.id ?? null))
      .catch(() => setTailEnd(null));
  }, [id, tail]);
  const [domain, setDomain] = useState<SiteDomain | null>(null);
  const { sources } = useSources();
  const { devices, me } = useSim();
  const deviceList = useMemo(() => [...devices.values()], [devices]);
  const confirm = useConfirm();
  const [error, setError] = useState<string | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(site.name);
  const [menu, setMenu] = useState(false);
  const menuRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    sim
      .siteDomain(id)
      .then(setDomain)
      .catch(() => setDomain(null));
  }, [id]);
  useEffect(() => setName(site.name), [site.name]);
  // The menu closes on a click anywhere else.
  useEffect(() => {
    if (!menu) return;
    const close = (e: PointerEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setMenu(false);
    };
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, [menu]);

  const save = async () => {
    setRenaming(false);
    const n = name.trim();
    if (!n || n === site.name) return setName(site.name);
    try {
      onSaved(await sim.updateSite(id, { name: n }));
    } catch (e) {
      setError(errorText(e));
      setName(site.name);
    }
  };
  const remove = async () => {
    setMenu(false);
    // Devices still assigned there on mapper-server: they come off first (the sim-server refuses).
    const d = await sim.siteDomain(id).catch(() => null);
    if (d?.exists && d.devices > 0) {
      await confirm({
        title: `Site ${id} cannot be deleted yet`,
        message: `${d.devices} device${d.devices === 1 ? ' is' : 's are'} still assigned to ${id} on mapper-server: take ${d.devices === 1 ? 'it' : 'them'} off first.`,
        cancelOnly: true,
      });
      return;
    }
    const ok = await confirm({
      title: `Delete site ${id}?`,
      message: "Only the simulator's record goes: on the portal the site, its devices and results stay.",
      confirm: 'Delete',
      danger: true,
    });
    if (!ok) return;
    try {
      await sim.deleteSite(id);
      onDeleted();
    } catch (e) {
      setError(errorText(e));
    }
  };

  // As the portal's site tabs: only the chosen one bold, its underline on the divider.
  const tabClass = (on: boolean) =>
    [
      '-mb-px cursor-pointer px-3 py-2 text-sm whitespace-nowrap',
      on ? 'border-b-2 border-brand-500 font-medium text-brand-600 dark:text-brand-400' : 'text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200',
    ].join(' ');
  const heads = site.terminals.filter((t) => t.side === 'head').length;
  const meta = [
    domain?.exists ? `config v${domain.config_version}` : null,
    domain?.exists ? `${domain.devices} device${domain.devices === 1 ? '' : 's'}` : null,
    `${site.terminals.length} cable end${site.terminals.length === 1 ? '' : 's'} (${heads} head · ${site.terminals.length - heads} tail)`,
    `made ${when(site.created_at)}`,
    'every app user may enter it',
  ].filter(Boolean);
  const portal = me?.portal_url ? `${me.portal_url.replace(/\/$/, '')}/domains/${encodeURIComponent(id)}` : null;
  // Portal ↗ opens the same place: the site's overview, its map, its runs or the run opened here.
  // A tail lit up on the map opens the portal's map on that tail (?end=, its cable end id).
  const portalHere = !portal
    ? null
    : tab === 'runs' && run
      ? `${me!.portal_url.replace(/\/$/, '')}/runs/${encodeURIComponent(run)}`
      : tab === 'runs'
        ? `${portal}/runs`
        : tab === 'map' && tailEnd
          ? `${portal}/map?end=${encodeURIComponent(tailEnd)}`
          : tab === 'map'
            ? `${portal}/map`
            : portal;
  // App ↗ opens the site as an app user (with the tail's sheet when one is lit up).
  const appHere = (user: string) => `/app/u/${encodeURIComponent(user)}/sites/${encodeURIComponent(id)}${tailEnd ? `?tail=${encodeURIComponent(tailEnd)}` : ''}`;

  return (
    <div className="rounded-2xl border border-gray-200 bg-white dark:border-gray-800 dark:bg-gray-900">
      <div className="px-4 pt-3.5 md:px-5">
        <div className="flex flex-wrap items-center gap-2">
          {switcher && onShowList && (
            <button type="button" title="Show the list of sites" onClick={onShowList} className={ICON_BTN}>
              ☰
            </button>
          )}
          {renaming ? (
            <input
              autoFocus
              aria-label="Site name"
              className={`${inputClass} w-64 py-1 text-base font-semibold`}
              value={name}
              onChange={(e) => setName(e.target.value)}
              onBlur={() => void save()}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void save();
                if (e.key === 'Escape') {
                  setName(site.name);
                  setRenaming(false);
                }
              }}
              title="Saved on Enter or when you leave the field; Esc keeps the name"
            />
          ) : (
            <select
              className={`${inputClass} w-auto max-w-[18rem] py-1 text-base font-semibold`}
              value={id}
              onChange={(e) => onSwitch(e.target.value)}
              aria-label="Site"
              title="Switch to another site"
            >
              {sites.map((s) => (
                <option key={s.external_id} value={s.external_id}>
                  {s.name || s.external_id}
                </option>
              ))}
            </select>
          )}
          {!renaming && (
            <button type="button" className={ICON_BTN} title="Rename the site" aria-label="Rename the site" onClick={() => setRenaming(true)}>
              ✎
            </button>
          )}
          {domain === null || me?.target_ok === false ? (
            <span
              className="inline-flex items-center gap-1.5 rounded-full bg-error-50 px-2.5 py-0.5 text-xs font-semibold text-error-700 dark:bg-error-500/15 dark:text-error-300"
              title="mapper-server does not answer: what is shown may be out of date"
            >
              <span className="size-1.5 rounded-full bg-error-500" />
              Cannot reach mapper-server
            </span>
          ) : domain.exists ? null : (
            // Only the exceptions are said (as in the site list): a site on the portal needs no word.
            <span
              className="inline-flex items-center gap-1.5 rounded-full bg-warning-50 px-2.5 py-0.5 text-xs font-semibold text-warning-700 dark:bg-warning-500/15 dark:text-warning-400"
              title="It is on the portal once the app installs its first device"
            >
              <span className="size-1.5 rounded-full bg-warning-500" />
              Not on the portal yet
            </span>
          )}
          <span className="ml-auto flex items-center gap-1.5">
            {portal && domain && !domain.exists && (
              <span
                className="inline-flex h-8 cursor-not-allowed items-center rounded-lg border border-gray-200 bg-gray-100 px-2.5 text-[13px] font-semibold text-gray-500 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-400"
                title="Not on the portal yet: it is there once the app installs the site's first device"
                aria-disabled
              >
                Portal ↗
              </span>
            )}
            {domain?.exists && portal && (
              <a
                className={ACROSS}
                href={portalHere ?? portal}
                target="_blank"
                rel="noreferrer"
                title={tail && tailEnd ? `${tail} on the Feed Portal's map` : run ? 'This run on the Feed Portal' : 'This site on the Feed Portal, the same tab'}
              >
                Portal ↗
              </a>
            )}
            <AppMenu here={appHere} tail={tailEnd ? tail : null} />
            <span ref={menuRef} className="relative">
              <button type="button" className={ICON_BTN} title="More" aria-label="More" aria-expanded={menu} onClick={() => setMenu((m) => !m)}>
                ⋯
              </button>
              {menu && (
                <span className="absolute top-9 right-0 z-30 flex w-44 flex-col rounded-xl border border-gray-200 bg-white p-1 shadow-lg dark:border-gray-700 dark:bg-gray-900">
                  <button
                    type="button"
                    className="cursor-pointer rounded-md px-2.5 py-1.5 text-left text-sm text-gray-800 hover:bg-gray-100 dark:text-gray-100 dark:hover:bg-gray-800"
                    onClick={() => {
                      setMenu(false);
                      setRenaming(true);
                    }}
                  >
                    Rename
                  </button>
                  <button
                    type="button"
                    className="cursor-pointer rounded-md bg-error-50 px-2.5 py-1.5 text-left text-sm font-semibold text-error-700 hover:bg-error-100 dark:bg-error-500/15 dark:text-error-300 dark:hover:bg-error-500/25"
                    onClick={() => void remove()}
                  >
                    Delete site…
                  </button>
                </span>
              )}
            </span>
          </span>
        </div>
        {/* The id (copied with one click) and what is on the site. */}
        <div className="mt-1 flex flex-wrap items-center gap-x-1.5 text-xs text-gray-500 dark:text-gray-400">
          <span className="font-mono">{id}</span>
          <CopyButton text={id} label="Copy site id" />
          {meta.map((m) => (
            <span key={m}>· {m}</span>
          ))}
        </div>
        {error && (
          <div className="mt-2">
            <ErrorBanner onClose={() => setError(null)}>{error}</ErrorBanner>
          </div>
        )}
      </div>
      <div className="mt-2 flex gap-1 overflow-x-auto overflow-y-hidden border-b border-gray-200 px-3 md:px-4 dark:border-gray-800">
        <button type="button" className={tabClass(tab === 'summary')} onClick={() => setParams({})}>
          Overview
        </button>
        <button type="button" className={tabClass(tab === 'map')} onClick={() => setParams({ tab: 'map' })} title="The site's terminals and the lines on them: edit them here">
          Map <span className="ml-0.5 text-[11px] font-normal text-gray-500 dark:text-gray-400">editing</span>
        </button>
        <button type="button" className={tabClass(tab === 'runs')} onClick={() => setParams({ tab: 'runs' })}>
          Runs
        </button>
      </div>
      <div className="p-4 md:p-5">
        {tab === 'summary' && <SiteSummary key={id} site={site} devices={deviceList} names={domain?.names} portal={domain?.exists ? portal : null} />}
        {tab === 'map' && (sources ? <Workspace key={id} site={site} sources={sources} devices={deviceList} onSaved={onSaved} /> : <Spinner />)}
        {tab === 'runs' && <SiteRuns site={site} />}
      </div>
    </div>
  );
}

const LAST_USER = 'feed_mapper_sim_app_open_as';

/**
 * App ↗: the app needs a user, so a click lists the app users who hold a token (the one picked
 * last first, remembered); a pick opens the app as them on this site (on the tail lit up, if any).
 */
function AppMenu({ here, tail }: { here: (user: string) => string; tail: string | null }) {
  const [open, setOpen] = useState(false);
  const [users, setUsers] = useState<AppUser[] | null>(null);
  const box = useRef<HTMLSpanElement>(null);
  const last = (() => {
    try {
      return localStorage.getItem(LAST_USER);
    } catch {
      return null;
    }
  })();
  useEffect(() => {
    if (!open) return;
    sim
      .users()
      .then(setUsers)
      .catch(() => setUsers([]));
    const close = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, [open]);
  const signedIn = (users ?? [])
    .filter((u) => u.token && Date.parse(u.token.expires_at) > Date.now())
    .sort((a, b) => (a.id === last ? -1 : b.id === last ? 1 : a.name.localeCompare(b.name, undefined, { numeric: true })));
  const pick = (id: string) => {
    try {
      localStorage.setItem(LAST_USER, id);
    } catch {
      // Remembered only while the page is open.
    }
    setOpen(false);
  };
  return (
    <span ref={box} className="relative">
      <button type="button" className={ACROSS} aria-expanded={open} onClick={() => setOpen((o) => !o)} title="Open this site in the app as an app user">
        App ↗
      </button>
      {open && (
        <span className="absolute top-9 right-0 z-30 flex max-h-80 w-64 flex-col overflow-y-auto rounded-xl border border-gray-200 bg-white p-1 shadow-lg dark:border-gray-700 dark:bg-gray-900">
          <span className="px-2.5 pt-1.5 pb-1 text-[11px] text-gray-500 dark:text-gray-400">{tail ? `Open ${tail} in the app as` : 'Open this site in the app as'}</span>
          {users === null ? (
            <span className="px-2.5 py-1.5 text-sm text-gray-500 dark:text-gray-400">Reading app users…</span>
          ) : signedIn.length === 0 ? (
            <span className="px-2.5 py-1.5 text-sm text-gray-700 dark:text-gray-200">
              No app user has a token:{' '}
              <Link to="/users" className="font-semibold text-brand-600 hover:underline dark:text-brand-400" onClick={() => setOpen(false)}>
                get one on App users ›
              </Link>
            </span>
          ) : (
            signedIn.map((u) => (
              <a
                key={u.id}
                href={here(u.id)}
                target="_blank"
                rel="noreferrer"
                onClick={() => pick(u.id)}
                className={[
                  'flex items-center gap-2 rounded-md px-2.5 py-1.5 text-sm hover:bg-gray-100 dark:hover:bg-gray-800',
                  u.id === last ? 'font-semibold text-brand-700 dark:text-brand-300' : 'text-gray-800 dark:text-gray-100',
                ].join(' ')}
              >
                Open as {u.name}
                <span className="ml-auto font-mono text-[11px] font-normal text-gray-500 dark:text-gray-400">{u.id}</span>
              </a>
            ))
          )}
        </span>
      )}
    </span>
  );
}
