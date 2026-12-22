import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { GRIP_CLASS, SHEET_BOX } from './SheetDock';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { appApi, AppError, type CableEnd, type ChannelPair, type EndResult, type ResultDetail, type RunChannelReading, type RunView } from '../api/app';
import { appBase, replacedLive, waitingInConflict, who, whoTo } from './results';
import { appErrorNode } from './ErrorText';
import { chColor } from './channels';
import { agreesWords, replacedByLine, settledLine, explainSheet, noDeviceLine, sameRunMaps, sheetNextFor, hasSameCount, phaseCount, pairLabel, removedEarlier, runWires, partnerRemoval, blockedLine, clearedByText, phasePairAt, phaseWhy, readingWhy, deadOwnLine, sizeMismatchOf, sizeWords, type SheetCase } from './explain';
import { GoneChip, goneKey, LINE } from './lineStates';
import { useSite } from './SiteLayout';
import { blockedDetail, reasonDetail, STATUS, StatusChip, type Status } from './StatusChip';
import { NewRunChip } from './StatusSummary';
import { saidByCard, TailCard } from './TailCard';
import { WireTag } from './WireLabel';
import { useTailResult } from './useTailResult';
import { EndHeadLine, EndWatch, EndWatchTag } from './EndWatch';
import { ConflictView } from './ConflictView';
import { CandidatePicture } from './CandidatePicture';
import { ScrollBody } from './ScrollBody';
import { Bar, Block, Others, PhaseBars, Waves, WhyCandidates, WhyCannotTell, WhyMatch, WhyPhases } from './WhyMatch';
import { byRunFit, noneCloseOf } from './rank';
import { ErrorBanner, Spinner } from '../components/ui';
import { dayTime, shortWhen } from '../components/ui/rules';

const NO_READING = ['no_current', 'clipped', 'capture_missing'];

/**
 * One tail in a bottom sheet over the site's map: what stands for it (or what run `runId` found),
 * why, each phase's currents, what to do next, and TailCard's buttons to settle it. Only what the
 * engine knows: no agreement percentages.
 * `record`: opened from the run's own page, a run is a record: only what that run found, no
 * standing; the settle form only for the owner's answers still waiting.
 */
export function TailSheet({
  site,
  tailId,
  runId,
  onClose,
  onNext,
  nextLabel,
  onChanged,
  record = false,
}: {
  site: string;
  tailId: string;
  runId?: string;
  record?: boolean;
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
  const { run: live, blocked, state: siteState } = useSite();
  const watchEnd = siteState?.cable_ends.find((c) => c.id === tailId) ?? null;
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
      } else if (e instanceof AppError && (e.body.code === 'result_cleared' || e.body.code === 'config_changed')) {
        // Read again: the row's confirm_blocked then says it above the readings, the buttons gone.
        setError(appErrorNode(e));
        void load();
      } else if (!saidByCard(e)) setError(appErrorNode(e));
      throw e;
    } finally {
      setBusy(null);
    }
  };

  const runEnd = run?.result?.ends.find((e) => e.cable_end.id === tailId);
  // Replaced, but this run's suggestion still stands on the server: settled as a waiting one, with the tag.
  const later = !record && !!runEnd && runEnd.standing === 'replaced' && replacedLive(d) && d!.run_id === run?.id;
  const end = later ? { ...runEnd!, standing: 'waiting' as const } : runEnd;
  // Only the tail's owner settles, and only their own run's answer (the server's not_run_owner): a run
  // of someone else (the tail moved to another owner since) is read only.
  const owner = d?.cable_end.user ?? null;
  const othersRun = !!end && end.standing === 'waiting' && !!run && owner?.id !== run.user.id;
  // The server would refuse Confirm, Decide and Replace from this run (its owner's latest): said, no buttons.
  const refused = d?.confirm_blocked && run && d.run_id === run.id ? d.confirm_blocked : null;
  const settle = !!end && end.standing === 'waiting' && run!.user.id === user && !othersRun && !refused;
  const [picked, setPicked] = useState<string | null>(null);
  const conflictPicture = !!d && !!run && end?.outcome === 'matched' && !!end.matched_end && (settle ? waitingInConflict(end.standing, d) : !record && d.status === 'conflict' && d.run_id === run.id);
  // Site mode, a settled result standing and the owner's newer run waiting with another answer: the sheet
  // says what stands, the newer run's answer under its headline.
  const standsNow = !record && !runId && !!d?.how && !!d.confirmed && d.confirmed.from_run_id !== run?.id;
  const view = d ? sheetView(site, d, run, end, cableEnds, user, !!runId || (settle && !standsNow), picked, settle, record) : null;
  // The run's answer is what already stands: nothing to settle, its why folded.
  const stands = d?.confirmed && d.confirmed.from_run_id !== run?.id ? d.confirmed : null;
  const agrees =
    !record &&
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
  const x = view ? explainSheet(view.c) : null;
  // No head because of the set-up (its own CT with no current): no Not connected.
  const setUp = view?.c.k === 'no_head' && !!view.c.deadOwn?.length;
  const actor = view?.c.k === 'not_right' ? d?.cable_end.user : (run?.user ?? d?.cable_end.user);
  const headline = !view
    ? ''
    : agrees && stands
      ? stands.outcome === 'matched'
        ? `${d!.cable_end.name} is on ${stands.matched_end?.name ?? ''}`
        : `${d!.cable_end.name} is not connected to any head`
      : x!.title;
  // Not the owner's run: no Next for anyone. A run's record: Next only for the owner's answer still waiting.
  const nextText = !view || view.gone || othersRun || refused || (record && !settle) ? null : agrees ? null : sheetNextFor(view.c, actor ? who(actor) : null, !!actor && actor.id === user, d!.cable_end.installed === false || !d!.cable_end.device_id ? d!.cable_end.name : null);
  const lead = !view || agrees ? null : [x!.sub, x!.why].filter(Boolean).join(' ') || null;
  const foot: ReactNode =
    // Site mode: when the line under the header says who settled it, the footer does not repeat it.
    agrees && stands && !(!record && d && byLine(d)) ? (
      <p>
        {stands.how === 'decided' ? 'Decided' : 'Confirmed'} by <b>{who(stands.user)}</b> · {dayTime(stands.decided_at)}{' '}
        {stands.from_run_id && (
          <Link to={`${base}/runs/${stands.from_run_id}`} className="text-brand-600 hover:underline dark:text-brand-400">
            from an earlier run ›
          </Link>
        )}
      </p>
    ) : x?.foot && !(!record && d && byLine(d)) ? (
      <p>
        {x.foot}
        {x.note && <span className="block text-gray-500 dark:text-gray-400">“{x.note}”</span>}
      </p>
    ) : null;

  return (
    <div className={SHEET_BOX}>
      <div className="shrink-0 border-b border-gray-100 px-4 pt-2 pb-2 dark:border-gray-800">
        <div className={GRIP_CLASS} aria-hidden />
        <div className="flex items-center gap-2">
          {/* The name whole: a long chip wraps instead. */}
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
            ) : view.c.k === 'not_right' ? (
              // Not a bare No head.
              <GoneChip k="not_right" />
            ) : refused && view.status === 'to_confirm' && d && blockedDetail(d) ? (
              // Cannot be confirmed from this run: Needs a new run, with what the run found (not a green Matched).
              <NewRunChip detail={blockedDetail(d)} className="min-w-0 !rounded-xl" />
            ) : view.found ? (
              // A run's record: what it found, not what stands now.
              <FoundChip head={view.found} />
            ) : (
              <StatusChip
                status={view.status}
                // Site mode: a person's choice says so ("Matched · decided").
                detail={view.detail ?? (!record && d?.how === 'decided' && (view.status === 'matched' || view.status === 'not_connected') ? 'decided' : reasonDetail(view.reason, view.heads))}
                className={view.detail ? 'min-w-0 !whitespace-normal' : undefined}
              />
            ))}
          {view && !view.gone && later && <GoneChip k="replaced" />}
          {/* Cleared, its status the runs' answer again: the tag, as on the site's card. */}
          {view && !view.gone && !record && d?.cleared && <GoneChip k="cleared" />}
          {!record && <EndWatchTag deviceId={watchEnd?.device_id} />}
          <button type="button" onClick={onClose} aria-label="Close" className="ml-auto cursor-pointer px-1 text-2xl leading-none text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-white">
            ×
          </button>
        </div>
        {/* Site mode only: a run's record says what the run found, not the device on it now. */}
        {d && !record && <EndHeadLine side="tail" end={watchEnd} owner={d.cable_end.user ?? null} />}
        {/* Cleared: who, small, under the header (its status is the runs' answer again). */}
        {d?.cleared_by && !record && !(d.status === 'untested' && partnerRemoval(d.cleared_by.note)) && (
          <p className="mt-1 text-[12px] text-gray-600 dark:text-gray-300">{clearedByText({ who: who(d.cleared_by.user), at: dayTime(d.cleared_by.at), note: d.cleared_by.note })}</p>
        )}
        {d && !record && byLine(d) && <p className="mt-1 rounded-lg bg-success-50 px-2 py-1 text-[12.5px] font-semibold text-success-800 dark:bg-success-500/10 dark:text-success-300">{byLine(d)}</p>}
        {/* What stands came from an earlier run: its link (the newer one is in the ↻ line), else the run shown. */}
        {standsNow && d?.confirmed?.from_run_id ? (
          <Link to={`${base}/runs/${d.confirmed.from_run_id}`} className="text-[12px] text-brand-600 hover:underline dark:text-brand-400">
            The run it came from ›
          </Link>
        ) : (
          view?.runAt &&
          run && (
            <Link to={`${base}/runs/${run.id}`} className="text-[12px] text-brand-600 hover:underline dark:text-brand-400">
              Run of {view.runAt} ›
            </Link>
          )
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
            {/* One skeleton for every status: watch → headline → Next → ① ② ③ → footer. */}
            {watchEnd && !record && <EndWatch end={watchEnd} owner={d.cable_end.user ?? null} />}
            {later && d.replaced_by && (
              <p className="rounded-lg border border-gray-200 bg-gray-50 px-2.5 py-1.5 text-xs text-gray-700 dark:border-gray-700 dark:bg-gray-800/60 dark:text-gray-200">
                {replacedWords(d, end!)}
              </p>
            )}
            {refused && d && (
              <p className="rounded-lg border border-warning-400 bg-warning-50 px-2.5 py-1.5 text-[13px] font-semibold text-warning-700 dark:border-warning-500/60 dark:bg-warning-500/10 dark:text-warning-400">
                {blockedLine(refused, d.status, d.reason)}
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
            {view.deadOwn.length > 0 && (
              <p className="rounded-lg border border-warning-300 bg-warning-50 px-2.5 py-1.5 text-[13px] font-semibold text-warning-800 dark:border-warning-500/40 dark:bg-warning-500/10 dark:text-warning-200">
                ⚠ {deadOwnLine(view.deadOwn)}
              </p>
            )}
            <p className="text-[16px] leading-snug font-semibold text-gray-900 dark:text-white">{headline}</p>
            {standsNow && settle && !agrees && end && run && (
              <p className="rounded-lg border border-gray-300 bg-gray-50 px-2.5 py-1.5 text-[13px] text-gray-800 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100">
                ↻ Newer run{' '}
                <Link to={`${base}/runs/${run.id}`} className="font-semibold text-brand-600 hover:underline dark:text-brand-400">
                  {dayTime(run.finished_at ?? run.queued_at)} ›
                </Link>
                : {end.outcome === 'matched' ? `found ${end.matched_end?.name ?? 'a head'}` : end.outcome === 'no_match' ? 'no head' : end.reason === 'channel_ambiguous' ? 'phases unclear' : 'cannot tell'}. It waits for you below; until then {d.cable_end.name} stays as it is.
              </p>
            )}
            {nextText && <Next text={nextText} />}
            {lead && <p className="text-[13px] text-gray-600 dark:text-gray-300">{lead}</p>}
            {conflictPicture ? (
              <ConflictView
                site={site}
                run={run!}
                end={end!}
                d={d}
                canSettle={settle}
                card={(choice, cancel) => (
                  <fieldset disabled={!!blocked} className="m-0 min-w-0 border-0 p-0">
                    <TailCard e={end!} detail={d} owner site={site} runId={run!.id} cableEnds={cableEnds} setUp={setUp} busy={busy} act={act} api={api} base={base} inline sheet run={run} choice={choice} onChoiceCancel={cancel} />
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
                {view.table}
              </>
            )}
            {(foot || view.notes.length > 0 || view.history.length > 0 || (!record && d.cable_end.installed === false)) && (
              <div className="space-y-1 border-t border-gray-100 pt-2 text-[12.5px] text-gray-700 dark:border-gray-800 dark:text-gray-200">
                {foot}
                {view.history.map((n, i) => (
                  <p key={`h${i}`} className="text-[12.5px] text-gray-500 dark:text-gray-400">
                    {n}
                  </p>
                ))}
                {view.notes.map((n, i) => (
                  <p key={i} className="rounded-lg bg-warning-50 px-2.5 py-1.5 text-xs text-warning-800 dark:bg-warning-500/10 dark:text-warning-300">
                    {n}
                  </p>
                ))}
                {/* No button: + Install is on the site page. */}
                {!record && d.cable_end.installed === false && (
                  <p className="text-[12.5px] text-gray-500 dark:text-gray-400">
                    {noDeviceLine(d.cable_end.name, d.cable_end.device_left_at ? dayTime(d.cable_end.device_left_at) : null, view.c.k === 'not_tested')}
                  </p>
                )}
              </div>
            )}
            {!conflictPicture && !agrees && settle && (
              <fieldset disabled={!!blocked} className="m-0 min-w-0 border-0 p-0">
                <TailCard e={end!} detail={d} owner site={site} runId={run!.id} cableEnds={cableEnds} setUp={setUp} busy={busy} act={act} api={api} base={base} inline sheet run={run} onPick={setPicked} />
              </fieldset>
            )}
          </div>
        )}
        {/* Solid when nothing is left to settle; outline under the settle buttons. */}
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
            {nextLabel ?? 'Next tail'} ›
          </button>
        )}
      </ScrollBody>
    </div>
  );
}

/**
 * The site sheet's line under its header: a decided result (or one that replaced another), who and how
 * they know; a result another replaced, by whom. None for a plain confirmed one (its footer says it).
 */
function byLine(d: ResultDetail): string | null {
  // The other tails' results it replaced (confirmed.replaced; an item on this very tail is its own earlier one).
  const replaced = ((d.confirmed as (ResultDetail['confirmed'] & { replaced?: { cable_end: { id: string; name: string } }[] }) | null)?.replaced ?? [])
    .filter((r) => r.cable_end.id !== d.cable_end.id)
    .map((r) => r.cable_end.name);
  if (d.how && d.decided_by && (d.status === 'matched' || d.status === 'no_match')) {
    const line = settledLine({ how: d.how, who: who(d.decided_by), head: d.status === 'matched' ? (d.matched_end?.name ?? null) : null, note: d.confirmed?.note, at: dayTime(d.decided_at), replaced });
    if (line) return `${d.how === 'decided' ? '👤 ' : '✓ '}${line}`;
  }
  if (d.replaced_by) return `⇄ ${replacedByLine({ who: who(d.replaced_by.result.user ?? d.replaced_by.user), tail: d.replaced_by.result.cable_end.name, at: dayTime(d.replaced_by.at) })}`;
  return null;
}

/** A replaced result that still stands as a suggestion: what happened, and what can be done now. */
function replacedWords(d: ResultDetail, end: EndResult): string {
  const tail = d.cable_end.name;
  const head = end.matched_end?.name ?? 'its head';
  const by = d.replaced_by ? `${who(d.replaced_by.user)}, ${shortWhen(d.replaced_by.at)}` : '';
  return d.status === 'conflict'
    ? `It was confirmed on ${head}, then ${d.replaced_by ? `${d.replaced_by.result.cable_end.name}'s result took ${head}` : 'another result replaced it'}${by ? ` (${by})` : ''}. You can put it back if ${tail} is the one on ${head}.`
    : `It was confirmed, then replaced${by ? ` (${by})` : ''}; ${head} is free again: confirm it if ${tail} is on ${head}.`;
}

export function Next({ text }: { text: string }) {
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
  /** Its own channels the run read no current on (some, not all): said first, whatever the result. */
  deadOwn: number[];
  /** Neutral history lines (grey): e.g. removed in the partner system, then added again. */
  history: string[];
  /** Why the run could not tell, and how many heads it could not tell apart: the chip's words. */
  reason: string | null;
  heads: number;
  /** The chip's words when they come from the case itself (a head failed on size only). */
  detail?: string;
  /** A run's record: the head it found, not a standing. */
  found?: string;
};

/** A run's record: "✓ Found H-22", the run page's words. */
function FoundChip({ head }: { head: string }) {
  return (
    <span className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap ${STATUS.matched.chip}`}>
      ✓ Found {head}
    </span>
  );
}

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
  record = false,
): View {
  const tail = d.cable_end.name;
  const readings = run?.result?.detail?.channels ?? [];
  const read = (device: string, ch: number) => readings.find((r) => r.device_id === device && r.channel === ch);
  const ratioMax = run?.thresholds?.rms_ratio_max ?? 1.5;
  const ce = (id?: string | null) => cableEnds.find((c) => c.id === id);
  const runEnds = run?.result?.ends ?? [];
  // Its own channels the run read no current on, when some (not all) did: said first, whatever the result.
  const own = ce(d.cable_end.id);
  const ownReads = (own?.channels ?? []).map((c) => ({ ch: c.channel, r: own?.device_id ? read(own.device_id, c.channel) : undefined }));
  const deadAll = ownReads.filter((x) => x.r && !x.r.active).map((x) => x.ch);
  const deadOwn = deadAll.length < ownReads.length ? deadAll : [];
  const notes: string[] = [];
  const runAt = run && end ? dayTime(run.finished_at ?? run.queued_at) : null;
  const settledFromRun = end?.standing === 'confirmed' || end?.standing === 'decided';
  // A run's record: always the run's own answer, whatever stands now; never a gone label.
  const useRun = !!end && (record || (fromRun && !settledFromRun));
  const gone = useRun && !record ? goneKey(end.standing) : null;

  const phases = (map: ChannelPair[] | null | undefined, sameRun: boolean): ReactNode => {
    const rows = (map ?? []).filter((p) => typeof p.r === 'number' && typeof p.rms_head === 'number');
    if (!rows.length) return null;
    if (run && sameRun)
      return (
        <Block n="①" title="Each phase's current" note="At the run, not now.">
          <PhaseBars run={run} map={rows} />
        </Block>
      );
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
    // Its device's readings at the run; after the device was taken off, by the device the run used.
    const dev = end?.cable_end.device_id ?? d.cable_end.device_id;
    const own = endReadings(ce(d.cable_end.id));
    const t = own.length ? own : readings.filter((r) => r.device_id === dev).map((r) => ({ ch: r.channel, r }));
    if (!t.length || !readings.length) return null;
    const top = Math.max(1e-9, ...t.map((x) => x.r?.rms_a ?? 0));
    // Each channel by its wire when the run recorded it (one wire: L); never worked out by order.
    const wires = runWires(run?.result?.pairs ?? [])?.get(d.cable_end.id);
    const wireOf = (ch: number) => (t.length === 1 && (d.cable_end.phases ?? 1) <= 1 ? 1 : wires?.get(ch));
    return (
      <Block n="①" title="Each phase's current" note={`${tail} at the run, not now (RMS over the recording).`}>
        <div className="space-y-1">
          {t.map((x) => (
            <div key={x.ch} className="grid grid-cols-[4rem_1fr] items-center gap-2 text-[12px]">
              <WireTag ch={x.ch} wire={wireOf(x.ch)} phases={t.length} />
              {x.r && x.r.active && !x.r.clipped ? (
                <Bar frac={x.r.rms_a / top} color="#ea7a12" label={`${x.r.rms_a.toFixed(1)} A`} />
              ) : (
                <span className="text-right">{readingCell(x.r)}</span>
              )}
            </div>
          ))}
        </div>
      </Block>
    );
  };

  const unclear = (reason: string | null): { c: SheetCase; status: Status; table: ReactNode; detail?: string } => {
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
        // ① from the run's own pairing (after the devices are off, the ends have no channels to list).
        table: only
          ? run && cands.length === 1
            ? <WhyPhases site={site} run={run} tailId={d.cable_end.id} cand={cands[0]} first={pair ? <PhaseBars run={run} map={pair.channel_map} /> : sideBySide(ce(only.id))} waves={!settling} />
            : sideBySide(ce(only.id))
          : run && cands.length > 1
            ? <WhyCandidates site={site} run={run} tailId={d.cable_end.id} cands={cands} />
            : null,
      };
    }
    if (reason && NO_READING.includes(reason)) {
      const t = ce(d.cable_end.id);
      // No usable reading: still Cannot tell; no recording at all: Not tested.
      return {
        c: { k: 'no_reading', reason, device: t?.device_id ?? null, minAmps: null, tail },
        status: reason === 'capture_missing' ? 'not_tested' : 'cannot_tell',
        table: tailOnly(),
      };
    }
    // Cannot tell between heads: whom each is matched to, and for one head, the tail it fits as well.
    const heads = cands.length ? cands.map((c) => ({ name: c.cable_end.name, matchedTo: c.matched_to?.name ?? null })) : names.map((n) => ({ name: n }));
    const loose = reason === 'weak_fit';
    // Several heads, none a close fit: not two right answers; its head may not have been in the run.
    const noneClose = reason === 'ambiguous' && cands.length > 0 && noneCloseOf(run, d.cable_end.id, cands.map((c) => c.cable_end.id));
    let rival: string | null = null;
    if (cands.length === 1 && !cands[0].matched_to && !loose) {
      const h = cands[0].cable_end.id;
      const other = (run?.result?.pairs ?? [])
        .filter((p) => p.head.id === h && p.tail.id !== d.cable_end.id && p.passed)
        .sort(byRunFit(run))[0];
      rival = other?.tail.name ?? null;
    }
    return {
      c: { k: 'cannot_tell', heads, rival, loose, noneClose },
      status: 'cannot_tell',
      // The chip: not "2 heads look the same".
      detail: noneClose ? 'none fits closely' : undefined,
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
    // By the cable's phases: after its devices were taken off, the ends have no channels.
    const sameCount = !run || hasSameCount({ side: 'tail', phases: k }, runEnds.map((x) => x.cable_end));
    // A head with the tail's shape on every phase failed on size only: named, with the CT to check.
    const sm = sizeMismatchOf(end?.outcome === 'no_match' ? end.reason_detail?.size_mismatch : d.size_mismatch);
    const size = sm ? sizeWords(tail, k || 1, sm, { score: false }) : null;
    const listNode =
      sameCount && run ? (
        <div className="rounded-lg border border-gray-200 px-2.5 py-1.5 text-[13px] dark:border-gray-700">
          {deadOwn.length > 0 ? (
            // Its own CT read nothing on a phase: no head was compared on every phase, whatever the heads read.
            <span className="text-gray-600 dark:text-gray-300">
              No head could be compared on every phase: {tail} {deadOwn.map((c) => `ch${c}`).join(', ')} carried no current.
            </span>
          ) : notCompared.length + deadPhases.length === 0 ? (
            <span className="text-gray-600 dark:text-gray-300">
              {/* Only the heads of its number of phases were compared: never "every head". */}
              {k === 2 ? 'Every head with 2 wires was compared, and each had current on both.' : k === 3 ? 'Every 3-phase head was compared, and each had current on every phase.' : 'Every 1-phase head was compared, and each had current.'}
            </span>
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
    // The run's closest head as it ranked them (score; kxk-9 nrmse), as the portal names it; a head off on size only wins.
    // None compared: the tail's own readings.
    const ours = (run?.result?.pairs ?? []).filter((p) => p.tail.id === d.cable_end.id);
    const closest = (size && sm ? ours.find((p) => p.head.name === sm.heads[0].name) : undefined) ?? [...ours].sort(byRunFit(run))[0];
    const table: ReactNode =
      closest && run ? (
        <div className="space-y-3">
          <Block n="①" title="Each phase's current" note={`${closest.head.name} is the closest head, for comparison: it does not fit. At the run, not now.`}>
            <PhaseBars run={run} map={closest.channel_map} />
          </Block>
          <Block n="②" title="Waveforms on top of each other" note={`Blue = ${closest.head.name} (closest head, does not fit), orange = ${tail}, lined up as the run did.`}>
            <Waves site={site} run={run} runId={run.id} tailId={d.cable_end.id} headId={closest.head.id} />
          </Block>
          <Block n="③" title="Compared with the other heads">
            <Others run={run} tailId={d.cable_end.id} cableEnds={cableEnds} margins={false} />
            {listNode}
          </Block>
        </div>
      ) : (
        <>
          {listNode}
          {tailOnly()}
        </>
      );
    return size
      ? { c: { k: 'no_head', tail, phases: k, sameCount, notCompared, deadPhases, size, deadOwn }, status: 'no_head', detail: size.short, table }
      : { c: { k: 'no_head', tail, phases: k, sameCount, notCompared, deadPhases, deadOwn }, status: 'no_head', table };
  };

  // ① and ② only (a conflict: ③ is no help, both answers fit).
  const twoBlocks = (headId: string | undefined, map: ChannelPair[] | null | undefined, sameRun: boolean): ReactNode =>
    run && sameRun && headId && map?.length ? (
      <div className="space-y-3">
        <Block n="①" title="Each phase's current" note="At the run, not now.">
          <PhaseBars run={run} map={map} />
        </Block>
        <Block n="②" title="Waveforms on top of each other" note="Blue = head, orange = tail, lined up as the run did.">
          <Waves site={site} run={run} runId={run.id} tailId={d.cable_end.id} headId={headId} />
        </Block>
      </div>
    ) : (
      phases(map, sameRun)
    );

  let v: { c: SheetCase; status: Status; table: ReactNode; detail?: string };
  if (useRun) {
    if (end.outcome === 'matched') {
      const head = end.matched_end?.name ?? '';
      const conflict = (!record || settling) && waitingInConflict(end.standing, d);
      const other = d.conflict_with[0] ?? d.would_replace?.find((r) => r.cable_end.id !== d.cable_end.id);
      v = conflict
        ? { c: { k: 'conflict', tail, head, other: other?.cable_end.name ?? null }, status: 'conflict', table: twoBlocks(end.matched_end?.id, end.channel_map, true) }
        : {
            c: { k: 'to_confirm', tail, head },
            status: 'to_confirm',
            // The owner's waiting one stays To confirm, to settle here.
            ...(record && !settling ? { found: head } : {}),
            table:
              end.matched_end && end.channel_map?.length ? (
                <WhyMatch site={site} run={run!} tailId={d.cable_end.id} headId={end.matched_end.id} map={end.channel_map} cableEnds={cableEnds} />
              ) : (
                phases(end.channel_map, true)
              ),
          };
    } else if (end.outcome === 'no_match') v = noHead();
    else v = unclear(end.reason);
  } else if (record) {
    v = { c: { k: 'not_tested', notRecorded: true, tail }, status: 'not_tested', table: null };
  } else {
    const sameRun = (rid: string | null | undefined) => !!run && rid === run.id;
    switch (d.status) {
      case 'matched':
        v = {
          c: { k: 'matched', tail, head: d.matched_end?.name ?? '', how: d.how ?? 'confirmed', by: who(d.decided_by), at: shortWhen(d.decided_at), note: d.confirmed?.note },
          status: 'matched',
          table:
            run && sameRun(d.confirmed?.from_run_id) && d.matched_end && (d.confirmed?.channel_map ?? d.channel_map)?.length ? (
              <WhyMatch site={site} run={run} tailId={d.cable_end.id} headId={d.matched_end.id} map={(d.confirmed?.channel_map ?? d.channel_map)!} cableEnds={cableEnds} />
            ) : (
              phases(d.confirmed?.channel_map ?? d.channel_map, sameRun(d.confirmed?.from_run_id))
            ),
        };
        for (const x of d.disagreements) notes.push(`A newer run (${who(x.run.user)}, ${shortWhen(x.run.finished_at)}) suggests ${x.suggests.name}.`);
        break;
      case 'no_match':
        if (d.how) v = { c: { k: 'not_connected', tail, by: who(d.decided_by), at: shortWhen(d.decided_at), note: d.confirmed?.note }, status: 'not_connected', table: run ? noHead().table : null };
        else if (d.rejected)
          v = {
            c: { k: 'not_right', tail, head: end?.matched_end?.name ?? null, by: whoTo(d.cable_end.user, viewer) },
            status: 'no_head',
            // No ③: the answer was turned down.
            table: end?.outcome === 'matched' ? twoBlocks(end.matched_end?.id, end.channel_map, true) : null,
          };
        else v = noHead();
        break;
      case 'suggested':
      case 'conflict': {
        const head = d.matched_end?.name ?? '';
        const map = d.channel_map ?? (end?.outcome === 'matched' ? end.channel_map : null);
        v =
          d.status === 'conflict'
            ? { c: { k: 'conflict', tail, head, other: d.conflict_with[0]?.cable_end.name ?? null }, status: 'conflict', table: twoBlocks(d.matched_end?.id, map, sameRun(d.from_run_id)) }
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
        v = { c: { k: 'not_tested', notRecorded: !!run && !end, tail, noDevice: d.cable_end.installed === false || !d.cable_end.device_id }, status: 'not_tested', table: null };
    }
  }
  // A run's record: what it found only; what happened since (changed, replaced, cleared) is the site's.
  if (record) return { ...v, gone: null, runAt, notes, deadOwn, history: [], reason: v.status === 'cannot_tell' || v.status === 'not_tested' ? (end?.reason ?? null) : null, heads: end?.reason_detail?.candidates?.length ?? 0 };
  // A confirmed result made with other bindings (a run's answer blocked so is said above the readings).
  if (d.config_changed && d.how) notes.push('The device or its CTs changed since this result: it may be out of date. Run mapping again to check.');
  const history: string[] = [];
  const cb = d.cleared_by;
  if (cb && !useRun && v.status === 'not_tested' && partnerRemoval(cb.note)) history.push(removedEarlier(shortWhen(cb.at), partnerRemoval(cb.note)!.note));
  if (d.replaced_by && !useRun)
    notes.push(
      `Its confirmed result was replaced by ${who(d.replaced_by.user)}, ${shortWhen(d.replaced_by.at)}${d.replaced_by.note ? `: “${d.replaced_by.note}”` : ''}. What stands: ${who(d.replaced_by.result.user)}'s ${d.replaced_by.result.cable_end.name} ↔ ${d.replaced_by.result.matched_end?.name ?? 'not connected'}. Run mapping again to check, or ask ${who(d.replaced_by.user)}.`,
    );
  const reason = useRun ? end.reason : d.reason;
  const heads = useRun ? (end.reason_detail?.candidates?.length ?? 0) : d.candidates.length;
  return { ...v, gone, runAt, notes, deadOwn, history, reason: v.status === 'cannot_tell' || v.status === 'not_tested' ? reason : null, heads };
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
