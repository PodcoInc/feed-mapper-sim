import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import type { CableEnd } from '../../api/app';
import { sim } from '../../api/client';
import type { Site } from '../../api/types';
import { endBox } from '../../app/cableEnd';
import { Amps } from '../../app/DeviceCard';
import { appBase } from '../../app/results';
import { SiteHeader } from '../../app/SiteHeader';
import { useSite } from '../../app/SiteLayout';

interface Item {
  id: string;
  name: string;
  side: 'head' | 'tail';
  end: CableEnd | null;
}

/**
 * Install (F): the site as a small board, heads left and tails right, a card a cable end. The ones
 * without a device are dashed with a ＋ and come first; an installed one shows its device online and
 * its current now (orange when a clamped channel has none, under 2 A). A tap opens the install steps
 * (or the check of its device); Done there comes back here, the end just installed ringed. Done here
 * goes back to the map. The cable ends come from the simulator's site (in the real app, the partner's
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
    const out: Item[] = (rec?.terminals ?? []).map((t) => ({ id: t.id, name: t.name || t.id, side: t.side, end: byExt.get(t.id) ?? null }));
    for (const c of d.state?.cable_ends ?? []) if (!out.some((e) => e.id === c.external_id)) out.push({ id: c.external_id, name: c.name, side: c.side, end: c });
    // Without a device first, then the board's order.
    return out.sort((a, b) => Number(!!a.end) - Number(!!b.end) || a.id.localeCompare(b.id, undefined, { numeric: true }));
  }, [rec, d.state]);
  const installed = items.filter((e) => e.end).length;
  const total = items.length;

  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!flash) return;
    listRef.current?.querySelector<HTMLElement>(`[data-end="${CSS.escape(flash)}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [flash, items]);

  const card = (e: Item) => {
    const dev = e.end ? d.state?.devices.find((x) => x.device_id === e.end!.device_id) : undefined;
    const to = e.end ? `${base}/install?mac=${encodeURIComponent(e.end.device_id)}` : `${base}/install?end=${encodeURIComponent(e.id)}`;
    const ring = e.id === flash ? 'ring-2 ring-brand-500 ring-offset-1 dark:ring-offset-gray-900' : '';
    if (!e.end)
      return (
        <Link
          key={e.id}
          to={to}
          data-end={e.id}
          className={`flex items-center gap-2 rounded-lg border-[1.5px] border-dashed border-gray-400 bg-white px-2.5 py-1.5 hover:border-brand-500 dark:border-gray-500 dark:bg-gray-900 ${ring}`}
        >
          <span className="min-w-0 flex-1">
            <b className="block truncate text-sm text-gray-900 dark:text-white">{e.name}</b>
            <span className="text-[11px] text-gray-500 dark:text-gray-400">not installed</span>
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
        <span className="flex items-baseline gap-1">
          <b className="min-w-0 flex-1 truncate text-sm text-gray-900 dark:text-white">{e.name}</b>
          <Amps dev={dev} say />
        </span>
        <span className="flex items-center gap-1 text-[11px] text-gray-600 dark:text-gray-300">
          <span className={['h-1.5 w-1.5 shrink-0 rounded-full', dev?.online ? 'bg-success-500' : 'bg-gray-300 dark:bg-gray-600'].join(' ')} />
          <span className="truncate">{dev?.online ? (dev.name ?? dev.device_id) : 'offline'}</span>
        </span>
      </Link>
    );
  };

  const heads = items.filter((e) => e.side === 'head');
  const tails = items.filter((e) => e.side === 'tail');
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
      <div ref={listRef} className="grid grid-cols-2 gap-x-3">
        {[
          ['Heads', heads],
          ['Tails', tails],
        ].map(([label, list]) => (
          <div key={label as string} className="min-w-0 space-y-1.5">
            <div className="text-[10px] font-semibold tracking-wide text-gray-500 uppercase dark:text-gray-400">{label as string} · current now</div>
            {(list as Item[]).map(card)}
          </div>
        ))}
      </div>
      <div className="app-bar fixed inset-x-0 bottom-0 z-20 border-t border-gray-200 bg-white px-4 py-3 dark:border-gray-800 dark:bg-gray-900">
        <div className="mx-auto max-w-xl">
          <Link
            to={last ? `${base}?installed=${encodeURIComponent(last)}` : base}
            className="flex w-full items-center justify-center rounded-xl border-[1.5px] border-brand-500 py-3 text-base font-semibold text-brand-600 hover:bg-brand-50 dark:text-brand-400 dark:hover:bg-brand-500/10"
          >
            Done, back to the map
          </Link>
        </div>
      </div>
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
