import { ColTitle } from '../../components/ui/rules';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import type { CableEnd } from '../../api/app';
import { sim } from '../../api/client';
import type { Site } from '../../api/types';
import { endBox, notInstalledEdge } from '../../app/cableEnd';
import { Amps } from '../../app/DeviceCard';
import { appBase } from '../../app/results';
import { BottomBar } from '../../app/BottomBar';
import { InstallOverlay } from './InstallPage';
import { SiteHeader } from '../../app/SiteHeader';
import { EndFilter, passesEndFilter, type EndFilterValue } from '../../app/EndFilter';
import { PhaseChip } from '../../app/PhaseChip';
import { NoDeviceIcon } from '../../app/NoDeviceIcon';
import { noDeviceTip } from '../../app/explain';
import { HeadIcon, TailIcon } from '../site/Workspace';
import { useSite } from '../../app/SiteLayout';

interface Item {
  id: string;
  name: string;
  side: 'head' | 'tail';
  end: CableEnd | null;
  phases: number | null;
}

/**
 * Install (F): the site as a small board, heads left and tails right, a card a cable end. The ones
 * without a device are dashed with a ＋ and come first; an installed one shows its device online and
 * its current now (orange when a clamped channel has none, under 2 A). A tap opens the install steps
 * (or the check of its device) as a sheet over this list; Done there opens the next cable end without
 * a device, or closes the sheet with the end just installed ringed. Done here goes back to the map. The cable ends come from the simulator's site (in the real app, the partner's
 * system names them).
 */
export default function InstallList() {
  const { user = '', site = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const d = useSite();
  const base = appBase(user, site);
  const [rec, setRec] = useState<Site | null>(null);
  useEffect(() => {
    if (d.blocked) return;
    sim
      .site(site)
      .then(setRec)
      .catch(() => undefined);
  }, [site, d.blocked]);

  // The end installed last (Done on its steps): ringed a few seconds here, and on the map after Done.
  const [last, setLast] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  useEffect(() => {
    const id = params.get('installed');
    if (!id) return;
    setLast(id);
    setFlash(id);
    setParams(
      (p) => {
        const n = new URLSearchParams(p);
        n.delete('installed');
        return n;
      },
      { replace: true },
    );
  }, [params, setParams]);
  useEffect(() => {
    if (!flash) return;
    const t = setTimeout(() => setFlash(null), 3000);
    return () => clearTimeout(t);
  }, [flash]);

  const items = useMemo<Item[]>(() => {
    const byExt = new Map((d.state?.cable_ends ?? []).map((c) => [c.external_id, c]));
    // Its phases: the cable end on mapper-server, else the one kept with no device on it, else the simulator's terminal.
    const keptByExt = new Map((d.state?.cable_ends_without_device ?? []).map((c) => [c.external_id, c]));
    const out: Item[] = (rec?.terminals ?? []).map((t) => ({
      id: t.id,
      name: t.name || t.id,
      side: t.side,
      end: byExt.get(t.id) ?? null,
      phases: byExt.get(t.id)?.phases ?? keptByExt.get(t.id)?.phases ?? t.phases ?? null,
    }));
    for (const c of d.state?.cable_ends ?? []) if (!out.some((e) => e.id === c.external_id)) out.push({ id: c.external_id, name: c.name, side: c.side, end: c, phases: c.phases ?? null });
    // One order, the board's (by name, numbers as numbers), installed or not: a card never jumps.
    return out.sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
  }, [rec, d.state]);
  const installed = items.filter((e) => e.end).length;
  const [filter, setFilter] = useState<EndFilterValue>({ q: '', phases: null });
  const total = items.length;

  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!flash) return;
    listRef.current?.querySelector<HTMLElement>(`[data-end="${CSS.escape(flash)}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [flash, items]);

  const card = (e: Item) => {
    const dev = e.end ? d.state?.devices.find((x) => x.device_id === e.end!.device_id) : undefined;
    // Its steps open over this list (the address keeps the list under the sheet).
    const to = e.end ? `?mac=${encodeURIComponent(e.end.device_id)}` : `?end=${encodeURIComponent(e.id)}`;
    const ring = e.id === flash ? 'ring-2 ring-brand-500 ring-offset-1 dark:ring-offset-gray-900' : '';
    if (!e.end)
      return (
        <Link
          key={e.id}
          to={to}
          data-end={e.id}
          // Its side's look, as on the map (head: blue bar on the left, tail: orange on the right, on its
          // tint); not installed: a dashed edge and the words, never a grey or faded card.
          className={`flex items-center gap-2 px-2.5 py-1.5 hover:shadow-md ${endBox(e.side)} ${notInstalledEdge(e.side)} ${ring}`}
        >
          <span className="min-w-0 flex-1">
            {/* The name whole on its own line (never cut); its phases and "not installed" under it. */}
            <span className="flex min-w-0 items-center gap-1">
              {e.side === 'head' ? <HeadIcon /> : <TailIcon />}
              <b className="min-w-0 text-sm break-words text-gray-900 dark:text-white">{e.name}</b>
              <NoDeviceIcon title={noDeviceTip(false)} />
            </span>
            <span className="flex flex-wrap items-center gap-x-1.5 text-[11px] text-gray-600 dark:text-gray-300">
              <PhaseChip phases={e.phases} />
              not installed
            </span>
          </span>
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-brand-600 text-lg leading-none font-semibold text-white">＋</span>
        </Link>
      );
    return (
      <Link
        key={e.id}
        to={to}
        data-end={e.id}
        className={['block px-2.5 py-1.5 hover:shadow-md', endBox(e.side), ring].join(' ')}
      >
        <span className="flex items-center gap-1">
          {e.side === 'head' ? <HeadIcon /> : <TailIcon />}
          <b className="min-w-0 flex-1 text-sm break-words text-gray-900 dark:text-white">{e.name}</b>
          <Amps dev={dev} say />
        </span>
        <span className="flex items-center gap-1 text-[11px] text-gray-600 dark:text-gray-300">
          <PhaseChip phases={e.phases} />
          <span className={['h-1.5 w-1.5 shrink-0 rounded-full', dev?.online ? 'bg-success-500' : 'bg-gray-300 dark:bg-gray-600'].join(' ')} />
          <span className="truncate">{dev?.online ? (dev.name ?? dev.device_id) : 'Offline'}</span>
        </span>
      </Link>
    );
  };

  // The one way in to install (the site page's + Install): a long site's end found by name or phases.
  const kinds = [...new Set(items.map((e) => e.phases).filter((n): n is number => !!n))].sort();
  const shown = items.filter((e) => passesEndFilter(filter, e));
  const heads = shown.filter((e) => e.side === 'head');
  const tails = shown.filter((e) => e.side === 'tail');
  return (
    <div className="mx-auto max-w-xl pb-28">
      <SiteHeader user={user} site={site} title="Install" back={{ to: base, label: 'Map' }} history={false} />
      <div className="mb-3 flex items-center gap-3">
        <Ring done={installed} total={total} />
        <div>
          <b className="text-lg text-gray-900 dark:text-white">
            {installed} / {total} installed
          </b>
          <div className="text-sm text-gray-500 dark:text-gray-400">
            {total - installed ? `${total - installed} cable end${total - installed === 1 ? '' : 's'} without a device: tap ＋ to install` : 'Every cable end has a device'}
          </div>
        </div>
      </div>
      <EndFilter value={filter} onChange={setFilter} kinds={kinds} shown={shown.length} total={total} />
      {shown.length === 0 && <p className="text-sm text-gray-600 dark:text-gray-300">No cable end matches.</p>}
      <div ref={listRef} className="grid grid-cols-2 gap-x-3">
        {[
          ['Heads', heads],
          ['Tails', tails],
        ].map(([label, list]) => (
          <div key={label as string} className="min-w-0 space-y-1.5">
            <ColTitle main={label as string} sub="current now" />
            {(list as Item[]).map(card)}
          </div>
        ))}
      </div>
      <BottomBar hidden={!!(params.get('end') || params.get('mac'))} primary={{ label: 'Done, back to the map', to: last ? `${base}?installed=${encodeURIComponent(last)}` : base }} />
      <InstallOverlay />
    </div>
  );
}

/** How many of the site's cable ends have a device, as a ring. */
function Ring({ done, total }: { done: number; total: number }) {
  const r = 20;
  const len = 2 * Math.PI * r;
  const part = total ? done / total : 0;
  return (
    <svg viewBox="0 0 48 48" className="h-12 w-12 shrink-0 -rotate-90">
      <circle cx="24" cy="24" r={r} fill="none" strokeWidth="6" className="stroke-gray-200 dark:stroke-gray-700" />
      <circle cx="24" cy="24" r={r} fill="none" strokeWidth="6" strokeLinecap="round" className="stroke-success-500" strokeDasharray={`${len * part} ${len}`} />
    </svg>
  );
}
