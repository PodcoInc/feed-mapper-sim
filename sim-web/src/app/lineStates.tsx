import { useEffect, useRef, useState } from 'react';
import { NoDeviceIcon } from './NoDeviceIcon';
import { NO_DEVICE_LEGEND, noDeviceTip } from './explain';
import type { EndResult, ResultDetail, ResultRow } from '../api/app';
import { chColor } from './channels';
import { clearedLive, replacedLive, waitingInConflict } from './results';
import { STATUS, StatusChip, type Status } from './StatusChip';
import { NewRunChip } from './StatusSummary';

/**
 * How a line between a head and a tail stands now, the same on every page of the app (and as the
 * portal's run graph says it). The line keeps its channel's colour (phases unclear: orange); the
 * state is in a round badge in its middle (grey once it no longer counts) and in its shape: solid
 * for one head, dashed for heads it could not tell apart, none for no head.
 */
export type LineKey = 'matched' | 'to_confirm' | 'conflict' | 'cannot_tell' | 'phases_unclear' | 'newer_run' | 'replaced' | 'cleared' | 'not_right' | 'no_head';
export type LineShape = 'solid' | 'dashed' | 'none';

const GREY = 'var(--color-gray-400)';

/** One row of the legend: also what the planned Guide page shows. `status`: the live chip it shares. */
type LineState = {
  key: LineKey;
  glyph: string;
  color: string;
  live: boolean;
  /** The line's shape; grey states keep the run's own shape. */
  shape: LineShape;
  status?: Status;
  label: string;
  /** Also the chip's tooltip. */
  meaning: string;
  todo: string;
};
const st = (key: LineKey, glyph: string, color: string, live: boolean, shape: LineShape, label: string, meaning: string, todo: string, status?: Status): LineState => ({
  key, glyph, color, live, shape, label, meaning, todo, status,
});
// The words are the portal's (feed-mapper-portal src/components/ui/lineLook.tsx LINE_LOOK): keep both the same.
// The portal adds "(in the app)" to what can be done only in the app; here it goes without.
export const LINE_STATES: LineState[] = [
  st('matched', '✓', STATUS.matched.color, true, 'solid', 'Matched', "This run's answer was confirmed and is in force.", '—', 'matched'),
  st('to_confirm', '?', STATUS.to_confirm.color, true, 'solid', 'To confirm', 'This run found a head; its owner has not confirmed it yet.', 'Confirm, or mark it Not right', 'to_confirm'),
  st('conflict', '!', STATUS.conflict.color, true, 'solid', 'Conflict', "The head it found is in someone's confirmed result.", 'Replace that result, with a note', 'conflict'),
  st('cannot_tell', '≈', STATUS.cannot_tell.color, true, 'dashed', 'Cannot tell', 'Several heads look the same; the run could not choose.', 'Choose one, or run mapping again', 'cannot_tell'),
  st('phases_unclear', '≈', STATUS.phases_unclear.color, true, 'dashed', 'Phases unclear', 'One head, but which phase goes with which is not clear.', 'Check the clamps, then run mapping again', 'phases_unclear'),
  st('newer_run', '↻', GREY, false, 'solid', 'Newer run', 'Not settled: nobody confirmed or rejected it, and a newer run of this tail came after. The newer run counts.', 'Open the newer run'),
  st('replaced', '⇄', GREY, false, 'solid', 'Replaced later', 'It was confirmed, then replaced by another result.', 'Open the result that replaced it'),
  st('cleared', '⌫', GREY, false, 'solid', 'Cleared', 'An admin cleared it (who, when and why are in its row).', 'Measure again'),
  st('not_right', '✕', GREY, false, 'solid', 'Not right', 'Its owner said this head is not right.', 'Check the clamps, then run mapping again'),
  st('no_head', '✕', GREY, false, 'none', 'No head', 'The run found no head with the same current.', 'Check the clamps, then run mapping again', 'no_head'),
];

export const LINE: Record<LineKey, LineState> = Object.fromEntries(LINE_STATES.map((s) => [s.key, s])) as never;

/** A line as drawn: its state, its shape, and whether the run's answer was phases unclear (orange, live or not). */
export type LineLook = { key: LineKey | null; shape: LineShape; phases?: boolean };

/** The line of a run's answer for a tail, as it stands now: `key` null when it has none to show. */
export function lineOfEnd(e: EndResult, detail?: ResultDetail | null): LineLook {
  const settled = e.standing === 'confirmed' || e.standing === 'decided';
  const head = settled ? (detail?.confirmed ? !!detail.confirmed.matched_end : e.outcome === 'matched') : e.outcome === 'matched';
  const shape: LineShape = head ? 'solid' : !settled && e.outcome === 'inconclusive' ? 'dashed' : 'none';
  if (shape === 'none') return { key: null, shape };
  // The line's colour comes from the run's answer: phases unclear stays orange once it no longer counts.
  const phases = !settled && e.outcome === 'inconclusive' && e.reason === 'channel_ambiguous';
  const look = (key: LineKey): LineLook => ({ key, shape, phases });
  switch (e.standing) {
    case 'confirmed':
    case 'decided':
      return look('matched');
    case 'outdated':
      return look('newer_run');
    case 'replaced':
      return look('replaced');
    case 'cleared':
      return look('cleared');
    case 'rejected':
      return look('not_right');
    default:
      if (waitingInConflict(e.standing, detail)) return look('conflict');
      if (e.outcome === 'matched') return look('to_confirm');
      return look(e.reason === 'channel_ambiguous' ? 'phases_unclear' : 'cannot_tell');
  }
}

/** Where a run's answer for a tail went, once it no longer counts: its grey key, else null. */
export function goneKey(standing: EndResult['standing']): LineKey | null {
  return standing === 'outdated' ? 'newer_run' : standing === 'replaced' ? 'replaced' : standing === 'cleared' ? 'cleared' : standing === 'rejected' ? 'not_right' : null;
}

/** A tail's line on Results (what stands for it now): a head in force or suggested; none without. */
export function lineOfRow(status: Status): { key: LineKey | null; shape: LineShape } {
  if (status === 'matched' || status === 'to_confirm' || status === 'conflict') return { key: status, shape: 'solid' };
  if (status === 'cannot_tell') return { key: 'cannot_tell', shape: 'dashed' };
  if (status === 'phases_unclear') return { key: 'phases_unclear', shape: 'dashed' };
  return { key: null, shape: 'none' };
}

/** A Results row's grey key: marked not right, replaced or cleared (nothing of its own stands). */
export function goneKeyOfRow(r: ResultRow): LineKey | null {
  if (r.rejected && r.status === 'no_match' && !r.how) return 'not_right';
  // Replaced, but its suggestion still stands (conflict or suggested): drawn by that status.
  // Cleared: back to its runs' answer (drawn by it), or, with none, the grey key.
  if (r.cleared) return clearedLive(r) ? null : 'cleared';
  if (r.replaced && !replacedLive(r)) return 'replaced';
  return null;
}

/** A short line's colour: its (first) channel's, or neutral grey without one or without a head. */
export const wireColor = (ch?: number | null) => (ch ? chColor(ch) : GREY);

/** A line's stroke: its channel's colour, except phases unclear (`phases`), orange, live or not. */
export const strokeOf = (k: LineKey | null | undefined, ch?: number | null, phases = false) =>
  k === 'phases_unclear' || phases ? LINE.phases_unclear.color : wireColor(ch);
export const lineDash = (shape: LineShape, scale = 1) => (shape === 'dashed' ? `${6 * scale} ${4 * scale}` : undefined);

/** Each state's mark, an SVG stroke on a 24 box. The portal's lineLook.tsx draws the same paths. */
const MARK: Record<LineKey, string> = {
  matched: 'M7 12.5l3.2 3.2L17 9',
  to_confirm: 'M9.3 9.4a2.8 2.8 0 1 1 3.9 2.6c-.8.4-1.2.9-1.2 1.7v.4M12 16.8v.1',
  conflict: 'M12 7v6M12 16.6v.1',
  cannot_tell: 'M6.5 10c1.8-1.5 3.7-1.5 5.5 0s3.7 1.5 5.5 0M6.5 14.5c1.8-1.5 3.7-1.5 5.5 0s3.7 1.5 5.5 0',
  phases_unclear: 'M6.5 10c1.8-1.5 3.7-1.5 5.5 0s3.7 1.5 5.5 0M6.5 14.5c1.8-1.5 3.7-1.5 5.5 0s3.7 1.5 5.5 0',
  newer_run: 'M16.5 9.5A5 5 0 1 0 17 13M16.8 6.5v3.2h-3.2',
  replaced: 'M7 9.5h9.5l-2.5-2.5M17 14.5H7.5l2.5 2.5',
  cleared: 'M9 8h8v8H9l-3.5-4zM11 10.2l3.6 3.6M14.6 10.2L11 13.8',
  not_right: 'M8.5 8.5l7 7M15.5 8.5l-7 7',
  no_head: 'M8.5 8.5l7 7M15.5 8.5l-7 7',
};

/**
 * The round badge in a line's middle, inside an svg, centred on (cx, cy), as the portal draws it:
 * live, filled in the state's colour; no longer counts, a step bigger (r + 1), white with a grey ring.
 */
export function LineBadge({ k, cx, cy, r = 10, person = false }: { k: LineKey; cx: number; cy: number; r?: number; person?: boolean }) {
  const s = LINE[k];
  const rr = s.live ? r : r + 1;
  const sc = rr / 11;
  return (
    <g className="pointer-events-auto">
      <title>{person ? `${s.label} by a person: ${PERSON_MEANING}` : `${s.label}: ${s.meaning}`}</title>
      {s.live ? (
        <circle cx={cx} cy={cy} r={rr} fill={s.color} />
      ) : (
        <circle cx={cx} cy={cy} r={10.3 * sc} className="fill-white dark:fill-gray-900" stroke={GREY} strokeWidth={1.5} />
      )}
      <path
        d={MARK[k]}
        transform={`translate(${cx - 12 * sc},${cy - 12 * sc}) scale(${sc})`}
        fill="none"
        strokeWidth={2.2}
        strokeLinecap="round"
        strokeLinejoin="round"
        className={s.live ? 'stroke-white' : 'stroke-gray-700 dark:stroke-gray-200'}
      />
      {person && <PersonMark cx={cx + rr * 0.85} cy={cy + rr * 0.75} r={rr * 0.6} color={s.color} />}
    </g>
  );
}

/** A decided result's words (the legend's row and the badge's hover): someone chose it, the run could not. */
export const PERSON_MEANING = 'the run could not tell; someone chose this head (or which wire goes where) and said how they know.';

/** A decided result's mark on its badge's lower right: a small person on white, ringed in the badge's colour. */
export function PersonMark({ cx, cy, r, color }: { cx: number; cy: number; r: number; color: string }) {
  return (
    <g>
      <circle cx={cx} cy={cy} r={r} className="fill-white dark:fill-gray-900" stroke={color} strokeWidth={1.2} />
      <circle cx={cx} cy={cy - r * 0.3} r={r * 0.3} fill={color} />
      <path d={`M${cx - r * 0.55} ${cy + r * 0.6} q${r * 0.55} ${-r * 0.75} ${r * 1.1} 0`} fill="none" stroke={color} strokeWidth={1.1} strokeLinecap="round" />
    </g>
  );
}

/** The badge on its own, in a line of text (a run's row, a Results row): sized for a grey one (r + 1). */
export function BadgeDot({ k, r = 8 }: { k: LineKey; r?: number }) {
  const box = (r + 1) * 2 + 2;
  return (
    <svg width={box} height={box} viewBox={`0 0 ${box} ${box}`} className="shrink-0">
      <LineBadge k={k} cx={box / 2} cy={box / 2} r={r} />
    </svg>
  );
}

/** A grey chip: where a run's answer went once it no longer counts; its meaning on hover. */
export function GoneChip({ k, className = '', title }: { k: LineKey; className?: string; title?: string }) {
  const s = LINE[k];
  return (
    <span
      title={title ?? s.meaning}
      className={`inline-flex items-center gap-1 rounded-full bg-gray-50 px-2.5 py-0.5 text-xs font-medium whitespace-nowrap text-gray-700 ring-1 ring-gray-300 ring-inset dark:bg-gray-800 dark:text-gray-200 dark:ring-gray-600 ${className}`}
    >
      <span aria-hidden>{s.glyph}</span>
      {s.label}
    </span>
  );
}

/** A state's chip as on the cards: the live status chip, or the grey one; its meaning on hover. */
export function LineChip({ k, className = '', detail }: { k: LineKey; className?: string; detail?: string }) {
  const s = LINE[k];
  return s.status ? <StatusChip status={s.status} detail={detail} title={s.meaning} className={className} /> : <GoneChip k={k} className={className} />;
}

/** The short line between a head and a tail in a line of text; dotted grey for no head. */
export function StateWire({ k, shape, ch, phases = false, className = 'w-5' }: { k: LineKey | null; shape: LineShape; ch?: number | null; phases?: boolean; className?: string }) {
  const line = (
    <span
      className="block min-w-1 flex-1 border-t-2"
      style={{ borderColor: shape === 'none' ? GREY : strokeOf(k, ch, phases), borderStyle: shape === 'solid' ? 'solid' : shape === 'dashed' ? 'dashed' : 'dotted' }}
    />
  );
  if (!k || shape === 'none') return <span className={`${className} flex shrink-0 items-center`}>{line}</span>;
  return (
    <span className={`${className} flex shrink-0 items-center`}>
      {line}
      <BadgeDot k={k} />
      {line}
    </span>
  );
}

/** The legend's words beyond the states' own (the portal's lineLook.tsx has the same). */
export const LEGEND_WORDS = {
  lines: 'Lines',
  solid: "Solid: one head found. Each line in its channel's colour.",
  solidWire: "Solid: one head found. Each line in its wire's colour (L1, L2, L3).",
  dashed: 'Dashed: heads it could not tell apart, one line to each.',
  orange: 'Orange dashed: which phase goes with which is not known.',
  dotted: 'Dotted, no head: the run found none.',
  badge: 'The badge on the line',
  live: 'Still counts',
  gone: 'Needs a new run — the badge says why',
  person: 'Matched by a person',
  settings: 'A device, port or CT changed after this run, so its answer cannot be confirmed.',
  measureAgain: 'Measure again',
  noHead: 'No head (no line): the run found no head — check the clamps, then run mapping again.',
};

/** A line's shape as drawn in the legend: in ch1's colour, orange for phases, grey dotted for no head. */
function ShapeSample({ kind }: { kind: 'solid' | 'dashed' | 'orange' | 'dotted' }) {
  return (
    <svg viewBox="0 0 48 12" className="h-3 w-12 shrink-0" aria-hidden>
      {kind === 'dotted' ? (
        <line x1={12} y1={6} x2={48} y2={6} stroke={GREY} strokeWidth={2} strokeDasharray="2 4" />
      ) : (
        <line
          x1={0}
          y1={6}
          x2={48}
          y2={6}
          stroke={kind === 'orange' ? LINE.phases_unclear.color : chColor(1)}
          strokeWidth={2.5}
          strokeDasharray={kind === 'solid' ? undefined : '6 4'}
        />
      )}
    </svg>
  );
}

/** The legend: the lines' shapes, then a row per state in two groups (still counts; does not count any more). */
export function LineLegend({ by = 'channel' }: { by?: 'wire' | 'channel' } = {}) {
  const shapes: { kind: 'solid' | 'dashed' | 'orange' | 'dotted'; text: string }[] = [
    { kind: 'solid', text: by === 'wire' ? LEGEND_WORDS.solidWire : LEGEND_WORDS.solid },
    { kind: 'dashed', text: LEGEND_WORDS.dashed },
    { kind: 'orange', text: LEGEND_WORDS.orange },
    { kind: 'dotted', text: LEGEND_WORDS.dotted },
  ];
  const rows = (live: boolean) =>
    LINE_STATES.filter((s) => s.live === live && s.key !== 'no_head').flatMap((s) => [
      <tr key={s.key} className="border-t border-gray-100 align-top dark:border-gray-700">
        <td className="py-1.5 pr-1">
          {/* Every badge 24 px here, live or not. */}
          <svg viewBox="0 0 24 24" className="size-6" aria-hidden>
            <LineBadge k={s.key} cx={12} cy={12} r={live ? 11 : 10} />
          </svg>
        </td>
        <td className="py-1.5 pr-1.5">
          <LineChip k={s.key} className="!px-1.5 !py-0 text-[10.5px]" />
        </td>
        <td className="py-1.5 pr-1.5 text-gray-700 dark:text-gray-200">{s.meaning}</td>
        <td className="py-1.5 text-gray-600 dark:text-gray-300">{s.todo}</td>
      </tr>,
      // Under Matched: the same, chosen by a person (decided), its badge with the person mark.
      ...(s.key === 'matched'
        ? [
            <tr key="matched-person" className="border-t border-gray-100 align-top dark:border-gray-700">
              <td className="py-1.5 pr-1">
                <svg viewBox="0 0 28 26" className="h-6.5 w-7" aria-hidden>
                  <LineBadge k="matched" cx={11} cy={11} r={10} person />
                </svg>
              </td>
              <td className="py-1.5 pr-1.5 font-semibold text-gray-800 dark:text-gray-100">{LEGEND_WORDS.person}</td>
              <td className="py-1.5 pr-1.5 text-gray-700 dark:text-gray-200">{PERSON_MEANING.charAt(0).toUpperCase() + PERSON_MEANING.slice(1)}</td>
              <td className="py-1.5 text-gray-600 dark:text-gray-300">{s.todo}</td>
            </tr>,
          ]
        : []),
    ]);
  const group = (text: string) => (
    <tr>
      <td colSpan={4} className="bg-gray-50 px-1.5 pt-2 pb-1 text-[11px] font-semibold text-gray-700 dark:bg-gray-800 dark:text-gray-200">
        {text}
      </td>
    </tr>
  );
  return (
    <>
      <div className="mb-1 text-xs font-semibold text-gray-700 dark:text-gray-200">{LEGEND_WORDS.lines}</div>
      <div className="mb-3 divide-y divide-gray-100 text-[11px] leading-snug dark:divide-gray-700">
        {shapes.map((x) => (
          <div key={x.kind} className="flex items-center gap-2 py-1.5 text-gray-700 dark:text-gray-200">
            <ShapeSample kind={x.kind} />
            <span>
              {x.text}
              {/* The three channels together: they go to a line of their own as a group. */}
              {x.kind === 'solid' && (
                <span className="inline-flex whitespace-nowrap">
                  {[1, 2, 3].map((c) => (
                    <span key={c} className="ml-1 inline-flex items-center gap-0.5">
                      <span className="inline-block size-2 rounded-full" style={{ background: chColor(c) }} />
                      {/* The map: the cable's wires (L1…); elsewhere the device's channels. */}
                      {by === 'wire' ? `L${c}` : `ch${c}`}
                    </span>
                  ))}
                </span>
              )}
            </span>
          </div>
        ))}
      </div>
      <div className="mb-1 text-xs font-semibold text-gray-700 dark:text-gray-200">{LEGEND_WORDS.badge}</div>
      <table className="w-full border-collapse text-left text-[11px] leading-snug">
        <thead>
          <tr className="text-gray-500 dark:text-gray-400">
            <th className="pb-1" />
            <th className="pr-1.5 pb-1 font-semibold">On the card</th>
            <th className="pr-1.5 pb-1 font-semibold">Meaning</th>
            <th className="pb-1 font-semibold">What you can do</th>
          </tr>
        </thead>
        <tbody>
          {group(LEGEND_WORDS.live)}
          {rows(true)}
          {group(LEGEND_WORDS.gone)}
          {/* A run's answer set up otherwise since: its line keeps the run's badge, the card says why. */}
          <tr className="border-t border-gray-100 align-top dark:border-gray-700">
            <td className="py-1.5 pr-1">
              <svg viewBox="0 0 24 24" className="size-6" aria-hidden>
                <LineBadge k="to_confirm" cx={12} cy={12} r={10} />
              </svg>
            </td>
            <td className="py-1.5 pr-1.5">
              <NewRunChip detail="settings changed" className="!rounded-lg !px-1.5 !py-0 !text-[10.5px]" />
            </td>
            <td className="py-1.5 pr-1.5 text-gray-700 dark:text-gray-200">{LEGEND_WORDS.settings}</td>
            <td className="py-1.5 text-gray-600 dark:text-gray-300">{LEGEND_WORDS.measureAgain}</td>
          </tr>
          {rows(false)}
        </tbody>
      </table>
      <p className="mt-2 text-[11px] text-gray-500 dark:text-gray-400">{LEGEND_WORDS.noHead}</p>
      <p className="mt-2 flex items-center gap-2 text-[11px] text-gray-700 dark:text-gray-200">
        <NoDeviceIcon title={noDeviceTip(true)} />
        {NO_DEVICE_LEGEND}
      </p>
    </>
  );
}

/** "What the lines mean": a link that opens the legend in a sheet from the bottom (no dim backdrop). */
export function LegendLink({ className = '', by = 'channel' }: { className?: string; by?: 'wire' | 'channel' }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (ev: PointerEvent) => {
      if (box.current && !box.current.contains(ev.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', away, true);
    return () => document.removeEventListener('pointerdown', away, true);
  }, [open]);
  return (
    <>
      <button
        type="button"
        onClick={(ev) => {
          ev.stopPropagation();
          setOpen(true);
        }}
        className={`cursor-pointer text-xs text-brand-600 hover:underline dark:text-brand-400 ${className}`}
      >
        What the lines mean
      </button>
      {open && (
        <div
          ref={box}
          role="dialog"
          aria-label="What the lines mean"
          onClick={(ev) => ev.stopPropagation()}
          className="fixed inset-x-0 bottom-0 z-50 mx-auto max-h-[calc(var(--app-h,100dvh)*0.8)] w-full max-w-xl overflow-y-auto rounded-t-2xl border border-gray-300 bg-white px-3 pt-3 pb-6 text-left font-normal text-gray-800 shadow-[0_-8px_24px_rgba(16,24,40,0.18)] dark:border-gray-600 dark:bg-gray-900 dark:text-gray-100"
        >
          <div className="mb-2 flex items-center">
            <b className="text-sm">What the lines mean</b>
            <button type="button" onClick={() => setOpen(false)} className="ml-auto cursor-pointer rounded-full border border-gray-300 px-3 py-0.5 text-xs dark:border-gray-600">
              Close
            </button>
          </div>
          <LineLegend by={by} />
        </div>
      )}
    </>
  );
}
