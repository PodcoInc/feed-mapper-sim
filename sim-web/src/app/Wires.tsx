import type { CSSProperties, ReactNode } from 'react';
import { HeadIcon, TailIcon } from '../pages/site/Workspace';
import { endBox, idleBox } from './cableEnd';
import { chColor } from './channels';
import { LineBadge, type LineKey } from './lineStates';
import { PhaseChip } from './PhaseChip';
import { WIRE_CH_CLASS, wireName } from './explain';

/** The gap between two ports on a box's edge (and between their strands), px. */
export const PORT_GAP = 13;

/** A box's height for `ports` ports at its edge (at least one row of text). */
export const boxHeight = (size: 'sm' | 'md' | 'lg', ports = 0) => Math.max(size === 'sm' ? 22 : size === 'md' ? 28 : 38, ports > 1 ? ports * PORT_GAP + 12 : 0);

/**
 * A name made to wrap only where it reads well: after a hyphen whose next part has two characters
 * or more ("H-Feeder-" / "3P-2", never "H-Feeder-3P-" / "2"); the other hyphens do not break.
 */
export const wrapName = (name: string) => name.split('-').map((part, i, all) => (i < all.length - 1 && all[i + 1].length < 2 ? `${part}\u2011` : i < all.length - 1 ? `${part}-` : part)).join('');

/**
 * A cable end as a box, in the map's looks: a head square with a blue bar on the left, a tail round
 * with an orange bar on the right, each with its icon. `ports`: its channels in the order their
 * strands leave it, each a dot in its channel's colour on the edge the strands come from (head:
 * right, tail: left), PORT_GAP apart around the middle, so each strand is seen going into its own
 * port. `dashed`: a candidate, not a result (a grey edge, the side's stripe kept: no dashes, rule 7). `grey`: an answer that no longer counts.
 */
export function EndBox({
  side,
  name,
  dashed,
  grey,
  size = 'sm',
  ports = [],
}: {
  side: 'head' | 'tail';
  name: string;
  dashed?: boolean;
  grey?: boolean;
  size?: 'sm' | 'md' | 'lg';
  ports?: number[];
}) {
  const h = boxHeight(size, ports.length);
  const k = ports.length;
  return (
    <div
      title={name}
      // Dashed: the outline only; the side's bar stays solid, as on a result's box.
      style={{ height: h }}
      className={[
        'relative flex w-full min-w-0 items-center',
        size === 'lg' ? 'gap-1 pr-1.5 pl-1.5' : 'gap-1 px-1.5',
        grey || dashed ? idleBox(side) : endBox(side),
      ].join(' ')}
    >
      {/* The icon, larger on a large box. */}
      <span className={['inline-flex shrink-0', size === 'lg' ? '[&>svg]:h-[22px] [&>svg]:w-5' : ''].join(' ')}>{side === 'head' ? <HeadIcon /> : <TailIcon />}</span>
      <b
        className={[
          // A large box gives a long name two lines (at its hyphens) rather than cutting it.
          size === 'lg' ? 'line-clamp-2 min-w-0 leading-tight [overflow-wrap:normal]' : 'min-w-0 truncate',
          // A long name a step smaller first, then on two lines.
          size === 'sm' ? 'text-[11px]' : size === 'lg' && name.length > 10 ? 'text-[12px]' : 'text-[13px]',
          grey ? 'text-gray-500 dark:text-gray-400' : 'text-gray-900 dark:text-white',
          k && side === 'head' ? 'pr-1.5' : '',
        ].join(' ')}
      >
        {size === 'lg' ? wrapName(name) : name}
      </b>
      {ports.map((ch, i) => (
        <span
          key={`${ch}-${i}`}
          title={`ch${ch}`}
          className={['absolute size-[11px] rounded-full border-[2.5px] bg-white dark:bg-gray-900', side === 'head' ? '-right-[7px]' : '-left-[7px]'].join(' ')}
          style={{ top: `calc(50% + ${(i - (k - 1) / 2) * PORT_GAP}px - 5.5px)`, borderColor: grey ? 'var(--color-gray-400)' : chColor(ch) }}
        />
      ))}
    </div>
  );
}

export interface WireLine {
  /** Heights (px) at the head side and at the tail side. */
  y1: number;
  y2: number;
  /** Across the middle, 0 (head side) to 100 (tail side). */
  x1?: number;
  x2?: number;
  color: string;
  dash?: string;
  width?: number;
}

/** A label laid over the middle: `x` 0–100 across it, `y` px; `anchor` the side of the text at x. */
export interface WireLabel {
  x: number;
  y: number;
  text: ReactNode;
  className: string;
  anchor?: 'start' | 'middle' | 'end';
}

/**
 * Heads on the left, tails on the right (HTML boxes, so the theme follows), and between them the
 * lines in an SVG that stretches to the width left, with the state's badges and labels over it. A
 * thing on a side sits centred on its `y`.
 */
export function Wires({
  height,
  left,
  right,
  lines,
  badges = [],
  labels = [],
  leftW = '32%',
  rightW = '32%',
  label,
}: {
  height: number;
  left: { y: number; node: ReactNode; key: string }[];
  right: { y: number; node: ReactNode; key: string }[];
  lines: WireLine[];
  badges?: { k: LineKey; x?: number; y: number; r?: number }[];
  labels?: WireLabel[];
  leftW?: string;
  rightW?: string;
  /** Said for screen readers (the picture is otherwise hidden from them). */
  label?: string;
}) {
  const at = (y: number): CSSProperties => ({ top: y, transform: 'translateY(-50%)' });
  return (
    <div className="relative flex w-full" style={{ height }} role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      <div className="relative shrink-0" style={{ width: leftW }}>
        {left.map((n) => (
          <div key={n.key} className="absolute inset-x-0" style={at(n.y)}>
            {n.node}
          </div>
        ))}
      </div>
      <div className="relative min-w-0 flex-1">
        <svg viewBox={`0 0 100 ${height}`} preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible">
          {lines.map((l, i) => {
            const x1 = l.x1 ?? 0;
            const x2 = l.x2 ?? 100;
            const k = (x2 - x1) * 0.4;
            return (
              <path
                key={i}
                d={`M${x1},${l.y1} C${x1 + k},${l.y1} ${x2 - k},${l.y2} ${x2},${l.y2}`}
                fill="none"
                stroke={l.color}
                strokeWidth={l.width ?? 2}
                strokeDasharray={l.dash}
                vectorEffect="non-scaling-stroke"
              />
            );
          })}
        </svg>
        {badges.map((b, i) => {
          const r = b.r ?? 9;
          const s = 2 * r + 4;
          return (
            <svg key={i} width={s} height={s} viewBox={`0 0 ${s} ${s}`} className="absolute" style={{ left: `${b.x ?? 50}%`, top: b.y, transform: 'translate(-50%, -50%)' }}>
              <LineBadge k={b.k} cx={s / 2} cy={s / 2} r={r} />
            </svg>
          );
        })}
        {labels.map((t, i) => (
          <span
            key={i}
            className={`absolute whitespace-nowrap ${t.className}`}
            style={{
              top: t.y,
              ...(t.anchor === 'end' ? { right: `${100 - t.x}%`, transform: 'translateY(-50%)' } : { left: `${t.x}%`, transform: t.anchor === 'middle' ? 'translate(-50%, -50%)' : 'translateY(-50%)' }),
            }}
          >
            {t.text}
          </span>
        ))}
      </div>
      <div className="relative shrink-0" style={{ width: rightW }}>
        {right.map((n) => (
          <div key={n.key} className="absolute inset-x-0" style={at(n.y)}>
            {n.node}
          </div>
        ))}
      </div>
    </div>
  );
}

/** A wire box's rows: each wire (L, as the run recorded it) and its device channel; no wire recorded: the channel only. */
export type WireRow = { w: number | null; ch: number };
const WB_TOP = 42;
const WB_ROW = 17;
/** A wire box's height for `n` rows. */
export const wireBoxHeight = (n: number) => WB_TOP + Math.max(1, n) * WB_ROW + 6;
/** Row `i`'s middle, from the box's top: where its port and line are. */
export const wireRowY = (i: number) => WB_TOP + i * WB_ROW + WB_ROW / 2;

/**
 * An end as the map and the portal run page draw it (C): its name and phase chip, then one row per
 * wire ("L1 ch1", "L ch1" on one phase; "ch2" when the run recorded no wire), a port at each row's edge.
 */
export function WireBox({ side, name, phases, rows, grey, dashed }: { side: 'head' | 'tail'; name: string; phases: number | null | undefined; rows: WireRow[]; grey?: boolean; dashed?: boolean }) {
  const h = wireBoxHeight(rows.length);
  return (
    <div title={name} style={{ height: h }} className={['relative w-full min-w-0 px-1.5 pt-1', grey || dashed ? idleBox(side) : endBox(side)].join(' ')}>
      <div className="flex min-w-0 items-center gap-1">
        <span className="inline-flex shrink-0 [&>svg]:h-[18px] [&>svg]:w-4">{side === 'head' ? <HeadIcon /> : <TailIcon />}</span>
        <b className={['min-w-0 leading-tight [overflow-wrap:anywhere]', name.length > 10 ? 'text-[11.5px]' : 'text-[13px]', grey ? 'text-gray-500 dark:text-gray-400' : 'text-gray-900 dark:text-white'].join(' ')}>{name}</b>
      </div>
      <div className="mt-0.5 h-4">
        {/* White under the chip on both boxes: the head box's tint is the chip's own. */}
        <PhaseChip phases={phases} className="!bg-white ring-1 ring-brand-200 dark:!bg-gray-900 dark:ring-brand-500/40" />
      </div>
      {rows.map((r, i) => (
        <span key={`${r.ch}-${i}`} className="absolute left-2.5 flex items-baseline gap-0.5 text-[11.5px] whitespace-nowrap" style={{ top: wireRowY(i) - 8 }}>
          {r.w ? (
            <>
              <b style={{ color: grey ? 'var(--color-gray-500)' : chColor(r.w) }}>{wireName(r.w, phases ?? rows.length)}</b>
              <span className={`text-[10px] ${WIRE_CH_CLASS}`}>ch{r.ch}</span>
            </>
          ) : (
            <span className={`text-[10.5px] ${WIRE_CH_CLASS}`}>ch{r.ch}</span>
          )}
        </span>
      ))}
      {rows.map((r, i) => (
        <span
          key={`p-${r.ch}-${i}`}
          className={['absolute size-[11px] rounded-full border-[2.5px] bg-white dark:bg-gray-900', side === 'head' ? '-right-[7px]' : '-left-[7px]'].join(' ')}
          style={{ top: wireRowY(i) - 5.5, borderColor: grey ? 'var(--color-gray-400)' : chColor(r.w ?? r.ch) }}
        />
      ))}
    </div>
  );
}
