import type { CSSProperties, ReactNode } from 'react';
import { HeadIcon, TailIcon } from '../pages/site/Workspace';
import { endBox, idleBox } from './cableEnd';
import { LineBadge, type LineKey } from './lineStates';

/**
 * A cable end as a small box, in the map's looks: a head square with a blue bar on the left, a tail
 * round with an orange bar on the right, each with its icon. `dashed`: a candidate, not a result.
 * `grey`: an answer that no longer counts.
 */
export function EndBox({ side, name, dashed, grey, size = 'sm' }: { side: 'head' | 'tail'; name: string; dashed?: boolean; grey?: boolean; size?: 'sm' | 'md' }) {
  return (
    <div
      title={name}
      // Dashed: the outline only; the side's bar stays solid, as on a result's box.
      style={dashed ? (side === 'head' ? { borderLeftStyle: 'solid' } : { borderRightStyle: 'solid' }) : undefined}
      className={[
        'flex w-full min-w-0 items-center gap-1 px-1.5',
        size === 'sm' ? 'h-[22px]' : 'h-7',
        grey ? idleBox(side) : endBox(side),
        dashed ? 'border-dashed' : '',
      ].join(' ')}
    >
      {side === 'head' ? <HeadIcon /> : <TailIcon />}
      <b className={['min-w-0 truncate', size === 'sm' ? 'text-[11px]' : 'text-[13px]', grey ? 'text-gray-500 dark:text-gray-400' : 'text-gray-900 dark:text-white'].join(' ')}>{name}</b>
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
