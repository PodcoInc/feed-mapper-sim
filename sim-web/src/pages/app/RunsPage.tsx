import { SettleWords, settleRowClass } from '../../components/ui/rules';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import { type EndResult, type ResultRow, type RunProgress, type RunSummary, type RunView } from '../../api/app';
import { appBase, runShort, when, who } from '../../app/results';
import { STATUS, statusOfOutcome, type Status } from '../../app/StatusChip';
import { goneKey, LINE, lineOfEnd, type LineKey, type LineLook } from '../../app/lineStates';
import { deviceWords } from '../../app/ExplainBox';
import { PHASE_COLOR } from '../../app/phases';
import { explainFailure } from '../../app/explain';
import { SiteHeader } from '../../app/SiteHeader';
import { useSite } from '../../app/SiteLayout';
import { appErrorNode } from '../../app/ErrorText';
import { useNow, useTokenRenewed } from '../../app/UserBar';
import { Button, ErrorBanner, Spinner, Toggle } from '../../components/ui';
import { dayTime, fullWhen } from '../../components/ui/rules';

const PAGE = 50;

/**
 * History (G), from the map's History ›: GET /domains/{id}/runs, the site's runs, newest first,
 * optionally only this user's, as cards by day with a tally of where their tails stand. A tap opens
 * a done run's results (D), else its progress page.
 */
export default function RunsPage() {
  const { user = '', site = '' } = useParams();
  const d = useSite();
  const api = d.api;
  const [views, setViews] = useState<Record<string, RunView>>({});
  const [mine, setMine] = useState(false);
  const [runs, setRuns] = useState<RunSummary[] | null>(null);
  const [more, setMore] = useState(false);
  // A plain sentence, the code under Details (appErrorNode), or a sentence of the page's own.
  const [error, setError] = useState<ReactNode>(null);
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<ResultRow[]>([]);
  const liveState = d.run?.run.state;

  const load = useCallback(
    async (before?: string) => {
      setBusy(true);
      try {
        const page = await api.runs(site, { user: mine ? user : undefined, limit: PAGE, before });
        setRuns((r) => (before && r ? [...r, ...page] : page));
        setMore(page.length === PAGE);
        setError(null);
      } catch (e) {
        setError(appErrorNode(e));
      } finally {
        setBusy(false);
      }
    },
    [api, site, user, mine],
  );

  // Again when this user's run moves on, so its card follows it.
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


  // Where each tail stands now: who settled it, and with which head.
  useEffect(() => {
    api
      .results(site)
      .then((r) => setResults(r.ends))
      .catch(() => setResults([]));
  }, [api, site, liveState]);

  const base = appBase(user, site);

  const nameOf = (mac: string) => d.state?.cable_ends.find((c) => c.device_id === mac)?.name ?? d.state?.devices.find((x) => x.device_id === mac)?.name ?? mac.slice(-5);
  const deviceOf = deviceWords(d.state);
  const days: [string, RunSummary[]][] = [];
  // A run going or waiting its turn on top, under "Now"; then the rest by day.
  const going = (r: RunSummary) => !['done', 'failed', 'cancelled'].includes(r.state);
  const ordered = [...(runs ?? []).filter(going), ...(runs ?? []).filter((r) => !going(r))];
  for (const r of ordered) {
    const k = going(r) ? 'Now' : dayLabel(r.queued_at);
    const last = days[days.length - 1];
    if (last && last[0] === k) last[1].push(r);
    else days.push([k, [r]]);
  }

  useTokenRenewed(load);
  return (
    <div className="mx-auto max-w-xl pb-16">
      <SiteHeader user={user} site={site} title="History" back={{ to: base, label: 'Map' }} history={false} refresh={liveState} />
      {/* The same control as Results: a switch, "Only mine". */}
      <div className="mb-2 flex items-center">
        <label className="ml-auto flex cursor-pointer items-center gap-1.5 text-xs text-gray-500 dark:text-gray-400">
          Only mine
          <Toggle on={mine} onChange={setMine} label="Only my runs" />
        </label>
      </div>
      {error && <ErrorBanner onClose={() => setError(null)}>{error}</ErrorBanner>}
      {!runs && !error && <Spinner />}
      {runs && runs.length === 0 && <p className="py-6 text-center text-sm text-gray-500">No runs yet.</p>}
      {days.map(([day, list]) => (
        <div key={day}>
          <div className="mt-3 mb-1.5 text-[11px] font-semibold tracking-wide text-gray-500 uppercase dark:text-gray-400">{day}</div>
          {list.map((r) => (
            <RunCard
              key={r.id}
              r={d.run && d.run.run.id === r.id ? d.run.run : r}
              progress={d.run && d.run.run.id === r.id ? d.run.progress : null}
              view={views[r.id]}
              results={results}
              runs={runs ?? []}
              user={user}
              mine={r.user.id === user}
              base={base}
              nameOf={nameOf}
              deviceOf={deviceOf}
            />
          ))}
        </div>
      ))}
      {more && runs && (
        <Button className="mt-2 w-full" size="sm" variant="secondary" loading={busy} onClick={() => void load(runs[runs.length - 1].queued_at)}>
          Older runs
        </Button>
      )}
    </div>
  );
}

/** The day a run is listed under: today, yesterday, else its date as the times are written (YYYY-MM-DD). */
function dayLabel(t: string): string {
  const d = new Date(t);
  const today = new Date();
  const y = new Date(today);
  y.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return 'Today';
  if (d.toDateString() === y.toDateString()) return 'Yesterday';
  return when(t).slice(0, 10);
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

/** Where a run's tail stands now, as one line of its card. */
interface Line {
  e: EndResult;
  /** What the run found: the head, or the heads it could not tell apart. */
  found: { kind: 'head' | 'pick' | 'none'; text: string; settled: boolean; pairs?: number[][] };
  /** What became of it. */
  /** Where the tail stands: a status (with who), or where a run's answer went once it no longer counts. */
  now: { status: Status; detail?: string } | { gone: LineKey; title?: string };
  /** Its line as it stands now. */
  wire: LineLook;
}

function lineOf(e: EndResult, run: RunSummary, row: ResultRow | undefined, user: string): Line {
  const settled = e.standing === 'confirmed' || e.standing === 'decided';
  const cands = e.reason_detail?.candidates ?? [];
  const head = settled && row?.matched_end ? row.matched_end.name : e.matched_end?.name;
  // Head channel → tail channel: as settled (the results), else as the run suggests it.
  const suggested = e.channel_map?.map((p) => [p.head.channel, p.tail.channel]);
  const pairs = settled ? (row?.channel_pairs?.length ? row.channel_pairs : undefined) : suggested?.length ? suggested : undefined;
  const found: Line['found'] =
    settled && row && !row.matched_end
      ? { kind: 'none', text: 'no head', settled }
      : head
        ? { kind: 'head', text: head, settled, pairs }
        : e.outcome === 'no_match'
          ? { kind: 'none', text: 'no head', settled }
          : cands.length
            ? { kind: 'pick', text: `${cands.map((c) => c.cable_end.name).join(' / ')} ?`, settled }
            : { kind: 'none', text: 'cannot tell', settled };
  const mine = run.user.id === user;
  // Waiting against a confirmed result: the tail's row says so while it comes from this run.
  const conflict = e.standing === 'waiting' && row?.run_id === run.id && row.status === 'conflict';
  const by = (u: ResultRow['decided_by']) => (u && u.id !== user ? `${who(u)} ` : '');
  let now: Line['now'];
  switch (e.standing) {
    case 'waiting': {
      // To confirm, cannot tell, phases unclear or no head (in conflict when its suggestion is against
      // a confirmed result); someone else's run waits for them.
      now = { status: conflict ? 'conflict' : statusOfOutcome(e.outcome, e.reason), detail: mine ? undefined : `for ${who(run.user)}` };
      break;
    }
    case 'confirmed':
    case 'decided': {
      // "Matched · confirmed", "Matched · Ken decided", "Not connected", "Not connected · Ken confirmed".
      const name = by(row?.decided_by ?? null);
      now =
        row && !row.matched_end
          ? { status: 'not_connected', detail: name ? `${name}confirmed` : undefined }
          : { status: 'matched', detail: `${name}${e.standing}` };
      break;
    }
    case 'rejected':
    case 'replaced':
    case 'cleared':
    case 'outdated': {
      const k = goneKey(e.standing)!;
      now = { gone: k, title: e.standing === 'rejected' && !mine ? `${who(run.user)}: ${LINE[k].meaning}` : undefined };
      break;
    }
    default:
      now = { gone: 'no_head' };
  }
  // Settled: as it was settled (the results say whether to a head); else as the run left it.
  const l: LineLook = settled ? (row?.matched_end ? { key: 'matched', shape: 'solid' } : { key: null, shape: 'none' }) : lineOfEnd(e);
  return { e, found, now, wire: conflict && l.key === 'to_confirm' ? { ...l, key: 'conflict' } : l };
}


const TONE = {
  ok: 'text-success-600 dark:text-success-400',
  wait: 'text-warning-600 dark:text-warning-400',
  no: 'text-error-600 dark:text-error-400',
  gray: 'font-normal text-gray-500 dark:text-gray-300',
};

/**
 * One run: when and who; then a line per tail with what the run found and what became of it (who
 * settled it, what waits and for whom, rejected, a newer run took over). The stripe on its left
 * and the words on its top right sum it up.
 */
function RunCard({
  r,
  progress,
  view,
  results,
  runs,
  user,
  mine,
  base,
  nameOf,
  deviceOf,
}: {
  r: RunSummary;
  progress: RunProgress | null;
  view?: RunView;
  results: ResultRow[];
  runs: RunSummary[];
  user: string;
  mine: boolean;
  base: string;
  nameOf: (mac: string) => string;
  /** A device as words for a sentence ("the device on DB-1"). */
  deviceOf: (mac: string) => string;
}) {
  const going = !['done', 'failed', 'cancelled'].includes(r.state);
  const lines = (view?.result?.ends ?? [])
    .filter((e) => e.cable_end.side === 'tail')
    .map((e) => lineOf(e, r, results.find((x) => x.cable_end.id === e.cable_end.id), user));
  const n = (s: EndResult['standing']) => lines.filter((l) => l.e.standing === s).length;
  const waiting = n('waiting');
  const settled = n('confirmed') + n('decided');

  let sum: { text: string; tone: string; stripe: string; faded?: boolean; title?: string };
  // Waiting its turn is not running: said apart, with its place in the queue.
  if (r.state === 'queued')
    sum = { text: `In the queue${r.queue_position ? ` · ${r.queue_position}` : ''}`, tone: 'text-brand-600 dark:text-brand-300', stripe: 'border-l-brand-500 dark:border-l-brand-500' };
  else if (going) sum = { text: 'Running', tone: 'text-brand-600 dark:text-brand-300', stripe: 'border-l-brand-500 dark:border-l-brand-500' };
  else if (r.state === 'failed') sum = { text: 'Failed', tone: TONE.no, stripe: 'border-l-error-500 dark:border-l-error-500' };
  else if (r.state === 'cancelled') sum = { text: 'Cancelled', tone: TONE.gray, stripe: 'border-l-gray-300 dark:border-l-gray-500', faded: true };
  else if (!view) sum = { text: '', tone: '', stripe: 'border-l-gray-300 dark:border-l-gray-500' };
  else if (waiting) sum = { text: `${waiting} wait${waiting === 1 ? 's' : ''} for ${mine ? 'you' : who(r.user)}`, tone: TONE.wait, stripe: 'border-l-warning-500 dark:border-l-warning-500' };
  else if (lines.length && n('outdated') === lines.length) {
    // The run that took over: the newest of this user's runs that recorded these tails.
    const ids = new Set(lines.map((l) => l.e.cable_end.id));
    const newer = results.find((x) => ids.has(x.cable_end.id) && x.run_id && x.run_id !== r.id)?.run_id;
    const nr = newer ? runs.find((x) => x.id === newer) : undefined;
    sum = {
      // Said by the ↻ tag beside the summary bar, not twice.
      text: '',
      tone: TONE.gray,
      stripe: 'border-l-gray-300 dark:border-l-gray-500',
      faded: true,
      title: nr ? `By the run of ${when(nr.queued_at)} (${runShort(nr.id)})` : undefined,
    };
  }
  else if (lines.length && settled === lines.length) sum = { text: '✓ all settled', tone: TONE.ok, stripe: 'border-l-success-500 dark:border-l-success-500' };
  else {
    const parts = [
      settled && `${settled} settled`,
      n('rejected') && `${n('rejected')} not right`,
      n('replaced') && `${n('replaced')} replaced later`,
      n('cleared') && `${n('cleared')} cleared`,
    ].filter(Boolean);
    sum = { text: parts.join(' · '), tone: settled ? TONE.ok : TONE.gray, stripe: settled ? 'border-l-success-500 dark:border-l-success-500' : 'border-l-gray-300 dark:border-l-gray-500' };
  }

  return (
    <Link
      // Done: that run's results (D); going, failed or cancelled: its progress page, which says so.
      // The run's page: its progress while it goes (or why it failed), its results once done.
      to={`${base}/runs/${encodeURIComponent(r.id)}`}
      className={[
        'mb-2.5 block rounded-2xl border border-l-4 border-gray-200 p-3 shadow-sm hover:shadow-md dark:border-gray-700 dark:hover:bg-gray-700/70',
        sum.stripe,
        // Over (cancelled, replaced): a grey card with its word, not a faded one.
        sum.faded ? 'bg-gray-100 dark:bg-gray-800/50' : 'bg-white dark:bg-gray-800',
      ].join(' ')}
    >
      {/* No room for the summary beside the time: it goes under it, right-aligned, never on top. */}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
        {going && <MiniRing r={r} progress={progress} />}
        <div className="min-w-0">
          {/* When and who on one line: the time is never cut, a long name is (in full on hover). */}
          <div className="flex min-w-0 items-baseline gap-1">
            <b className="shrink-0 whitespace-nowrap" title={fullWhen(r.queued_at)}>
              {dayTime(r.queued_at)}
            </b>
            <span className="min-w-0 truncate text-gray-500" title={who(r.user)}>
              · {who(r.user)}
            </span>
          </div>
          <div className="font-mono text-[11px] text-gray-400">{runShort(r.id)}</div>
          {going && <div className="text-xs text-brand-600 dark:text-brand-400">{PHASE[r.state] ?? r.state}</div>}
        </div>
        {mine && waiting > 0 ? null : (
          <span title={sum.title} className={['ml-auto flex shrink-0 items-center gap-1.5 text-xs font-semibold', sum.tone].join(' ')}>
            {sum.text}
            <span className="text-base leading-none font-normal text-gray-400">›</span>
          </span>
        )}
      </div>
      {/* Yours to settle from this run: the one look of "to settle" (rule 10). */}
      {mine && waiting > 0 && (
        <span className={`mt-2 ${settleRowClass}`}>
          <SettleWords n={waiting} />
        </span>
      )}
      {r.state === 'failed' && (
        <div className="mt-1 text-xs text-error-600 dark:text-error-400">
          {explainFailure(r.failure_reason, r.failure_detail as Record<string, unknown> | null, deviceOf).title}
        </div>
      )}
      {going && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {r.tail_device_ids.map((m) => (
            <span key={m} className="rounded-lg border border-gray-200 px-1.5 text-[11px] text-gray-500 dark:border-gray-700">
              {nameOf(m)}
            </span>
          ))}
        </div>
      )}
      {lines.length > 0 && (
        // What it found, as the portal's run lines say it (no donut), on every finished run: a small
        // bar, "2 tails: ? 1 · ≈ 1", and a ↻ tag when a newer run took over some of them.
        <div className="mt-2">
          <FoundSummary lines={lines} newer={n('outdated')} />
        </div>
      )}
    </Link>
  );
}

/** What the run found for a tail, in three groups (as the portal's run lines count them). */
type Found = 'head' | 'unclear' | 'none';
const FOUND: Record<Found, { mark: string; color: string; word: string }> = {
  head: { mark: '?', color: STATUS.to_confirm.color, word: 'found a head' },
  unclear: { mark: '≈', color: STATUS.cannot_tell.color, word: 'could not tell' },
  none: { mark: '✕', color: STATUS.no_head.color, word: 'no head' },
};
const foundOf = (e: EndResult): Found => (e.outcome === 'matched' ? 'head' : e.outcome === 'inconclusive' ? 'unclear' : 'none');

/** A run's tails as it found them: a small bar and "N tails: ? 3 · ≈ 5" (the portal's RunLines summary). */
function FoundSummary({ lines, newer = 0 }: { lines: Line[]; newer?: number }) {
  const n: Record<Found, number> = { head: 0, unclear: 0, none: 0 };
  for (const l of lines) n[foundOf(l.e)]++;
  const parts = (Object.keys(n) as Found[]).filter((k) => n[k]);
  return (
    <span className="flex min-w-0 items-center gap-2 text-xs">
      <span className="flex h-[7px] w-24 shrink-0 gap-0.5" aria-hidden>
        {parts.map((k) => (
          <span key={k} className="min-w-[3px] rounded-full" style={{ flex: `${n[k]} 0 0`, background: FOUND[k].color }} />
        ))}
      </span>
      <span className="truncate text-gray-700 dark:text-gray-200" title={parts.map((k) => `${n[k]} ${FOUND[k].word}`).join(', ')}>
        {lines.length} tail{lines.length === 1 ? '' : 's'}: {parts.map((k) => `${FOUND[k].mark} ${n[k]}`).join(' · ')}
      </span>
      {newer > 0 && (
        <span
          className="shrink-0 rounded-full border-[1.5px] border-gray-400 bg-white px-2 text-[11px] font-semibold whitespace-nowrap text-gray-600 dark:border-gray-500 dark:bg-gray-900 dark:text-gray-300"
          title={newer === lines.length ? `All ${lines.length} tails have a newer run` : `${newer} of ${lines.length} tails have a newer run`}
        >
          {newer === lines.length ? (lines.length === 1 ? `${LINE.newer_run.glyph} ${LINE.newer_run.label}` : `${LINE.newer_run.glyph} all newer`) : `${LINE.newer_run.glyph} ${newer} newer`}
        </span>
      )}
    </span>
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
