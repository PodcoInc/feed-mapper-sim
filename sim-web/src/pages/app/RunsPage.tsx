import { FOUND, foundOf, RunRow, type RunTally } from '../../components/ui/RunRow';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { type EndResult, type RunProgress, type RunSummary, type RunView } from '../../api/app';
import { appBase, runShort, when, who } from '../../app/results';
import { deviceWords } from '../../app/ExplainBox';
import { PHASE_COLOR } from '../../app/phases';
import { explainFailure } from '../../app/explain';
import { SiteHeader } from '../../app/SiteHeader';
import { useSite } from '../../app/SiteLayout';
import { appErrorNode } from '../../app/ErrorText';
import { useNow, useTokenRenewed } from '../../app/UserBar';
import { Button, ErrorBanner, Spinner, Toggle } from '../../components/ui';

const PAGE = 50;
/** A tail's or head's runs, one call (the server's most). */
const END_MAX = 200;

/** The date filter (in the address, ?date=): today, the last 7 days, every run, or one day (YYYY-MM-DD). */
type DateFilter = 'today' | '7d' | 'all' | string;

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
/** The filter's bounds, local time: from (inclusive) and to (exclusive); none for all. */
function bounds(f: DateFilter): { from: Date | null; to: Date | null } {
  const today = startOfDay(new Date());
  if (f === 'today') return { from: today, to: null };
  if (f === '7d') return { from: new Date(today.getFullYear(), today.getMonth(), today.getDate() - 6), to: null };
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(f);
  if (m) {
    const day = new Date(+m[1], +m[2] - 1, +m[3]);
    return { from: day, to: new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1) };
  }
  return { from: null, to: null };
}

/**
 * History (G), from the map's History ›: the site's runs, newest first, as a list a day (time and
 * who, what each found). Filters, in the address: Only mine (?mine=1), a date (?date=today | 7d |
 * YYYY-MM-DD; all by default) and a tail or head (?q=T-22: the runs that recorded it). A date is
 * read in full (pages of GET …/runs with `before` until past its start, so nothing is missed); every
 * run comes a page at a time ("Older runs", the newest N said); a tail or head from GET
 * …/results/{id}/runs. A tap opens a done run's results (D), else its progress page.
 */
export default function RunsPage() {
  const { user = '', site = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const d = useSite();
  const api = d.api;
  const mine = params.get('mine') === '1';
  const date: DateFilter = params.get('date') ?? 'all';
  const q = (params.get('q') ?? '').trim();
  const [qDraft, setQDraft] = useState(q);
  useEffect(() => setQDraft(q), [q]);
  const setParam = (k: string, v: string | null) =>
    setParams(
      (p) => {
        if (v === null || v === '') p.delete(k);
        else p.set(k, v);
        return p;
      },
      { replace: true },
    );
  const [views, setViews] = useState<Record<string, RunView>>({});
  const [runs, setRuns] = useState<RunSummary[] | null>(null);
  const [more, setMore] = useState(false);
  // A plain sentence, the code under Details (appErrorNode), or a sentence of the page's own.
  const [error, setError] = useState<ReactNode>(null);
  const [busy, setBusy] = useState(false);
  // A head searched for: runs that recorded it but found no tail on it (every run records every head), left out.
  const [quiet, setQuiet] = useState(0);
  // The tail or head searched for, as the site knows it (none: no such cable end).
  const ends = [...(d.state?.cable_ends ?? []), ...(d.state?.cable_ends_without_device ?? [])];
  const found = q ? ends.find((c) => c.name.toLowerCase() === q.toLowerCase() || c.external_id.toLowerCase() === q.toLowerCase()) : undefined;
  const liveState = d.run?.run.state;

  const load = useCallback(
    async (before?: string) => {
      setBusy(true);
      try {
        const { from, to } = bounds(date);
        const inRange = (t: string) => (!from || Date.parse(t) >= from.getTime()) && (!to || Date.parse(t) < to.getTime());
        if (q) {
          // A tail or head: the runs that recorded it (one call), then each run's own summary.
          if (!found) {
            setRuns([]);
            setMore(false);
          } else {
            const r = await api.endRuns(site, found.id, { limit: END_MAX });
            const ids = r.runs.filter((x) => (!mine || x.run.user.id === user) && inRange(x.run.finished_at)).map((x) => x.run.id);
            const got = (await Promise.all(ids.map((id) => api.run(site, id).catch(() => null)))).filter((x): x is RunView => !!x);
            setViews((v) => ({ ...v, ...Object.fromEntries(got.map((x) => [x.id, x])) }));
            // A head: only the runs that found a tail on it, or could not tell it from another (the rest, counted).
            const about = (v: RunView) =>
              (v.result?.ends ?? []).some((e) => e.cable_end.side === 'tail' && ((e.outcome === 'matched' && e.matched_end?.id === found.id) || e.reason_detail?.candidates?.some((c) => c.cable_end.id === found.id)));
            const shown = found.side === 'head' ? got.filter(about) : got;
            setQuiet(got.length - shown.length);
            setRuns(shown);
            setMore(r.runs.length === END_MAX);
          }
        } else {
          // Pages back from `before` (or the day's end); a date reads on until past its start.
          let cursor = before ?? to?.toISOString();
          const acc: RunSummary[] = [];
          let left = false;
          for (;;) {
            const page = await api.runs(site, { user: mine ? user : undefined, limit: PAGE, before: cursor });
            const keep = page.filter((r) => inRange(r.queued_at));
            acc.push(...keep);
            if (page.length < PAGE || (from && keep.length < page.length)) break;
            if (!from) {
              left = true;
              break;
            }
            cursor = page[page.length - 1].queued_at;
          }
          setRuns((r) => (before && r ? [...r, ...acc] : acc));
          setMore(left);
        }
        setError(null);
      } catch (e) {
        setError(appErrorNode(e));
      } finally {
        setBusy(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [api, site, user, mine, date, q, found?.id],
  );

  // Again when this user's run moves on, so its row follows it.
  useEffect(() => {
    void load();
  }, [load, liveState]);

  // What each finished run found: its tails, from the run itself.
  useEffect(() => {
    const want = (runs ?? []).filter((r) => r.state === 'done' && !views[r.id]);
    if (want.length === 0) return;
    Promise.all(want.map((r) => api.run(site, r.id).catch(() => null))).then((got) =>
      setViews((v) => ({ ...v, ...Object.fromEntries(got.filter((x): x is RunView => !!x).map((x) => [x.id, x])) })),
    );
  }, [runs, api, site]); // eslint-disable-line react-hooks/exhaustive-deps

  const base = appBase(user, site);

  const nameOf = (mac: string) => d.state?.cable_ends.find((c) => c.device_id === mac)?.name ?? d.state?.devices.find((x) => x.device_id === mac)?.name ?? mac.slice(-5);
  const deviceOf = deviceWords(d.state);
  const days: [string, RunSummary[]][] = [];
  // A run going or waiting its turn on top, under "Now"; then the rest by day.
  const going = (r: RunSummary) => !['done', 'failed', 'cancelled'].includes(r.state);
  const ordered = [...(runs ?? []).filter(going), ...(runs ?? []).filter((r) => !going(r))];
  for (const r of ordered) {
    const k = going(r) ? 'Now' : dayKey(r.queued_at);
    const last = days[days.length - 1];
    if (last && last[0] === k) last[1].push(r);
    else days.push([k, [r]]);
  }
  // Nothing to list: said plainly for the filter in use.
  const { from } = bounds(date);
  const empty = q
    ? found
      ? found.side === 'head'
        ? `No run found a tail on ${found.name}${date !== 'all' ? ' in this time' : ''}${mine ? ' (yours)' : ''}.`
        : `No runs recorded ${found.name}${date !== 'all' ? ' in this time' : ''}${mine ? ' (yours)' : ''}.`
      : `No tail or head called “${q}” here.`
    : date === 'today'
      ? `No runs today${mine ? ' of yours' : ''}.`
      : date === '7d'
        ? `No runs in the last 7 days${mine ? ' of yours' : ''}.`
        : from
          ? `No runs on ${dayWords(from)}${mine ? ' of yours' : ''}.`
          : 'No runs yet.';
  const chip = (on: boolean) =>
    [
      'cursor-pointer rounded-full border-[1.5px] px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap',
      on ? 'border-brand-500 bg-brand-50 text-brand-700 dark:bg-brand-500/15 dark:text-brand-300' : 'border-gray-300 bg-white text-gray-700 hover:border-gray-400 dark:border-gray-600 dark:bg-gray-900 dark:text-gray-200',
    ].join(' ');
  const picked = /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : '';

  useTokenRenewed(load);
  return (
    <div className="mx-auto max-w-xl pb-16">
      {/* This site's runs: its name in the title (cut when long; whole on hover). */}
      <SiteHeader user={user} site={site} title={`History · ${d.state?.domain.name ?? site}`} back={{ to: base, label: 'Map' }} history={false} refresh={liveState} />
      {/* Filters, one row (wraps on a phone): a date, a tail or head, Only mine. In the address. */}
      <div className="mb-2 flex flex-wrap items-center gap-1.5">
        {(
          [
            ['today', 'Today'],
            ['7d', '7 days'],
            ['all', 'All'],
          ] as const
        ).map(([k, label]) => (
          <button key={k} type="button" className={chip(date === k)} onClick={() => setParam('date', k === 'all' ? null : k)}>
            {label}
          </button>
        ))}
        <input
          type="date"
          aria-label="One day"
          value={picked}
          onChange={(e) => setParam('date', e.target.value || null)}
          className={`${chip(!!picked)} h-[26px] font-normal`}
        />
        <form
          className="min-w-[9rem] flex-1"
          onSubmit={(e) => {
            e.preventDefault();
            setParam('q', qDraft.trim() || null);
          }}
        >
          <input
            type="search"
            value={qDraft}
            onChange={(e) => {
              setQDraft(e.target.value);
              if (!e.target.value) setParam('q', null);
            }}
            onBlur={() => setParam('q', qDraft.trim() || null)}
            placeholder="Find a tail or head"
            aria-label="Find a tail or head"
            className="h-[28px] w-full rounded-full border-[1.5px] border-gray-300 bg-white px-3 text-xs text-gray-900 placeholder:text-gray-500 dark:border-gray-600 dark:bg-gray-900 dark:text-white dark:placeholder:text-gray-400"
          />
        </form>
        <label className="ml-auto flex cursor-pointer items-center gap-1.5 text-xs text-gray-600 dark:text-gray-300">
          Only mine
          <Toggle on={mine} onChange={(on) => setParam('mine', on ? '1' : null)} label="Only my runs" />
        </label>
      </div>
      {error && <ErrorBanner onClose={() => setError(null)}>{error}</ErrorBanner>}
      {!runs && !error && <Spinner />}
      {runs && runs.length === 0 && !busy && <p className="py-6 text-center text-sm text-gray-600 dark:text-gray-300">{empty}</p>}
      {q && found?.side === 'head' && quiet > 0 && (
        <p className="mb-1 text-xs text-gray-600 dark:text-gray-300">
          {quiet} other run{quiet === 1 ? '' : 's'} recorded {found.name} but found no tail on it.
        </p>
      )}
      {days.map(([day, list]) => (
        <div key={day}>
          {/* The day and how many runs, on top while they scroll (the rows say the time only). */}
          <div className="sticky top-0 z-10 bg-gray-100 pt-3 pb-1.5 text-[13px] font-semibold text-gray-800 dark:bg-gray-950 dark:text-gray-100">
            {day === 'Now' ? 'Now' : dayWords(bounds(day).from!)}
            <span className="font-normal text-gray-600 dark:text-gray-300">
              {' · '}
              {list.length}
              {more && day === days[days.length - 1][0] ? '+' : ''} run{list.length === 1 && !more ? '' : 's'}
            </span>
          </div>
          {/* One list a day: its column titles, then rows with thin lines between, no cards. */}
          <div className="overflow-hidden rounded-xl border border-gray-300 dark:border-gray-700 [&>a:last-child]:border-b-0">
            <div className="flex items-center gap-3 border-b border-gray-200 bg-gray-50 px-4 py-1 text-[11px] font-medium tracking-wide text-gray-500 uppercase dark:border-gray-700 dark:bg-gray-900 dark:text-gray-400">
              <span className="w-14 shrink-0">Time · by</span>
              <span>What it found</span>
            </div>
            {list.map((r) => (
              <RunCard
                key={r.id}
                r={d.run && d.run.run.id === r.id ? d.run.run : r}
                progress={d.run && d.run.run.id === r.id ? d.run.progress : null}
                view={views[r.id]}
                mine={r.user.id === user}
                base={base}
                nameOf={nameOf}
                deviceOf={deviceOf}
                focus={q && found ? { id: found.id, side: found.side, name: found.name } : undefined}
              />
            ))}
          </div>
        </div>
      ))}
      {/* Every run comes a page at a time: said, so a missing older one is not a surprise. */}
      {more && runs && (
        <>
          <p className="mt-3 text-center text-xs text-gray-600 dark:text-gray-300">
            Showing the newest {runs.length}
            {q ? ` runs that recorded ${found?.name ?? q}` : ' runs'}.
          </p>
          {!q && (
            <Button className="mt-2 w-full" size="sm" variant="secondary" loading={busy} onClick={() => void load(runs[runs.length - 1].queued_at)}>
              Older runs
            </Button>
          )}
        </>
      )}
    </div>
  );
}

/** A run's day as the list keys it: its local date (YYYY-MM-DD). */
function dayKey(t: string): string {
  return when(t).slice(0, 10);
}

/** A day in words: "Wed 12-09" (the year only when it is not this year); today and yesterday say so too. */
function dayWords(d: Date): string {
  const day = startOfDay(d);
  const today = startOfDay(new Date());
  const p2 = (n: number) => String(n).padStart(2, '0');
  const wd = day.toLocaleDateString('en-US', { weekday: 'short' });
  const md = `${day.getFullYear() === today.getFullYear() ? '' : `${day.getFullYear()}-`}${p2(day.getMonth() + 1)}-${p2(day.getDate())}`;
  const diff = Math.round((today.getTime() - day.getTime()) / 86_400_000);
  return `${diff === 0 ? 'Today · ' : diff === 1 ? 'Yesterday · ' : ''}${wd} ${md}`;
}

/** A run under way in the portal's words. */
const PHASE: Partial<Record<RunSummary['state'], string>> = {
  queued: 'Queued',
  preparing: 'Preparing',
  capturing: 'Capturing',
  uploading: 'Uploading',
  matching: 'Matching',
};
const STEPS: RunSummary['state'][] = ['queued', 'preparing', 'capturing', 'uploading', 'matching', 'done'];

/** A tail as a list row names it: "T-22 ✓ H-22", "T-38 ✕ no head", "T-08 ≈ phases unclear". */
function TailFound({ e }: { e: EndResult }) {
  const k = foundOf(e.outcome, e.reason);
  return (
    <span className="whitespace-nowrap">
      <b className="font-semibold text-gray-900 dark:text-white">{e.cable_end.name}</b>{' '}
      <span className="font-bold" style={{ color: FOUND[k].color }}>
        {FOUND[k].mark}
      </span>{' '}
      {k === 'head' ? (e.matched_end?.name ?? '') : FOUND[k].short}
    </span>
  );
}

/**
 * A search's row: what this run found for the end searched first, then how many other tails it had.
 * A tail: its own answer ("T-22 ✓ H-22 · +3 tails"). A head: the tails found on it, else the tails it
 * was a candidate for ("H-08 ≈ phases unclear (T-08)"), else that no tail was found on it.
 */
function FocusFound({ focus, tails }: { focus: { id: string; side: 'head' | 'tail'; name: string }; tails: EndResult[] }) {
  const own =
    focus.side === 'tail'
      ? tails.filter((e) => e.cable_end.id === focus.id)
      : tails.filter((e) => e.outcome === 'matched' && e.matched_end?.id === focus.id);
  const cands = focus.side === 'head' && !own.length ? tails.filter((e) => e.reason_detail?.candidates?.some((c) => c.cable_end.id === focus.id)) : [];
  const rest = tails.length - own.length - cands.length;
  return (
    <span className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-gray-700 dark:text-gray-200">
      {own.map((e, i) => (
        <span key={e.cable_end.id}>
          {i > 0 && <span className="mr-2 text-gray-400">·</span>}
          <TailFound e={e} />
        </span>
      ))}
      {cands.map((e) => {
        const k = foundOf(e.outcome, e.reason);
        return (
          <span key={e.cable_end.id} className="whitespace-nowrap">
            <b className="font-semibold text-gray-900 dark:text-white">{focus.name}</b>{' '}
            <span className="font-bold" style={{ color: FOUND[k].color }}>
              {FOUND[k].mark}
            </span>{' '}
            {FOUND[k].short} ({e.cable_end.name})
          </span>
        );
      })}
      {!own.length && !cands.length && (
        <span>
          <b className="font-semibold text-gray-900 dark:text-white">{focus.name}</b>: no tail found on it
        </span>
      )}
      {rest > 0 && (
        <span className="text-gray-600 dark:text-gray-300">
          · +{rest} tail{rest === 1 ? '' : 's'}
        </span>
      )}
    </span>
  );
}

/**
 * One run, a record, as a list row (2026-12-11, option A): its time and who ("You" for yours), what
 * it found (up to two tails by name, else counts with a 4 px bar), ›. Nothing of what came after
 * (settled, not right, cleared, a newer run): that is the site's. The one exception: your own run's
 * answers still waiting, a small "Settle N" chip.
 */
function RunCard({
  r,
  progress,
  view,
  mine,
  base,
  nameOf,
  deviceOf,
  focus,
}: {
  /** A search: the tail or head searched for; its row says what this run found for it first. */
  focus?: { id: string; side: 'head' | 'tail'; name: string };
  r: RunSummary;
  progress: RunProgress | null;
  view?: RunView;
  mine: boolean;
  base: string;
  nameOf: (mac: string) => string;
  /** A device as words for a sentence ("the device on DB-1"). */
  deviceOf: (mac: string) => string;
}) {
  const going = !['done', 'failed', 'cancelled'].includes(r.state);
  const tails = (view?.result?.ends ?? []).filter((e) => e.cable_end.side === 'tail');
  // Your own run's answers still waiting for you: the one thing said of what stands.
  const waiting = mine ? tails.filter((e) => e.standing === 'waiting').length : 0;
  // What the run found, as the run lines say it everywhere.
  const tally: RunTally | null = tails.length
    ? { found: { head: 0, phases: 0, unclear: 0, none: 0, ...Object.fromEntries((['head', 'phases', 'unclear', 'none'] as const).map((k) => [k, tails.filter((e) => foundOf(e.outcome, e.reason) === k).length])) } }
    : null;
  // The row's middle: under way (and its devices), cancelled, up to two tails by name; else the row's own (counts, failure).
  const middle = going ? (
    <>
      <span className="block font-semibold text-brand-600 dark:text-brand-300">{r.state === 'queued' ? `In the queue${r.queue_position ? ` · ${r.queue_position}` : ''}` : (PHASE[r.state] ?? r.state)}</span>
      <span className="block truncate text-xs text-gray-600 dark:text-gray-300">{r.tail_device_ids.map(nameOf).join(' · ')}</span>
    </>
  ) : r.state === 'cancelled' ? (
    <span className="text-gray-600 dark:text-gray-300">Cancelled</span>
  ) : focus && tails.length > 0 ? (
    <FocusFound focus={focus} tails={tails} />
  ) : tails.length > 0 && tails.length <= 2 ? (
    <span className="flex flex-wrap gap-x-2 gap-y-0.5 text-gray-700 dark:text-gray-200">
      {tails.map((e, i) => (
        <span key={e.cable_end.id}>
          {i > 0 && <span className="mr-2 text-gray-400">·</span>}
          <TailFound e={e} />
        </span>
      ))}
    </span>
  ) : undefined;

  return (
    <RunRow
      layout="compact"
      // Done: that run's results (D); going, failed or cancelled: its progress page, which says so.
      run={{
        id: r.id,
        shortId: runShort(r.id),
        queued_at: r.queued_at,
        user: mine ? 'You' : who(r.user),
        tally,
        failure: r.state === 'failed' ? explainFailure(r.failure_reason, r.failure_detail as Record<string, unknown> | null, deviceOf).title : null,
        to: `${base}/runs/${encodeURIComponent(r.id)}`,
      }}
      lead={going ? <MiniRing r={r} progress={progress} /> : undefined}
      middle={middle}
      // Yours to settle from this run: a small chip (the row opens the run, To settle on top).
      right={waiting > 0 ? <span className="rounded-full bg-brand-600 px-2 py-0.5 text-[11.5px] font-semibold whitespace-nowrap text-white dark:bg-brand-500">Settle {waiting}</span> : undefined}
    />
  );
}

/** A small ring: the capture counting down, or how far the run is through its steps. */
function MiniRing({ r, progress }: { r: RunSummary; progress: RunProgress | null }) {
  const now = useNow(500);
  const cap = progress?.capture;
  const capFrac = cap ? Math.min(1, Math.max(0, (now - Date.parse(cap.started_at)) / cap.duration_ms)) : 0;
  const frac = r.state === 'capturing' && cap ? capFrac : Math.max(0, STEPS.indexOf(r.state)) / (STEPS.length - 1);
  const left = r.state === 'capturing' && cap ? Math.max(0, Math.ceil((cap.duration_ms * (1 - capFrac)) / 1000)) : null;
  const L = 2 * Math.PI * 14;
  return (
    <svg viewBox="0 0 36 36" className="h-9 w-9 shrink-0 -rotate-90">
      <circle cx="18" cy="18" r="14" fill="none" strokeWidth="4" className="stroke-gray-200 dark:stroke-gray-700" />
      <circle cx="18" cy="18" r="14" fill="none" strokeWidth="4" strokeLinecap="round" style={{ stroke: PHASE_COLOR[r.state] }} strokeDasharray={L} strokeDashoffset={L * (1 - frac)} />
      {left !== null && (
        <text x="18" y="22" textAnchor="middle" fontSize="10" className="rotate-90 fill-gray-800 dark:fill-white" style={{ transformOrigin: '18px 18px' }}>
          {left}s
        </text>
      )}
    </svg>
  );
}
