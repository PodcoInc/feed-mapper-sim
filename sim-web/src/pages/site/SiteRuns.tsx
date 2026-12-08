import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { errorText, sim } from '../../api/client';
import { misplacedText, type EndVerdict, type RunVerdict, type Site, type VerdictKind, type VerdictSummary } from '../../api/types';
import { appBase, runStateLabel } from '../../app/results';
import { VERDICT } from '../../app/Verdicts';
import { SIM_WARN, SimCounts, SimScore } from './SimScore';
import { ExpectedChip, expectedDetail, expectedKey } from '../../app/expected';
import { failureName, sizeMismatchOf, sizeWords } from '../../app/explain';
import { Badge, ErrorBanner, foundOf, RunRow, RunRowsHeader, Spinner, type RunTally } from '../../components/ui';
import { useSim } from '../../context/SimContext';

/** The totals shown as cards, in the verdict table's words and colours. */
const CARDS: VerdictKind[] = ['wrong', 'missed', 'undecided', 'correct'];

/**
 * The site's runs with the simulator's verdicts (the app's run list has none): the four SIM totals,
 * then one shared run row a run (RunRow, H4): what it found, the simulator's score after it, the
 * portal link; "Open as <user> ›" opens it in the app as the user who started it; a click shows why each tail
 * was or was not right.
 */
export function SiteRuns({ site }: { site: Site }) {
  const { me } = useSim();
  // ?run=: the run opened from the Overview's chart, outlined and scrolled to.
  const [params] = useSearchParams();
  const focus = params.get('run');
  const [list, setList] = useState<VerdictSummary[] | null>(null);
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

  const tallies = useTallies(site.external_id, list);
  const totals: Partial<Record<VerdictKind, number>> = {};
  for (const v of list ?? []) for (const [k, n] of Object.entries(v.counts ?? {})) totals[k as VerdictKind] = (totals[k as VerdictKind] ?? 0) + n;

  return (
    <div className="space-y-4">
      {error && <ErrorBanner onClose={() => setError(null)}>{error}</ErrorBanner>}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {CARDS.map((k) => (
          <div key={k} className="rounded-2xl border border-gray-200 bg-white p-4 dark:border-gray-800 dark:bg-gray-900">
            <div className="flex items-center gap-1.5 text-xs text-gray-500 dark:text-gray-400">
              <span className="rounded bg-violet-500 px-1 text-[9.5px] font-bold text-white">SIM</span>
              {VERDICT[k].label}
            </div>
            {/* The simulator's score (rule 8): violet, red only for a wrong answer or a miss. */}
            <div className={['mt-1 text-2xl font-semibold', (totals[k] ?? 0) > 0 ? (SIM_WARN.includes(k) ? 'text-error-600 dark:text-error-400' : 'text-violet-700 dark:text-violet-300') : 'text-gray-800 dark:text-white/90'].join(' ')}>{totals[k] ?? 0}</div>
          </div>
        ))}
      </div>
      {/* One row a run, the same row as the portal's and the app's run lists (H4, RunRow). */}
      {list === null ? (
        <Spinner />
      ) : list.length === 0 ? (
        <p className="py-6 text-center text-sm text-gray-500 dark:text-gray-400">No runs with simulated devices on this site yet.</p>
      ) : (
        <div className="overflow-hidden rounded-2xl border border-gray-200 dark:border-gray-800">
          <RunRowsHeader user={false} openWide />
          {list.map((v) => {
            const user = v.user.name ?? v.user.id;
            const judged = v.counts && Object.values(v.counts).some((n) => n > 0);
            return (
              // The run opened from the Overview's chart (?run=) is outlined and scrolled to.
              <div key={v.run_id} id={`run-${v.run_id}`} className={v.run_id === focus ? 'outline-2 -outline-offset-2 outline-brand-500' : ''}>
                <RunRow
                  // Re-mounted when ?run= changes, so the run opened from the chart opens its why at once.
                  key={`${v.run_id}:${focus === v.run_id}`}
                  layout="wide"
                  extraPlacement="below"
                  defaultOpen={focus === v.run_id}
                  openLabel={`Open as ${user} ›`}
                  run={{
                    id: v.run_id,
                    shortId: v.run_id.replace(/-/g, '').slice(0, 12),
                    queued_at: v.queued_at,
                    // No User column: "Open as <user> ›" names them, and the panel is too narrow for both.
                    state: <Badge tone={v.state === 'done' ? 'success' : v.state === 'failed' ? 'error' : 'gray'}>{runStateLabel(v.state)}</Badge>,
                    tally: tallies.get(v.run_id) ?? null,
                    tailCount: v.state === 'done' ? undefined : v.tail_device_ids.length,
                    failure: v.failure_reason ? failureName(v.failure_reason) : null, took: took(v.queued_at, v.finished_at),
                    // Open: the run in the app, as the user who started it.
                    to: `${appBase(v.user.id, site.external_id)}/runs/${encodeURIComponent(v.run_id)}`,
                  }}
                  extra={
                    // The simulator's own score (rule 8), what is wrong with the install, and the portal.
                    <span className="flex flex-wrap items-center gap-1.5" onClick={(e) => e.target instanceof HTMLAnchorElement && e.stopPropagation()}>
                      {v.counts ? (
                        <CountsWithNotes counts={v.counts} domain={site.external_id} runId={v.run_id} />
                      ) : (
                        <span className="text-xs text-gray-500 dark:text-gray-400" title={v.unjudged}>
                          {v.error ?? 'Not judged'}
                        </span>
                      )}
                      {(v.installed_wrong?.length ?? 0) > 0 && (
                        // The verdict follows the real clamp; this says the install itself is wrong.
                        <span
                          className="inline-block rounded-full bg-warning-50 px-2 py-0.5 text-xs font-medium whitespace-nowrap text-warning-700 dark:bg-warning-500/15 dark:text-warning-300"
                          title={v.installed_wrong!.map(misplacedText).join('\n')}
                        >
                          {v.installed_wrong!.length} installed wrong
                        </span>
                      )}
                      {me && (
                        <a className="text-xs font-semibold text-brand-600 hover:underline dark:text-brand-400" href={`${me.portal_url}/runs/${v.run_id}`} target="_blank" rel="noreferrer" title="This run on the Feed Portal">
                          Portal ↗
                        </a>
                      )}
                    </span>
                  }
                  // A click on the row opens why each tail was or was not right.
                  expand={judged ? <RunWhy domain={site.external_id} runId={v.run_id} /> : undefined}
                />
              </div>
            );
          })}
        </div>
      )}
      <p className="text-xs text-gray-500 dark:text-gray-400">A click on a run shows why each tail was or was not right.</p>
    </div>
  );
}

/**
 * What each done run found for its tails (the row's bar and counts), read once a run from its
 * verdict: a few at a time, kept for the page's life.
 */
function useTallies(domain: string, list: VerdictSummary[] | null): Map<string, RunTally> {
  const [tallies, setTallies] = useState<Map<string, RunTally>>(new Map());
  const asked = useRef(new Set<string>());
  const ids = (list ?? []).filter((v) => v.state === 'done' && v.counts).map((v) => v.run_id);
  const key = ids.join(',');
  useEffect(() => {
    const todo = ids.filter((id) => !asked.current.has(id));
    todo.forEach((id) => asked.current.add(id));
    let stop = false;
    const one = async (id: string) => {
      try {
        const r = await sim.verdict(domain, id);
        if (stop || !('ends' in r)) return;
        const found: RunTally['found'] = { head: 0, unclear: 0, none: 0 };
        for (const e of r.ends) found[foundOf(e.outcome)]++;
        setTallies((m) => new Map(m).set(id, { found, newer: 0, settled: 0 }));
      } catch {
        asked.current.delete(id);
      }
    };
    const worker = async () => {
      while (!stop && todo.length) await one(todo.shift()!);
    };
    void Promise.all(Array.from({ length: Math.min(4, todo.length) }, worker));
    return () => {
      stop = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [domain, key]);
  return tallies;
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
      <SimCounts counts={counts} />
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
            <SimScore k={e.verdict} />
          </span>
          <span className="min-w-0">
            <span className="flex flex-wrap items-center gap-1.5 text-gray-700 dark:text-gray-200">
              expected <ExpectedChip k={expectedKey(e.expected)} detail={expectedDetail(e.expected)} />
              <span>→ the run {foundText(e)}</span>
            </span>
            <span className="mt-0.5 block text-gray-700 dark:text-gray-200">
              <b>Why:</b> {sizeWhy(e) ?? (e.note || e.expected.why)}
            </span>
            {/* A head off only on size (S-1): the simulator's own settings that would explain it. */}
            {sizeWhy(e) && !!e.settings?.length && (
              <span className="mt-0.5 block text-[12px] text-gray-500 dark:text-gray-400">
                Sim settings that explain it: <code className="font-mono">{e.settings.join(', ')}</code>
              </span>
            )}
          </span>
        </div>
      ))}
    </div>
  );
}

/**
 * A no head the run explains as a head off only on size (S-1), in the app's words: "HS-02 has the same
 * shape, but 2.0× the current (size check, max 1.5×)"; null otherwise (the simulator's note).
 */
function sizeWhy(e: EndVerdict): string | null {
  if (e.outcome !== 'no_match') return null;
  const sm = sizeMismatchOf((e.reason_detail as { size_mismatch?: unknown } | null | undefined)?.size_mismatch);
  const w = sm ? sizeWords(e.cable_end.name, e.expected.pairs?.length || 1, sm) : null;
  return w ? `${w.headline} (size check, max ${sm!.ratioMax}×)${w.soft ? ': may be a different cable, or a CT setting is wrong.' : '.'}` : null;
}

/** Queued to finished, as the portal's runs list says it; nothing while it has not ended. */
function took(from: string, to?: string): string | undefined {
  const ms = to ? Date.parse(to) - Date.parse(from) : NaN;
  if (Number.isNaN(ms)) return undefined;
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${ms} ms`;
}
