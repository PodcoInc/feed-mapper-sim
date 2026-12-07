import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { AppError, type DeviceView, type ResultRow } from '../../api/app';
import { endBox, idleBox } from '../../app/cableEnd';
import { Amps, CardColumns, cardNames, DeviceCard, type CardLook } from '../../app/DeviceCard';
import { appErrorNode } from '../../app/ErrorText';
import { appBase, who } from '../../app/results';
import { Sheet } from '../../app/Sheet';
import { useSite } from '../../app/SiteLayout';
import { notReadySentences } from '../../app/startCheck';
import { useTokenRenewed } from '../../app/UserBar';
import { Button, ErrorBanner } from '../../components/ui';

/** A device by its cable ends' names (CB-2 / CB-3), else its own name or MAC. */
export const endNames = cardNames;

/** 1st, 2nd, 3rd, 4th… */
export const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')}`;

/**
 * Measure (B), a sheet over the map: which of my tails this run takes (all mine, or only those not settled yet, said in
 * devices: a run takes devices, and every tail on a device is measured with it), the site's devices
 * as named cards in two columns (heads, tails): the ones that need a look first, then the tails this
 * run takes (blue), then the others (grey). Only what the server refuses stops it (red): no head
 * device, no tail chosen, a head or a chosen tail offline.
 */
export default function StartSheet({ onClose }: { onClose: () => void }) {
  const { user = '', site = '' } = useParams();
  const navigate = useNavigate();
  const d = useSite();
  const base = appBase(user, site);
  const state = d.state;
  const [results, setResults] = useState<ResultRow[] | null>(null);
  const [only, setOnly] = useState(false);
  // Opened from a tail's "Measure again" (?dev=): only that tail's device, until another choice is tapped.
  const [params] = useSearchParams();
  const [pinned, setPinned] = useState<string | null>(params.get('dev'));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ReactNode>(null);
  const loadResults = useCallback(() => {
    d.api
      .results(site, { user })
      .then((r) => setResults(r.ends))
      .catch(() => setResults([]));
  }, [d.api, site, user]);
  useEffect(loadResults, [loadResults]);
  useTokenRenewed(loadResults);

  const heads = useMemo(() => (state?.devices ?? []).filter((x) => x.side === 'head'), [state]);
  const tails = useMemo(() => (state?.devices ?? []).filter((x) => x.side === 'tail'), [state]);
  const mine = tails.filter((x) => x.user?.id === user);
  const myEnds = (state?.cable_ends ?? []).filter((c) => c.side === 'tail' && c.user?.id === user);
  // Not settled: no confirmed or decided result (to confirm, conflict, cannot tell, no head, not tested).
  const settled = new Set((results ?? []).filter((r) => r.how || r.status === 'matched').map((r) => r.cable_end.id));
  const openEnds = myEnds.filter((c) => !settled.has(c.id));
  const openDevs = [...new Set(openEnds.map((c) => c.device_id))];
  const pinnedDev = pinned && mine.some((x) => x.device_id === pinned) ? pinned : null;
  const chosen = pinnedDev ? [pinnedDev] : only ? openDevs : mine.map((x) => x.device_id);
  const chosenSet = new Set(chosen);
  const takes = myEnds.filter((c) => chosenSet.has(c.device_id)).length;

  // What stops it (red, said above the cards) and each device's card.
  const lines: { key: string; text: string }[] = [];
  // A device opens its check over the map (this sheet closes).
  const devTo = (id: string) => `${base}?mac=${encodeURIComponent(id)}`;
  if (state && heads.length === 0) lines.push({ key: 'no_heads', text: 'No head device on this site yet: install one first.' });
  if (state && chosen.length === 0)
    lines.push({ key: 'no_tails', text: mine.length === 0 ? 'You have no tail device here: install one first.' : 'Every tail of yours is settled: choose All mine to measure them again.' });
  const warns = state?.warnings ?? [];
  // A device's problem, worst first: offline (red when it is in this run), no current, battery low, current on a channel not assigned.
  const problemOf = (x: DeviceView, inRun: boolean): { look: CardLook; text: string } | null => {
    const w = (k: string) => warns.find((v) => v.kind === k && v.device_id === x.device_id);
    if (!x.online) return inRun ? { look: 'error', text: 'offline: cannot start' } : null;
    const nc = w('no_current');
    if (nc || x.channels.some((c) => c.binding && c.current === false)) return { look: 'warning', text: `no current${nc?.channels?.length ? ` ch${nc.channels.join(',')}` : ''}` };
    if (w('low_battery')) return { look: 'warning', text: `battery low${x.battery_pct != null ? ` ${x.battery_pct}%` : ''}` };
    const cu = w('current_unbound');
    if (cu) return { look: 'warning', text: `current on ch${(cu.channels ?? []).join(',')}, not assigned` };
    return null;
  };
  const byName = (a: DeviceView, b: DeviceView) => endNames(state, a.device_id).localeCompare(endNames(state, b.device_id), undefined, { numeric: true });
  const rank = (p: { look: CardLook } | null) => (p?.look === 'error' ? 0 : p ? 1 : 2);
  const headCards = heads
    .map((x) => ({ x, p: problemOf(x, true) }))
    .sort((a, b) => rank(a.p) - rank(b.p) || byName(a.x, b.x));
  const tailCards = tails
    .map((x) => ({ x, inRun: chosenSet.has(x.device_id), p: chosenSet.has(x.device_id) ? problemOf(x, true) : null }))
    // In this run with a problem, in this run, then the rest (theirs or not chosen).
    .sort((a, b) => Number(!a.inRun) - Number(!b.inRun) || rank(a.p) - rank(b.p) || byName(a.x, b.x));
  const keepHeads = headCards.filter((c) => c.p).length;
  const keepTails = tailCards.filter((c) => c.p).length;
  const blocked = lines.length > 0 || headCards.some((c) => c.p?.look === 'error') || tailCards.some((c) => c.p?.look === 'error');

  // A run going (anyone's) or waiting: this one queues behind them.
  const ahead = (state?.active_run ? 1 : 0) + (state?.queue.length ?? 0);
  const myRun = d.run && d.run.run.domain === site && d.run.run.user.id === user && !['done', 'failed', 'cancelled'].includes(d.run.run.state) ? d.run.run : null;

  const start = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await d.api.startRun(site, chosen);
      d.setRun({ run: r, progress: null });
      navigate(`${base}/runs/${encodeURIComponent(r.id)}`, { replace: true });
    } catch (e) {
      setError(e instanceof AppError && e.body.code === 'not_ready' && e.body.readiness ? notReadySentences(e.body.readiness, state).join(' ') : appErrorNode(e));
    } finally {
      setBusy(false);
    }
  };

  // Already measuring: its progress, not a second start.
  if (myRun) return <Navigate to={`${base}/runs/${encodeURIComponent(myRun.id)}`} replace />;
  return (
    <Sheet title="Measure" onClose={onClose} full>
      {error && (
        <div className="mb-3">
          <ErrorBanner onClose={() => setError(null)}>{error}</ErrorBanner>
        </div>
      )}
      <div className="mb-1.5 flex gap-1.5">
        {[
          [false, `All mine · ${myEnds.length}`],
          [true, `Only unsettled · ${openEnds.length} (${openDevs.length} device${openDevs.length === 1 ? '' : 's'})`],
        ].map(([k, label]) => (
          <button
            key={String(k)}
            type="button"
            aria-pressed={!pinnedDev && only === k}
            onClick={() => (setPinned(null), setOnly(k as boolean))}
            className={[
              'cursor-pointer rounded-full border-[1.5px] px-3 py-1 text-sm',
              !pinnedDev && only === k ? 'border-brand-500 bg-brand-50 font-semibold text-brand-700 dark:bg-brand-500/15 dark:text-brand-300' : 'border-gray-300 bg-white text-gray-700 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-200',
            ].join(' ')}
          >
            {label as string}
          </button>
        ))}
        {pinnedDev && (
          <span aria-pressed className="rounded-full border-[1.5px] border-brand-500 bg-brand-50 px-3 py-1 text-sm font-semibold text-brand-700 dark:bg-brand-500/15 dark:text-brand-300">
            Only {endNames(state, pinnedDev)}
          </span>
        )}
      </div>
      <p className="mb-3 text-xs text-gray-500 dark:text-gray-400">
        {pinnedDev
          ? `Only ${endNames(state, pinnedDev)}: ${takes} tail${takes === 1 ? '' : 's'} on its device, with every head.`
          : only
          ? 'Only unsettled: settled tails are not checked again in this run; other tails on the same device are measured too.'
          : `Every tail of yours: ${takes} tail${takes === 1 ? '' : 's'} on ${chosen.length} device${chosen.length === 1 ? '' : 's'}, with every head.`}
      </p>

      {lines.length > 0 && (
        <div className="mb-3 space-y-1.5">
          {lines.map((l) => (
            <div key={l.key} className="rounded-lg border border-error-300 bg-error-50 px-3 py-2 text-sm text-error-700 dark:border-error-500/50 dark:bg-error-500/10 dark:text-error-300">
              {l.text}
            </div>
          ))}
        </div>
      )}

      <div className="rounded-xl border border-gray-200 bg-white p-3 dark:border-gray-800 dark:bg-gray-900">
        <div className="mb-2 flex flex-wrap items-baseline gap-x-2">
          <b className="text-sm text-gray-900 dark:text-white">Before you start</b>
          <span className="text-xs text-gray-500 dark:text-gray-400">
            {keepHeads + keepTails ? `${keepHeads + keepTails === 1 ? '1 device needs' : `${keepHeads + keepTails} devices need`} a look, at the top` : 'every device in this run is online'}
          </span>
        </div>
        <CardColumns
          keep={[keepHeads, keepTails]}
          heads={headCards.map(({ x, p }) => (
            <DeviceCard key={x.device_id} id={x.device_id} side="head" names={endNames(state, x.device_id)} dev={x} look={p?.look ?? 'run'} tag={p ? { text: p.text } : undefined} right={<Amps dev={x} />} to={devTo(x.device_id)} />
          ))}
          tails={tailCards.map(({ x, inRun, p }) => {
            const yours = x.user?.id === user;
            const tag = p
              ? { text: p.text }
              : inRun
                ? { text: 'in this run' }
                : { text: `${yours ? 'yours' : x.user ? who(x.user) : 'no one'} · not in this run` };
            return (
              <DeviceCard
                key={x.device_id}
                id={x.device_id}
                side="tail"
                names={endNames(state, x.device_id)}
                dev={x}
                look={p?.look ?? (inRun ? 'run' : 'out')}
                tag={tag}
                right={<Amps dev={x} />}
                to={yours ? devTo(x.device_id) : undefined}
              />
            );
          })}
        />
        <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[11px] text-gray-600 dark:text-gray-300">
          <span className="inline-flex items-center gap-1">
            <span className={`h-3 w-5 ${endBox('tail')}`} />
            In this run
          </span>
          <span className="inline-flex items-center gap-1">
            <span className={`h-3 w-5 ${idleBox('tail')}`} />
            Not in this run
          </span>
          <span className="inline-flex items-center gap-1">
            <span className={`h-3 w-5 ${endBox('tail')} ring-2 ring-error-500 ring-offset-1 dark:ring-offset-gray-900`} />
            Stops it
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="text-warning-500">⚠</span>
            Worth a look
          </span>
        </div>
      </div>

      <div className="app-bar fixed inset-x-0 bottom-0 z-20 border-t border-gray-200 bg-white px-4 py-3 dark:border-gray-800 dark:bg-gray-900">
        <div className="mx-auto max-w-xl">
          <Button className="w-full py-3 text-base" disabled={!state || !!d.blocked || blocked || results === null} loading={busy} onClick={() => void start()}>
            {ahead > 0 ? `Queue (${ordinal(ahead + 1)})` : '▶ Start'}
          </Button>
          <div className="mt-1.5 text-center text-xs text-gray-500 dark:text-gray-400">
            {d.blocked === 'signed_out'
              ? 'Signed out: the test cannot start.'
              : d.blocked
                ? 'No server: the test cannot start.'
                : blocked
                  ? 'The test cannot start: see the red above.'
                  : ahead > 0 && state?.active_run
                    ? `${state.active_run.user.id === user ? 'Your' : `${who(state.active_run.user)}'s`} run is going: yours starts after it.`
                    : 'The test can start.'}
          </div>
        </div>
      </div>
    </Sheet>
  );
}
