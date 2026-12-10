import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { EndInfoLine, OwnerTag } from './CableEndCard';
import { useSite } from './SiteLayout';
import { type AppApi, AppError, type CableEnd, type ChannelPair, type EndInfo, type EndResult, type PriorResult, type ResultDetail, type RunView } from '../api/app';
import { PickEvidence } from './WhyMatch';
import { Button, inputClass } from '../components/ui';
import { HeadIcon, TailIcon } from '../pages/site/Workspace';
import { endBox } from './cableEnd';
import { chColor } from './channels';
import { waitingInConflict, who } from './results';
import { Explain } from './ExplainBox';
import { explainReason, replaceLabel, runWires, sameRunMaps, WIRE_CH_CLASS, wireName } from './explain';
import { STATUS, StatusChip, statusOfOutcome, type Status } from './StatusChip';
import { GoneChip, goneKey, LINE, LineBadge, lineDash, lineOfEnd, strokeOf, type LineKey, type LineLook, type LineShape } from './lineStates';
import { shortWhen } from '../components/ui/rules';

/** What a person can give as how they know, when they decide or replace (the server keeps it as the note). */
const BASES = { heads: ['Seen on site', 'CT labels', 'Asked the electrician'], phases: ['Phase marks', 'Seen on site'] };
const OTHER = 'Other…';

/** The result in force from an earlier run that this run's settling would renew or replace. */
const standingNow = (detail: ResultDetail | undefined, runId: string) =>
  detail?.confirmed && detail.confirmed.from_run_id !== runId ? detail.confirmed : null;

/**
 * Whether the run's match for this tail is confirmed with one tap: nothing confirmed is in its way,
 * or what stands is this very cable on these very wires (L; other channels after a device swap are
 * still the same; confirming records it from this run).
 * Otherwise the tail needs a look first (Review).
 */
/** Answers a TailCard says in its own words (whose results are in the way, what stands): the page shows no error for them. */
export const saidByCard = (e: unknown) =>
  e instanceof AppError && ['confirmed_elsewhere', 'conflicts_changed', 'same_as_confirmed'].includes(e.body.code);

export function confirmsAtOnce(e: EndResult, detail: ResultDetail | undefined, runId: string): boolean {
  if (e.outcome !== 'matched' || e.standing !== 'waiting' || !detail || detail.conflict_with.length > 0) return false;
  if ((detail.would_replace?.length ?? 0) > 0) return false;
  const now = standingNow(detail, runId);
  return !now || ((now.matched_end?.id ?? null) === (e.matched_end?.id ?? null) && sameRunMaps(now.channel_map, e.channel_map));
}

/**
 * One tail of a run, to settle (design v19). In the list: its name, status and one button on a
 * line (Confirm, Not connected, Choose, Match phases), and a small drawing of head and tail below.
 * Tapping the card opens the tail's sheet (TailSheet, ?tail=&run=), which shows it `inline`: what happened and
 * what to do, the result in force, the heads it could not tell apart, the channels (set per head
 * channel from the phase marks: the run gives no guess when it cannot tell them), how you know (kept
 * as the note), and the buttons.
 */
export function TailCard({
  e,
  detail,
  owner,
  site,
  runId,
  cableEnds,
  busy,
  act,
  api,
  base,
  inline = false,
  sheet = false,
  run,
  onPick,
  choice,
  onChoiceCancel,
}: {
  e: EndResult;
  detail?: ResultDetail;
  owner: boolean;
  site: string;
  runId: string;
  cableEnds: CableEnd[];
  busy: string | null;
  act: (key: string, fn: () => Promise<unknown>) => Promise<void>;
  api: AppApi;
  base: string;
  inline?: boolean;
  /**
   * Inside the tail sheet (with `inline`): the sheet says what happened, why and the currents, so
   * the card keeps only what settles it (what stands now, the heads to pick, the phases, how you
   * know, the buttons); its button row stays at the sheet's bottom.
   */
  sheet?: boolean;
  /** The run (with its pairs and readings): a picked head shows its evidence and the cards the currents at the run. */
  run?: RunView | null;
  /** Told the head picked (or none), so the sheet can mark it in its own blocks. */
  onPick?: (headId: string | null) => void;
  /**
   * A conflict decided in the sheet's picture first: 'replace' shows only how you know and Replace;
   * 'reject' only the Not right question. `onChoiceCancel`: back to the choice.
   */
  choice?: 'replace' | 'reject';
  onChoiceCancel?: () => void;
}) {
  const id = e.cable_end.id;
  const cands = e.reason_detail?.candidates ?? [];
  const decidable = e.outcome === 'inconclusive' && (e.reason === 'ambiguous' || e.reason === 'channel_ambiguous');
  const channelsUnclear = e.reason === 'channel_ambiguous';
  // A single candidate is the likely one: picked already, to confirm or not.
  const [pick, setPick] = useState<string | null>(decidable && cands.length === 1 ? cands[0].cable_end.id : null);
  const [pairs, setPairs] = useState<number[][] | null>(null);
  useEffect(() => onPick?.(pick), [pick]); // eslint-disable-line react-hooks/exhaustive-deps
  // The phases to set, once a head is picked and the cable ends are known: none set yet (tail
  // channel 0), so nothing is drawn as if it were an answer (lines audit P6).
  useEffect(() => {
    if (pick && channelsUnclear) setPairs(unsetPairs(cableEnds, pick, id));
  }, [cableEnds, pick]); // eslint-disable-line react-hooks/exhaustive-deps
  // The phases set so far, and whether every head channel has its tail channel.
  const setSoFar = (pairs ?? []).filter(([, t]) => t > 0);
  const allSet = !channelsUnclear || (!!pairs && pairs.length > 0 && setSoFar.length === pairs.length);
  const bases = channelsUnclear ? BASES.phases : BASES.heads;
  const [basis, setBasis] = useState(bases[0]);
  const [other, setOther] = useState('');
  const note = basis === OTHER ? other.trim() : basis;
  // The tail's sheet, from this run, over the page it is on: where it is settled when it takes more than one tap.
  const [, setParams] = useSearchParams();
  const openPage = () => setParams((p) => (p.set('tail', id), p.set('run', runId), p));
  // A confirm that would clear what someone confirmed earlier: replace it, with a note.
  const [replaces, setReplaces] = useState<PriorResult[] | null>(null);
  // Said by the server after a tap: more is in the way than listed ("tap again"), or Not right on
  // what stands already.
  const [again, setAgain] = useState<string | null>(null);
  const [standsNote, setStandsNote] = useState(false);
  // Not right asks once before it is sent.
  const [rejecting, setRejecting] = useState(choice === 'reject');
  useEffect(() => setRejecting(choice === 'reject'), [choice]);
  const waiting = e.standing === 'waiting' && owner;
  // Settled: drawn as it was settled (a cable, or not connected), not as the run left it.
  const kept = e.standing === 'confirmed' || e.standing === 'decided' ? detail?.confirmed : null;
  const settled = !!kept;

  const end = (x: EndInfo | null | undefined) => (x ? cableEnds.find((c) => c.id === x.id) : undefined);
  const tail = cableEnds.find((c) => c.id === id);
  const toPairs = (m: ChannelPair[] | null | undefined) => m?.map((p) => [p.head.channel, p.tail.channel]) ?? null;
  // What to draw: the head (or none), the channel pairs, and whether the lines are for you to decide.
  let head: { info: EndInfo | null; ce?: CableEnd } = { info: null };
  let drawn: number[][] | null = null;
  let amps: { head: Record<number, number>; tail: Record<number, number> } = { head: {}, tail: {} };
  if (kept) {
    head = { info: kept.matched_end, ce: end(kept.matched_end) };
    drawn = toPairs(kept.channel_map);
  } else if (e.outcome === 'matched') {
    head = { info: e.matched_end, ce: end(e.matched_end) };
    drawn = toPairs(e.channel_map);
    for (const p of e.channel_map ?? []) {
      if (typeof p.rms_head === 'number') amps.head[p.head.channel] = p.rms_head;
      if (typeof p.rms_tail === 'number') amps.tail[p.tail.channel] = p.rms_tail;
    }
  } else if (decidable && pick) {
    const c = cands.find((x) => x.cable_end.id === pick);
    head = { info: c?.cable_end ?? null, ce: cableEnds.find((x) => x.id === pick) };
    // The run's own channel map for that head (not a made-up ch i → ch i); none while the phases are set.
    drawn = channelsUnclear ? setSoFar : toPairs(run?.result?.pairs?.find((p) => p.head.id === pick && p.tail.id === id)?.channel_map);
  }
  if (!kept && e.outcome !== 'matched') amps = { head: {}, tail: {} };
  // A head picked: the cards carry each channel's current at the run (the whole recording's RMS).
  const pickedAtRun = !kept && decidable && !!pick && !!run?.result?.detail?.channels?.length;
  if (pickedAtRun) {
    const readings = run!.result!.detail!.channels!;
    const fill = (end: CableEnd | undefined) =>
      Object.fromEntries((end?.channels ?? []).flatMap((c) => {
        const r = readings.find((x) => x.device_id === end!.device_id && x.channel === c.channel);
        return r ? [[c.channel, r.rms_a]] : [];
      }));
    amps = { head: fill(head.ce), tail: fill(tail) };
  }
  const runCaption = pickedAtRun && (
    <p className="mt-0.5 text-[11px] text-gray-500 dark:text-gray-400">Currents on the cards: at the run, not now.</p>
  );

  const try_ = (key: string, fn: () => Promise<unknown>) =>
    act(key, fn).catch((err) => {
      const b = err instanceof AppError ? err.body : null;
      if (b && (b.code === 'confirmed_elsewhere' || b.code === 'conflicts_changed') && b.conflicts) {
        // More in the way than the page knew: say whose, and let the next tap replace them too.
        const known = new Set(replaceIds);
        const more = b.conflicts.filter((r) => !known.has(r.id));
        if (more.length) setAgain(`This also replaces ${more.map((r) => `${who(r.user)}'s ${r.cable_end.name} ↔ ${r.matched_end?.name ?? 'not connected'}`).join(' and ')}: tap again.`);
        setReplaces(b.conflicts);
        if (!inline) openPage();
      } else if (b?.code === 'same_as_confirmed') setStandsNote(true);
    });
  // The result in force from an earlier run: shown to compare with, and replaced by what is settled here.
  const now = waiting ? standingNow(detail, runId) : null;
  const nowPairs = toPairs(now?.channel_map);
  const newHead = decidable ? pick : e.outcome === 'matched' ? (e.matched_end?.id ?? null) : null;
  const newPairs = channelsUnclear ? pairs : toPairs(e.channel_map);
  // What stands is this very result (the same head with the same phases, or not connected again):
  // settling renews it from this run, it replaces nothing. Other phases replace it.
  const same =
    !!now &&
    (now.matched_end?.id ?? null) === newHead &&
    JSON.stringify([...(nowPairs ?? [])].sort()) === JSON.stringify([...(newPairs ?? [])].sort());
  // Everyone's results in the way, as the server says before any tap (would_replace), and as a 409
  // said since.
  const inWay = [...(detail?.would_replace ?? []), ...(replaces ?? [])].filter((r, i, all) => all.findIndex((x) => x.id === r.id) === i);
  const others = inWay.filter((r) => r.id !== now?.id);
  const replaceIds = [...(now && !same ? [now.id] : []), ...others.map((r) => r.id)];
  const headName = (hid: string) => cands.find((c) => c.cable_end.id === hid)?.cable_end.name ?? hid;
  // Each channel's wire (L) as this run recorded them, for setting the phases: the person picks knowing
  // the wires. Not as a pick made for them: nothing is set until they tap.
  const runW = run ? runWires(run.result?.pairs ?? []) : null;
  const pickW = { h: pick ? runW?.get(pick) : undefined, t: runW?.get(id) };
  const confirm = () => void try_(id, () => api.confirm(site, id, { run_id: runId }));
  const decide = () =>
    void try_(id, () => api.decide(site, id, { run_id: runId, matched_end_id: pick!, ...(pairs && channelsUnclear ? { channel_pairs: pairs } : {}), note }));
  const replace = () =>
    void try_(id, () =>
      api.replace(site, id, {
        run_id: runId,
        matched_end_id: pick ?? e.matched_end?.id ?? null,
        ...(pairs && channelsUnclear ? { channel_pairs: pairs } : {}),
        replaces: replaceIds,
        note,
      }),
    );

  // The status; a run's match is to confirm until someone settles it. Once it no longer counts: only
  // where it went (grey), never a status beside it.
  const gk = goneKey(e.standing);
  const line = lineOfEnd(e, detail);
  const chip: { status: Status; detail?: string } | LineKey = settled
    ? kept!.matched_end
      ? { status: 'matched', detail: e.standing ?? undefined }
      : { status: 'not_connected' }
    : waitingInConflict(e.standing, detail)
      ? // Its suggestion clashes with someone's confirmed result: Conflict, for its owner as for everyone.
        { status: 'conflict' }
      : gk
        ? gk
        : { status: statusOfOutcome(e.outcome, e.reason) };
  const chipEl = typeof chip === 'string' ? <GoneChip k={chip} /> : <StatusChip status={chip.status} detail={chip.detail} />;
  // The words under it in the sheet.
  const words = settled
    ? `${kept!.how === 'decided' ? 'Decided' : 'Confirmed'} by ${who(kept!.user)}${kept!.note ? `: “${kept!.note}”` : ''}`
    : e.standing === 'outdated'
      ? LINE.newer_run.meaning
      : e.standing === 'replaced'
        ? `Replaced by ${who(detail?.replaced_by?.user)}.`
        : e.standing === 'rejected'
          ? 'Marked not right.'
          : e.outcome === 'matched' && e.channel_map?.length
            ? `accuracy ${Math.round(Math.min(...e.channel_map.map((p) => p.accuracy_pct)) * 10) / 10}%`
            : '';
  // Why the run left it without a head, and what to do: while it waits to be settled.
  const why =
    !settled && e.standing === 'waiting' && e.outcome !== 'matched'
      ? explainReason(e.reason, { candidates: cands.map((c) => c.cable_end.name), head: cands[0]?.cable_end.name })
      : null;
  const stripe = typeof chip === 'string' ? 'var(--color-gray-400)' : STATUS[chip.status].color;
  const gone = !!gk;

  // The list's one button: confirm what the run found, or open the sheet to choose.
  const stop = (f: () => void) => (ev: React.MouseEvent) => {
    ev.stopPropagation();
    f();
  };
  // A confirmed result in the way (another head, other phases, or someone's result on that head): look first.
  const inTheWay =
    !decidable &&
    !!detail &&
    (e.outcome === 'matched' ? !confirmsAtOnce(e, detail, runId) : (!!now && !same) || detail.conflict_with.length > 0);
  const quick = !waiting ? null : inTheWay ? (
    <Button size="xs" variant="secondary" onClick={stop(openPage)}>
      Review ›
    </Button>
  ) : e.outcome === 'matched' ? (
    <Button size="xs" loading={busy === id} onClick={stop(confirm)}>
      ✓ Confirm
    </Button>
  ) : e.outcome === 'no_match' ? (
    <Button size="xs" variant="secondary" loading={busy === id} onClick={stop(confirm)}>
      Not connected ✓
    </Button>
  ) : decidable ? (
    <Button size="xs" variant="secondary" onClick={stop(openPage)}>
      {channelsUnclear ? 'Match phases ›' : 'Choose ›'}
    </Button>
  ) : null;

  // The small drawing: the head, or each head it could not tell apart, and the tail.
  const miniHeads: string[] = settled
    ? kept!.matched_end
      ? [kept!.matched_end.name]
      : []
    : e.outcome === 'matched'
      ? e.matched_end
        ? [e.matched_end.name]
        : []
      : decidable
        ? cands.map((c) => c.cable_end.name)
        : [];
  // The tail's own channel numbers, so each dot and line is in its channel's colour (ch2 is pink).
  const miniChs = tail?.channels.map((c) => c.channel) ?? [1];
  const card = (
    <div
      role="button"
      tabIndex={0}
      onClick={openPage}
      onKeyDown={(ev) => ev.key === 'Enter' && openPage()}
      className={[
        'cursor-pointer rounded-2xl border border-l-4 px-3 py-2.5 shadow-sm hover:shadow-md',
        // No longer counts: a grey card (solid edge) on a light grey, in normal ink; its chip says where it
        // went. Settled counts: white, with its status's stripe.
        gone ? 'border-gray-300 bg-gray-50 dark:border-gray-600 dark:bg-gray-800' : 'border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800',
      ].join(' ')}
      style={{ borderLeftColor: gone ? 'var(--color-gray-400)' : stripe }}
    >
      <div className="flex min-h-7 items-center gap-2">
        <b className="text-[15px]">{e.cable_end.name}</b>
        {chipEl}
        <span className="ml-auto shrink-0">{quick}</span>
      </div>
      <MiniWiring
        heads={miniHeads}
        tail={e.cable_end.name}
        channels={miniChs}
        k={miniHeads.length ? line.key : null}
        phases={!!line.phases}
        shape={miniHeads.length ? line.shape : 'none'}
        gone={gone}
      />
      {now && (
        <div className="mt-1 text-[11px] text-gray-500 dark:text-gray-400">
          Now: {now.matched_end?.name ?? 'not connected'} ({who(now.user)}, {shortWhen(now.decided_at)})
        </div>
      )}
    </div>
  );

  const body = (
    <>
      {words && !sheet && <p className="text-xs text-gray-500 dark:text-gray-400">{words}</p>}
      {e.standing === 'outdated' && detail?.run_id && detail.run_id !== runId && (
        <Link className="text-xs text-brand-600 hover:underline dark:text-brand-400" to={`${base}/runs/${detail.run_id}`}>
          Open the newer run ›
        </Link>
      )}

      {why && !sheet && (
        <div className="mt-2 rounded-lg bg-gray-50 px-2.5 py-2 dark:bg-white/5">
          <Explain x={why} code={e.reason} tone="plain" />
        </div>
      )}

      {now && (
        <>
          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            <b className="text-[13px]">Now</b>
            <StatusChip status={now.matched_end ? 'matched' : 'not_connected'} detail={now.how} />
            <span className="text-[11px] text-gray-500 dark:text-gray-400">
              {who(now.user)} · {shortWhen(now.decided_at)}
              {now.note ? ` · “${now.note}”` : ''}
            </span>
          </div>
          {/* The result in force: drawn as a settled cable (solid, in the channels' colours); not
              again when this run says the same. */}
          <div className={same && !channelsUnclear ? 'hidden' : ''}>
            <Wiring
              head={end(now.matched_end)}
              headName={now.matched_end?.name ?? null}
              tail={tail}
              tailName={e.cable_end.name}
              pairs={now.matched_end ? nowPairs : null}
              amps={{ head: {}, tail: {} }}
              dashed={false}
              line={now.matched_end ? { key: 'matched', shape: 'solid' } : undefined}
              editable={false}
              onChange={() => undefined}
            />
          </div>
        </>
      )}

      {decidable && !settled && waiting && cands.length > 1 && (
        <div className="mt-2 flex gap-1.5">
          {cands.map((c) => (
            <button
              key={c.cable_end.id}
              type="button"
              onClick={() => setPick(c.cable_end.id)}
              className={[
                'flex-1 cursor-pointer rounded-lg border-[1.5px] px-2 py-1.5 text-center text-xs',
                pick === c.cable_end.id ? 'border-warning-500 bg-warning-500/10' : 'border-gray-300 bg-gray-50 dark:border-gray-600 dark:bg-gray-800',
              ].join(' ')}
            >
              <b className="text-[13px]">{c.cable_end.name}</b>
              {/* Its score is the mean r of its channel pairs. */}
              {c.matched_to && <span className="block text-[10.5px] text-warning-600">also on {c.matched_to.name}</span>}
            </button>
          ))}
        </div>
      )}

      {waiting && channelsUnclear && pick && pairs ? (
        <>
          {/* The run cannot tell the phases apart: no guess of its own, only what is seen on site (said
              once: the box above says it when it is shown). */}
          {!why && !sheet && (
            <p className="mt-3 text-sm text-gray-700 dark:text-gray-200">
              Which phase is which could not be told. Check the phase marks on site, then match the phases.
            </p>
          )}
          <div className="mt-3 flex items-baseline gap-1.5">
            <b className="text-[13px]">Phases</b>
            <span className="text-[11px] text-gray-500 dark:text-gray-400">set each head channel's tail channel</span>
            {!allSet && (
              <span className="ml-auto text-[11px] font-semibold text-gray-600 dark:text-gray-300">
                {pairs.length - setSoFar.length} of {pairs.length} not set
              </span>
            )}
          </div>
          {/* Only the phases set: a line appears as each is picked. */}
          <Wiring head={head.ce} headName={head.info?.name ?? null} tail={tail} tailName={e.cable_end.name} pairs={setSoFar} amps={amps} dashed={false} editable={false} onChange={setPairs} wires={pickW} />
          {runCaption}
          <PhasePicker
            pairs={pairs}
            tails={tail?.channels.map((c) => c.channel) ?? []}
            onChange={setPairs}
            phases={head.ce?.phases ?? tail?.phases ?? pairs.length}
            wireOf={(side, ch) => pickW[side]?.get(ch) ?? (side === 'h' ? head.ce : tail)?.channels.find((c) => c.channel === ch)?.phase ?? null}
          />
          {run && <PickEvidence site={site} run={run} tailId={id} headId={pick} setPairs={setSoFar.length ? setSoFar : null} cableEnds={cableEnds} />}
        </>
      ) : decidable && !settled && pick && run ? (
        <>
          <Wiring head={head.ce} headName={head.info?.name ?? null} tail={tail} tailName={e.cable_end.name} pairs={drawn} amps={amps} dashed line={drawn ? line : undefined} editable={false} onChange={setPairs} wires={pickW} />
          {runCaption}
          {/* In the sheet, its own blocks show every candidate and mark the one picked. */}
          {!sheet && <PickEvidence site={site} run={run} tailId={id} headId={pick} cableEnds={cableEnds} />}
        </>
      ) : (e.outcome === 'inconclusive' && !decidable && !settled) || sheet ? null : (
        <Wiring
          head={head.ce}
          headName={head.info?.name ?? null}
          tail={tail}
          tailName={e.cable_end.name}
          pairs={drawn}
          amps={amps}
          dashed={!settled && e.outcome !== 'matched'}
          line={drawn ? line : undefined}
          gone={gone}
          editable={false}
          onChange={setPairs}
        />
      )}

      {waiting && !choice && (replaceIds.length > 0 || same) && (
        // The same as now: nothing changes, so plain grey; a different answer replaces something: amber.
        <p className={['mt-2 text-xs', replaceIds.length === 0 ? 'text-gray-500 dark:text-gray-400' : 'text-warning-700 dark:text-warning-400'].join(' ')}>
          {replaceIds.length === 0
            ? 'The same as what stands now: confirm it to record it from this run.'
            : `Confirming replaces ${[...(now ? [`${who(now.user)}'s result of ${shortWhen(now.decided_at)}`] : []), ...others.map((r) => `${who(r.user)}'s ${r.cable_end.name} ↔ ${r.matched_end?.name ?? 'not connected'}`)].join(' and ')}.`}
        </p>
      )}

      {/* How you know: kept with what you decide or replace, for whoever checks it later. */}
      {waiting && choice !== 'reject' && (decidable || replaceIds.length > 0) && (
        <div className="mt-3">
          <div className="mb-1 text-[11px] text-gray-500 dark:text-gray-400">How do you know? (kept with the result)</div>
          <div className="flex flex-wrap gap-1.5">
            {[...bases, OTHER].map((b) => (
              <button
                key={b}
                type="button"
                onClick={() => setBasis(b)}
                className={[
                  'cursor-pointer rounded-full border px-2.5 py-1 text-xs',
                  basis === b ? 'border-brand-500 bg-brand-500/15 text-brand-700 dark:text-brand-300' : 'border-gray-300 text-gray-600 dark:border-gray-600 dark:text-gray-300',
                ].join(' ')}
              >
                {b}
              </button>
            ))}
          </div>
          {basis === OTHER && (
            <input
              autoFocus
              className={`${inputClass} mt-2 py-1.5 text-sm`}
              value={other}
              maxLength={1000}
              onChange={(ev) => setOther(ev.target.value)}
              placeholder="What you saw"
            />
          )}
        </div>
      )}

      {waiting && again && <p className="mt-2 text-xs font-medium text-warning-700 dark:text-warning-400">{again}</p>}
      {/* What stands is this very result: Not right would change nothing; only clearing it does. */}
      {waiting && e.outcome === 'matched' && (same || standsNote) && (
        <p className="mt-2 text-xs text-gray-600 dark:text-gray-300">This is what stands now. If it is wrong, ask for it to be cleared in Feed Portal.</p>
      )}

      {waiting && rejecting && (
        <div className="mt-4 rounded-lg border border-warning-300 bg-warning-50 p-2.5 text-sm dark:border-warning-500/40 dark:bg-warning-500/10">
          <p className="font-medium text-gray-800 dark:text-gray-100">
            Mark {e.matched_end?.name} not right for {e.cable_end.name}?
          </p>
          <div className="mt-2 flex gap-2">
            <Button className="flex-1" variant="secondary" onClick={() => (choice ? onChoiceCancel?.() : setRejecting(false))}>
              Cancel
            </Button>
            <Button
              className="flex-1"
              loading={busy === `${id}-r`}
              onClick={() => void try_(`${id}-r`, () => api.reject(site, id, { run_id: runId })).finally(() => setRejecting(false))}
            >
              Not right
            </Button>
          </div>
        </div>
      )}

      {waiting && !rejecting && choice !== 'reject' && (
        <div className={sheet ? 'sticky bottom-0 -mx-4 mt-4 flex gap-2 border-t border-gray-200 bg-white px-4 py-3 dark:border-gray-700 dark:bg-gray-900' : 'mt-4 flex gap-2'}>
          {replaceIds.length > 0 ? (
            <>
              {choice === 'replace' && (
                <Button className="flex-1" variant="secondary" onClick={() => onChoiceCancel?.()}>
                  Back
                </Button>
              )}
              {e.outcome === 'matched' && !choice && (
                <Button className="flex-1" variant="secondary" onClick={() => setRejecting(true)}>
                  Not right
                </Button>
              )}
              <Button className="flex-1" loading={busy === id} disabled={!note || (decidable && !pick) || !allSet} onClick={replace}>
                {replaceLabel(newHead ? (e.matched_end?.id === newHead ? e.matched_end.name : headName(newHead)) : null, [
                  ...(now && !same ? [now.matched_end?.name ?? null] : []),
                  ...others.map((r) => `${r.cable_end.name} ↔ ${r.matched_end?.name ?? 'not connected'}`),
                ])}
              </Button>
            </>
          ) : e.outcome === 'matched' ? (
            <>
              {!same && !standsNote && (
                <Button className="flex-1" variant="secondary" onClick={() => setRejecting(true)}>
                  Not right
                </Button>
              )}
              <Button className="flex-1" loading={busy === id} onClick={confirm}>
                ✓ Confirm {e.matched_end?.name}
              </Button>
            </>
          ) : e.outcome === 'no_match' ? (
            <Button className="flex-1" variant="secondary" loading={busy === id} onClick={confirm}>
              ✓ Not connected
            </Button>
          ) : decidable ? (
            <Button className="flex-1" disabled={!pick || !note || !allSet} loading={busy === id} onClick={decide}>
              {pick ? `✓ It is ${headName(pick)}${channelsUnclear ? ', as set' : ''}` : 'Pick a head'}
            </Button>
          ) : null}
        </div>
      )}
    </>
  );

  if (inline) return <div>{body}</div>;
  return card;
}

/** Swaps: head channel `h` takes tail channel `t`, and the head channel that had `t` takes h's old one (0: none yet). */
function setPair(pairs: number[][], h: number, t: number): number[][] {
  const from = pairs.find(([x]) => x === h)?.[1];
  return pairs.map(([x, y]) => (x === h ? [x, t] : y === t && from !== undefined ? [x, from] : [x, y]));
}

/** A row per head channel with a button per tail channel: tap the one it goes to (none is set at first). */
function PhasePicker({
  pairs,
  tails: given,
  onChange,
  wireOf,
  phases,
}: {
  pairs: number[][];
  tails: number[];
  onChange: (p: number[][]) => void;
  /** Each channel's wire (L), shown beside it so the person picks knowing the wires; none: the channel alone. */
  wireOf?: (side: 'h' | 't', ch: number) => number | null;
  phases?: number;
}) {
  const tails = [...given].sort((a, b) => a - b);
  // "L1 ch2", the L in its colour; no wire recorded: "ch2" (never worked out by order).
  const name = (side: 'h' | 't', ch: number) => {
    const w = wireOf?.(side, ch);
    return w ? (
      <span className="inline-flex items-baseline gap-1">
        <b style={{ color: chColor(w) }}>{wireName(w, phases ?? 3)}</b>
        <span className={`text-[10px] font-normal ${WIRE_CH_CLASS}`}>ch{ch}</span>
      </span>
    ) : (
      <>ch{ch}</>
    );
  };
  return (
    <div className="mt-1 space-y-1.5">
      {pairs.map(([h, cur]) => (
        <div key={h} className="flex items-center gap-1.5 text-xs">
          <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: chColor(wireOf?.('h', h) ?? h) }} />
          <span className="shrink-0 font-mono whitespace-nowrap">head {name('h', h)} →</span>
          {tails.map((t) => {
            const on = t === cur;
            return (
              <button
                key={t}
                type="button"
                onClick={() => onChange(setPair(pairs, h, t))}
                className={['min-h-9 flex-1 cursor-pointer rounded-lg border-[1.5px] font-mono', on ? 'font-bold' : 'border-gray-300 text-gray-600 dark:border-gray-600 dark:text-gray-300'].join(' ')}
                style={on ? { borderColor: chColor(wireOf?.('h', h) ?? h), background: `color-mix(in srgb, ${chColor(wireOf?.('h', h) ?? h)} 20%, transparent)` } : undefined}
              >
                {name('t', t)}
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );
}

/**
 * The list's small drawing: the head (or each head it could not tell apart, or "no head") and the
 * tail as cable ends, a dot per channel, and a line per channel in its colour, in the state's shape,
 * with the state's badge in the middle (a dotted grey stub for no head). `gone`: no longer counts, the ends
 * drawn as grey cards (solid edge, rule 7).
 */
function MiniWiring({
  heads,
  tail,
  channels,
  k,
  shape,
  gone,
  phases = false,
}: {
  heads: string[];
  tail: string;
  channels: number[];
  k: LineKey | null;
  shape: LineShape;
  gone: boolean;
  /** The run's answer was phases unclear: orange, live or not. */
  phases?: boolean;
}) {
  const chs = channels.length ? channels : [1];
  const dots = (right = false) => (
    <div className={['flex gap-1 px-2 pb-0.5', right ? 'justify-end' : ''].join(' ')}>
      {chs.map((c) => (
        <span key={c} className="h-1.5 w-1.5 rounded-full" style={{ background: chColor(c) }} />
      ))}
    </div>
  );
  const box = (side: 'head' | 'tail') => (gone ? goneBox(side) : endBox(side));
  const many = heads.length > 1;
  return (
    <div className="mt-1.5 flex items-stretch">
      {heads.length ? (
        <div className={['flex max-w-[45%] min-w-16 flex-col', many ? 'gap-1' : ''].join(' ')}>
          {heads.map((h) => (
            <div key={h} className={`py-0.5 ${box('head')} ${many ? '' : 'flex-1'}`}>
              <div className="truncate px-2 text-xs font-bold">{h}</div>
              {!many && dots()}
            </div>
          ))}
        </div>
      ) : (
        <div className="min-w-16 rounded-md border-[1.5px] border-gray-300 bg-gray-50 dark:bg-gray-800 px-2 py-1 text-xs font-bold text-gray-500 dark:border-gray-600 dark:text-gray-400">no head</div>
      )}
      <div className="relative flex min-w-10 flex-1 flex-col justify-center gap-1 px-0.5">
        {many ? (
          // A dashed line from each head it could not tell apart, meeting at the tail.
          <svg className="absolute inset-0 h-full w-full" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
            {heads.map((h, i) => {
              const y = ((i + 0.5) / heads.length) * 100;
              return <path key={h} d={`M0,${y} C50,${y} 50,50 100,50`} fill="none" stroke={strokeOf(k, chs[0], phases)} strokeWidth={2} strokeDasharray="5 4" vectorEffect="non-scaling-stroke" />;
            })}
          </svg>
        ) : (
          chs.map((c) => (
            <span
              key={c}
              className="block border-t-2"
              style={{ borderColor: shape === 'none' ? 'var(--color-gray-400)' : strokeOf(k, c, phases), borderStyle: shape === 'solid' ? 'solid' : shape === 'dashed' ? 'dashed' : 'dotted' }}
            />
          ))
        )}
        {k && shape !== 'none' && (
          <svg width={22} height={22} viewBox="0 0 22 22" className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2">
            <LineBadge k={k} cx={11} cy={11} r={9} />
          </svg>
        )}
      </div>
      <div className={`min-w-16 py-0.5 ${box('tail')}`}>
        <div className="truncate px-2 text-right text-xs font-bold">{tail}</div>
        {dots(true)}
      </div>
    </div>
  );
}

/** A cable end of a pair that no longer counts: its shape and stripe, a grey edge, on a light grey. */
const goneBox = (side: 'head' | 'tail') =>
  side === 'head'
    ? 'rounded-md border-[1.5px] border-l-[6px] border-gray-300 border-l-brand-500 bg-gray-50 dark:border-gray-600 dark:border-l-brand-500 dark:bg-gray-800'
    : 'rounded-2xl border-[1.5px] border-r-[6px] border-gray-300 border-r-warning-500 bg-gray-50 dark:border-gray-600 dark:border-r-warning-500 dark:bg-gray-800';

/** Each head channel with no tail channel set yet (0): the phases to set, none guessed. */
function unsetPairs(ends: CableEnd[], head: string, tail: string): number[][] | null {
  const h = ends.find((x) => x.id === head)?.channels.map((c) => c.channel) ?? [];
  const t = ends.find((x) => x.id === tail)?.channels.map((c) => c.channel) ?? [];
  if (!h.length || h.length !== t.length) return null;
  return h.map((c) => [c, 0]);
}

/**
 * The head and the tail as cable ends, a channel a row, and a line from each head channel to its
 * tail channel in the head channel's colour. Editable: tap a head channel, then a tail channel; the
 * two head channels swap their tail channels.
 */
export function Wiring({
  head,
  headName,
  tail,
  tailName,
  pairs,
  amps,
  dashed,
  editable,
  onChange,
  flags = [],
  line,
  gone = false,
  wires,
}: {
  head?: CableEnd;
  headName: string | null;
  tail?: CableEnd;
  tailName: string;
  pairs: number[][] | null;
  amps: { head: Record<number, number>; tail: Record<number, number> };
  dashed: boolean;
  editable: boolean;
  onChange: (p: number[][]) => void;
  /** Head channels whose line differs from what it is compared with: a "!" on the line. */
  flags?: number[];
  /**
   * How the pair stands now: its lines (each in its head channel's colour) in the state's shape, with
   * one badge in their middle. Without it (matching phases: a tool, not a state): no badge.
   */
  line?: LineLook;
  /** No longer counts: head and tail drawn as grey cards. */
  gone?: boolean;
  /**
   * Each channel's wire (L) as the run recorded them (h: the head's, t: the tail's), for settling a
   * run's answer; else the cable ends' own channels say it. None recorded: by channel, as before.
   */
  wires?: { h?: Map<number, number>; t?: Map<number, number> } | null;
}) {
  const box = useRef<HTMLDivElement>(null);
  // The devices' live state and who is looking, from the site the page is in: the same second line
  // as the Map's and the Results' cards.
  const site = useSite();
  const { user = '' } = useParams();
  const devOf = (ce: CableEnd) => site?.state?.devices.find((d) => d.device_id === ce.device_id);
  const [sel, setSel] = useState<number | null>(null);
  const [geo, setGeo] = useState<{ w: number; h: number; at: Map<string, DOMRect> }>({ w: 0, h: 0, at: new Map() });
  const measure = useCallback(() => {
    const b = box.current;
    if (!b) return;
    const r0 = b.getBoundingClientRect();
    const at = new Map<string, DOMRect>();
    b.querySelectorAll<HTMLElement>('[data-ch]').forEach((el) => {
      const r = el.getBoundingClientRect();
      at.set(el.dataset.ch!, new DOMRect(r.left - r0.left, r.top - r0.top, r.width, r.height));
    });
    setGeo({ w: r0.width, h: r0.height, at });
  }, []);
  useLayoutEffect(measure, [measure, head, tail, pairs]);
  useEffect(() => {
    const b = box.current;
    if (!b) return;
    const ro = new ResizeObserver(measure);
    ro.observe(b);
    return () => ro.disconnect();
  }, [measure]);

  const headChs = head?.channels.map((c) => c.channel) ?? (pairs ? pairs.map(([h]) => h) : []);
  const tailChs = tail?.channels.map((c) => c.channel) ?? (pairs ? pairs.map(([, t]) => t) : [1]);
  const tapTail = (t: number) => {
    if (!editable || sel === null || !pairs) return;
    const from = pairs.find(([h]) => h === sel)?.[1];
    onChange(pairs.map(([h, x]) => (h === sel ? [h, t] : x === t && from !== undefined ? [h, from] : [h, x])));
    setSel(null);
  };
  // A channel's row: its name and current, and its port on the card's edge facing the other card
  // (a ring in its colour, filled when a line is drawn to it), as on the Map's cards.
  const linked = (side: 'h' | 't', ch: number) => !!pairs?.some(([h, t]) => (side === 'h' ? h : t) === ch);
  // A channel's wire (L): as the run recorded it, else as its cable end says; none: by channel.
  const wireOf = (side: 'h' | 't', ch: number) =>
    wires?.[side]?.get(ch) ?? (side === 'h' ? head : tail)?.channels.find((c) => c.channel === ch)?.phase ?? null;
  const phases = head?.phases ?? tail?.phases ?? headChs.length;
  const colorOf = (side: 'h' | 't', ch: number) => chColor(wireOf(side, ch) ?? ch);
  const row = (side: 'h' | 't', ch: number, a: number | undefined, onClick?: () => void, on = false) => (
    <div
      key={ch}
      onClick={onClick}
      className={[
        // Laid out the same on both sides (name, current), as the cards on the Map.
        'relative flex h-6 items-center gap-1.5 rounded-md px-2 font-mono text-[11px]',
        onClick ? 'cursor-pointer hover:bg-brand-500/10' : '',
        on ? 'bg-brand-500/25' : '',
      ].join(' ')}
    >
      <span
        data-ch={`${side}${ch}`}
        className="absolute top-1/2 h-3 w-3 -translate-y-1/2 rounded-full border-[2.5px] bg-white dark:bg-gray-900"
        // Centred on the card's edge: out past its border (1.5px).
        style={{ borderColor: colorOf(side, ch), [side === 'h' ? 'right' : 'left']: 'calc(-1.5px - 6px)', ...(linked(side, ch) ? { background: colorOf(side, ch) } : {}) }}
      />
      {/* Its wire first (as the Map's cards), the device channel small after it; no wire: the channel. */}
      {wireOf(side, ch) ? (
        <span className="inline-flex items-baseline gap-1">
          <b style={{ color: colorOf(side, ch) }}>{wireName(wireOf(side, ch)!, phases)}</b>
          <span className={`text-[10px] ${WIRE_CH_CLASS}`}>ch{ch}</span>
        </span>
      ) : (
        <span className="font-semibold" style={{ color: chColor(ch) }}>
          ch{ch}
        </span>
      )}
      {a !== undefined && <span className="ml-auto text-gray-500 dark:text-gray-400">{a.toFixed(1)} A</span>}
    </div>
  );
  // One badge per cable: in the middle of its lines.
  const mids = (pairs ?? [])
    .map(([h, t]) => {
      const a = geo.at.get(`h${h}`);
      const b = geo.at.get(`t${t}`);
      return a && b ? { x: (a.left + a.width / 2 + b.left + b.width / 2) / 2, y: (a.top + a.height / 2 + b.top + b.height / 2) / 2 } : null;
    })
    .filter((m): m is { x: number; y: number } => !!m);
  const badgeAt = line?.key && mids.length ? { x: mids.reduce((n, m) => n + m.x, 0) / mids.length, y: mids.reduce((n, m) => n + m.y, 0) / mids.length } : null;
  const box_ = (side: 'head' | 'tail') => (gone ? goneBox(side) : endBox(side));
  return (
    <div ref={box} className="relative mt-2.5 mb-1 grid grid-cols-[minmax(0,1fr)_minmax(40px,0.7fr)_minmax(0,1fr)] items-start select-none">
      <svg className="pointer-events-none absolute inset-0 overflow-visible" width={geo.w} height={geo.h}>
        {pairs
          ? pairs.map(([h, t]) => {
              const a = geo.at.get(`h${h}`);
              const b = geo.at.get(`t${t}`);
              if (!a || !b) return null;
              const y1 = a.top + a.height / 2;
              const y2 = b.top + b.height / 2;
              // From port centre to port centre.
              const x1 = a.left + a.width / 2;
              const x2 = b.left + b.width / 2;
              const mx = (x1 + x2) / 2;
              return (
                <g key={h}>
                  <path
                    d={`M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}`}
                    fill="none"
                    stroke={line ? strokeOf(line.key, wireOf('h', h) ?? h, line.phases) : colorOf('h', h)}
                    strokeWidth={2.5}
                    strokeDasharray={line ? lineDash(line.shape) : dashed ? '5 4' : undefined}
                  />
                  {flags.includes(h) && (
                    <>
                      <circle cx={x2 - 18} cy={y2} r={7} className="fill-white dark:fill-gray-900" stroke="var(--color-warning-500)" strokeWidth={1.5} />
                      <text x={x2 - 18} y={y2 + 3.5} textAnchor="middle" fontSize={10} fontWeight={700} fill="var(--color-warning-500)">
                        !
                      </text>
                    </>
                  )}
                </g>
              );
            })
          : tailChs.map((t) => {
              const b = geo.at.get(`t${t}`);
              const a = geo.at.get('none');
              if (!a || !b) return null;
              const y = b.top + b.height / 2;
              return <path key={t} d={`M${a.right + 1},${y} H${b.left + b.width / 2}`} fill="none" stroke="var(--color-gray-400)" strokeWidth={2} strokeDasharray="2 4" />;
            })}
        {badgeAt && line?.key && <LineBadge k={line.key} cx={badgeAt.x} cy={badgeAt.y} r={10} />}
      </svg>
      {headName ? (
        <div className={`min-w-0 py-1 ${box_('head')}`}>
          <div className="flex items-center gap-1 px-2 pb-0.5 text-[13px] font-bold">
            <HeadIcon />
            {/* The whole name, wrapped: never cut at 390. */}
            <span className="min-w-0 break-words">{headName}</span>
          </div>
          {head && (
            <div className="px-2 pb-0.5">
              <EndInfoLine end={head} device={devOf(head)} />
            </div>
          )}
          {headChs.map((h) => row('h', h, amps.head[h], editable ? () => setSel(sel === h ? null : h) : undefined, sel === h))}
        </div>
      ) : (
        <div data-ch="none" className="min-w-0 self-stretch rounded-md border-[1.5px] border-gray-300 bg-gray-50 dark:bg-gray-800 px-2 py-1 text-[13px] font-bold text-gray-400 dark:border-gray-600">
          no head
        </div>
      )}
      <div />
      <div className={`min-w-0 py-1 ${box_('tail')}`}>
        <div className="flex items-center gap-1 px-2 pb-0.5 text-[13px] font-bold">
          <TailIcon />
          <span className="min-w-0 break-words">{tailName}</span>
        </div>
        {/* Whose tail, on a line of its own so name and owner both read in full. */}
        {tail?.user && (
          <div className="flex px-2 pb-0.5">
            <OwnerTag end={tail} user={user} />
          </div>
        )}
        {tail && (
          <div className="px-2 pb-0.5">
            <EndInfoLine end={tail} device={devOf(tail)} />
          </div>
        )}
        {tailChs.map((t) => row('t', t, amps.tail[t], editable && sel !== null ? () => tapTail(t) : undefined))}
      </div>
    </div>
  );
}
