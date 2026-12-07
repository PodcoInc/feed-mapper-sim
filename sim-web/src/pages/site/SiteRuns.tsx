import { Fragment, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { errorText, sim } from '../../api/client';
import { misplacedText, type EndVerdict, type RunVerdict, type Site, type VerdictKind, type VerdictSummary } from '../../api/types';
import { appBase, runShort, runStateLabel, when } from '../../app/results';
import { TONE_TEXT, VERDICT, VerdictBadge, VerdictCounts } from '../../app/Verdicts';
import { ExpectedChip, expectedDetail, expectedKey } from '../../app/expected';
import { failureName } from '../../app/explain';
import { Badge, ErrorBanner, Spinner } from '../../components/ui';
import { CopyButton } from '../../components/ui/CopyButton';
import { useSim } from '../../context/SimContext';

/** The totals shown as cards, in the verdict table's words and colours. */
const CARDS: VerdictKind[] = ['wrong', 'missed', 'undecided', 'correct'];

/**
 * The site's runs with the simulator's verdicts (the app's run list has none): totals as the
 * portal's number cards, a run with a wrong answer in red. Open a run in the app as the user who
 * started it.
 */
export function SiteRuns({ site }: { site: Site }) {
  const { me } = useSim();
  // ?run=: the run opened from the Overview's chart, outlined and scrolled to.
  const [params] = useSearchParams();
  const focus = params.get('run');
  const [list, setList] = useState<VerdictSummary[] | null>(null);
  // Runs whose tails that were not right are shown under them (the one opened from the chart, too).
  const [shown, setShown] = useState<Set<string>>(() => new Set(focus ? [focus] : []));
  const toggle = (id: string) =>
    setShown((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const load = () =>
      sim
        .verdicts(site.external_id)
        .then((l) => {
          setList(l);
          setError(null);
        })
        .catch((e) => setError(errorText(e)));
    void load();
    const t = window.setInterval(() => void load(), 10000);
    return () => window.clearInterval(t);
  }, [site.external_id]);

  const loaded = list !== null;
  useEffect(() => {
    if (loaded && focus) document.getElementById(`run-${focus}`)?.scrollIntoView({ block: 'center' });
  }, [loaded, focus]);

  const totals: Partial<Record<VerdictKind, number>> = {};
  for (const v of list ?? []) for (const [k, n] of Object.entries(v.counts ?? {})) totals[k as VerdictKind] = (totals[k as VerdictKind] ?? 0) + n;

  return (
    <div className="space-y-4">
      {error && <ErrorBanner onClose={() => setError(null)}>{error}</ErrorBanner>}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {CARDS.map((k) => (
          <div key={k} className="rounded-2xl border border-gray-200 bg-white p-4 dark:border-gray-800 dark:bg-gray-900">
            <div className="text-xs text-gray-500 dark:text-gray-400">{VERDICT[k].label}</div>
            <div className={['mt-1 text-2xl font-semibold', (totals[k] ?? 0) > 0 ? TONE_TEXT[VERDICT[k].tone] : 'text-gray-800 dark:text-white/90'].join(' ')}>{totals[k] ?? 0}</div>
          </div>
        ))}
      </div>
      {/* The table straight on the tab (no card in the site's card), rows as the portal's. */}
      {list === null ? (
        <Spinner />
      ) : list.length === 0 ? (
        <p className="py-6 text-center text-sm text-gray-500 dark:text-gray-400">No runs with simulated devices on this site yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-gray-100 text-left text-xs whitespace-nowrap text-gray-500 dark:border-gray-800 dark:text-gray-400">
                <th className="px-3 py-3 font-medium">Run</th>
                <th className="px-3 py-3 font-medium">Submitted</th>
                <th className="px-3 py-3 font-medium">By</th>
                <th className="px-3 py-3 font-medium">State</th>
                <th className="px-3 py-3 text-center font-medium">Tails</th>
                <th className="px-3 py-3 font-medium">Verdict</th>
                <th className="px-3 py-3 font-medium">Open</th>
              </tr>
            </thead>
            <tbody>
              {list.map((v) => {
                const notRight = Object.entries(v.counts ?? {}).some(([k, n]) => k !== 'correct' && n > 0);
                const open = shown.has(v.run_id);
                return (
                  <Fragment key={v.run_id}>
                    <tr
                      id={`run-${v.run_id}`}
                      className={[
                        'border-b border-gray-100 align-middle last:border-0 dark:border-gray-800',
                        (v.counts?.wrong ?? 0) > 0 ? 'bg-error-50 dark:bg-error-500/15' : '',
                        v.run_id === focus ? 'outline-2 -outline-offset-2 outline-brand-500' : '',
                      ].join(' ')}
                    >
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        {/* The run's id as the portal and the app shorten it, with a copy button. */}
                        <span className="font-mono text-xs text-gray-700 dark:text-gray-300">{runShort(v.run_id)}</span>
                        <CopyButton text={v.run_id} label="Copy run id" className="ml-1 align-middle" />
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        {/* Date over time: the column stays narrow enough for Verdict at 1440. */}
                        <div>{when(v.queued_at).split(' ')[0]}</div>
                        <div className="text-xs text-gray-500 dark:text-gray-400">{when(v.queued_at).split(' ')[1]}</div>
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">{v.user.name ?? v.user.id}</td>
                      <td className="px-3 py-2.5">
                        <Badge tone={v.state === 'done' ? 'success' : v.state === 'failed' ? 'error' : 'gray'}>{runStateLabel(v.state)}</Badge>
                        {v.failure_reason && (
                          // Why, in words (as the app and the portal say it), under the state; the code on hover.
                          <div className="mt-0.5 max-w-40 text-xs text-error-600 dark:text-error-400" title={v.failure_reason}>
                            {failureName(v.failure_reason)}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-center tabular-nums">{v.tail_device_ids.length}</td>
                      <td className="px-3 py-2.5">
                        {v.counts ? (
                          <span className="flex flex-wrap items-center gap-1.5">
                            <CountsWithNotes counts={v.counts} domain={site.external_id} runId={v.run_id} />
                            {notRight && (
                              <button
                                type="button"
                                onClick={() => toggle(v.run_id)}
                                aria-expanded={open}
                                className="cursor-pointer rounded-full border border-gray-300 bg-white px-2 py-0.5 text-xs font-semibold text-brand-600 hover:border-brand-500 dark:border-gray-600 dark:bg-gray-900 dark:text-brand-400"
                              >
                                {open ? 'Hide why' : 'Why ›'}
                              </button>
                            )}
                          </span>
                        ) : (
                          <span className="text-xs text-gray-500 dark:text-gray-400" title={v.unjudged}>
                            {v.error ?? 'Not judged'}
                          </span>
                        )}
                        {(v.installed_wrong?.length ?? 0) > 0 && (
                          // The verdict follows the real clamp; this says the install itself is wrong.
                          <span
                            className="ml-1.5 inline-block rounded-full bg-warning-50 px-2 py-0.5 text-xs font-medium whitespace-nowrap text-warning-700 dark:bg-warning-500/15 dark:text-warning-300"
                            title={v.installed_wrong!.map(misplacedText).join('\n')}
                          >
                            {v.installed_wrong!.length} installed wrong
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-xs whitespace-nowrap">
                        {/* The two links one under the other: a narrower column. */}
                        <Link className="block text-brand-600 hover:underline dark:text-brand-400" to={`${appBase(v.user.id, site.external_id)}/runs/${encodeURIComponent(v.run_id)}`}>
                          Open as {v.user.name ?? v.user.id} →
                        </Link>
                        {me && (
                          <a className="mt-1 block text-brand-600 hover:underline dark:text-brand-400" href={`${me.portal_url}/runs/${v.run_id}`} target="_blank" rel="noreferrer">
                            Portal ↗
                          </a>
                        )}
                      </td>
                    </tr>
                    {open && (
                      <tr className="border-b border-gray-100 dark:border-gray-800">
                        <td colSpan={7} className="bg-gray-50 px-3 py-2.5 dark:bg-gray-800">
                          <RunWhy domain={site.external_id} runId={v.run_id} />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/**
 * A run's verdict counts; "Cannot judge" says why on hover, from the run's verdict (each such end's
 * note, e.g. "changed during the capture: …"), read the first time it is pointed at.
 */
function CountsWithNotes({ counts, domain, runId }: { counts: Partial<Record<VerdictKind, number>>; domain: string; runId: string }) {
  const [why, setWhy] = useState<string | null>(null);
  const load = () => {
    if (why !== null || !(counts.unknown ?? 0)) return;
    sim
      .verdict(domain, runId)
      .then((r) => {
        const ends = 'ends' in r ? r.ends.filter((e) => e.verdict === 'unknown') : [];
        setWhy(ends.map((e) => `${e.cable_end.name}: ${e.note || e.expected.why}`).join('\n') || 'No note');
      })
      .catch(() => setWhy('Could not read why'));
  };
  return (
    <span onMouseEnter={load} title={counts.unknown ? (why ?? 'Cannot judge: point again in a moment for why') : undefined}>
      <VerdictCounts counts={counts} />
    </span>
  );
}

/** What the run concluded for a tail, in words: the head it found, or why it found none. */
function foundText(e: EndVerdict): string {
  const pairs = (p?: [number, number][]) => (p ?? []).map(([a, b]) => `${a}→${b}`).join(', ');
  if (e.outcome === 'matched') return `found ${e.matched_end?.name ?? '?'}${e.pairs && e.pairs.length > 1 ? ` (ch ${pairs(e.pairs)})` : ''}`;
  if (e.outcome === 'no_match') return 'found no head';
  if (e.outcome === 'inconclusive') return e.reason === 'channel_ambiguous' ? 'could not tell the phases apart' : e.reason ? `could not tell (${e.reason.replace(/_/g, ' ')})` : 'could not tell';
  return e.outcome;
}

/**
 * Why a run was not all right: each of its tails that was not Correct, with its verdict, what the
 * simulator expected, what the run found, and the simulator's note on why they differ.
 */
function RunWhy({ domain, runId }: { domain: string; runId: string }) {
  const [v, setV] = useState<RunVerdict | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    sim
      .verdict(domain, runId)
      .then((r) => ('ends' in r ? setV(r) : setError(`The run is ${r.state}: not judged.`)))
      .catch((e) => setError(errorText(e)));
  }, [domain, runId]);
  if (error) return <p className="text-sm text-error-600 dark:text-error-400">{error}</p>;
  if (!v) return <Spinner />;
  const order: VerdictKind[] = ['wrong', 'missed', 'unexpected', 'undecided', 'unknown'];
  const ends = v.ends
    .filter((e) => e.verdict !== 'correct')
    .sort((a, b) => order.indexOf(a.verdict) - order.indexOf(b.verdict) || a.cable_end.name.localeCompare(b.cable_end.name, undefined, { numeric: true }));
  if (!ends.length) return <p className="text-sm text-gray-600 dark:text-gray-300">Every tail was right.</p>;
  return (
    <div className="space-y-2">
      {ends.map((e) => (
        <div key={e.cable_end.id} className="grid grid-cols-[9rem_minmax(0,1fr)] gap-x-3 text-[13px]">
          <span className="flex flex-col items-start gap-1">
            <b className="text-gray-900 dark:text-white">{e.cable_end.name}</b>
            <VerdictBadge v={e.verdict} />
          </span>
          <span className="min-w-0">
            <span className="flex flex-wrap items-center gap-1.5 text-gray-700 dark:text-gray-200">
              expected <ExpectedChip k={expectedKey(e.expected)} detail={expectedDetail(e.expected)} />
              <span>→ the run {foundText(e)}</span>
            </span>
            <span className="mt-0.5 block text-gray-700 dark:text-gray-200">
              <b>Why:</b> {e.note || e.expected.why}
            </span>
          </span>
        </div>
      ))}
    </div>
  );
}
