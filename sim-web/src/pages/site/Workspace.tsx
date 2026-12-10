import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { phasesWord, sourcePhase, WIRE_CH_CLASS, wireName } from '../../app/explain';
import { useSearchParams } from 'react-router-dom';
import { errorText, sim } from '../../api/client';
import { endBox } from '../../app/cableEnd';
import { EXPECTED, EXPECTED_ORDER, ExpectedChip, expectedDetail, expectedKey, expectedText, type ExpectedKey } from './expected';
import { STATUS, StatusIcon } from '../../app/StatusChip';
import { chColor } from '../../app/channels';
import type { Expected, Instance, ListedSource, SimDevice, Site, Slot, Terminal } from '../../api/types';
import { Badge, Button, Card, ErrorBanner, inputClass, Toggle } from '../../components/ui';
import { useConfirm } from '../../components/ui/Confirm';
import { Spark as SourceSpark } from '../sources/Scopes';
import { loadWord, loadWords, useTrend } from '../sources/trend';
import { Modal } from '../../components/ui/Modal';

/**
 * A site's workspace (design §10): head and tail terminals (where cables really start and end)
 * and instances of signal sources (the lines). Drag terminals and sources in from the left, drag
 * an instance's plug onto a slot to put that line there, click to edit. A head and a tail slot on
 * the same instance are the two ends of one cable: the answer key under it is worked out by the
 * sim-server from these, with the same rules as a verdict. Every change is saved as it is made.
 */

// Geometry: everything is placed from the model, so the wires need no measuring.
const TW = 200; // terminal width (room for a channel, its line and its current)
// Set by setDense: the normal sizes, or the compact ones (smaller blocks, and every y drawn
// at K of its stored distance from the top, so the layout keeps its order and fits either way).
let TH = 32; // terminal header
let SH = 26; // slot height
let SG = 4; // gap between slots
/**
 * An instance's width: up to 220 px, narrower when the lines lane is (the dock open, a small
 * window), so the tails lane stays in view. Set by place() for the canvas's width.
 */
let IW = 220;
const IW_MIN = 140;
const iwFor = (canvasW: number) => Math.max(IW_MIN, Math.min(220, canvasW - 2 * LANE_W - 48));
let IH = 34; // instance height
let CH = 26; // a phase's row of a three-phase instance (one per phase, as a terminal's slots)
let DV = 16; // a terminal's device line (the device installed on it, as the app and the portal show it)
let K = 1;
/** Compact: each block no taller than K of its normal height, so stored places fit both ways. */
function setDense(on: boolean) {
  [TH, SH, SG, IH, CH, DV, K, GL] = on ? [22, 18, 2, 24, 18, 13, 0.72, 12] : [32, 26, 4, 34, 26, 16, 1, 14];
}
/** A group header's line height on a multi-phase card (the line its slots are wired to). */
let GL = 14;
/** Characters a header line holds before it wraps to a second (the card is TW wide, 11px text). */
const GROUP_CHARS = 26;
/** Each instance's label (as the headers show it), for how tall a header is: set as the page draws. */
let groupLabels = new Map<string, string>();
/**
 * On a multi-phase card, slot k starts a group when it is wired and the slot above is on another
 * line: one header names the line ("← ● Feeder-3P-2 #6") over its slots. Its height, with the gap
 * after it (0: no header). A long name wraps to two lines rather than being cut.
 */
const groupH = (t: Terminal, k: number): number => {
  const s = t.slots[k];
  if (t.slots.length < 2 || !s?.instance || (k > 0 && t.slots[k - 1].instance === s.instance)) return 0;
  const lines = (groupLabels.get(s.instance)?.length ?? 0) + 4 > GROUP_CHARS ? 2 : 1;
  return lines * GL + SG;
};
/** The headers above slot k (with k's own). */
const groupsTo = (t: Terminal, k: number) => t.slots.slice(0, k + 1).reduce((a, _, j) => a + groupH(t, j), 0);
const COLORS = ['#465fff', '#f79009', '#12b76a', '#ee46bc', '#06aed4', '#a48afb', '#f04438', '#84cc16', '#eab308', '#14b8a6'];

const termH = (t: Terminal) => TH + DV + 8 + t.channels * (SH + SG) + groupsTo(t, t.slots.length - 1);
const slotY = (t: Terminal, k: number) => t.y + TH + DV + 6 + k * (SH + SG) + groupsTo(t, k) + SH / 2;
const instH = (phases: number) => IH + (phases > 1 ? 3 * CH + 4 : 0);
/** How far down an instance a plug is: a three-phase one's phase row, or the header. */
const plugDY = (phases: number, conductor: number | null) => (conductor && phases > 1 ? IH + (conductor - 1) * CH + CH / 2 : IH / 2);
/** Where a wire meets an instance: its left side (towards the heads) or right (towards the tails). */
const plugAt = (i: Instance, phases: number, conductor: number | null, left = false) => ({ x: left ? i.x : i.x + IW, y: i.y + plugDY(phases, conductor) });

const label = (i: Instance) => `${i.source} #${i.n}`;

function path(x1: number, y1: number, x2: number, y2: number) {
  const d = Math.max(40, Math.abs(x2 - x1) / 2) * Math.sign(x2 - x1 || 1);
  return `M${x1},${y1} C${x1 + d},${y1} ${x2 - d},${y2} ${x2},${y2}`;
}

type WS = { instances: Instance[]; terminals: Terminal[] };

/**
 * The canvas is three lanes, left to right as a cable goes: heads, the lines on them, tails. Each
 * lane is one column: a block's x is its lane's, only its y is its own.
 */
// The instances' current is read every TREND_STEP_MS over 30 s; a block shows the last 10 s.
const TREND_STEP_MS = 100;
const MINI_POINTS = 10000 / TREND_STEP_MS + 1;

const LANE_PAD = 16;
const LANE_W = TW + 2 * LANE_PAD; // the head and the tail lane
const TOP = 44; // below the lane titles
type Lane = 'head' | 'source' | 'tail';
const laneX = (lane: Lane, w: number) => (lane === 'head' ? LANE_PAD : lane === 'tail' ? w - LANE_W + LANE_PAD : Math.round(w / 2 - IW / 2));
const laneAt = (x: number, w: number): Lane => (x < LANE_W ? 'head' : x > w - LANE_W ? 'tail' : 'source');
/** The gap kept between two blocks of a lane. */
const STACK_GAP = 10;
/**
 * The blocks of each lane in their order from the top, none over another: a block reaching into
 * the next pushes it (and those below it) down, so a block that grows moves the ones under it.
 */
function stack<T extends { id: string; y: number }>(list: T[], h: (x: T) => number): Map<string, number> {
  const ys = new Map<string, number>();
  let floor = -Infinity;
  for (const x of [...list].sort((a, b) => a.y - b.y || a.id.localeCompare(b.id))) {
    const y = Math.max(x.y, floor);
    ys.set(x.id, y);
    floor = y + h(x) + STACK_GAP;
  }
  return ys;
}
/** The blocks in their lanes' columns, stacked (stored x and y follow when they are next saved). */
const place = (ws: WS, w: number, phasesOf: (i: Instance) => number): WS => {
  IW = iwFor(w);
  const p = placed(ws, w);
  const at = (y: number) => TOP + (y - TOP) * K;
  const drawn = K === 1 ? p : { instances: p.instances.map((i) => ({ ...i, y: at(i.y) })), terminals: p.terminals.map((t) => ({ ...t, y: at(t.y) })) };
  const ys = new Map([
    ...stack(drawn.instances, (i) => instH(phasesOf(i))),
    ...stack(drawn.terminals.filter((t) => t.side === 'head'), termH),
    ...stack(drawn.terminals.filter((t) => t.side === 'tail'), termH),
  ]);
  return { instances: drawn.instances.map((i) => ({ ...i, y: ys.get(i.id) ?? i.y })), terminals: drawn.terminals.map((t) => ({ ...t, y: ys.get(t.id) ?? t.y })) };
};
/** Back to the stored places from the drawn ones (compact draws them closer). */
const unplace = (ws: WS): WS => {
  if (K === 1) return ws;
  const back = (y: number) => Math.round(TOP + (y - TOP) / K);
  return { instances: ws.instances.map((i) => ({ ...i, y: back(i.y) })), terminals: ws.terminals.map((t) => ({ ...t, y: back(t.y) })) };
};
const placed = (ws: WS, w: number): WS => ({
  instances: ws.instances.map((i) => ({ ...i, x: laneX('source', w), y: Math.max(TOP, i.y) })),
  terminals: ws.terminals.map((t) => ({ ...t, x: laneX(t.side === 'head' ? 'head' : 'tail', w), y: Math.max(TOP, t.y) })),
});

/**
 * Line up: each head in turn, the lines on it beside their slots, each line's tail beside it so
 * the wires run flat; what is joined to nothing goes below. Only for one answer gathered (the
 * whole map is always stacked, so it needs no lining up).
 */
function lineUp(ws: WS, phasesOf: (i: Instance) => number): WS {
  const ys = new Map<string, number>();
  let y = TOP;
  // Tails never overlap: the next one starts below the last placed.
  let tailFloor = TOP;
  const heads = ws.terminals.filter((t) => t.side === 'head').sort((a, b) => a.y - b.y);
  const tailsOf = (id: string) => ws.terminals.filter((t) => t.side === 'tail' && t.slots.some((s) => s.instance === id));
  for (const h of heads) {
    ys.set(h.id, y);
    let bottom = y + termH(h);
    let iy = y;
    for (const id of [...new Set(h.slots.map((s) => s.instance).filter(Boolean))]) {
      const i = ws.instances.find((x) => x.id === id);
      if (!i || ys.has(i.id)) continue;
      const k = h.slots.findIndex((s) => s.instance === id);
      const n = phasesOf(i);
      const dy = plugDY(n, n > 1 ? (h.slots[k].conductor ?? 1) : null);
      iy = Math.max(iy, slotY({ ...h, y }, k) - dy);
      ys.set(i.id, iy);
      bottom = Math.max(bottom, iy + instH(phasesOf(i)));
      // Its tails: the slot it is on level with it, one under the other if more than one.
      for (const t of tailsOf(i.id)) {
        if (ys.has(t.id)) continue;
        const kk = t.slots.findIndex((s) => s.instance === id);
        const tdy = plugDY(n, n > 1 ? (t.slots[kk].conductor ?? 1) : null);
        const ty = Math.max(TOP, tailFloor, iy + tdy - (TH + 6 + kk * (SH + SG) + groupsTo(t, kk) + SH / 2));
        ys.set(t.id, ty);
        bottom = Math.max(bottom, ty + termH(t));
        tailFloor = ty + termH(t) + 12;
      }
      iy += instH(phasesOf(i)) + 16;
    }
    y = bottom + 20;
  }
  // The rest, each lane below what is lined up.
  const rest = (ids: string[], h: (id: string) => number) => {
    let ry = y;
    for (const id of ids) if (!ys.has(id)) (ys.set(id, ry), (ry += h(id) + 16));
  };
  rest(ws.instances.map((i) => i.id), (id) => instH(phasesOf(ws.instances.find((i) => i.id === id)!)));
  rest(ws.terminals.filter((t) => t.side === 'tail').map((t) => t.id), (id) => termH(ws.terminals.find((t) => t.id === id)!));
  return {
    instances: ws.instances.map((i) => ({ ...i, y: ys.get(i.id) ?? i.y })),
    terminals: ws.terminals.map((t) => ({ ...t, y: ys.get(t.id) ?? t.y })),
  };
}
/** What is selected; conductor: one phase of an instance; wire: the one connection clicked (terminal t, slot k), which Delete takes away alone. */
type Sel = { kind: 'terminal' | 'instance'; id: string; slot?: number; conductor?: number; wire?: { t: string; k: number } } | null;
type Drag =
  | { mode: 'new'; what: 'head' | 'tail' | 'source'; source?: string; x: number; y: number }
  | { mode: 'move'; kind: 'terminal' | 'instance'; id: string; sx: number; sy: number; ox: number; oy: number; moved: boolean; slot?: number; st: number }
  | { mode: 'connect'; id: string; conductor: number | null; x: number; y: number; left?: boolean };

export const HeadIcon = () => (
  <svg width="14" height="16" viewBox="0 0 16 18" className="shrink-0">
    <rect x="1" y="1" width="14" height="16" rx="2" fill="none" stroke="#465fff" strokeWidth="1.5" />
    <rect x="5" y="4" width="6" height="5" rx="1" fill="#465fff" />
  </svg>
);
export const TailIcon = () => (
  <svg width="14" height="16" viewBox="0 0 16 18" className="shrink-0">
    <circle cx="8" cy="9" r="7" fill="none" stroke="#f79009" strokeWidth="1.5" />
    <rect x="5" y="6" width="2" height="5" fill="#f79009" />
    <rect x="9" y="6" width="2" height="5" fill="#f79009" />
  </svg>
);

/** What a run should find for a tail, in a word or two: the groups the answer key is counted by. */
/** How a block shows in a lit-up answer: on its path, with the same current as it (alike), or not lit. */
type Mark = 'ok' | 'warn' | 'alike' | 'on' | 'hop';
const markClass = (m: Mark | undefined, dim: boolean) =>
  m === 'ok'
    ? 'ring-2 ring-success-500'
    : m === 'warn'
      ? 'ring-2 ring-warning-500'
      : m === 'hop'
        ? 'ring-4 ring-warning-500 outline-2 outline-offset-4 outline-warning-500'
        : m === 'alike'
        ? 'outline-2 outline-offset-2 outline-warning-400'
        : isDim(m, dim)
          ? DIM
          : '';
/** Not lit while an answer is: grey, so what is lit stands out (no fading). */
const isDim = (m: Mark | undefined, dim: boolean) => dim && !m;
/** A block not lit: grey fill, edge and text, over its own colours. */
const DIM = '!border-gray-300 !bg-gray-100 !text-gray-500 dark:!border-gray-700 dark:!bg-gray-800 dark:!text-gray-400';
/** A line switched off: a grey fill, and the word "off" on it. */
const OFF = '!bg-gray-100 dark:!bg-gray-800';

export function Workspace({ site, sources, devices, onSaved }: { site: Site; sources: ListedSource[]; devices: SimDevice[]; onSaved: (s: Site) => void }) {
  const confirm = useConfirm();
  const [raw, setWs] = useState<WS>({ instances: site.instances, terminals: site.terminals });
  // The canvas's width: where the lanes are.
  const [cw, setCw] = useState(900);
  const [sel, setSel] = useState<Sel>(null);
  // The answer key on the canvas: one tail's answer lit up, or every tail with one kind of answer
  // (?expected=, as the Summary links here).
  const [params, setParams] = useSearchParams();
  const only = params.get('expected');
  const setOnly = (g: string | null) =>
    setParams(
      (p) => {
        if (g) p.set('expected', g);
        else p.delete('expected');
        return p;
      },
      { replace: true },
    );
  // One tail's answer lit up; ?tail= opens the map on it (the Overview's list of tails that differ links here).
  const [why, setWhy] = useState<string | null>(() => params.get('tail'));
  // Kept in the address, so the header's Portal ↗ and App ↗ open the same tail.
  useEffect(() => {
    if ((params.get('tail') ?? null) === why) return;
    setParams(
      (p) => {
        if (why) p.set('tail', why);
        else p.delete('tail');
        return p;
      },
      { replace: true },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [why]);
  // Which of the heads with the same current was jumped to last (-1: none yet).
  const [hop, setHop] = useState(-1);
  // The first of them is picked as soon as they are shown.
  useEffect(() => setHop(0), [why]);
  // Gathered: from the top; put away: back to where that tail is in the whole workspace.
  const lastWhy = useRef<string | null>(null);
  useEffect(() => {
    const el = scroller.current;
    const prev = lastWhy.current;
    lastWhy.current = why;
    if (!el) return;
    if (why) el.scrollTo({ top: 0 });
    else if (prev) {
      const t = wsRef.current.terminals.find((x) => x.id === prev);
      if (t) el.scrollTo({ top: Math.max(0, t.y - el.clientHeight / 3) });
    }
  }, [why]);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const canvas = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setCw(el.clientWidth));
    ro.observe(el);
    setCw(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  // Compact: smaller blocks drawn closer together (the viewer's choice, remembered).
  const [compact, setCompact] = useState(() => {
    try {
      return localStorage.getItem('feed_mapper_sim_compact') === '1';
    } catch {
      return false;
    }
  });
  setDense(compact);
  groupLabels = new Map(raw.instances.map((i) => [i.id, label(i)]));
  // Stacked in each lane: a block's height needs its source's phases.
  const phasesOf = useCallback((i: Instance) => sources.find((x) => x.name === i.source)?.phases ?? 1, [sources]);
  const ws = useMemo(() => place(raw, cw, phasesOf), [raw, cw, compact, phasesOf]);
  // Every instance's real current, read again each second (and soon after a seed changes).
  const seeds = ws.instances.map((i) => `${i.id}:${i.seed}:${i.source}`).join(',');
  const trend = useInstanceTrend(site.external_id, seeds);
  const version = useRef(0);
  const timer = useRef<number | undefined>(undefined);
  // What is saved: the stored places, not the drawn ones.
  const latest = useRef(raw);
  latest.current = raw;

  const src = useCallback((name: string) => sources.find((s) => s.name === name), [sources]);
  const phases = useCallback((i: Instance) => src(i.source)?.phases ?? 1, [src]);

  // Saved as it is changed (a short wait gathers a burst of changes); the server's copy (with
  // seeds and numbers filled in, and the answer key) replaces ours unless something changed since.
  const save = useCallback(() => {
    window.clearTimeout(timer.current);
    const v = version.current;
    timer.current = window.setTimeout(() => {
      setSaving(true);
      sim
        .updateSite(site.external_id, latest.current)
        .then((s) => {
          if (version.current === v) {
            setWs({ instances: s.instances, terminals: s.terminals });
            // Undo goes back to what the server keeps (seeds and numbers filled in).
            committed.current = { instances: s.instances, terminals: s.terminals };
          }
          setError(null);
          onSaved(s);
        })
        .catch((e) => setError(errorText(e)))
        .finally(() => setSaving(false));
    }, 300);
  }, [site.external_id, onSaved]);
  // Undo and redo, as in any editor: each change remembers the state before it (changes close
  // together, as typing a seed, count as one).
  const committed = useRef<WS | null>(null);
  if (committed.current === null) committed.current = raw;
  const past = useRef<WS[]>([]);
  const future = useRef<WS[]>([]);
  const lastAt = useRef(0);
  const [, setHistoryTick] = useState(0);
  /** next: stored places (undo, redo); change() gives drawn ones. */
  const apply = (next: WS) => {
    version.current++;
    setWs(next);
    latest.current = next;
    committed.current = next;
    save();
  };
  const change = (next: WS) => {
    const now = Date.now();
    if (now - lastAt.current > 500 || past.current.length === 0) {
      past.current = [...past.current.slice(-99), committed.current!];
    }
    lastAt.current = now;
    future.current = [];
    setHistoryTick((n) => n + 1);
    apply(unplace(next));
  };
  const undo = () => {
    const prev = past.current.pop();
    if (!prev) return;
    future.current.push(committed.current!);
    lastAt.current = 0;
    setSel(null);
    setHistoryTick((n) => n + 1);
    apply(prev);
  };
  const redo = () => {
    const next = future.current.pop();
    if (!next) return;
    past.current.push(committed.current!);
    lastAt.current = 0;
    setSel(null);
    setHistoryTick((n) => n + 1);
    apply(next);
  };
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const term = (id: string) => ws.terminals.find((t) => t.id === id);
  const inst = (id: string) => ws.instances.find((i) => i.id === id);
  const setTerm = (id: string, p: Partial<Terminal>) => {
    change({ ...ws, terminals: ws.terminals.map((t) => (t.id === id ? fit({ ...t, ...p }) : t)) });
  };
  const setSlot = (id: string, k: number, p: Partial<Slot>) => {
    const t = term(id);
    if (!t) return;
    setTerm(id, { slots: t.slots.map((s, n) => (n === k ? { ...s, ...p } : s)) });
  };
  const setInst = (id: string, p: Partial<Instance>) => change({ ...ws, instances: ws.instances.map((i) => (i.id === id ? { ...i, ...p } : i)) });

  // Who is installed on each terminal now (what the app assigned): each device with its channels there.
  const devicesOn = useMemo(() => {
    const m = new Map<string, { name: string; online: boolean; chs: number[] }[]>();
    for (const d of devices) {
      const chs = d.assigned.flatMap((a, i) => (a && a.site === site.external_id ? [{ t: a.terminal, ch: i + 1 }] : []));
      for (const t of new Set(chs.map((c) => c.t))) {
        m.set(t, [...(m.get(t) ?? []), { name: d.name || d.mac, online: d.power && d.state === 'online', chs: chs.filter((c) => c.t === t).map((c) => c.ch) }]);
      }
    }
    return m;
  }, [devices, site.external_id]);
  const installed = useMemo(() => new Map([...devicesOn.entries()].map(([t, l]) => [t, l.map((d) => `${d.name} · ch${d.chs.join(',')}`)])), [devicesOn]);

  const nextId = (prefix: string, taken: string[]) => {
    let n = 1;
    while (taken.includes(`${prefix}${n}`)) n++;
    return `${prefix}${n}`;
  };
  const [adding, setAdding] = useState(false);
  /**
   * Many cables at once: for each, an instance of source, a head with a slot per phase on it and
   * (tails) a tail the same, below what is there, lined up; one undo step.
   */
  const addCables = (source: string, count: number, headPrefix: string, tailPrefix: string, tails: boolean) => {
    const src = sources.find((x) => x.name === source);
    if (!src) return;
    const n = src.phases;
    const ids = { i: ws.instances.map((i) => i.id), t: ws.terminals.map((t) => t.id) };
    let num = Math.max(0, ...ws.instances.filter((i) => i.source === source).map((i) => i.n));
    let y = Math.max(TOP, ...ws.terminals.map((t) => t.y + termH(t) + 20), ...ws.instances.map((i) => i.y + instH(phases(i)) + 20));
    const instances = [...ws.instances];
    const terminals = [...ws.terminals];
    for (let c = 0; c < count; c++) {
      const id = nextId('i', ids.i);
      ids.i.push(id);
      const hid = nextId(headPrefix, ids.t);
      ids.t.push(hid);
      const slots = Array.from({ length: n }, (_, k) => ({ instance: id, conductor: k + 1 }));
      const h: Terminal = { id: hid, name: hid, side: 'head', channels: n as 1 | 3, slots, x: laneX('head', cw), y };
      terminals.push(h);
      instances.push({ id, source, n: ++num, seed: 0, on: true, color: COLORS[instances.length % COLORS.length], x: laneX('source', cw), y: slotY(h, 0) - plugDY(n, n > 1 ? 1 : null) });
      if (tails) {
        const tid = nextId(tailPrefix, ids.t);
        ids.t.push(tid);
        terminals.push({ id: tid, name: tid, side: 'tail', channels: n as 1 | 3, slots: slots.map((x) => ({ ...x })), x: laneX('tail', cw), y });
      }
      y += termH(h) + 20;
    }
    change({ instances, terminals });
    setSel(null);
    // Show the new ones.
    window.setTimeout(() => scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: 'smooth' }), 100);
  };
  /** The first top at or below `y` where a block of height `h` overlaps none of `taken` ([top, height]). */
  const freeY = (y: number, h: number, taken: [number, number][]) => {
    const GAP = 8;
    let top = y;
    for (const [ty, th] of [...taken].sort((a, b) => a[0] - b[0])) {
      if (top < ty + th + GAP && top + h + GAP > ty) top = ty + th + GAP;
    }
    return top;
  };
  const add = (d: Extract<Drag, { mode: 'new' }>, y: number) => {
    if (d.what === 'source' && d.source) {
      const id = nextId('i', ws.instances.map((i) => i.id));
      const n = Math.max(0, ...ws.instances.filter((i) => i.source === d.source).map((i) => i.n)) + 1;
      const src = sources.find((x) => x.name === d.source);
      const h = instH(src?.phases ?? 1);
      // Dropped onto another block: moved down to the first free place.
      const top = freeY(Math.max(TOP, y - IH / 2), h, ws.instances.map((x) => [x.y, instH(phases(x))]));
      const i: Instance = { id, source: d.source, n, seed: 0, on: true, color: COLORS[ws.instances.length % COLORS.length], x: laneX('source', cw), y: top };
      change({ ...ws, instances: [...ws.instances, i] });
      setSel({ kind: 'instance', id });
    } else if (d.what !== 'source') {
      const id = nextId(d.what === 'head' ? 'CB-' : 'DB-', ws.terminals.map((t) => t.id));
      const draft: Terminal = { id, name: id, side: d.what, channels: 1, slots: [{ instance: '' }], x: laneX(d.what, cw), y: 0 };
      const top = freeY(Math.max(TOP, y - 20), termH(draft), ws.terminals.filter((x) => x.side === d.what).map((x) => [x.y, termH(x)]));
      const t: Terminal = { ...draft, y: top };
      change({ ...ws, terminals: [...ws.terminals, t] });
      setSel({ kind: 'terminal', id });
    }
  };
  /** Puts instance id on slot k of t, or from slot k on, conductor after conductor, for the whole of a three-phase one. */
  const connect = (id: string, conductor: number | null, tid: string, k: number | null) => {
    const t = term(tid);
    const i = inst(id);
    if (!t || !i) return;
    const n = phases(i);
    const slots = [...t.slots];
    if (conductor !== null || n === 1) {
      const at = k ?? slots.findIndex((s) => !s.instance);
      if (at < 0) return;
      slots[at] = { ...slots[at], instance: id, conductor: conductor ?? 1 };
    } else {
      const from = k ?? 0;
      for (let c = 1; c <= n && from + c - 1 < slots.length; c++) slots[from + c - 1] = { ...slots[from + c - 1], instance: id, conductor: c };
    }
    setTerm(tid, { slots });
  };
  const remove = async () => {
    if (!sel) return;
    // A clicked connection: only it goes; the instance and its other connections stay.
    if (sel.wire) {
      setSlot(sel.wire.t, sel.wire.k, { instance: '', conductor: undefined });
      setSel({ kind: 'instance', id: sel.id });
      return;
    }
    if (sel.kind === 'instance') {
      change({
        instances: ws.instances.filter((i) => i.id !== sel.id),
        terminals: ws.terminals.map((t) => ({ ...t, slots: t.slots.map((s) => (s.instance === sel.id ? { ...s, instance: '', conductor: undefined } : s)) })),
      });
    } else {
      if (
        installed.has(sel.id) &&
        !(await confirm({
          title: `Delete cable end ${sel.id}?`,
          message: 'A device is installed on it: its CTs will be on nothing.',
          confirm: 'Delete',
          danger: true,
        }))
      )
        return;
      change({ ...ws, terminals: ws.terminals.filter((t) => t.id !== sel.id) });
    }
    setSel(null);
  };

  // The canvas's scroll box: a drag near its top or bottom edge scrolls it, so a wire or a block
  // can go anywhere on a tall canvas.
  const scroller = useRef<HTMLDivElement>(null);
  const lastPt = useRef<{ clientX: number; clientY: number } | null>(null);
  const moveRef = useRef<((e: { clientX: number; clientY: number }) => void) | null>(null);
  const dragging = drag !== null;
  useEffect(() => {
    if (!dragging) return;
    let id = 0;
    const EDGE = 48;
    const tick = () => {
      const el = scroller.current;
      const p = lastPt.current;
      if (el && p) {
        const r = el.getBoundingClientRect();
        // Faster the nearer the edge (up to 18 px a frame), and on past it.
        const v = p.clientY < r.top + EDGE ? -Math.min(18, (r.top + EDGE - p.clientY) / 3) : p.clientY > r.bottom - EDGE ? Math.min(18, (p.clientY - (r.bottom - EDGE)) / 3) : 0;
        if (v) {
          const before = el.scrollTop;
          el.scrollTop += v;
          if (el.scrollTop !== before) moveRef.current?.(p);
        }
      }
      id = requestAnimationFrame(tick);
    };
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, [dragging]);

  // Pointer moves and releases anywhere on the page carry on a drag.
  const dragRef = useRef(drag);
  dragRef.current = drag;
  const wsRef = useRef(ws);
  wsRef.current = ws;
  useEffect(() => {
    const at = (e: { clientX: number; clientY: number }) => {
      const r = canvas.current?.getBoundingClientRect();
      return r ? { x: e.clientX - r.left, y: e.clientY - r.top, inside: e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom } : null;
    };
    const move = (e: { clientX: number; clientY: number }) => {
      lastPt.current = { clientX: e.clientX, clientY: e.clientY };
      const d = dragRef.current;
      if (!d) return;
      if (d.mode === 'new') setDrag({ ...d, x: e.clientX, y: e.clientY });
      else if (d.mode === 'connect') {
        const p = at(e);
        if (p) setDrag({ ...d, x: p.x, y: p.y });
      } else {
        const dx = e.clientX - d.sx;
        const dy = e.clientY - d.sy;
        if (!d.moved && Math.abs(dx) + Math.abs(dy) < 4) return;
        // Gathered for one answer: the places are not the stored ones; nothing moves.
        if (focused) return;
        // Up and down only: the lane sets x; scrolling since the drag began counts too.
        const y = Math.max(TOP, d.oy + dy + (scroller.current?.scrollTop ?? 0) - d.st);
        const cur = wsRef.current;
        setWs(
          unplace(
            d.kind === 'terminal'
              ? { ...cur, terminals: cur.terminals.map((t) => (t.id === d.id ? { ...t, y } : t)) }
              : { ...cur, instances: cur.instances.map((i) => (i.id === d.id ? { ...i, y } : i)) },
          ),
        );
        if (!d.moved) setDrag({ ...d, moved: true });
      }
    };
    const up = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d) return;
      setDrag(null);
      if (d.mode === 'new') {
        const p = at(e);
        if (p?.inside && laneAt(p.x, cw) === d.what) add(d, p.y);
      } else if (d.mode === 'connect') {
        const el = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
        const slot = el?.closest<HTMLElement>('[data-slot]');
        const t = el?.closest<HTMLElement>('[data-term]');
        if (slot) connect(d.id, d.conductor, slot.dataset.term!, Number(slot.dataset.slot));
        else if (t) connect(d.id, d.conductor, t.dataset.term!, null);
      } else if (d.moved) {
        change(wsRef.current);
      } else {
        setSel({ kind: d.kind, id: d.id, slot: d.slot });
      }
    };
    moveRef.current = move;
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
  });
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (/INPUT|SELECT|TEXTAREA/.test((document.activeElement?.tagName ?? '').toUpperCase())) return;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        redo();
      } else if (e.key === 'Escape') {
        setWhy(null);
        setOnly(null);
      } else if (e.key === 'Delete' || e.key === 'Backspace') remove();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });

  // The wires: from each filled slot to its instance (its conductor's plug on a three-phase one).
  // One tail's answer lit up: only what it is about, gathered together (drawn so only; the stored
  // layout is untouched and comes back when the answer is put away): the tail, its line and head,
  // the heads with the same current, their lines, and the other tails on those lines.
  const view = useMemo((): WS => {
    const e = why ? site.answers?.find((a) => a.terminal === why)?.expected : undefined;
    const t = why ? ws.terminals.find((x) => x.id === why) : undefined;
    if (!e || !t) return ws;
    const linesOf = (x: Terminal) => x.slots.flatMap((s) => (s.instance ? [s.instance] : []));
    const own = linesOf(t);
    const alikeHeads = ws.terminals.filter((x) => (e.alike ?? []).includes(x.id));
    const lines = new Set([...own, ...alikeHeads.flatMap(linesOf)]);
    const ownHeads = ws.terminals.filter((x) => x.side === 'head' && linesOf(x).some((i) => own.includes(i)));
    // Its own head first, then the look-alikes as they were (top to bottom).
    const heads = [...ownHeads, ...alikeHeads.filter((h) => !ownHeads.includes(h)).sort((a, b) => a.y - b.y)];
    const tails = ws.terminals.filter((x) => x.side === 'tail' && (x.id === t.id || linesOf(x).some((i) => lines.has(i))));
    const sub: WS = {
      instances: ws.instances.filter((i) => lines.has(i.id)),
      terminals: [...heads.map((h, n) => ({ ...h, y: n })), ...tails],
    };
    return lineUp(sub, phases);
  }, [why, site.answers, ws, phases]);
  const focused = view !== ws;
  const vinst = (id: string) => view.instances.find((i) => i.id === id);
  const wires = view.terminals.flatMap((t) =>
    t.slots.flatMap((s, k) => {
      const i = s.instance ? vinst(s.instance) : undefined;
      if (!i) return [];
      const n = phases(i);
      const y = slotY(t, k);
      const left = i.x + IW / 2 < t.x + TW / 2;
      // From the instance's side facing the terminal (a three-phase one's row of that phase).
      const from = plugAt(i, n, n > 1 ? (s.conductor ?? 1) : null, !left);
      return [{ key: `${t.id}/${k}`, d: path(from.x, from.y, left ? t.x : t.x + TW, y), color: i.color, on: i.on, inst: i.id, cond: n > 1 ? (s.conductor ?? 1) : 1, t: t.id, k, side: t.side }];
    }),
  );
  // The cables to light up: an instance's (or one phase's, when a wire was clicked), or those on a
  // terminal (or on its selected slot), each end to end; the other wires fade.
  const lit = useMemo(() => {
    if (!sel) return null;
    const pairs = new Set<string>();
    if (sel.kind === 'instance') {
      for (const w of wires) if (w.inst === sel.id && (sel.conductor === undefined || w.cond === sel.conductor)) pairs.add(`${w.inst}/${w.cond}`);
      if (pairs.size === 0) return null;
    } else {
      const t = ws.terminals.find((x) => x.id === sel.id);
      t?.slots.forEach((s, k) => {
        if (s.instance && (sel.slot === undefined || sel.slot === k)) pairs.add(`${s.instance}/${phases(inst(s.instance)!) > 1 ? (s.conductor ?? 1) : 1}`);
      });
      if (pairs.size === 0) return null;
    }
    return pairs;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sel, wires.map((w) => w.key + w.inst + w.cond).join()]);
  // The answer key: each tail's, its counts, and what to light up.
  const answers = useMemo(() => new Map((site.answers ?? []).map((a) => [a.terminal, a.expected])), [site.answers]);
  // Tails sharing a line with another tail: their answer holds run alone; run together, Cannot tell.
  const sharing = useMemo(() => new Map((site.answers ?? []).filter((a) => a.with?.length).map((a) => [a.terminal, a.with!])), [site.answers]);
  const counts = useMemo(() => {
    const m = new Map<ExpectedKey, number>();
    for (const e of answers.values()) m.set(expectedKey(e), (m.get(expectedKey(e)) ?? 0) + 1);
    // In the platform's order, word first and number after.
    return new Map(EXPECTED_ORDER.filter((k) => m.has(k)).map((k) => [k, m.get(k)!]));
  }, [answers]);
  const marks = useMemo(() => {
    const tails = why ? [why] : only ? [...answers.entries()].filter(([, e]) => expectedKey(e) === only).map(([t]) => t) : [];
    if (tails.length === 0) return null;
    const terms = new Map<string, Mark>();
    const insts = new Map<string, Mark>();
    const linesOf = (t: Terminal) => t.slots.flatMap((s) => (s.instance ? [s.instance] : []));
    const headsOn = (ids: string[]) => ws.terminals.filter((h) => h.side === 'head' && linesOf(h).some((i) => ids.includes(i)));
    for (const id of tails) {
      const t = ws.terminals.find((x) => x.id === id);
      const e = answers.get(id);
      if (!t || !e) continue;
      // One tail: green on a match, orange when it cannot be told apart (and its look-alikes dashed).
      const m: Mark = !why ? 'on' : e.kind === 'match' ? 'ok' : ['cannot_tell', 'phases_unclear'].includes(expectedKey(e)) ? 'warn' : 'on';
      const own = linesOf(t);
      terms.set(id, m);
      for (const i of own) insts.set(i, m);
      for (const h of headsOn(own)) terms.set(h.id, m);
      for (const hid of e.alike ?? []) {
        if (!terms.has(hid)) terms.set(hid, why ? 'alike' : 'on');
        const h = ws.terminals.find((x) => x.id === hid);
        for (const i of h ? linesOf(h) : []) if (!insts.has(i)) insts.set(i, why ? 'alike' : 'on');
      }
    }
    return { terms, insts };
  }, [why, only, answers, ws.terminals]);
  // The heads with the same current as the lit-up tail, top to bottom: ◀ ▶ jump between them.
  // Its own head(s) first (picked at first), then the heads with the same current, all alike.
  const { hops, ownHeads, alikeCount } = useMemo(() => {
    const t = why ? view.terminals.find((x) => x.id === why) : undefined;
    const ids = (why ? answers.get(why)?.alike : undefined) ?? [];
    const lines = new Set(t?.slots.flatMap((s) => (s.instance ? [s.instance] : [])) ?? []);
    const own = view.terminals.filter((x) => x.side === 'head' && !ids.includes(x.id) && x.slots.some((s) => s.instance && lines.has(s.instance))).sort((a, b) => a.y - b.y);
    const alike = view.terminals.filter((x) => ids.includes(x.id)).sort((a, b) => a.y - b.y);
    return { hops: alike.length ? [...own, ...alike] : [], ownHeads: own.length, alikeCount: alike.length };
  }, [why, answers, view.terminals]);
  const scrollTo = (y: number) => {
    const el = scroller.current;
    if (el) el.scrollTo({ top: Math.max(0, y - el.clientHeight / 3), behavior: 'smooth' });
  };
  const jump = (n: number) => {
    if (hops.length === 0) return;
    const k = (n + hops.length) % hops.length;
    setHop(k);
    scrollTo(hops[k].y);
  };
  const height = Math.max(560, ...view.terminals.map((t) => t.y + termH(t) + 60), ...view.instances.map((i) => i.y + instH(phases(i)) + 60));
  /** From a plug of the instance: the right one (towards the tails), the left one (left: towards the heads), or a phase's. */
  const startConnect = (e: React.PointerEvent, i: Instance, conductor: number | null, left = false) => {
    e.stopPropagation();
    e.preventDefault();
    const p = plugAt(i, phases(i), conductor, left);
    setDrag({ mode: 'connect', id: i.id, conductor, x: p.x, y: p.y, left });
  };
  let temp: string | null = null;
  if (drag?.mode === 'connect') {
    const i = inst(drag.id);
    if (i) {
      const p = plugAt(i, phases(i), drag.conductor, drag.left);
      temp = path(p.x, p.y, drag.x, drag.y);
    }
  }

  const selT = sel?.kind === 'terminal' ? term(sel.id) : undefined;
  const selI = sel?.kind === 'instance' ? inst(sel.id) : undefined;
  // The dock on the right: there only while something is selected, so the canvas has the width.
  const docked = Boolean(selT || selI);

  return (
    <div className="space-y-4">
      {error && <ErrorBanner onClose={() => setError(null)}>{error}</ErrorBanner>}
      <div className={['grid gap-4', docked ? 'lg:grid-cols-[200px_minmax(0,1fr)_280px]' : 'lg:grid-cols-[200px_minmax(0,1fr)]'].join(' ')}>
        <Palette sources={sources} onStart={(d) => setDrag(d)} />
        <div className="min-w-0">
          <div className="mb-2 flex flex-wrap items-center justify-end gap-2">
            <FindBox
              ws={ws}
              onPick={(kind, id) => {
                setSel({ kind, id });
                const y = kind === 'terminal' ? ws.terminals.find((t) => t.id === id)?.y : ws.instances.find((i) => i.id === id)?.y;
                const el = scroller.current;
                if (el && y !== undefined) el.scrollTo({ top: Math.max(0, y - el.clientHeight / 3), behavior: 'smooth' });
              }}
            />
            {counts.size > 0 && (
              <span
                className="flex shrink-0 items-center gap-1.5 rounded-lg border-[1.5px] border-violet-300 bg-violet-50 px-2 py-1 whitespace-nowrap dark:border-violet-500/50 dark:bg-violet-500/10"
                title="What a run with every head and only that tail should find (the simulator's answer key)"
              >
                <span className="flex items-center gap-1 text-[10px] font-bold tracking-wide text-violet-700 uppercase dark:text-violet-300">
                  <span className="rounded bg-violet-600 px-1 text-white">SIM</span>
                  Expected
                </span>
                {[...counts.entries()].map(([g, n]) => (
                  <button
                    key={g}
                    type="button"
                    className={['cursor-pointer rounded-full', only === g ? 'ring-2 ring-brand-500' : ''].join(' ')}
                    title={only === g ? 'Show every tail again' : `Light up the tails a run should conclude for: ${EXPECTED[g].label}`}
                    onClick={() => {
                      setWhy(null);
                      setSel(null);
                      setOnly(only === g ? null : g);
                    }}
                  >
                    <ExpectedChip k={g} count={n} />
                  </button>
                ))}
              </span>
            )}
            {why && (
              <span className="flex shrink-0 items-center gap-1 rounded-full border border-gray-300 px-1 py-0.5 text-xs whitespace-nowrap dark:border-gray-600">
                {(() => {
                  const e = answers.get(why);
                  return (
                    <span className="flex items-center gap-1.5 pl-1.5" title={e?.why}>
                      <b>{why}:</b>
                      {e ? <ExpectedChip k={expectedKey(e)} detail={expectedDetail(e, { byWire: true })} /> : '?'}
                      <span className="text-gray-600 dark:text-gray-300">
                        {' · '}
                        {alikeCount > 0 ? `same current on ${alikeCount} other head${alikeCount === 1 ? '' : 's'}` : e?.why}
                      </span>
                      {sharing.has(why) && e && expectedKey(e) === 'found' && (
                        <span className="font-medium text-warning-700 dark:text-warning-400">
                          {' · '}if run alone; Cannot tell with {sharing.get(why)!.join(', ')} (same line)
                        </span>
                      )}
                    </span>
                  );
                })()}
                {hops.length > 1 && (
                  <>
                    <button type="button" className="cursor-pointer rounded-full px-1.5 hover:bg-warning-500/15" title="Previous head" onClick={() => jump(hop < 0 ? hops.length - 1 : hop - 1)}>
                      ◀
                    </button>
                    <b className="min-w-[3.5rem] text-center">{hops[hop] ? (hop < ownHeads ? `${hops[hop].id} · its own` : `${hops[hop].id} · ${hop - ownHeads + 1}/${alikeCount}`) : ''}</b>
                    <button type="button" className="cursor-pointer rounded-full px-1.5 hover:bg-warning-500/15" title="Next head" onClick={() => jump(hop + 1)}>
                      ▶
                    </button>
                  </>
                )}
                <button
                  type="button"
                  className="cursor-pointer rounded-full px-2 font-medium text-gray-700 hover:bg-gray-100 dark:text-gray-200 dark:hover:bg-gray-800"
                  title="Back to the whole workspace, as it was (Esc)"
                  onClick={() => setWhy(null)}
                >
                  Show all ✕
                </button>
              </span>
            )}
            <span className="flex-1" />
            <label className="flex cursor-pointer items-center gap-1.5 text-xs text-gray-600 dark:text-gray-300" title="Smaller blocks, closer together: more cables on a screen">
              <input
                type="checkbox"
                checked={compact}
                onChange={(e) => {
                  setCompact(e.target.checked);
                  try {
                    localStorage.setItem('feed_mapper_sim_compact', e.target.checked ? '1' : '0');
                  } catch {
                    // Remembered only while the page is open.
                  }
                }}
              />
              Compact
            </label>
            {saving && <span className="text-xs text-gray-500 dark:text-gray-400">saving…</span>}
            <Button variant="secondary" size="sm" onClick={() => setAdding(true)} title="Many cables at once: a head, a line and a tail each, wired">
              + Add cables
            </Button>
            <Button variant="secondary" size="sm" disabled={past.current.length === 0} onClick={undo} title="Undo (⌘Z / Ctrl+Z)">
              ↶ Undo
            </Button>
            <Button variant="secondary" size="sm" disabled={future.current.length === 0} onClick={redo} title="Redo (⇧⌘Z / Ctrl+Y)">
              ↷ Redo
            </Button>
          </div>
          <div ref={scroller} className="overflow-auto rounded-xl border border-gray-200 bg-white dark:border-gray-800 dark:bg-gray-900" style={{ maxHeight: 'max(480px, calc(100vh - 250px))' }}>
            <div
              ref={canvas}
              className="relative"
              style={{
                minWidth: 2 * LANE_W + IW_MIN + 48,
                height,
              }}
              onPointerDown={(e) => {
                if (e.target === canvas.current) {
                  setSel(null);
                  setWhy(null);
                }
              }}
            >
              <Lanes width={cw} dragging={drag?.mode === 'new' ? drag.what : null} />
              <svg className="pointer-events-none absolute inset-0 h-full w-full">
                {wires.map((w) => {
                  const lin = marks ? marks.terms.has(w.t) && marks.insts.has(w.inst) : lit?.has(`${w.inst}/${w.cond}`);
                  const on = Boolean(lin);
                  // While an answer or a line is lit, the other wires are grey (not faded).
                  const grey = (marks || lit) && !on;
                  return (
                    <g key={w.key}>
                      <path
                        d={w.d}
                        fill="none"
                        stroke={grey ? undefined : w.color}
                        className={grey ? 'stroke-gray-300 dark:stroke-gray-600' : undefined}
                        strokeWidth={sel?.wire && sel.wire.t === w.t && sel.wire.k === w.k ? 5.5 : on ? 3 : 2}
                        strokeDasharray={w.on && marks?.terms.get(w.t) !== 'alike' ? undefined : '5 4'}
                      />
                      {/* A wide invisible stroke to click: selects the line (that phase of it). */}
                      <path
                        d={w.d}
                        fill="none"
                        stroke="transparent"
                        strokeWidth={12}
                        style={{ pointerEvents: 'stroke', cursor: 'pointer' }}
                        onPointerDown={(e) => {
                          e.stopPropagation();
                          setSel({ kind: 'instance', id: w.inst, conductor: w.cond, wire: { t: w.t, k: w.k } });
                        }}
                      >
                        <title>{`${label(inst(w.inst)!)}${phases(inst(w.inst)!) > 1 ? ` L${w.cond}` : ''}: click to light up this cable`}</title>
                      </path>
                    </g>
                  );
                })}
                {temp && <path d={temp} fill="none" stroke="var(--color-brand-500)" strokeWidth={2} strokeDasharray="6 4" />}
              </svg>
              {view.terminals.map((t) => (
                <TerminalNode
                  key={t.id}
                  t={t}
                  sel={sel?.kind === 'terminal' && sel.id === t.id ? sel : null}
                  inst={inst}
                  phases={phases}
                  hot={drag?.mode === 'connect'}
                  expected={answers.get(t.id)}
                  on={devicesOn.get(t.id) ?? []}
                  amps={(k) => {
                    const sl = t.slots[k];
                    const i = sl?.instance ? inst(sl.instance) : undefined;
                    const l = i && trend.get(i.id)?.rms?.[phases(i) > 1 ? (sl.conductor ?? 1) - 1 : 0];
                    const v = l?.length ? l[l.length - 1] : undefined;
                    return v === undefined || !i?.on ? null : v * (sl.scale ?? 1);
                  }}
                  mark={hop >= 0 && hops[hop]?.id === t.id ? 'hop' : marks?.terms.get(t.id)}
                  dim={Boolean(marks)}
                  onExpected={() => {
                    setSel(null);
                    setWhy(why === t.id ? null : t.id);
                  }}
                  onPointerDown={(e, slot) => {
                    e.preventDefault();
                    setDrag({ mode: 'move', kind: 'terminal', id: t.id, sx: e.clientX, sy: e.clientY, ox: t.x, oy: t.y, moved: false, slot, st: scroller.current?.scrollTop ?? 0 });
                  }}
                  onClear={(k) => setSlot(t.id, k, { instance: '', conductor: undefined })}
                />
              ))}
              {view.instances.map((i) => (
                <InstanceNode
                  key={i.id}
                  i={i}
                  source={src(i.source)}
                  rms={trend.get(i.id)?.rms}
                  warnings={lineWarnings(ws, i, phases(i))}
                  selected={sel?.kind === 'instance' && sel.id === i.id}
                  mark={marks?.insts.get(i.id)}
                  dim={Boolean(marks)}
                  onPointerDown={(e) => {
                    e.preventDefault();
                    setDrag({ mode: 'move', kind: 'instance', id: i.id, sx: e.clientX, sy: e.clientY, ox: i.x, oy: i.y, moved: false, st: scroller.current?.scrollTop ?? 0 });
                  }}
                  onPlug={(e, c, left) => startConnect(e, i, c, left)}
                />
              ))}
            </div>
          </div>
        </div>
        {docked && (
        <Card className="relative self-start">
          <button
            type="button"
            title="Close"
            onClick={() => setSel(null)}
            className="absolute top-2 right-2 z-10 flex h-6 w-6 cursor-pointer items-center justify-center rounded-md text-gray-500 hover:bg-gray-100 hover:text-gray-800 dark:text-gray-400 dark:hover:bg-gray-800 dark:hover:text-white"
          >
            ✕
          </button>
          {selT ? (
            <TerminalEditor
              key={selT.id}
              t={selT}
              slot={sel?.slot}
              instances={ws.instances}
              phases={phases}
              installed={installed.get(selT.id) ?? []}
              taken={ws.terminals.map((t) => t.id)}
              onChange={(p) => setTerm(selT.id, p)}
              onRename={(id) => {
                change({ ...ws, terminals: ws.terminals.map((t) => (t.id === selT.id ? { ...t, id, name: t.name === t.id ? id : t.name } : t)) });
                setSel({ kind: 'terminal', id });
              }}
              onSlot={(k, p) => setSlot(selT.id, k, p)}
              onDelete={remove}
            />
          ) : selI ? (
            <InstanceEditor
              key={selI.id}
              i={selI}
              source={src(selI.source)}
              all={ws.instances}
              terminals={ws.terminals}
              trend={trend}
              warnings={lineWarnings(ws, selI, phases(selI))}
              connection={sel?.wire}
              onDisconnect={() => void remove()}
              onChange={(p) => setInst(selI.id, p)}
              onDelete={remove}
            />
          ) : null}
        </Card>
        )}
      </div>
      {adding && (
        <AddCables
          sources={sources}
          taken={ws.terminals.map((t) => t.id)}
          onCancel={() => setAdding(false)}
          onAdd={(src, count, hp, tp, tails) => {
            setAdding(false);
            addCables(src, count, hp, tp, tails);
          }}
        />
      )}
      {drag?.mode === 'new' && (
        <div className="pointer-events-none fixed z-50 -translate-x-1/2 -translate-y-1/2 rounded-lg border border-brand-500 bg-white px-3 py-1.5 text-xs font-medium shadow dark:bg-gray-900" style={{ left: drag.x, top: drag.y }}>
          {drag.what === 'source' ? drag.source : drag.what === 'head' ? 'Head cable end' : 'Tail cable end'}
        </div>
      )}
    </div>
  );
}

/** A terminal's phases and channels in a few words: "3-phase", or "3-phase · 1 ch" when they differ. */
function termNote(t: Terminal): string {
  const w = phasesWord(t.phases);
  if (!w) return `${t.channels} ch`;
  return t.phases === t.channels ? w : `${w} · ${t.channels} ch`;
}

/** One slot per channel, kept when channels change. */
function fit(t: Terminal): Terminal {
  const slots = [...t.slots];
  while (slots.length < t.channels) slots.push({ instance: '' });
  return { ...t, slots: slots.slice(0, t.channels) };
}

/**
 * What can be dragged onto the canvas, in two boxes: the two kinds of terminal, and the signal
 * sources (scrolling on their own). As tall as the canvas.
 */
/** Every instance's real current on the site, by instance id: read each second, and soon after seeds change. */
function useInstanceTrend(site: string, seeds: string) {
  const [m, setM] = useState(new Map<string, { on: boolean; rms: number[][]; step_shift?: number; twins: string[] }>());
  useEffect(() => {
    let stop = false;
    const load = () =>
      sim
        .siteTrend(site, 30000, TREND_STEP_MS)
        .then((r) => !stop && setM(new Map(r.instances.map((x) => [x.id, x]))))
        .catch(() => undefined);
    // After a change, once it is saved (saving waits a moment to gather changes).
    const soon = window.setTimeout(() => void load(), 600);
    void load();
    const t = window.setInterval(() => void load(), 1000);
    return () => {
      stop = true;
      window.clearTimeout(soon);
      window.clearInterval(t);
    };
  }, [site, seeds]);
  return m;
}

/** The load kind of a source, as a glyph: varying, steady, steps; three-phase marked. */
function KindIcon({ source }: { source: ListedSource }) {
  const perPhase = source.phases === 3 && source.phase_loads?.length === 3;
  const k = perPhase ? 'per' : source.load.kind;
  const glyph = k === 'random' ? '∿' : k === 'constant' ? '—' : k === 'steps' ? '⎍' : '≋';
  const name = k === 'random' ? 'varying' : k === 'constant' ? 'steady' : k === 'steps' ? 'steps' : 'per-phase';
  return (
    <span className="shrink-0 font-mono text-[11px] text-gray-500 dark:text-gray-400" title={`${source.phases === 3 ? 'three-phase, ' : ''}${name} load`}>
      {glyph}
      {source.phases === 3 ? '3φ' : ''}
    </span>
  );
}

/** A small live curve (L1 on top), scaled to its own highest. */
function MiniCurve({ rms, color, wide = false }: { rms: number[][]; color: string; wide?: boolean }) {
  const hi = Math.max(0.001, ...rms.flat()) * 1.1;
  const pts = (vs: number[]) => vs.map((v, k) => `${((k / Math.max(1, vs.length - 1)) * 50).toFixed(1)},${(15 - (v / hi) * 13).toFixed(1)}`).join(' ');
  return (
    <svg viewBox="0 0 50 16" preserveAspectRatio="none" className={['block h-4', wide ? 'w-full' : 'w-12'].join(' ')}>
      {rms
        .map((vs, k) => <polyline key={k} fill="none" stroke={color} strokeWidth={k ? 1 : 1.4} strokeDasharray={k ? '2 1.5' : undefined} vectorEffect="non-scaling-stroke" points={pts(vs)} />)
        .reverse()}
    </svg>
  );
}

/** The selected line's real current, bold, with the other lines of its source faint behind (L1 of each). */
function SeedChart({ self, others, trend, seconds }: { self: Instance; others: Instance[]; trend: Map<string, { rms: number[][] }>; seconds: number }) {
  const take = Math.round((seconds * 1000) / TREND_STEP_MS) + 1;
  const series = [...others, self].map((o) => ({ o, vs: (trend.get(o.id)?.rms[0] ?? []).slice(-take) })).filter((x) => x.vs.length > 1);
  const hi = Math.max(0.001, ...series.flatMap((x) => x.vs)) * 1.1;
  const W = 250;
  const H = 70;
  const pts = (vs: number[]) => vs.map((v, k) => `${((k / (vs.length - 1)) * W).toFixed(1)},${(H - 2 - (v / hi) * (H - 6)).toFixed(1)}`).join(' ');
  return (
    <div className="mt-1 rounded border border-gray-200 dark:border-gray-800">
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="block h-[70px] w-full">
        {series.map(({ o, vs }) => (
          <polyline key={o.id} fill="none" stroke={o.color} strokeWidth={o.id === self.id ? 2.4 : 1.2} vectorEffect="non-scaling-stroke" points={pts(vs)} />
        ))}
      </svg>
      <div className="flex justify-between px-1.5 pb-0.5 text-[10px] text-gray-500 dark:text-gray-400">
        <span>{seconds} s ago</span>
        <span>{hi > 0.002 ? `top ${(hi / 1.1).toFixed(hi / 1.1 >= 10 ? 0 : 1)} A` : ''}</span>
        <span>now</span>
      </div>
    </div>
  );
}

/**
 * Under the seed chart: who each curve is (a steps load's shift by its name), then whether a run
 * can tell this line from the others of its source (the same rule as the answer key).
 */
/** How many of the other lines of a source the seed chart draws. */
const SHOWN_LINES = 5;
/** A list of names, the first few and how many more. */
const someOf = (list: Instance[], n = 4) => (list.length <= n + 1 ? list.map(label).join(', ') : `${list.slice(0, n).map(label).join(', ')} and ${list.length - n} more`);

function SeedLegend({
  self,
  others,
  drawn,
  source,
  trend,
}: {
  self: Instance;
  others: Instance[];
  /** The ones drawn on the chart. */
  drawn: Instance[];
  source: ListedSource | undefined;
  trend: Map<string, { step_shift?: number; twins: string[] }>;
}) {
  const steps = source?.load.kind === 'steps' && !(source.phases === 3 && source.phase_loads?.length === 3);
  const shift = (o: Instance) => (steps ? ` · shift ${trend.get(o.id)?.step_shift ?? 0}/20` : '');
  const twins = new Set(trend.get(self.id)?.twins ?? []);
  const same = others.filter((o) => twins.has(o.id));
  const apart = others.filter((o) => !twins.has(o.id));
  const why = source?.load.kind === 'constant' ? 'a steady load' : steps ? 'their steps lie within the server’s 3.75 s slide' : 'their current is the same';
  return (
    <div className="mt-1.5 space-y-1 text-xs">
      <div className="flex flex-wrap gap-x-3 gap-y-0.5">
        <span className="flex items-center gap-1.5 font-medium">
          <span className="inline-block h-[3px] w-4 rounded" style={{ background: self.color }} />
          {label(self)} (this line){shift(self)}
        </span>
        {drawn.map((o) => (
          <span key={o.id} className="flex items-center gap-1.5 text-gray-600 dark:text-gray-300">
            <span className="inline-block h-[2px] w-4" style={{ background: o.color }} />
            {label(o)}
            {shift(o)}
          </span>
        ))}
        {others.length > drawn.length && (
          <span className="text-gray-500 dark:text-gray-400">
            and {others.length - drawn.length} more line{others.length - drawn.length === 1 ? '' : 's'} of {self.source}, not drawn
          </span>
        )}
      </div>
      {others.length === 0 ? (
        <p className="text-gray-500 dark:text-gray-400">No other lines of {self.source}.</p>
      ) : (
        <>
          {same.length > 0 && (
            <p className="text-warning-600 dark:text-warning-400">
              Cannot be told from {same.length > 5 ? `${same.length} lines: ` : ''}
              {someOf(same)}: {why}.
            </p>
          )}
          {apart.length > 0 && (
            <p className="text-success-600 dark:text-success-400">
              Can be told from {same.length > 0 && apart.length > 5 ? `the other ${apart.length}` : someOf(apart)}.
            </p>
          )}
        </>
      )}
    </div>
  );
}

/**
 * Find a terminal or a line by name: the matches listed as you type; picking one scrolls to it and
 * selects it (its cables light up).
 */
function FindBox({ ws, onPick }: { ws: WS; onPick: (kind: 'terminal' | 'instance', id: string) => void }) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(0);
  const needle = q.trim().toLowerCase();
  const hits = needle
    ? [
        ...ws.terminals
          .filter((t) => t.id.toLowerCase().includes(needle) || t.name.toLowerCase().includes(needle))
          .map((t) => ({ kind: 'terminal' as const, id: t.id, text: t.name === t.id ? t.id : `${t.id} · ${t.name}`, note: `${t.side} · ${termNote(t)}` })),
        ...ws.instances.filter((i) => label(i).toLowerCase().includes(needle)).map((i) => ({ kind: 'instance' as const, id: i.id, text: label(i), note: 'line', color: i.color })),
      ]
        // Exact names first, then shorter ones (CB-3 before CB-30).
        .sort((a, b) => Number(b.text.toLowerCase() === needle) - Number(a.text.toLowerCase() === needle) || a.text.length - b.text.length || a.text.localeCompare(b.text))
        .slice(0, 10)
    : [];
  const pick = (h: (typeof hits)[number]) => {
    onPick(h.kind, h.id);
    // The box then says what was found.
    setQ(h.kind === 'terminal' ? h.id : h.text);
    setOpen(false);
  };
  return (
    <div className="relative">
      {q && (
        <button
          type="button"
          title="Clear"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            setQ('');
            setOpen(false);
          }}
          className="absolute top-1/2 right-2 z-10 flex h-5 w-5 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full text-xs text-gray-500 hover:bg-gray-200 hover:text-gray-800 dark:text-gray-400 dark:hover:bg-gray-700 dark:hover:text-white"
        >
          ✕
        </button>
      )}
      <input
        className={`${inputClass} w-56 py-1 pr-8 text-sm`}
        placeholder="Find a cable end or a line"
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
          setAt(0);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => window.setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') setAt((a) => Math.min(hits.length - 1, a + 1));
          else if (e.key === 'ArrowUp') setAt((a) => Math.max(0, a - 1));
          else if (e.key === 'Enter' && hits[at]) pick(hits[at]);
          else if (e.key === 'Escape') {
            // First Esc closes the list, the next clears the box.
            if (open) setOpen(false);
            else setQ('');
          }
        }}
      />
      {open && needle && (
        <div className="absolute top-full left-0 z-40 mt-1 w-72 overflow-hidden rounded-lg border border-gray-300 bg-white shadow-lg dark:border-gray-700 dark:bg-gray-900">
          {hits.length === 0 && <p className="px-3 py-2 text-xs text-gray-500 dark:text-gray-400">Nothing called that.</p>}
          {hits.map((h, k) => (
            <button
              key={h.kind + h.id}
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pick(h)}
              onMouseEnter={() => setAt(k)}
              className={['flex w-full cursor-pointer items-center gap-2 px-3 py-1.5 text-left text-sm', k === at ? 'bg-brand-50 dark:bg-brand-500/15' : ''].join(' ')}
            >
              {'color' in h ? <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: h.color }} /> : h.note.startsWith('head') ? <HeadIcon /> : <TailIcon />}
              <span className="min-w-0 flex-1 truncate">{h.text}</span>
              <span className="shrink-0 text-xs text-gray-500 dark:text-gray-400">{h.note}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** The Add cables dialog: which source, how many, the terminals' names, and whether with tails. */
function AddCables({
  sources,
  taken,
  onCancel,
  onAdd,
}: {
  sources: ListedSource[];
  taken: string[];
  onCancel: () => void;
  onAdd: (source: string, count: number, headPrefix: string, tailPrefix: string, tails: boolean) => void;
}) {
  const [source, setSource] = useState(sources[0]?.name ?? '');
  const [count, setCount] = useState('10');
  const [hp, setHp] = useState('CB-');
  const [tp, setTp] = useState('DB-');
  const [tails, setTails] = useState(true);
  const n = Math.trunc(Number(count));
  const ok = source !== '' && Number.isFinite(n) && n >= 1 && n <= 100 && hp.trim() !== '' && (!tails || tp.trim() !== '');
  const src = sources.find((x) => x.name === source);
  // The first names they would get, as the canvas numbers them.
  const first = (prefix: string) => {
    let k = 1;
    while (taken.includes(`${prefix}${k}`)) k++;
    return `${prefix}${k}`;
  };
  return (
    <Modal open title="Add cables" onClose={onCancel}>
      <div className="space-y-3 text-sm">
        <p className="text-xs text-gray-500 dark:text-gray-400">
          Each cable: a new line of the source, a head with a slot per phase on it{tails ? ', and a tail the same' : ''}, wired and lined up below the
          rest. Undo takes them all away again.
        </p>
        <div className="flex flex-wrap gap-3">
          <label className="flex flex-col gap-1 text-xs text-gray-600 dark:text-gray-300">
            Signal source
            <select className={inputClass} value={source} onChange={(e) => setSource(e.target.value)}>
              {sources.map((x) => (
                <option key={x.name} value={x.name}>
                  {x.name} · {x.phases === 3 ? '3φ · ' : ''}
                  {loadWord(x)}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs text-gray-600 dark:text-gray-300">
            How many (1–100)
            <input type="number" min={1} max={100} className={`${inputClass} w-24`} value={count} onChange={(e) => setCount(e.target.value)} />
          </label>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1 text-xs text-gray-600 dark:text-gray-300">
            Heads named
            <input className={`${inputClass} w-24`} value={hp} onChange={(e) => setHp(e.target.value)} />
          </label>
          <label className="flex items-center gap-2 pb-2 text-xs text-gray-600 dark:text-gray-300">
            <input type="checkbox" checked={tails} onChange={(e) => setTails(e.target.checked)} />
            with tails, named
          </label>
          <label className="flex flex-col gap-1 text-xs text-gray-600 dark:text-gray-300">
            &nbsp;
            <input className={`${inputClass} w-24`} value={tp} disabled={!tails} onChange={(e) => setTp(e.target.value)} />
          </label>
        </div>
        {ok && (
          <p className="text-xs text-gray-600 dark:text-gray-300">
            {n} cable{n === 1 ? '' : 's'} of {source}
            {src?.phases === 3 ? ' (three-phase: 3 slots each)' : ''}: heads from {first(hp.trim())}
            {tails ? `, tails from ${first(tp.trim())}` : ''}, lines {source} #… numbered on.
          </p>
        )}
        <div className="flex justify-end gap-2 pt-1">
          <Button variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
          <Button disabled={!ok} onClick={() => onAdd(source, n, hp.trim(), tp.trim(), tails)}>
            Add {ok ? n : ''} cable{n === 1 ? '' : 's'}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

/** The three lanes behind the blocks; while something is dragged in, the lane it may go in is lit. */
function Lanes({ width, dragging }: { width: number; dragging: Lane | null }) {
  const lanes: { lane: Lane; title: string; note: string; x: number; w: number }[] = [
    { lane: 'head', title: 'Heads', note: 'where a cable starts', x: 0, w: LANE_W },
    { lane: 'source', title: 'Lines', note: 'the current on a cable', x: LANE_W, w: Math.max(0, width - 2 * LANE_W) },
    { lane: 'tail', title: 'Tails', note: 'where it ends', x: width - LANE_W, w: LANE_W },
  ];
  return (
    <>
      {lanes.map((l) => (
        <div
          key={l.lane}
          className={[
            'pointer-events-none absolute inset-y-0 border-gray-300 dark:border-gray-700',
            l.lane === 'source' ? 'border-x border-dashed' : '',
            dragging === l.lane
              ? 'bg-brand-500/15 ring-2 ring-brand-500 ring-inset'
              : dragging
                ? 'bg-gray-100 dark:bg-gray-800/60'
                : // Tinted as their terminals: heads blue, tails amber; the lines lane plain.
                  l.lane === 'head'
                  ? 'bg-brand-500/[0.06]'
                  : l.lane === 'tail'
                    ? 'bg-warning-500/[0.06]'
                    : '',
          ].join(' ')}
          style={{ left: l.x, width: l.w }}
        >
          {/* Rule 9: the subject in bold capitals, what it says after it in plain words ("HEADS · where a cable starts"). */}
          <div className="border-b border-gray-200 bg-white/80 px-3 py-1.5 text-[10.5px] font-semibold text-gray-500 dark:border-gray-800 dark:bg-gray-900/80 dark:text-gray-400">
            <b className="font-bold tracking-wider text-gray-600 uppercase dark:text-gray-300">{l.title}</b> · {l.note}
          </div>
        </div>
      ))}
    </>
  );
}

function Palette({ sources, onStart }: { sources: ListedSource[]; onStart: (d: Drag) => void }) {
  // The sources' moving curves, as on the Signal sources page.
  const trend = useTrend();
  const start = (e: React.PointerEvent, what: 'head' | 'tail' | 'source', source?: string) => {
    e.preventDefault();
    onStart({ mode: 'new', what, source, x: e.clientX, y: e.clientY });
  };
  const end = 'flex cursor-grab touch-none select-none items-center gap-2 px-2.5 py-2 text-sm';
  const box = 'rounded-xl border border-gray-300 bg-white dark:border-gray-700 dark:bg-gray-900';
  const title = 'text-xs font-medium uppercase tracking-wide text-gray-500 dark:text-gray-400';
  return (
    <div className="flex max-h-[max(480px,calc(100vh-250px))] flex-col gap-3 self-start">
      <div className={`${box} space-y-2 p-3`}>
        <div className={title}>Cable ends</div>
        {/* Shaped as the cable ends on the canvas: a bar on the side of its card and its colour's fill. */}
        <div className={`${end} ${endBox('head')}`} onPointerDown={(e) => start(e, 'head')}>
          <HeadIcon />
          <b>Head cable end</b>
        </div>
        <div className={`${end} ${endBox('tail')}`} onPointerDown={(e) => start(e, 'tail')}>
          <TailIcon />
          <b>Tail cable end</b>
        </div>
      </div>
      <div className={`${box} flex min-h-0 flex-1 flex-col`}>
        <div className="border-b border-gray-200 p-3 pb-2 dark:border-gray-800">
          <div className={`${title} flex`}>
            Signal sources<span className="ml-auto font-normal normal-case">{sources.length}</span>
          </div>
        </div>
        <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3 pt-2">
          {sources.map((s) => (
            <div
              key={s.name}
              className="cursor-grab touch-none rounded-lg border border-gray-300 bg-white px-2 py-1.5 select-none hover:border-brand-500 dark:border-gray-700 dark:bg-gray-900"
              onPointerDown={(e) => start(e, 'source', s.name)}
              title={`${s.name}: ${s.phases === 3 ? 'three-phase, ' : ''}${loadWords(s)} load, ${s.rms_a} A at 100%`}
            >
              {/* The name first: the load words give way when there is no room. */}
              <div className="flex items-baseline gap-1.5 text-xs">
                <b className="max-w-[75%] shrink-0 truncate text-sm">{s.name}</b>
                <span className="ml-auto min-w-0 truncate text-[11px] text-gray-500 dark:text-gray-400">
                  {s.phases === 3 ? '3φ · ' : ''}
                  {loadWord(s)}
                </span>
              </div>
              <TrendSpark values={trend?.sources.find((t) => t.name === s.name)?.rms} />
            </div>
          ))}
          {sources.length === 0 && <p className="text-xs text-gray-500 dark:text-gray-400">No signal sources yet: make some under Signal sources.</p>}
        </div>
      </div>
    </div>
  );
}

/** A source's last 10 s of current, one curve per phase, scaled to its own highest. */
function TrendSpark({ values }: { values?: number[][] }) {
  if (!values) return <div className="h-[18px]" />;
  const hi = Math.max(0.001, ...values.flat()) * 1.1;
  return (
    <div className="mt-0.5">
      <SourceSpark values={values} hi={hi} height={18} />
    </div>
  );
}

function TerminalNode({
  t,
  sel,
  inst,
  phases,
  hot,
  expected,
  on,
  amps,
  mark,
  dim,
  onExpected,
  onPointerDown,
  onClear,
}: {
  t: Terminal;
  /** The devices installed on it (by the app), with their channels there and whether online. */
  on: { name: string; online: boolean; chs: number[] }[];
  /** Slot k's current now (its line's, scaled), or null when there is none. */
  amps: (k: number) => number | null;
  sel: Sel;
  inst: (id: string) => Instance | undefined;
  phases: (i: Instance) => number;
  hot: boolean;
  /** A tail's answer key: a tag in its title bar; clicking it lights up why. */
  expected?: Expected;
  mark?: Mark;
  dim: boolean;
  onExpected: () => void;
  onPointerDown: (e: React.PointerEvent, slot?: number) => void;
  onClear: (k: number) => void;
}) {
  const head = t.side === 'head';
  return (
    <div
      data-term={t.id}
      className={[
        'absolute cursor-move touch-none select-none text-xs',
        endBox(t.side),
        sel ? 'ring-2 ring-brand-500' : markClass(mark, dim),
      ].join(' ')}
      style={{ left: t.x, top: t.y, width: TW, height: termH(t) }}
      onPointerDown={(e) => onPointerDown(e)}
    >
      <div className="flex items-center gap-1 px-2" style={{ height: TH }}>
        {head ? <HeadIcon /> : <TailIcon />}
        <b className="max-w-[65%] shrink-0 truncate text-[13px]" title={t.name !== t.id ? t.name : undefined}>
          {t.id}
        </b>
        {expected ? (
          <button
            type="button"
            className={['ml-auto cursor-pointer', expectedKey(expected) === 'found' ? 'min-w-0' : 'shrink-0'].join(' ')}
            title={`${expectedText(expected)}: ${expected.why} (click: show it)`}
            onPointerDown={(e) => {
              e.stopPropagation();
              onExpected();
            }}
          >
            {/* The head it should find ("→ CB-1"), or the word, in the kind's chip colours; tight, so a
                status word fits whole beside the id (neither is cut; a found head's name may be). */}
            <span
              className={['flex min-w-0 items-center gap-0.5 rounded-full px-1 text-[10px] leading-[18px] font-semibold', STATUS[EXPECTED[expectedKey(expected)].look].chip].join(' ')}
            >
              <StatusIcon status={EXPECTED[expectedKey(expected)].icon} className="size-2.5" />
              {expectedKey(expected) === 'found' ? (
                // The head it should find; its channel pairs (cut on a narrow block) in the title.
                <span className="truncate">→ {expected.head?.name ?? expectedDetail(expected, { byWire: true })}</span>
              ) : (
                <span className="whitespace-nowrap">{EXPECTED[expectedKey(expected)].label}</span>
              )}
            </span>
          </button>
        ) : (
          <span className="ml-auto shrink-0 text-[11px] text-gray-500">
            {termNote(t)}
          </span>
        )}
      </div>
      {/* The device on it, as the app and the portal show it: online dot, name, its channels. */}
      <div className="flex items-center gap-1 truncate px-2 text-[11px] text-gray-600 dark:text-gray-300" style={{ height: DV }}>
        {on.length ? (
          on.map((d) => (
            <span key={d.name} className="flex min-w-0 items-center gap-1 truncate">
              <span className={['size-1.5 shrink-0 rounded-full', d.online ? 'bg-success-500' : 'bg-gray-400'].join(' ')} />
              <span className="truncate">
                {d.name} · ch{d.chs.join(',')}
              </span>
            </span>
          ))
        ) : (
          <span className="text-gray-500 dark:text-gray-400">no device installed</span>
        )}
      </div>
      <div className="flex flex-col px-1.5 pt-1.5" style={{ gap: SG }}>
        {t.slots.map((s, k) => {
          const i = s.instance ? inst(s.instance) : undefined;
          const adj = (s.scale && s.scale !== 1 ? ` ×${s.scale}` : '') + (s.invert ? ' ⇅' : '');
          // A multi-phase card: the line's name once, in a header over its slots; each slot its wire
          // and the line's phase only ("L1 ← A"), so no name is cut.
          const grouped = t.slots.length > 1;
          const hdr = grouped && i ? groupH(t, k) : 0;
          const full = i ? `${label(i)}${phases(i) > 1 ? ` ${sourcePhase(s.conductor)}` : ''}` : '';
          return (
            <Fragment key={k}>
            {hdr > 0 && i && (
              // Not a drop target (no data-slot): a line is dropped on a slot.
              <div
                className="flex items-start gap-1 overflow-hidden px-1 text-[11px] font-semibold break-words text-gray-800 dark:text-gray-100"
                style={{ height: hdr - SG, lineHeight: `${GL}px` }}
                title={label(i)}
              >
                <span className={`shrink-0 ${WIRE_CH_CLASS}`}>←</span>
                <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: i.color, marginTop: (GL - 8) / 2 }} />
                <span className="min-w-0">{label(i)}</span>
              </div>
            )}
            <div
              data-term={t.id}
              data-slot={k}
              className={[
                'flex items-center gap-1.5 border px-1.5',
                head ? 'rounded-md' : 'rounded-xl',
                i ? 'border-gray-300 dark:border-gray-600' : 'border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-900',
                hot ? 'hover:border-brand-500 hover:bg-brand-500/10' : '',
                sel?.slot === k ? 'ring-1 ring-brand-500' : '',
              ].join(' ')}
              style={{ height: SH }}
              onPointerDown={(e) => {
                e.stopPropagation();
                onPointerDown(e, k);
              }}
            >
              {/* The cable's own wire (L, or L1–L3) in its colour, as the maps: a slot is the cable's, not a device channel. */}
              <span className="w-6 shrink-0 font-mono text-[11px] font-bold" style={{ color: chColor(k + 1) }}>
                {wireName(k + 1, t.phases ?? t.slots.length)}
              </span>
              {i && (grouped || phases(i) > 1) && <span className={`-ml-1 shrink-0 text-[10px] ${WIRE_CH_CLASS}`}>←</span>}
              {i && grouped ? (
                <>
                  {/* The line is named in the header above: the slot says its phase (A–C), or nothing on a 1-phase line. */}
                  <span className="truncate font-semibold" title={full}>
                    {phases(i) > 1 ? sourcePhase(s.conductor) : ''}
                    {adj && <span className="font-normal text-gray-500">{adj}</span>}
                  </span>
                  {amps(k) !== null && <span className="ml-auto shrink-0 font-mono text-[11px] tabular-nums text-gray-700 dark:text-gray-200">{amps(k)!.toFixed(1)} A</span>}
                  <button
                    type="button"
                    className={[amps(k) !== null ? '' : 'ml-auto', 'px-0.5 text-gray-400 hover:text-error-500'].join(' ')}
                    title="Take the line off this slot"
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      onClear(k);
                    }}
                  >
                    ×
                  </button>
                </>
              ) : i ? (
                <>
                  <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: i.color }} />
                  {/* Three-phase: which instance and the source's phase first (#1 B), the source after (may be cut). */}
                  <span className="truncate" title={`${label(i)}${phases(i) > 1 ? ` ${sourcePhase(s.conductor)}` : ''}`}>
                    {phases(i) > 1 ? (
                      <>
                        <b>
                          #{i.n} {sourcePhase(s.conductor)}
                        </b>{' '}
                        {i.source}
                      </>
                    ) : (
                      label(i)
                    )}
                    {adj && <span className="text-gray-500">{adj}</span>}
                  </span>
                  {amps(k) !== null && <span className="ml-auto shrink-0 font-mono text-[11px] tabular-nums text-gray-700 dark:text-gray-200">{amps(k)!.toFixed(1)} A</span>}
                  <button
                    type="button"
                    className={[amps(k) !== null ? '' : 'ml-auto', 'px-0.5 text-gray-400 hover:text-error-500'].join(' ')}
                    title="Take the line off this slot"
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      onClear(k);
                    }}
                  >
                    ×
                  </button>
                </>
              ) : (
                <span className="text-gray-400">drop a line here</span>
              )}
            </div>
            </Fragment>
          );
        })}
      </div>
    </div>
  );
}

function InstanceNode({
  i,
  source,
  rms,
  warnings,
  selected,
  mark,
  dim,
  onPointerDown,
  onPlug,
}: {
  i: Instance;
  mark?: Mark;
  dim: boolean;
  source: ListedSource | undefined;
  /** Its real current, one list per conductor (the last 10 s are drawn). */
  rms?: number[][];
  /** What is likely not meant about its wiring: a ⚠ on it. */
  warnings: string[];
  selected: boolean;
  onPointerDown: (e: React.PointerEvent) => void;
  onPlug: (e: React.PointerEvent, conductor: number | null, left?: boolean) => void;
}) {
  const n = source?.phases ?? 1;
  return (
    <div
      className={[
        'absolute cursor-move touch-none select-none rounded-2xl border-2 bg-white text-xs dark:bg-gray-900',
        i.on ? '' : OFF,
        selected ? 'ring-2 ring-brand-500' : markClass(mark, dim),
      ].join(' ')}
      // Its own colour on the edge, unless it is greyed out by a lit answer.
      style={{ left: i.x, top: i.y, width: IW, height: instH(n), borderColor: !selected && isDim(mark, dim) ? undefined : i.color }}
      onPointerDown={onPointerDown}
    >
      {warnings.length > 0 && (
        <span
          className="absolute -top-2.5 left-3 flex h-5 w-5 items-center justify-center rounded-full bg-warning-500 text-[11px] font-bold text-white shadow"
          title={warnings.join('\n')}
        >
          !
        </span>
      )}
      <div className="flex items-center gap-1.5 pr-5 pl-4" style={{ height: IH - 4 }}>
        {source && <KindIcon source={source} />}
        <b className="truncate">{i.source}</b>
        <span className="shrink-0">#{i.n}</span>
        {!source && <Badge tone="error">no source</Badge>}
        {!i.on && <span className="shrink-0 rounded-full bg-gray-200 px-1.5 text-[10px] leading-4 font-semibold text-gray-700 dark:bg-gray-700 dark:text-gray-200">off</span>}
        {n === 1 && <span className="ml-auto h-4 w-12 shrink-0">{rms && <MiniCurve rms={rms.map((l) => l.slice(-MINI_POINTS))} color={i.color} />}</span>}
      </div>
      {/* A plug each side: left towards the heads, right towards the tails (either goes anywhere). */}
      {[true, false].map((left) => (
        <span
          key={String(left)}
          className="absolute flex h-5 w-5 cursor-crosshair items-center justify-center rounded-full text-sm text-white shadow"
          style={{ [left ? 'left' : 'right']: -10, top: IH / 2 - 12, background: i.color }}
          title={`Drag onto a ${left ? 'head' : 'tail'}${n > 1 ? ' cable end: L1–L3 at once' : ' slot'}`}
          onPointerDown={(e) => onPlug(e, null, left)}
        >
          ⊕
        </span>
      ))}
      {/* A three-phase one: a row per phase, as a terminal's slots, with a plug each side and its own curve. */}
      {n > 1 &&
        [1, 2, 3].map((c) => (
          <div key={c} className="relative mx-3 flex items-center gap-2 border-t border-gray-200 dark:border-gray-800" style={{ height: CH }}>
            <span className="w-5 font-mono text-[11px] text-gray-500 dark:text-gray-400">{sourcePhase(c)}</span>
            <span className="h-4 min-w-0 flex-1">{rms?.[c - 1] && <MiniCurve rms={[rms[c - 1].slice(-MINI_POINTS)]} color={i.color} wide />}</span>
            {[true, false].map((left) => (
              <span
                key={String(left)}
                className="absolute flex h-4 w-4 cursor-crosshair items-center justify-center rounded-full text-[11px] text-white shadow"
                style={{ [left ? 'left' : 'right']: -20, top: CH / 2 - 8, background: i.color }}
                title={`Drag onto a ${left ? 'head' : 'tail'} slot: phase L${c}`}
                onPointerDown={(e) => onPlug(e, c, left)}
              >
                ⊕
              </span>
            ))}
          </div>
        ))}
    </div>
  );
}

function TerminalEditor({
  t,
  slot,
  instances,
  phases,
  installed,
  taken,
  onChange,
  onRename,
  onSlot,
  onDelete,
}: {
  t: Terminal;
  slot?: number;
  instances: Instance[];
  phases: (i: Instance) => number;
  installed: string[];
  taken: string[];
  onChange: (p: Partial<Terminal>) => void;
  onRename: (id: string) => void;
  onSlot: (k: number, p: Partial<Slot>) => void;
  onDelete: () => void;
}) {
  const [id, setId] = useState(t.id);
  const [name, setName] = useState(t.name);
  const idTaken = id !== t.id && taken.includes(id);
  const options = instances.flatMap((i) =>
    phases(i) > 1 ? [1, 2, 3].map((c) => ({ value: `${i.id}|${c}`, label: `${label(i)} ${sourcePhase(c)}` })) : [{ value: `${i.id}|1`, label: label(i) }],
  );
  return (
    <div className="space-y-3 text-sm">
      <div className="flex items-center gap-2 font-medium">
        {t.side === 'head' ? <HeadIcon /> : <TailIcon />}
        {t.side === 'head' ? 'Head cable end' : 'Tail cable end'}
      </div>
      <label className="flex flex-col gap-1 text-xs">
        Id: the cable end external id the app is offered
        <input
          className={inputClass}
          value={id}
          onChange={(e) => setId(e.target.value)}
          onBlur={() => {
            const v = id.trim();
            if (v && v !== t.id && !taken.includes(v)) onRename(v);
            else setId(t.id);
          }}
        />
        {idTaken && <span className="text-error-600">{id} is taken on this site</span>}
        {installed.length > 0 && id !== t.id && <span className="text-warning-600">A device is installed on {t.id}: it will be on nothing until installed again.</span>}
      </label>
      <label className="flex flex-col gap-1 text-xs">
        Name (the app's cable end name)
        <input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} onBlur={() => name.trim() !== t.name && onChange({ name: name.trim() || t.id })} />
      </label>
      <div className="flex items-center gap-2 text-xs">
        Channels
        <span className="inline-flex overflow-hidden rounded-lg border border-gray-300 dark:border-gray-700">
          {([1, 2, 3] as const).map((n) => (
            <button
              key={n}
              type="button"
              className={['px-3 py-1', t.channels === n ? 'bg-brand-500 text-white' : 'hover:bg-gray-100 dark:hover:bg-gray-800'].join(' ')}
              onClick={() => onChange({ channels: n })}
            >
              {n}
            </button>
          ))}
        </span>
      </div>
      {/* Its phases: from the source its first slot is wired to (Auto), or set by hand (a single-phase
          tap off a 3-phase line = 1). The app installs by it; the server's own count may differ. */}
      <div className="flex items-center gap-2 text-xs">
        Phases
        <span className="inline-flex overflow-hidden rounded-lg border border-gray-300 dark:border-gray-700">
          {([undefined, 1, 2, 3] as const).map((n) => (
            <button
              key={n ?? 'auto'}
              type="button"
              className={['px-3 py-1', t.phases_override === n ? 'bg-brand-500 text-white' : 'hover:bg-gray-100 dark:hover:bg-gray-800'].join(' ')}
              onClick={() => onChange({ phases_override: n })}
            >
              {n ?? `Auto${!t.phases_override && t.phases ? ` (${t.phases})` : ''}`}
            </button>
          ))}
        </span>
      </div>
      <div className="space-y-2">
        {t.slots.map((s, k) => (
          <div key={k} className={['rounded-lg border border-gray-200 p-2 dark:border-gray-800', slot === k ? 'border-brand-500' : ''].join(' ')}>
            <div className="flex items-center gap-2">
              <span className="w-5 font-mono text-xs text-gray-500">{wireName(k + 1, t.phases ?? t.slots.length)}</span>
              <select
                className={`${inputClass} flex-1 py-1 text-xs`}
                value={s.instance ? `${s.instance}|${s.conductor ?? 1}` : ''}
                onChange={(e) => {
                  const [inst, c] = e.target.value.split('|');
                  onSlot(k, inst ? { instance: inst, conductor: Number(c) } : { instance: '', conductor: undefined });
                }}
              >
                <option value="">— nothing</option>
                {options.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </div>
            <details className="mt-1 text-xs" open={slot === k && Boolean(s.scale || s.invert || s.noise_a || s.delay_us)}>
              <summary className="cursor-pointer text-gray-500">adjustments at this end{s.scale || s.invert || s.noise_a || s.delay_us ? ' ●' : ''}</summary>
              <div className="mt-1 grid grid-cols-2 gap-1.5">
                <Num label="Scale" value={s.scale ?? 1} step={0.05} onChange={(v) => onSlot(k, { scale: v === 1 ? undefined : v })} />
                <label className="flex items-center gap-1.5">
                  <input type="checkbox" checked={Boolean(s.invert)} onChange={(e) => onSlot(k, { invert: e.target.checked || undefined })} /> Reversed
                </label>
                <Num label="Noise A" value={s.noise_a ?? 0} step={0.1} onChange={(v) => onSlot(k, { noise_a: v || undefined })} />
                <Num label="Delay µs" value={s.delay_us ?? 0} step={10} onChange={(v) => onSlot(k, { delay_us: v || undefined })} />
              </div>
            </details>
          </div>
        ))}
      </div>
      <p className="text-xs text-gray-500">Installed now: {installed.length ? installed.join('; ') : 'nothing'}</p>
      <Button size="xs" variant="destructive" onClick={onDelete}>
        Delete cable end
      </Button>
    </div>
  );
}

function Num({ label: l, value, step, onChange }: { label: string; value: number; step: number; onChange: (v: number) => void }) {
  const [v, setV] = useState(String(value));
  useEffect(() => setV(String(value)), [value]);
  return (
    <label className="flex flex-col gap-0.5">
      {l}
      <input
        className={`${inputClass} py-0.5 text-xs`}
        type="number"
        step={step}
        value={v}
        onChange={(e) => setV(e.target.value)}
        onBlur={() => {
          const n = Number(v);
          if (Number.isFinite(n) && n !== value) onChange(n);
          else setV(String(value));
        }}
      />
    </label>
  );
}

function InstanceEditor({
  i,
  source,
  all,
  terminals,
  trend,
  warnings,
  connection,
  onDisconnect,
  onChange,
  onDelete,
}: {
  i: Instance;
  source: ListedSource | undefined;
  all: Instance[];
  terminals: Terminal[];
  trend: Map<string, { on: boolean; rms: number[][]; step_shift?: number; twins: string[] }>;
  warnings: string[];
  /** The connection clicked on the canvas, if one was. */
  connection?: { t: string; k: number };
  onDisconnect: () => void;
  onChange: (p: Partial<Instance>) => void;
  onDelete: () => void;
}) {
  const sib = all.filter((o) => o.source === i.source);
  const used = terminals.flatMap((t) => t.slots.flatMap((s, k) => (s.instance === i.id ? [`${t.id} L${k + 1} (${t.side}${source?.phases === 3 ? `, phase L${s.conductor ?? 1}` : ''})`] : [])));
  const [seed, setSeed] = useState(String(i.seed));
  useEffect(() => setSeed(String(i.seed)), [i.seed]);
  const perPhase = source?.phases === 3 && source.phase_loads?.length === 3;
  const kinds = perPhase ? source!.phase_loads!.map((l) => l.kind) : source ? [source.load.kind] : [];
  const seeded = kinds.some((k) => k === 'random' || k === 'steps');
  // A seed takes at once: Enter, the arrows, or the dice.
  const take = (v: string) => {
    setSeed(v);
    const n = Math.trunc(Number(v));
    if (v.trim() !== '' && Number.isFinite(n) && n >= 1 && n !== i.seed) onChange({ seed: n });
  };
  const shift = trend.get(i.id)?.step_shift ?? 0;
  // A varying load changes too often to tell lines apart over 30 s: one capture's 5 s instead.
  // A varying load: one capture's 5 s. Steps: a whole period, so every line switches in it, and a
  // capture's 5 s more (10–30 s: the 30 s the page reads).
  const periods = (perPhase ? source!.phase_loads! : source ? [source.load] : []).filter((l) => l.kind === 'steps').map((l) => l.period_s ?? 10);
  const period = periods.length ? Math.max(...periods) : 0;
  const chartS = kinds.every((k) => k === 'random') ? 5 : period ? Math.max(10, Math.min(30, Math.round(period + 5))) : 30;
  // Many lines of one source cannot all be drawn: the ones a run cannot tell it from first, then a few others.
  const twinSet = new Set(trend.get(i.id)?.twins ?? []);
  const others = sib.filter((o) => o.id !== i.id);
  const drawn = [...others.filter((o) => twinSet.has(o.id)), ...others.filter((o) => !twinSet.has(o.id))].slice(0, SHOWN_LINES);
  const what = !source
    ? ''
    : perPhase
      ? 'picks each phase’s own levels or step times'
      : source.load.kind === 'random'
        ? 'picks its levels: another seed, another line'
        : source.load.kind === 'steps'
          ? `shifts its steps: now by ${shift}/20 of the ${source.load.period_s ?? 10} s period`
          : 'does nothing: a steady load is the same on every line';
  return (
    <div className="space-y-3 text-sm">
      {connection && (
        <div className="mr-6 flex items-center gap-2 rounded-lg border border-brand-500/40 bg-brand-500/10 px-2.5 py-1.5 text-xs">
          <span className="min-w-0 flex-1">
            <span className="text-gray-500 dark:text-gray-400">Connection</span>{' '}
            <b>
              {connection.t} {wireName(connection.k + 1, terminals.find((x) => x.id === connection.t)?.phases ?? terminals.find((x) => x.id === connection.t)?.slots.length)}
            </b>{' '}
            ↔ <b>{label(i)}</b>
          </span>
          <Button size="xs" variant="secondary" onClick={onDisconnect} title="Take away this connection only (Delete)">
            Disconnect
          </Button>
        </div>
      )}
      <div className="flex items-center gap-2 font-medium">
        <span className="h-3 w-3 rounded-full" style={{ background: i.color }} />
        {label(i)}
      </div>
      <div className="text-xs text-gray-500">
        Instance of <b>{i.source}</b>
        {source ? ` · ${source.phases === 3 ? 'three-phase · ' : ''}${source.load.kind} load · ${source.rms_a} A` : ' · the source is gone'}
      </div>
      <div className="flex items-center gap-2 text-xs">
        <Toggle on={i.on} label={i.on ? 'Switch the line off' : 'Switch the line on'} onChange={(on) => onChange({ on })} />
        {i.on ? 'on' : 'off: this line’s breaker tripped (both ends read nothing)'}
      </div>
      <div className="flex flex-col gap-1 text-xs">
        <span>
          Seed <span className="text-gray-500 dark:text-gray-400">· {what}</span>
        </span>
        <span className="flex gap-1.5">
          <input
            type="number"
            min={1}
            step={1}
            className={`${inputClass} min-w-0 flex-1`}
            value={seed}
            disabled={!seeded}
            onChange={(e) => take(e.target.value)}
            onBlur={() => setSeed(String(i.seed))}
          />
          <Button variant="secondary" size="sm" disabled={!seeded} title="Another seed, at random" onClick={() => take(String(1 + Math.floor(Math.random() * 999_983)))}>
            🎲
          </Button>
        </span>
      </div>
      <div>
        <div className="text-xs text-gray-500 dark:text-gray-400">
          Its current, {chartS === 5 ? 'last 5 s (one capture: what the server compares)' : `last ${chartS} s`}
          {period > 25 ? ` (part of its ${period} s period)` : ''}
          {source?.phases === 3 ? ' (L1)' : ''}, against the other lines of {i.source}
        </div>
        <SeedChart self={i} others={drawn} trend={trend} seconds={chartS} />
        <SeedLegend self={i} others={others} drawn={drawn} source={source} trend={trend} />
      </div>
      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        Colour
        {COLORS.map((c) => (
          <button key={c} type="button" className={['h-4 w-4 rounded-full', c === i.color ? 'ring-2 ring-offset-1 ring-gray-500' : ''].join(' ')} style={{ background: c }} onClick={() => onChange({ color: c })} title={c} />
        ))}
      </div>
      <p className="text-xs">
        <b>On:</b> {used.length ? used.join(', ') : <span className="text-gray-500">nothing yet: drag ⊕ onto a slot</span>}
      </p>
      {warnings.map((w) => (
        <p key={w} className="rounded-lg bg-warning-50 px-2.5 py-1.5 text-xs text-warning-700 dark:bg-warning-500/10 dark:text-warning-400">
          {w}
        </p>
      ))}
      <Button size="xs" variant="destructive" onClick={onDelete}>
        Delete instance
      </Button>
    </div>
  );
}

/** What a run should find for each tail of the site (shown on its Summary). */
/** The answer key in one line (Summary): counts per kind; each opens the Workspace with those tails lit up. */
/**
 * What is likely not meant about how an instance is wired: no head, two heads, two tails (per
 * phase on a three-phase one, "L2: …").
 */
function lineWarnings(ws: WS, i: Instance, n: number): string[] {
  const out: string[] = [];
  for (let c = 1; c <= n; c++) {
    const on = (side: string) =>
      ws.terminals.filter((t) => t.side === side).flatMap((t) => t.slots.flatMap((s) => (s.instance === i.id && (s.conductor ?? 1) === c ? [t.id] : [])));
    const h = on('head');
    const tl = on('tail');
    const pre = n > 1 ? `${sourcePhase(c)}: ` : '';
    if (h.length === 0 && tl.length > 0) out.push(`${pre}no head: its tails should find no match`);
    if (new Set(h).size > 1) out.push(`${pre}on two heads (${[...new Set(h)].join(', ')}): its tails cannot be told`);
    if (h.length > 0 && new Set(tl).size > 1) out.push(`${pre}on two tails (${[...new Set(tl)].join(', ')}): run them together and neither can be told`);
  }
  return out;
}
