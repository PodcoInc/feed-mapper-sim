import { useEffect, useState } from 'react';
import { errorText, sim } from '../api/client';
import type { EndVerdict, RunVerdict, VerdictKind } from '../api/types';
import { Badge, Card, ErrorBanner, Spinner, type Tone } from '../components/ui';

export const VERDICTS: VerdictKind[] = ['wrong', 'missed', 'undecided', 'unexpected', 'correct', 'unknown'];

const LABEL: Record<VerdictKind, string> = {
  wrong: 'wrong answer',
  missed: 'missed',
  undecided: 'not decided',
  unexpected: 'not as expected',
  correct: 'correct',
  unknown: 'cannot judge',
};

export function verdictTone(v: VerdictKind): Tone {
  if (v === 'wrong') return 'error';
  if (v === 'correct') return 'success';
  if (v === 'unknown') return 'gray';
  return 'warning';
}

export function VerdictBadge({ v }: { v: VerdictKind }) {
  return (
    <Badge tone={verdictTone(v)} className={v === 'wrong' ? 'font-bold ring-2 ring-error-500' : ''}>
      {v === 'wrong' ? '✖ ' : ''}
      {LABEL[v]}
    </Badge>
  );
}

/** Non-zero counts in one line, wrong answers first: "1 wrong answer · 3 correct". */
export function verdictLine(counts: Partial<Record<VerdictKind, number>>): string {
  return VERDICTS.filter((k) => (counts[k] ?? 0) > 0)
    .map((k) => `${counts[k]} ${LABEL[k]}`)
    .join(' · ');
}

/** Non-zero counts as badges; wrong answers first. */
export function VerdictCounts({ counts }: { counts: Partial<Record<VerdictKind, number>> }) {
  const shown = VERDICTS.filter((k) => (counts[k] ?? 0) > 0);
  if (shown.length === 0) return <span className="text-xs text-gray-500">no tail ends</span>;
  return (
    <span className="inline-flex flex-wrap gap-1">
      {shown.map((k) => (
        <Badge key={k} tone={verdictTone(k)} className={k === 'wrong' ? 'font-bold ring-2 ring-error-500' : ''}>
          {LABEL[k]} {counts[k]}
        </Badge>
      ))}
    </span>
  );
}

const pairs = (p?: [number, number][]) => (p && p.length ? p.map(([h, t]) => `${h}→${t}`).join(', ') : '');

function expectedText(e: EndVerdict['expected']): string {
  if (e.kind === 'match') return `${e.head?.name ?? '?'}${e.pairs && e.pairs.length > 1 ? ` (ch ${pairs(e.pairs)})` : ''}${e.either ? ', or cannot tell' : ''}`;
  if (e.kind === 'no_match') return e.either ? 'no match, or cannot tell' : 'no match';
  if (e.kind === 'inconclusive') return 'cannot be told apart';
  return 'unknown';
}

function serverText(v: EndVerdict): string {
  if (v.outcome === 'matched') return `${v.matched_end?.name ?? '?'}${v.pairs && v.pairs.length > 1 ? ` (ch ${pairs(v.pairs)})` : ''}`;
  return v.reason ? `${v.outcome} · ${v.reason}` : v.outcome;
}

/**
 * The simulator's verdict on a run: what the server should have concluded for each tail end (from
 * the sources the devices read when the capture started) against what it did. Worked out by the
 * sim-server with the mapping key; the app does not see it.
 */
export function VerdictCard({ domain, runId, state }: { domain: string; runId: string; state: string | undefined }) {
  const [v, setV] = useState<RunVerdict | null>(null);
  const [none, setNone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const ended = state === 'done' || state === 'failed' || state === 'cancelled';

  useEffect(() => {
    if (!ended) return;
    let stop = false;
    sim
      .verdict(domain, runId)
      .then((r) => {
        if (stop) return;
        if ('ends' in r) setV(r);
        else setNone(`The run is ${r.state}.`);
      })
      .catch((e) => {
        if (stop) return;
        if ((e as { code?: string }).code === 'sim_no_record') setNone('No simulated device recorded in this run: nothing to judge against.');
        else setError(errorText(e));
      });
    return () => {
      stop = true;
    };
  }, [domain, runId, ended]);

  const header = (
    <div className="flex flex-wrap items-center gap-3">
      <span className="font-medium">Simulator verdict</span>
      <span className="text-xs text-gray-500">worked out by the simulator from what each CT was on when the capture started; not part of the app</span>
      {v && <VerdictCounts counts={v.counts} />}
    </div>
  );
  if (!ended) return null;
  return (
    <Card header={header} className="border-dashed">
      {error && <ErrorBanner>{error}</ErrorBanner>}
      {none && <p className="text-sm text-gray-500">{none}</p>}
      {!v && !none && !error && <Spinner />}
      {v && v.state !== 'done' && <p className="text-sm text-gray-500">The run {v.state}{v.failure_reason ? ` (${v.failure_reason})` : ''}: not judged.</p>}
      {v && v.state === 'done' && (
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-gray-500 dark:text-gray-400">
              <th className="pr-4 pb-1 font-medium">Tail</th>
              <th className="pr-4 pb-1 font-medium">Expected</th>
              <th className="pr-4 pb-1 font-medium">Server</th>
              <th className="pr-4 pb-1 font-medium">Verdict</th>
              <th className="pb-1 font-medium">Why</th>
            </tr>
          </thead>
          <tbody>
            {v.ends.map((e) => (
              <tr
                key={e.cable_end.id}
                className={['border-t border-gray-100 align-top dark:border-gray-800', e.verdict === 'wrong' ? 'bg-error-50 dark:bg-error-500/15' : ''].join(' ')}
              >
                <td className="py-1 pr-4 font-medium whitespace-nowrap">{e.cable_end.name}</td>
                <td className="py-1 pr-4">{expectedText(e.expected)}</td>
                <td className="py-1 pr-4">{serverText(e)}</td>
                <td className="py-1 pr-4">
                  <VerdictBadge v={e.verdict} />
                </td>
                <td className="py-1 text-xs text-gray-600 dark:text-gray-300">
                  {e.note || e.expected.why}
                  {e.note && e.expected.why && !e.note.includes(e.expected.why) && <span className="text-gray-400"> · expected: {e.expected.why}</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  );
}
