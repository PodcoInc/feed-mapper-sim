import type { EndInfo, EndResult } from '../api/app';
import { endLabel, num, who } from './results';

const W = 840;
const CARD_W = 310;
const LINE_H = 15;
const GAP = 12;
const LEFT = 8;
const RIGHT = W - 8 - CARD_W;

const strokeOf: Record<EndResult['outcome'], string> = {
  matched: 'stroke-success-500',
  inconclusive: 'stroke-warning-500',
  no_match: 'stroke-gray-400 dark:stroke-gray-500',
};

function cut(s: string, n = 46): string {
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}

function lines(e: EndResult): string[] {
  const out = [cut(endLabel(e.cable_end) + (e.cable_end.user ? ` · ${who(e.cable_end.user)}` : ''))];
  const bits: string[] = [e.outcome];
  if (e.reason) bits.push(e.reason);
  if (e.margin !== null) bits.push(`margin ${num(e.margin)}`);
  if (e.standing) bits.push(e.standing);
  out.push(cut(bits.join(' · '), 54));
  for (const c of e.reason_detail?.candidates ?? []) {
    const extra = [c.matched_to ? `taken by ${c.matched_to.name}` : '', c.channel_margin != null ? `ch margin ${num(c.channel_margin)}` : '']
      .filter(Boolean)
      .join(', ');
    out.push(cut(`? ${c.cable_end.name}  ${c.score.toFixed(4)}${extra ? `  ${extra}` : ''}`, 54));
  }
  return out;
}

interface Placed {
  e: EndResult;
  x: number;
  y: number;
  h: number;
  text: string[];
}

function column(ends: EndResult[], x: number): Placed[] {
  let y = 24;
  return ends.map((e) => {
    const text = lines(e);
    const h = 14 + text.length * LINE_H;
    const p = { e, x, y, h, text };
    y += h + GAP;
    return p;
  });
}

/**
 * Heads on the left, tails on the right, a card per end; a line for each matched tail (the
 * run's suggestion, green once confirmed) and for a tail decided in this run (violet, to the
 * head the owner picked). Only the fields the app doc guarantees are used.
 */
export function MatchGraph({ ends, decided }: { ends: EndResult[]; decided: Record<string, EndInfo> }) {
  const heads = column(
    ends.filter((e) => e.cable_end.side === 'head'),
    LEFT,
  );
  const tails = column(
    ends.filter((e) => e.cable_end.side === 'tail'),
    RIGHT,
  );
  const byId = new Map(heads.map((p) => [p.e.cable_end.id, p]));
  const bottom = Math.max(...[...heads, ...tails].map((p) => p.y + p.h), 40) + 8;

  const links: { from: Placed; to: Placed; cls: string; dash?: string }[] = [];
  for (const t of tails) {
    const head = t.e.matched_end ? byId.get(t.e.matched_end.id) : decided[t.e.cable_end.id] ? byId.get(decided[t.e.cable_end.id].id) : undefined;
    if (!head) continue;
    const s = t.e.standing;
    const cls =
      s === 'decided'
        ? 'stroke-violet-500'
        : s === 'confirmed'
          ? 'stroke-success-500'
          : s === 'rejected' || s === 'replaced' || s === 'outdated'
            ? 'stroke-gray-400'
            : 'stroke-brand-500';
    links.push({ from: head, to: t, cls, dash: s === 'waiting' ? '6 4' : s === 'rejected' || s === 'replaced' || s === 'outdated' ? '2 4' : undefined });
  }

  return (
    <div className="space-y-2">
      <svg viewBox={`0 0 ${W} ${bottom}`} className="w-full max-w-3xl" role="img" aria-label="Which head each tail matched">
        <text x={LEFT} y={14} className="fill-gray-500 text-[11px] font-medium">
          HEADS
        </text>
        <text x={RIGHT} y={14} className="fill-gray-500 text-[11px] font-medium">
          TAILS
        </text>
        {links.map((l, i) => {
          const x1 = l.from.x + CARD_W;
          const y1 = l.from.y + 14 + LINE_H / 2;
          const x2 = l.to.x;
          const y2 = l.to.y + 14 + LINE_H / 2;
          const mx = (x1 + x2) / 2;
          return <path key={i} d={`M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}`} className={`fill-none ${l.cls}`} strokeWidth={2} strokeDasharray={l.dash} />;
        })}
        {[...heads, ...tails].map((p) => (
          <g key={p.e.cable_end.id}>
            <rect
              x={p.x}
              y={p.y}
              width={CARD_W}
              height={p.h}
              rx={6}
              className={`fill-white dark:fill-gray-900 ${strokeOf[p.e.outcome]}`}
              strokeWidth={1.5}
            />
            {p.text.map((t, i) => (
              <text
                key={i}
                x={p.x + 8}
                y={p.y + 18 + i * LINE_H}
                className={i === 0 ? 'fill-gray-900 text-[12px] font-semibold dark:fill-white' : 'fill-gray-600 text-[11px] dark:fill-gray-300'}
              >
                {t}
              </text>
            ))}
          </g>
        ))}
      </svg>
      <div className="flex flex-wrap gap-4 text-xs text-gray-500">
        <Legend cls="stroke-brand-500" dash="6 4" label="suggested, waiting" />
        <Legend cls="stroke-success-500" label="confirmed" />
        <Legend cls="stroke-violet-500" label="decided" />
        <Legend cls="stroke-gray-400" dash="2 4" label="rejected / replaced / outdated" />
        <span>? = candidate and score</span>
      </div>
    </div>
  );
}

function Legend({ cls, dash, label }: { cls: string; dash?: string; label: string }) {
  return (
    <span className="flex items-center gap-1">
      <svg width="28" height="8">
        <line x1="0" y1="4" x2="28" y2="4" className={cls} strokeWidth={2} strokeDasharray={dash} />
      </svg>
      {label}
    </span>
  );
}
