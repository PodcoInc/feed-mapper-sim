import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { appApi, AppError, type CableEnd, type ChannelPair, type EndResult, type ResultDetail, type RunChannelReading, type RunView } from '../api/app';
import { appBase, replacedLive, waitingInConflict, who, whoTo } from './results';
import { appErrorNode } from './ErrorText';
import { chColor } from './channels';
import { agreesWords, channelMiss, closestNoFit, explainSheet, sameRunMaps, hasSameCount, phaseCount, noDeviceMeasure, noDeviceWords, pairLabel, partnerRemoval, PARTNER_REMOVED, phasePairAt, phaseWhy, readingWhy, sizeMismatchOf, sizeWords, type SheetCase } from './explain';
import { GoneChip, goneKey, LINE } from './lineStates';
import { useSite } from './SiteLayout';
import { reasonDetail, StatusChip, type Status } from './StatusChip';
import { saidByCard, TailCard } from './TailCard';
import { useTailResult } from './useTailResult';
import { ConflictView } from './ConflictView';
import { CandidatePicture } from './CandidatePicture';
import { ScrollBody } from './ScrollBody';
import { Bar, Waves, WhyCandidates, WhyCannotTell, WhyMatch, WhyPhases } from './WhyMatch';
import { ErrorBanner, Spinner } from '../components/ui';
import { dayTime, shortWhen } from '../components/ui/rules';

const NO_READING = ['no_current', 'clipped', 'capture_missing'];

/**
 * One tail in a bottom sheet over the site's map: what stands for it (or what the run `runId`
 * found), why, each phase's currents, what to do next, and the buttons to settle it (TailCard's).
 * Only what the engine knows: no agreement percentages, "most likely" only for one head nobody else
 * has, and no "closest head" for a tail with none. `onChanged`: after it was settled here.
 */
export function TailSheet({
  site,
  tailId,
  runId,
  onClose,
  onNext,
  nextLabel,
  onChanged,
}: {
  site: string;
  tailId: string;
  runId?: string;
  onClose: () => void;
  onNext?: () => void;
  nextLabel?: string;
  onChanged?: () => void;
}) {
  const { user = '' } = useParams();
  const api = useMemo(() => appApi(user), [user]);
  const base = appBase(user, site);
  const { d, run, cableEnds, error, setError, load } = useTailResult(api, site, tailId, runId);
  const [, setParams] = useSearchParams();
  const [busy, setBusy] = useState<string | null>(null);
  const { run: live, blocked } = useSite();
  // Any run of the site finishing may take this one over: read again.
  const liveDone = live && ['done', 'failed', 'cancelled'].includes(live.run.state) ? live.run.id : null;
  useEffect(() => {
    if (liveDone) void load();
  }, [liveDone]); // eslint-disable-line react-hooks/exhaustive-deps

  const act = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key);
    setError(null);
    try {
      await fn();
      await load();
      onChanged?.();
    } catch (e) {
      if (e instanceof AppError && e.body.code === 'run_outdated') {
        // A newer run of the owner tested it: settle it there, in this same sheet.
        const newer = typeof e.body.newer_run_id === 'string' ? e.body.newer_run_id : null;
        setError(
          <span>
            A newer run tested this tail after this one: settle it there.{' '}
            {newer && (
              <button type="button" className="cursor-pointer font-semibold underline" onClick={() => setParams((p) => (p.set('tail', tailId), p.set('run', newer), p))}>
                Open it ›
              </button>
            )}
          </span>,
        );
        void load();
      } else if (!saidByCard(e)) setError(appErrorNode(e));
      throw e;
    } finally {
      setBusy(null);
    }
  };

  const runEnd = run?.result?.ends.find((e) => e.cable_end.id === tailId);
  // Replaced, but this run's suggestion still stands on the server (P2): settled as a waiting one
  // (Replace back when its head is confirmed elsewhere, Confirm when it is free), with the tag.
  const later = !!runEnd && runEnd.standing === 'replaced' && replacedLive(d) && d!.run_id === run?.id;
  const end = later ? { ...runEnd!, standing: 'waiting' as const } : runEnd;
  const settle = !!end && end.standing === 'waiting' && run!.user.id === user;
  const [picked, setPicked] = useState<string | null>(null);
  // A run's match against a confirmed result: drawn first (head with both tails), then two choices.
  const conflictPicture = !!d && !!run && end?.outcome === 'matched' && !!end.matched_end && (settle ? waitingInConflict(end.standing, d) : d.status === 'conflict' && d.run_id === run.id);
  const view = d ? sheetView(site, d, run, end, cableEnds, user, !!runId || settle, picked, settle) : null;
  // The run's answer is what already stands (no head against a confirmed Not connected, or the same
  // head on the same wires against a confirmed match; DEMO-50 DB-26): nothing to settle, its why folded.
  const stands = d?.confirmed && d.confirmed.from_run_id !== run?.id ? d.confirmed : null;
  const agrees =
    !!view &&
    !!end &&
    end.standing === 'waiting' &&
    !!stands &&
    !conflictPicture &&
    !view.gone &&
    ((end.outcome === 'no_match' && stands.outcome === 'no_match') ||
      (end.outcome === 'matched' && stands.outcome === 'matched' && stands.matched_end?.id === end.matched_end?.id && sameRunMaps(end.channel_map, stands.channel_map)));
  const agreeW =
    agrees && stands
      ? agreesWords({ found: stands.outcome === 'matched' ? (stands.matched_end?.name ?? null) : null, by: who(stands.user), at: dayTime(stands.decided_at), how: stands.how })
      : null;
  // The sheet's own Next (what to do about this answer): shown below, and the no-device box then says only how to measure again.
  const hasNext = !!view && view.c.k !== 'matched' && view.c.k !== 'not_connected' && !view.gone && !conflictPicture && !agrees;

  return (
    <div className="flex max-h-[calc(var(--app-h,100dvh)*0.85)] flex-col rounded-t-2xl border-t border-gray-200 bg-white shadow-[0_-8px_24px_rgba(16,24,40,0.14)] dark:border-gray-700 dark:bg-gray-900">
      {/* Fixed at the top, as every sheet: the grip, the tail and its state, the run (link), ×. */}
      <div className="shrink-0 border-b border-gray-100 px-4 pt-2 pb-2 dark:border-gray-800">
        <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-gray-300 dark:bg-gray-600" aria-hidden />
        <div className="flex items-center gap-2">
          {/* The name whole: a long chip (S-1's words) wraps instead. */}
          <b className="shrink-0 text-lg text-gray-900 dark:text-white">{d?.cable_end.name ?? end?.cable_end.name ?? ''}</b>
          {view &&
            (view.gone ? (
              <GoneChip k={view.gone} />
            ) : agreeW && stands ? (
              // What stands, and that this run says the same (no bare "No head" against a confirmed Not connected).
              <StatusChip
                status={stands.outcome === 'no_match' ? 'not_connected' : 'matched'}
                detail={stands.outcome === 'matched' ? `${stands.matched_end?.name ?? ''} · ${agreeW.detail}` : agreeW.detail}
                className="min-w-0 !whitespace-normal"
              />
            ) : (
              <StatusChip status={view.status} detail={view.detail ?? reasonDetail(view.reason, view.heads)} className={view.detail ? 'min-w-0 !whitespace-normal' : undefined} />
            ))}
          {view && !view.gone && later && <GoneChip k="replaced" />}
          <button type="button" onClick={onClose} aria-label="Close" className="ml-auto cursor-pointer px-1 text-2xl leading-none text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-white">
            ×
          </button>
        </div>
        {view?.runAt && run && (
          <Link to={`${base}/runs/${run.id}`} className="text-[12px] text-brand-600 hover:underline dark:text-brand-400">
            Run of {view.runAt} ›
          </Link>
        )}
      </div>
      <ScrollBody className="px-4 pt-2 pb-3">
        {error && !blocked && (
          <div className="mt-2">
            <ErrorBanner onClose={() => setError(null)}>{error}</ErrorBanner>
          </div>
        )}
        {!d && !error && <Spinner />}
        {d && view && (
          <div className="space-y-2.5 pt-1.5 text-sm">
            {later && d.replaced_by && (
              <p className="rounded-lg border border-gray-200 bg-gray-50 px-2.5 py-1.5 text-xs text-gray-700 dark:border-gray-700 dark:bg-gray-800/60 dark:text-gray-200">
                {replacedWords(d, end!)}
              </p>
            )}
            {view.gone && end && (
              <p className="rounded-lg border border-gray-200 bg-gray-50 px-2.5 py-1.5 text-xs text-gray-700 dark:border-gray-700 dark:bg-gray-800/60 dark:text-gray-200">
                {LINE[view.gone].meaning}{' '}
                {end.standing === 'outdated' && d.run_id && d.run_id !== run?.id && (
                  <Link to={`${base}/runs/${d.run_id}`} className="font-semibold text-brand-600 hover:underline dark:text-brand-400">
                    Open the newer run ›
                  </Link>
                )}
              </p>
            )}
            {conflictPicture ? (
              <ConflictView
                site={site}
                run={run!}
                end={end!}
                d={d}
                canSettle={settle}
                card={(choice, cancel) => (
                  <fieldset disabled={!!blocked} className="m-0 min-w-0 border-0 p-0">
                    <TailCard e={end!} detail={d} owner site={site} runId={run!.id} cableEnds={cableEnds} busy={busy} act={act} api={api} base={base} inline sheet run={run} choice={choice} onChoiceCancel={cancel} />
                  </fieldset>
                )}
              />
            ) : (
              <>
                {(view.c.k === 'cannot_tell' || view.c.k === 'phases_unclear') && view.c.heads.length > 0 && (
                  <CandidatePicture
                    tail={d.cable_end.name}
                    heads={view.c.heads.map((h) => (typeof h === 'string' ? h : h.name))}
                    rival={view.c.k === 'cannot_tell' ? view.c.rival : null}
                  />
                )}
                {agreeW ? (
                  <>
                    <p className="text-[15px] leading-snug text-gray-900 dark:text-white">{agreeW.line}</p>
                    <Next text={agreeW.next} />
                    {/* How the run came to it, for whoever wants to look: folded. */}
                    <details className="rounded-lg border border-gray-200 px-2.5 py-1.5 dark:border-gray-700">
                      <summary className="cursor-pointer text-[13px] font-semibold text-brand-600 dark:text-brand-400">{agreeW.fold} ›</summary>
                      <div className="mt-2 space-y-2.5">
                        <Words c={view.c} />
                        {view.table}
                      </div>
                    </details>
                  </>
                ) : (
                  <>
                    <Words c={view.c} />
                    {view.table}
                  </>
                )}
              </>
            )}
            {/* Its device was taken off: no device now, the result stays (cable-end-persist). */}
            {d.cable_end.installed === false && (
              <div className="rounded-lg border-[1.5px] border-dashed border-gray-300 px-2.5 py-1.5 text-[13px] text-gray-700 dark:border-gray-600 dark:text-gray-200">
                {noDeviceWords(d.cable_end.name, d.cable_end.device_left_at ? dayTime(d.cable_end.device_left_at) : null).why}
                {/* With a Next or the conflict's choices below, only how to measure again: "Nothing to do" would contradict
                    them. No button: a device goes on with + Install on the site page (the one way in). */}
                <div className="mt-1 text-xs text-gray-500 dark:text-gray-400">{hasNext || conflictPicture ? noDeviceMeasure(d.cable_end.name) : noDeviceWords(d.cable_end.name, null).next}</div>
              </div>
            )}
            {view.notes.map((n, i) => (
              <p key={i} className="rounded-lg bg-warning-50 px-2.5 py-1.5 text-xs text-warning-800 dark:bg-warning-500/10 dark:text-warning-300">
                {n}
              </p>
            ))}
            {hasNext && <Next text={explainSheet(view.c).next} />}
            {/* No usable reading, or a head off only on size (S-1): its owner measures again (Measure, only this
                tail's device); others read the words only. */}
            {/* Only with a device on it (full-2 #2): with none, the box above says how to put one on. */}
            {(view.c.k === 'no_reading' || (view.c.k === 'no_head' && !!view.c.size)) && !view.gone && d.cable_end.user?.id === user && d.cable_end.installed !== false && !!d.cable_end.device_id && (
              <Link
                to={`${base}?measure=1&dev=${encodeURIComponent(d.cable_end.device_id)}`}
                className="block rounded-xl bg-brand-600 py-2.5 text-center text-[15px] font-semibold text-white hover:bg-brand-700"
              >
                ▶ Measure again
              </Link>
            )}
            {conflictPicture || agrees ? null : settle ? (
              <fieldset disabled={!!blocked} className="m-0 min-w-0 border-0 p-0">
                <TailCard e={end!} detail={d} owner site={site} runId={run!.id} cableEnds={cableEnds} busy={busy} act={act} api={api} base={base} inline sheet run={run} onPick={setPicked} />
              </fieldset>
            ) : (
              end?.standing === 'waiting' &&
              run &&
              !d.how && <p className="text-xs text-gray-500 dark:text-gray-400">Only {whoTo(run.user, user)}, who ran it, can settle this run's answer.</p>
            )}
          </div>
        )}
        {/* Next in the host's list: the one action left when there is nothing to settle (solid, whole
            row); under the settle buttons, the second one (outline). */}
        {onNext && (
          <button
            type="button"
            onClick={onNext}
            className={[
              'mt-3 block w-full cursor-pointer rounded-xl py-3 text-center text-base font-semibold',
              settle
                ? 'border-[1.5px] border-brand-500 bg-white text-brand-600 hover:bg-brand-50 dark:bg-gray-900 dark:text-brand-400 dark:hover:bg-brand-500/10'
                : 'bg-brand-600 text-white hover:bg-brand-700',
            ].join(' ')}
          >
            {nextLabel ?? 'Next'} ›
          </button>
        )}
      </ScrollBody>
    </div>
  );
}

/** A replaced result that still stands as a suggestion: what happened, and what can be done now. */
function replacedWords(d: ResultDetail, end: EndResult): string {
  const tail = d.cable_end.name;
  const head = end.matched_end?.name ?? 'its head';
  const by = d.replaced_by ? `${who(d.replaced_by.user)}, ${shortWhen(d.replaced_by.at)}` : '';
  return d.status === 'conflict'
    ? `It was confirmed on ${head}, then ${d.replaced_by?.result ? `${d.replaced_by.result.cable_end.name}'s result took ${head}` : 'another result replaced it'}${by ? ` (${by})` : ''}. You can put it back if ${tail} is the one on ${head}.`
    : `It was confirmed, then replaced${by ? ` (${by})` : ''}; ${head} is free again: confirm it if ${tail} is on ${head}.`;
}

function Words({ c }: { c: SheetCase }) {
  const x = explainSheet(c);
  return (
    <div>
      <p className="text-[16px] leading-snug font-semibold text-gray-900 dark:text-white">{x.title}</p>
      {x.sub && <p className="mt-0.5 text-[13px] text-gray-600 dark:text-gray-300">{x.sub}</p>}
      {x.why && (
        <p className="mt-2 rounded-lg border border-gray-200 bg-gray-50 px-2.5 py-1.5 text-[13px] text-gray-700 dark:border-gray-700 dark:bg-gray-800/60 dark:text-gray-200">
          <b>Why: </b>
          {x.why}
        </p>
      )}
    </div>
  );
}

function Next({ text }: { text: string }) {
  return (
    <p className="rounded-md border-l-4 border-brand-500 bg-brand-50 px-2.5 py-1.5 text-[13px] text-gray-800 dark:bg-brand-500/10 dark:text-gray-100">
      <b className="text-brand-700 dark:text-brand-300">Next: </b>
      {text}
    </p>
  );
}

type View = {
  c: SheetCase;
  status: Status;
  gone: ReturnType<typeof goneKey>;
  runAt: string | null;
  table: ReactNode;
  notes: string[];
  /** Why the run could not tell, and how many heads it could not tell apart: the chip's words (P3). */
  reason: string | null;
  heads: number;
  /** The chip's words when they come from the case itself (S-1: a head failed on size only). */
  detail?: string;
};

/**
 * What the sheet shows. `fromRun`: the run's own answer (opened from a run, or the run waits for this
 * user to settle it); else what stands now, with the run (the owner's latest) for its readings.
 */
function sheetView(
  site: string,
  d: ResultDetail,
  run: RunView | null,
  end: EndResult | undefined,
  cableEnds: CableEnd[],
  viewer: string,
  fromRun: boolean,
  picked: string | null,
  settling: boolean,
): View {
  const tail = d.cable_end.name;
  const readings = run?.result?.detail?.channels ?? [];
  const read = (device: string, ch: number) => readings.find((r) => r.device_id === device && r.channel === ch);
  const ratioMax = run?.thresholds?.rms_ratio_max ?? 1.5;
  const ce = (id?: string | null) => cableEnds.find((c) => c.id === id);
  const runEnds = run?.result?.ends ?? [];
  const notes: string[] = [];
  // The run's time, short (month-day hour:minute): the sheet's header is one line on a phone.
  const runAt = run && end ? dayTime(run.finished_at ?? run.queued_at) : null;
  const settledFromRun = end?.standing === 'confirmed' || end?.standing === 'decided';
  const useRun = !!end && fromRun && !settledFromRun;
  const gone = useRun ? goneKey(end.standing) : null;

  // Each phase: head A, tail A, ✓ / ✕ and why, from the run's pairing.
  const phases = (map: ChannelPair[] | null | undefined, sameRun: boolean): ReactNode => {
    const rows = (map ?? []).filter((p) => typeof p.r === 'number' && typeof p.rms_head === 'number');
    if (!rows.length) return null;
    return (
      <div>
        <table className="w-full text-[13px]">
          <thead>
            <tr className="text-left text-[11px] text-gray-500 dark:text-gray-400">
              <th className="py-1 font-normal">At the run</th>
              <th className="py-1 text-right font-normal">Head</th>
              <th className="py-1 text-right font-normal">Tail</th>
              <th className="py-1 pl-3 font-normal" />
            </tr>
          </thead>
          <tbody>
            {rows.map((p) => {
              const why = phaseWhy(p, sameRun ? { head: read(p.head.device_id, p.head.channel), tail: read(p.tail.device_id, p.tail.channel) } : {}, ratioMax);
              return (
                <tr key={`${p.head.channel}-${p.tail.channel}`} className="border-t border-gray-100 dark:border-gray-800">
                  <td className="py-1">
                    <span className="mr-1 inline-block size-2 rounded-full" style={{ background: chColor(p.head.channel) }} />
                    {/* With the phases when the server gives them (L1 ch1 → L1 ch2), on an end of more than one. */}
                    {pairLabel([p.head.channel, p.tail.channel], phasePairAt(d.channel_pairs, d.phase_pairs, [p.head.channel, p.tail.channel]), d.cable_end.phases)}
                  </td>
                  <td className="py-1 text-right tabular-nums">{amps(p.rms_head)}</td>
                  <td className="py-1 text-right tabular-nums">{amps(p.rms_tail)}</td>
                  <td className={['py-1 pl-3', why ? 'text-error-700 dark:text-error-400' : 'text-success-700 dark:text-success-400'].join(' ')}>
                    {why ? `✕ ${why}` : '✓'}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className="mt-0.5 text-[11px] text-gray-500 dark:text-gray-400">At the run, not now: RMS over the part both ends were compared on, after lining them up.</p>
      </div>
    );
  };
  // One end's phases as the run read them: current, or why there is none.
  const endReadings = (e: CableEnd | undefined) =>
    (e?.channels ?? []).map((c) => ({ ch: c.channel, r: e ? read(e.device_id, c.channel) : undefined }));
  const readingCell = (r: RunChannelReading | undefined) =>
    !r ? '—' : !r.active ? <span className="text-error-700 dark:text-error-400">No current</span> : r.clipped ? <span className="text-error-700 dark:text-error-400">Over range</span> : amps(r.rms_a);
  const sideBySide = (head: CableEnd | undefined): ReactNode => {
    const h = endReadings(head);
    const t = endReadings(ce(d.cable_end.id));
    if (!t.length || !readings.length) return null;
    const n = Math.max(h.length, t.length);
    return (
      <div>
        <table className="w-full text-[13px]">
          <thead>
            <tr className="text-left text-[11px] text-gray-500 dark:text-gray-400">
              <th className="py-1 font-normal">{head?.name ?? 'Head'} at the run</th>
              <th className="py-1 text-right font-normal" />
              <th className="w-6" />
              <th className="py-1 font-normal">{tail} at the run</th>
              <th className="py-1 text-right font-normal" />
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: n }, (_, i) => (
              <tr key={i} className="border-t border-gray-100 dark:border-gray-800">
                <td className="py-1">{h[i] && <ChDot ch={h[i].ch} />}</td>
                <td className="py-1 text-right tabular-nums">{h[i] ? readingCell(h[i].r) : ''}</td>
                <td />
                <td className="py-1">{t[i] && <ChDot ch={t[i].ch} />}</td>
                <td className="py-1 text-right tabular-nums">{t[i] ? readingCell(t[i].r) : ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-0.5 text-[11px] text-gray-500 dark:text-gray-400">At the run, not now (RMS over the recording). Each side is listed on its own: the same row does not mean they are connected.</p>
      </div>
    );
  };
  const tailOnly = (): ReactNode => {
    const t = endReadings(ce(d.cable_end.id));
    if (!t.length || !readings.length) return null;
    const top = Math.max(1e-9, ...t.map((x) => x.r?.rms_a ?? 0));
    return (
      <div>
        <div className="text-[11px] text-gray-500 dark:text-gray-400">{tail}'s phases at the run, not now (RMS over the recording)</div>
        <div className="mt-1 space-y-1">
          {t.map((x) => (
            <div key={x.ch} className="grid grid-cols-[3rem_1fr] items-center gap-2 text-[12px]">
              <ChDot ch={x.ch} />
              {x.r && x.r.active && !x.r.clipped ? (
                <Bar frac={x.r.rms_a / top} color="#ea7a12" label={`${x.r.rms_a.toFixed(1)} A`} />
              ) : (
                <span className="text-right">{readingCell(x.r)}</span>
              )}
            </div>
          ))}
        </div>
      </div>
    );
  };

  // A run that could not tell (from the run when it is the run's, else the row's names).
  const unclear = (reason: string | null): { c: SheetCase; status: Status; table: ReactNode } => {
    const cands = useRun || end?.outcome === 'inconclusive' ? (end?.reason_detail?.candidates ?? []) : [];
    const names = cands.length ? cands.map((c) => c.cable_end.name) : d.candidates.map((c) => c.name);
    if (reason === 'channel_ambiguous') {
      const only = cands.length === 1 ? cands[0].cable_end : d.candidates.length === 1 ? d.candidates[0] : null;
      // The one head is matched to another tail in this run: not "most likely".
      const taken = only ? runEnds.find((x) => x.cable_end.id === only.id && x.outcome === 'matched' && x.matched_end && x.matched_end.id !== d.cable_end.id) : undefined;
      // Which cause, when the run says (one head): no one lag, or another order almost as good.
      const pair = only && run ? (run.result?.pairs ?? []).find((p) => p.head.id === only.id && p.tail.id === d.cable_end.id) : undefined;
      const margin = pair?.channel_margin ?? (cands.length === 1 ? cands[0].channel_margin : null) ?? null;
      const cause = pair?.lags_agree === false ? 'lag' : pair?.lags_agree && margin !== null && margin < (run?.thresholds?.margin_min ?? 0.02) ? 'alike' : null;
      return {
        c: { k: 'phases_unclear', heads: names, takenBy: taken?.matched_end?.name ?? null, cause },
        status: 'phases_unclear',
        table: only
          ? run && cands.length === 1 && ce(only.id)
            ? <WhyPhases site={site} run={run} tailId={d.cable_end.id} cand={cands[0]} first={sideBySide(ce(only.id))} waves={!settling} />
            : sideBySide(ce(only.id))
          : run && cands.length > 1
            ? <WhyCandidates site={site} run={run} tailId={d.cable_end.id} cands={cands} />
            : null,
      };
    }
    if (reason && NO_READING.includes(reason)) {
      const t = ce(d.cable_end.id);
      // No usable reading: still Cannot tell, with why and the step; no recording at all: Not tested (P3).
      return {
        c: { k: 'no_reading', reason, device: t?.device_id ?? null, minAmps: run?.thresholds?.min_amps ?? null },
        status: reason === 'capture_missing' ? 'not_tested' : 'cannot_tell',
        table: tailOnly(),
      };
    }
    // Cannot tell between heads: whom each is matched to, and for one head, the tail it fits as well.
    const heads = cands.length ? cands.map((c) => ({ name: c.cable_end.name, matchedTo: c.matched_to?.name ?? null })) : names.map((n) => ({ name: n }));
    let rival: string | null = null;
    if (cands.length === 1 && !cands[0].matched_to) {
      const h = cands[0].cable_end.id;
      const other = (run?.result?.pairs ?? [])
        .filter((p) => p.head.id === h && p.tail.id !== d.cable_end.id && p.passed)
        .sort((a, b) => b.score - a.score)[0];
      rival = other?.tail.name ?? null;
    }
    return {
      c: { k: 'cannot_tell', heads, rival },
      status: 'cannot_tell',
      table: run && cands.length ? <WhyCannotTell site={site} run={run} tailId={d.cable_end.id} cands={cands} picked={settling ? picked : null} /> : null,
    };
  };

  const noHead = (): { c: SheetCase; status: Status; table: ReactNode; detail?: string } => {
    const t = ce(d.cable_end.id);
    const k = phaseCount(t ?? d.cable_end);
    const heads = cableEnds.filter((c) => c.side === 'head' && phaseCount(c) === k);
    const inRun = (id: string) => runEnds.find((x) => x.cable_end.id === id);
    const notCompared = heads
      .filter((h) => NO_READING.includes(inRun(h.id)?.reason ?? ''))
      .map((h) => ({ name: h.name, why: readingWhy(undefined, inRun(h.id)?.reason) }));
    const skipped = new Set(notCompared.map((h) => h.name));
    const deadPhases = heads
      .filter((h) => !skipped.has(h.name) && inRun(h.id))
      .flatMap((h) =>
        h.channels
          .map((c) => ({ c, r: read(h.device_id, c.channel) }))
          .filter(({ r }) => r && (!r.active || r.clipped))
          .map(({ c, r }) => ({ name: h.name, channel: c.channel, why: readingWhy(r) })),
      );
    // By the cable's phases: after its devices were taken off, the ends have no channels (QA-50).
    const sameCount = !run || hasSameCount({ side: 'tail', phases: k }, runEnds.map((x) => x.cable_end));
    // S-1: a head with the tail's shape on every phase failed on size only: named, with the CT to check.
    const sm = sizeMismatchOf(end?.outcome === 'no_match' ? end.reason_detail?.size_mismatch : d.size_mismatch);
    const size = sm ? sizeWords(tail, k || 1, sm, { score: false }) : null;
    if (size && sm) {
      const pair = (run?.result?.pairs ?? []).find((p) => p.tail.id === d.cable_end.id && p.head.name === sm.heads[0].name);
      return {
        c: { k: 'no_head', tail, phases: k, sameCount, notCompared, deadPhases, size },
        status: 'no_head',
        detail: size.short,
        table: pair ? phases(pair.channel_map, true) : tailOnly(),
      };
    }
    const listNode =
      sameCount && run ? (
        <div className="rounded-lg border border-gray-200 px-2.5 py-1.5 text-[13px] dark:border-gray-700">
          {notCompared.length + deadPhases.length === 0 ? (
            <span className="text-gray-600 dark:text-gray-300">{k > 1 ? 'Every head was compared, and each had current on every phase.' : 'Every head was compared, and each had current.'}</span>
          ) : (
            <>
              <div className="text-[11px] text-gray-500 dark:text-gray-400">Heads this run could not use in full</div>
              {notCompared.map((h) => (
                <div key={h.name}>
                  <b>{h.name}</b> not compared: {h.why}
                </div>
              ))}
              {deadPhases.map((h) => (
                <div key={`${h.name}-${h.channel}`}>
                  <b>
                    {h.name} ch{h.channel}
                  </b>
                  : {h.why}
                </div>
              ))}
            </>
          )}
        </div>
      ) : null;
    // The run's closest head by its own score (as the portal names it), ruled out phase by phase:
    // shape, size, or no current there (c3: under min_amps a channel is not the same line, but it was
    // not compared, so it is not "not the shape"). None compared: no block.
    const closest = (run?.result?.pairs ?? []).filter((p) => p.tail.id === d.cable_end.id).sort((a, b) => b.score - a.score)[0];
    let closestNode: ReactNode = null;
    if (closest && run) {
      const th = { minAmps: run.thresholds?.min_amps, ratioMax: run.thresholds?.rms_ratio_max, nrmseMax: run.thresholds?.nrmse_max };
      const count = { shape: 0, size: 0, noCurrent: 0, other: 0 };
      for (const ch of closest.channel_map) {
        const m = channelMiss(ch, th);
        if (m !== 'same') count[m]++;
      }
      const w = closestNoFit({ tail, head: closest.head.name, phases: closest.channel_map.length, ...count });
      closestNode = (
        <div className="rounded-lg border border-gray-200 px-2.5 py-2 text-[13px] dark:border-gray-700">
          <div className="font-semibold text-gray-900 dark:text-white">{w.title}</div>
          <div className="text-gray-700 dark:text-gray-200">{w.why}</div>
          {/* Shown while settling too: it is why Not connected may be right. */}
          {(
            <>
              <div className="mt-1.5 text-[12px] font-semibold text-gray-800 dark:text-gray-100">
                {tail} on {closest.head.name} <span className="font-normal text-gray-500 dark:text-gray-400">lined up as the run did</span>
              </div>
              <Waves site={site} run={run} runId={run.id} tailId={d.cable_end.id} headId={closest.head.id} />
              <div className="mt-0.5 text-[11.5px] text-gray-500 dark:text-gray-400">
                Blue = {closest.head.name} (head), orange = {tail} (tail), at one scale.{count.shape > 0 && ' A few cycles of any two loads look alike; the run compares how they rise and fall over the whole recording, and there they differ.'}
              </div>
            </>
          )}
        </div>
      );
    }
    return {
      c: { k: 'no_head', tail, phases: k, sameCount, notCompared, deadPhases },
      status: 'no_head',
      table: (
        <>
          {listNode}
          {closestNode}
          {tailOnly()}
        </>
      ),
    };
  };

  let v: { c: SheetCase; status: Status; table: ReactNode; detail?: string };
  if (useRun) {
    if (end.outcome === 'matched') {
      const head = end.matched_end?.name ?? '';
      const conflict = waitingInConflict(end.standing, d);
      const other = d.conflict_with[0] ?? d.would_replace?.find((r) => r.cable_end.id !== d.cable_end.id);
      v = conflict
        ? { c: { k: 'conflict', tail, head, other: other?.cable_end.name ?? null }, status: 'conflict', table: phases(end.channel_map, true) }
        : {
            c: { k: 'to_confirm', tail, head },
            status: 'to_confirm',
            table:
              end.matched_end && end.channel_map?.length ? (
                <WhyMatch site={site} run={run!} tailId={d.cable_end.id} headId={end.matched_end.id} map={end.channel_map} cableEnds={cableEnds} />
              ) : (
                phases(end.channel_map, true)
              ),
          };
    } else if (end.outcome === 'no_match') v = noHead();
    else v = unclear(end.reason);
  } else {
    const sameRun = (rid: string | null | undefined) => !!run && rid === run.id;
    switch (d.status) {
      case 'matched':
        v = {
          c: { k: 'matched', tail, head: d.matched_end?.name ?? '', how: d.how ?? 'confirmed', by: who(d.decided_by), at: shortWhen(d.decided_at), note: d.confirmed?.note },
          status: 'matched',
          table: phases(d.confirmed?.channel_map ?? d.channel_map, sameRun(d.confirmed?.from_run_id)),
        };
        for (const x of d.disagreements) notes.push(`A newer run (${who(x.run.user)}, ${shortWhen(x.run.finished_at)}) suggests ${x.suggests.name}.`);
        break;
      case 'no_match':
        if (d.how) v = { c: { k: 'not_connected', tail, by: who(d.decided_by), at: shortWhen(d.decided_at), note: d.confirmed?.note }, status: 'not_connected', table: null };
        else if (d.rejected)
          v = {
            c: { k: 'not_right', tail, head: end?.matched_end?.name ?? null, by: whoTo(d.cable_end.user, viewer) },
            status: 'no_head',
            table: null,
          };
        else v = noHead();
        break;
      case 'suggested':
      case 'conflict': {
        const head = d.matched_end?.name ?? '';
        const map = d.channel_map ?? (end?.outcome === 'matched' ? end.channel_map : null);
        v =
          d.status === 'conflict'
            ? { c: { k: 'conflict', tail, head, other: d.conflict_with[0]?.cable_end.name ?? null }, status: 'conflict', table: phases(map, sameRun(d.from_run_id)) }
            : {
                c: { k: 'to_confirm', tail, head },
                status: 'to_confirm',
                table:
                  run && sameRun(d.from_run_id) && d.matched_end && map?.length ? (
                    <WhyMatch site={site} run={run} tailId={d.cable_end.id} headId={d.matched_end.id} map={map} cableEnds={cableEnds} />
                  ) : (
                    phases(map, sameRun(d.from_run_id))
                  ),
              };
        break;
      }
      case 'inconclusive':
        v = unclear(d.reason);
        break;
      default:
        v = { c: { k: 'not_tested', notRecorded: !!run && !end }, status: 'not_tested', table: null };
    }
  }
  if (d.config_changed) notes.push('The device or its CTs changed since this result: it may be out of date. Run mapping again to check.');
  if (d.replaced_by && !useRun)
    notes.push(
      d.replaced_by.result
        ? `Its confirmed result was replaced by ${who(d.replaced_by.user)}, ${shortWhen(d.replaced_by.at)}${d.replaced_by.note ? `: “${d.replaced_by.note}”` : ''}. What stands: ${who(d.replaced_by.result.user)}'s ${d.replaced_by.result.cable_end.name} ↔ ${d.replaced_by.result.matched_end?.name ?? 'not connected'}. Run mapping again to check, or ask ${who(d.replaced_by.user)}.`
        : partnerRemoval(d.replaced_by.note)
          ? `${PARTNER_REMOVED} (${who(d.replaced_by.user)}), ${shortWhen(d.replaced_by.at)}${partnerRemoval(d.replaced_by.note)!.note ? `: “${partnerRemoval(d.replaced_by.note)!.note}”` : ''}.`
          : `Cleared in Feed Portal by ${who(d.replaced_by.user)}, ${shortWhen(d.replaced_by.at)}${d.replaced_by.note ? `: “${d.replaced_by.note}”` : ''}.`,
    );
  const reason = useRun ? end.reason : d.reason;
  const heads = useRun ? (end.reason_detail?.candidates?.length ?? 0) : d.candidates.length;
  return { ...v, gone, runAt, notes, reason: v.status === 'cannot_tell' || v.status === 'not_tested' ? reason : null, heads };
}

const amps = (a: number) => (Number.isFinite(a) ? `${a.toFixed(1)} A` : '—');

function ChDot({ ch }: { ch: number }) {
  return (
    <span className="inline-flex items-center gap-1">
      <span className="inline-block size-2 rounded-full" style={{ background: chColor(ch) }} />
      ch{ch}
    </span>
  );
}
