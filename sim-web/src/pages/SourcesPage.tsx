import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { errorText, sim } from '../api/client';
import type { Harmonic, ListedSource, SignalSource, SourceLoad } from '../api/types';
import { Badge, Button, Card, ErrorBanner, inputClass, ScrollList, Spinner } from '../components/ui';
import { useSources } from '../context/useSources';
import { Clock, useFeeds, type Fetch } from './sources/live';
import { CaptureView } from './sources/CaptureView';
import { useTrend } from './sources/trend';
import { Section } from '../components/ui/Section';
import { COMPONENT_COLORS, RmsScope, SERIES_COLORS, Spark, WaveScope, type Series } from './sources/Scopes';
import { useConfirm } from '../components/ui/Confirm';
import { sourcePhase } from '../app/explain';

/**
 * Signal sources: templates of a line's current. The chosen one's parameters beside a live scope
 * that follows the edits before they are saved. New sources start from an example.
 */

type Draft = Pick<SignalSource, 'name' | 'phases' | 'imbalance_pct' | 'freq_hz' | 'rms_a' | 'phase_deg' | 'harmonics' | 'phase_harmonics' | 'load' | 'phase_loads' | 'leg_loads'>;

/** Phase k's harmonics (0–2): its own on a source shaped per phase, else the shared ones. */
const harmonicsOf = (d: Pick<Draft, 'phases' | 'harmonics' | 'phase_harmonics'>, k: number): Harmonic[] =>
  d.phases > 1 && d.phase_harmonics?.length === d.phases ? d.phase_harmonics[k] : d.harmonics;

/** A two-wire source's own load on each wire (A, B), added to the shared one; null: none. */
const legLoadsOf = (d: Partial<Pick<Draft, 'phases' | 'leg_loads'>>): SourceLoad[] | null => (d.phases === 2 && d.leg_loads?.length === 2 ? d.leg_loads : null);

/**
 * Each phase's load: its own on a source loaded per phase, else the shared one once; on two wires
 * the shared one, then each wire's own.
 */
const loadsOf = (d: Pick<Draft, 'phases' | 'load' | 'phase_loads'> & Partial<Pick<Draft, 'leg_loads'>>): SourceLoad[] =>
  d.phases === 3 && d.phase_loads?.length === 3 ? d.phase_loads : [d.load, ...(legLoadsOf(d) ?? [])];
const loadOf = (d: Pick<Draft, 'phases' | 'load' | 'phase_loads'>, k: number): SourceLoad => {
  const l = loadsOf(d);
  return l[k] ?? l[0];
};

const draftOf = (s: SignalSource): Draft => ({
  name: s.name,
  phases: s.phases,
  freq_hz: s.freq_hz,
  rms_a: s.rms_a,
  phase_deg: s.phase_deg,
  imbalance_pct: s.imbalance_pct ?? 0,
  phase_harmonics: s.phase_harmonics ?? null,
  harmonics: s.harmonics,
  load: s.load,
  phase_loads: s.phase_loads ?? null,
  leg_loads: s.leg_loads ?? null,
});
const payload = ({ name: _n, ...rest }: Draft): Partial<SignalSource> => rest;

/** A load as the server stores it (sources.Load defaults + omitempty), in its key order. */
const canonLoad = (l: SourceLoad) => {
  const kind = l.kind || 'random';
  let { slot_ms, min_pct, max_pct, period_s, steps } = l;
  if (kind === 'random') {
    slot_ms ||= 200;
    if (!min_pct && !max_pct) [min_pct, max_pct] = [30, 170];
  }
  if (kind === 'steps') {
    period_s ||= 10;
    if (!steps?.length) steps = [{ at_s: 0, pct: 100 }, { at_s: period_s / 2, pct: 20 }];
  }
  return {
    kind,
    pct: kind === 'constant' && l.pct !== 100 ? l.pct || undefined : undefined,
    slot_ms: slot_ms || undefined,
    min_pct: min_pct || undefined,
    max_pct: max_pct || undefined,
    seed: l.seed || undefined,
    period_s: period_s || undefined,
    steps: steps?.length ? steps.map((x) => ({ at_s: x.at_s, pct: x.pct })) : undefined,
  };
};
const canonHarm = (h: Harmonic[]) => h.map((x) => ({ order: x.order, pct: x.pct, phase_deg: x.phase_deg }));
/** A draft as it would come back after Save: "not saved" compares these, never raw key order. */
const canon = (d: Draft) =>
  JSON.stringify({
    phases: d.phases || 1,
    freq_hz: d.freq_hz,
    rms_a: d.rms_a,
    phase_deg: d.phase_deg,
    imbalance_pct: d.imbalance_pct || 0,
    phase_harmonics: d.phase_harmonics?.length ? d.phase_harmonics.map(canonHarm) : null,
    harmonics: canonHarm(d.harmonics ?? []),
    load: canonLoad(d.load),
    phase_loads: d.phase_loads?.length ? d.phase_loads.map(canonLoad) : null,
    leg_loads: d.leg_loads?.length ? d.leg_loads.map(canonLoad) : null,
  });

/**
 * Typical harmonic sets. Phase decides which way a harmonic bends the peak: on the 3rd, 7th, 11th…
 * 180° adds to it (pointed) and 0° takes from it (flat); on the 5th, 9th, 13th… the other way round.
 */
// A single-phase rectifier with a capacitor (LED drivers, computers): a narrow pulse at each peak.
const LED_H: Harmonic[] = [
  { order: 3, pct: 70, phase_deg: 180 },
  { order: 5, pct: 40, phase_deg: 0 },
  { order: 7, pct: 20, phase_deg: 180 },
];
// A six-pulse rectifier (variable-speed drives): a block, flat on top, stepped at the sides.
const VFD_H: Harmonic[] = [
  { order: 5, pct: 20, phase_deg: 180 },
  { order: 7, pct: 14, phase_deg: 180 },
  { order: 11, pct: 9, phase_deg: 0 },
  { order: 13, pct: 7, phase_deg: 0 },
];

const EXAMPLES: { key: string; label: string; name: string; why: string; src: Omit<Draft, 'name'> }[] = [
  {
    key: 'feeder',
    label: 'General feeder',
    name: 'Feeder',
    why: 'The load rises and falls at random: instances of it can be told apart. The usual choice.',
    src: { phases: 1, freq_hz: 60, rms_a: 25, phase_deg: 0, harmonics: [], load: { kind: 'random', slot_ms: 200, min_pct: 30, max_pct: 170 } },
  },
  {
    key: 'lights',
    label: 'Lighting',
    name: 'Lights',
    why: 'A steady load: every instance has the same current, so they cannot be told apart. For testing "cannot tell".',
    src: { phases: 1, freq_hz: 60, rms_a: 10, phase_deg: 0, harmonics: [], load: { kind: 'constant' } },
  },
  {
    key: 'motor',
    label: 'Motor start/stop',
    name: 'Motor',
    why: 'On for 4 s, nearly off for 6 s, again and again: big, regular swings.',
    src: { phases: 1, freq_hz: 60, rms_a: 15, phase_deg: 0, harmonics: [], load: { kind: 'steps', period_s: 10, steps: [{ at_s: 0, pct: 100 }, { at_s: 4, pct: 5 }] } },
  },
  {
    key: 'vfd',
    label: 'Variable-speed drive',
    name: 'VFD',
    why: 'Three-phase, as a six-pulse rectifier draws (5th, 7th, 11th, 13th harmonics): a blocky waveform, flat on top.',
    src: {
      phases: 3,
      imbalance_pct: 5,
      freq_hz: 60,
      rms_a: 40,
      phase_deg: 0,
      harmonics: VFD_H,
      load: { kind: 'random', slot_ms: 1500, min_pct: 40, max_pct: 110 },
    },
  },
  {
    key: 'led',
    label: 'LED drivers',
    name: 'LED',
    why: 'Strong 3rd, 5th and 7th harmonics, as a rectifier with a capacitor draws: a narrow peak each half-cycle; slow, small load swings.',
    src: {
      phases: 1,
      freq_hz: 60,
      rms_a: 6,
      phase_deg: 0,
      harmonics: LED_H,
      load: { kind: 'random', slot_ms: 3000, min_pct: 85, max_pct: 115 },
    },
  },
  {
    key: 'three',
    label: 'Three-phase feeder',
    name: 'Feeder-3P',
    why: 'A, B, C at 0°, 120°, 240°: a shared load, and each phase wandering ±20% on its own, as a real feeder’s phases carry different loads.',
    src: { phases: 3, imbalance_pct: 20, freq_hz: 60, rms_a: 30, phase_deg: 0, harmonics: [], load: { kind: 'random', slot_ms: 400, min_pct: 50, max_pct: 150 } },
  },
  {
    key: 'mixed',
    label: 'Mixed three-phase feeder',
    name: 'Mixed-3P',
    why: 'Each phase its own loads: L1 lighting (LED, steady), L2 computers (pointed, varying), L3 an air conditioner (a clean sine, its compressor switching on and off).',
    src: {
      phases: 3,
      freq_hz: 60,
      rms_a: 20,
      phase_deg: 0,
      harmonics: [],
      phase_harmonics: [LED_H, [{ order: 3, pct: 50, phase_deg: 180 }, { order: 5, pct: 25, phase_deg: 0 }], []],
      load: { kind: 'random', slot_ms: 400, min_pct: 50, max_pct: 150 },
      phase_loads: [
        { kind: 'constant' },
        { kind: 'random', slot_ms: 300, min_pct: 40, max_pct: 120 },
        { kind: 'steps', period_s: 20, steps: [{ at_s: 0, pct: 150 }, { at_s: 8, pct: 15 }] },
      ],
    },
  },
  {
    key: 'split',
    label: 'Split-phase',
    name: 'Split-phase',
    why: 'A, B 180° apart. A dryer shared by both wires (on 4 s, off 6 s); lights on A only, a fridge on B only. Set "Each wire\'s own" to none to test "phases unclear".',
    src: {
      phases: 2,
      freq_hz: 60,
      rms_a: 20,
      phase_deg: 0,
      harmonics: [],
      load: { kind: 'steps', period_s: 10, steps: [{ at_s: 0, pct: 100 }, { at_s: 4, pct: 0 }] },
      leg_loads: [
        { kind: 'random', slot_ms: 3000, min_pct: 20, max_pct: 60 },
        { kind: 'steps', period_s: 17, steps: [{ at_s: 0, pct: 40 }, { at_s: 7, pct: 5 }] },
      ],
    },
  },
];

/** A source's phases as a tag: "3-phase", "2 wires"; none on a single-phase one. */
function PhasesBadge({ phases }: { phases: number }) {
  return phases === 3 ? <Badge tone="violet">3-phase</Badge> : phases === 2 ? <Badge tone="violet">2 wires</Badge> : null;
}

const HARM_PRESETS: { label: string; h: Harmonic[] }[] = [
  { label: 'none', h: [] },
  { label: 'LED / electronics (pointed)', h: LED_H },
  { label: 'Variable-speed drive (blocky)', h: VFD_H },
  {
    label: 'Slightly flat-topped',
    h: [
      { order: 3, pct: 8, phase_deg: 0 },
      { order: 5, pct: 4, phase_deg: 180 },
    ],
  },
];

const LOADS: { kind: SourceLoad['kind']; label: string; icon: string; why: string; apart: boolean; says?: string }[] = [
  {
    kind: 'random',
    label: 'Varying',
    icon: '0,12 8,6 16,9 24,15 32,5 40,11 48,8 54,16 60,10',
    apart: true,
    why: 'each instance has its own seed, so its rises and falls are its own. This is what lets the server match lines.',
  },
  {
    kind: 'constant',
    label: 'Steady',
    icon: '0,10 60,10',
    apart: false,
    why: 'the current never changes, so every instance looks the same. Use it to test that the server says it cannot tell.',
  },
  {
    kind: 'steps',
    label: 'Steps',
    icon: '0,4 15,4 15,17 30,17 30,4 45,4 45,17 60,17',
    apart: false,
    says: 'Cables on this source: often indistinguishable',
    why: "each line's seed shifts its steps by a twentieth of the period or more, but the server slides captures up to 3.75 s (5 s captures, a quarter left overlapping) to line them up, so lines switching closer than that look the same; and where both stay level for 1.25 s or more, the server may compare only that, where nothing tells them apart. A big, regular swing, like a compressor or pump switching on and off.",
  },
];

/**
 * Whether lines (instances) of a source come apart on this load: 'apart', 'often_not' (steps that may),
 * or 'never'. `imbalance`: each phase's own wander (the line's own seed) on top.
 */
function linesApart(L: SourceLoad, imbalance: number): 'apart' | 'often_not' | 'never' {
  // Steps instances lie at most half a period apart (round the period): within the server's slide
  // (3.75 s of a 5 s capture), none can be told apart.
  const stepsNeverApart = L.kind === 'steps' && ((L.period_s ?? 10) / 2 <= 3.75 || new Set((L.steps ?? []).map((x) => x.pct)).size <= 1);
  if (imbalance > 0 && (L.kind === 'constant' || stepsNeverApart)) return 'apart';
  if (L.kind === 'random') return 'apart';
  if (L.kind === 'steps' && !stepsNeverApart) return 'often_not';
  return 'never';
}

const CABLES_LINE = { apart: 'Cables on this source: distinguishable', often_not: 'Cables on this source: often indistinguishable', never: 'Cables on this source: indistinguishable' } as const;

const loadName = (k: SourceLoad['kind']) => LOADS.find((l) => l.kind === k)?.label.toLowerCase() ?? k;

/** The highest load, as a fraction of rms_a. */
function maxLoad(l: SourceLoad): number {
  if (l.kind === 'random') return (l.max_pct ?? 170) / 100;
  if (l.kind === 'steps') return Math.max(1, ...(l.steps ?? []).map((s) => s.pct)) / 100;
  return (l.pct || 100) / 100;
}
/** The highest load of any phase, as a fraction of rms_a (imbalance included). */
function maxLoadOf(d: Pick<Draft, 'load'> & Partial<Pick<Draft, 'phases' | 'phase_loads' | 'imbalance_pct' | 'leg_loads'>>): number {
  return Math.max(...Array.from({ length: d.phases ?? 1 }, (_, k) => wireMaxLoad(d, k)));
}
/** Phase k's highest load, as a fraction of rms_a: its own, or the shared one with its wander, plus a wire's own. */
function wireMaxLoad(d: Pick<Draft, 'load'> & Partial<Pick<Draft, 'phases' | 'phase_loads' | 'imbalance_pct' | 'leg_loads'>>, k: number): number {
  if (d.phases === 3 && d.phase_loads?.length === 3) return maxLoad(d.phase_loads[k]);
  const shared = maxLoad(d.load) * (1 + (d.imbalance_pct ?? 0) / 100);
  const leg = legLoadsOf(d);
  return shared + (leg ? maxLoad(leg[k]) : 0);
}
/** The highest instantaneous current, roughly: the scopes' scale. */
function peakOf(d: Pick<Draft, 'rms_a' | 'harmonics' | 'load'> & Partial<Pick<Draft, 'phases' | 'phase_harmonics' | 'imbalance_pct' | 'phase_loads' | 'leg_loads'>>): number {
  const crest = (hs: Harmonic[]) => hs.reduce((a, h) => a + h.pct / 100, 1) / Math.sqrt(hs.reduce((a, h) => a + (h.pct / 100) ** 2, 1));
  const x = { phases: d.phases ?? 1, harmonics: d.harmonics, phase_harmonics: d.phase_harmonics };
  const each = Array.from({ length: x.phases }, (_, k) => wireMaxLoad(d, k) * crest(harmonicsOf(x, k)));
  return Math.max(1, d.rms_a * Math.SQRT2 * Math.max(...each));
}

/** Scroll's speeds (real time, 1/10, 1/50: a 50 Hz source a cycle a second, 1/60: a 60 Hz one) and where the last one chosen is kept. */
const SCROLL_SPEEDS = [1, 0.1, 0.02, 1 / 60];
const SCROLL_SPEED_KEY = 'sim.sources.scrollSpeed';

/** mapper-server's default min_amps: below it, RMS over a capture, a channel carries no usable current. */
const SERVER_MIN_AMPS = 0.5;

const amps = (v: number) => `${v >= 10 ? Math.round(v) : Math.round(v * 10) / 10} A`;

/** The lowest and highest load, as a % of rms_a. */
function loadRange(l: SourceLoad): [number, number] {
  if (l.kind === 'random') return [l.min_pct ?? 30, l.max_pct ?? 170];
  if (l.kind === 'steps') {
    const p = (l.steps ?? []).map((s) => s.pct);
    return p.length ? [Math.min(...p), Math.max(...p)] : [100, 100];
  }
  return [l.pct || 100, l.pct || 100];
}

/** The lowest current, with each phase's wander (imbalance, ±%) taken off. */
function actualLow(rmsA: number, l: SourceLoad, imbalance = 0): number {
  const lo = l.kind === 'steps' ? Math.min(100, loadRange(l)[0]) : loadRange(l)[0];
  return (rmsA * lo * (1 - imbalance / 100)) / 100;
}

/**
 * What the current really is with its load: the base current only sets 100 %. imbalance: the
 * phase imbalance (±%) when the phases share the load, each wandering on its own around it.
 */
function actualText(rmsA: number, l: SourceLoad, imbalance = 0): string {
  const d = { rms_a: rmsA };
  const [lo, hi] = loadRange(l);
  const range = `(${amps((d.rms_a * lo * (1 - imbalance / 100)) / 100).replace(' A', '')}–${amps((d.rms_a * hi * (1 + imbalance / 100)) / 100)})`;
  const wander = imbalance > 0 ? `; each phase wanders ±${imbalance}% around it ${range}` : '';
  if (l.kind === 'random') {
    return `${amps((d.rms_a * lo) / 100)} to ${amps((d.rms_a * hi) / 100)}, about ${amps((d.rms_a * (lo + hi)) / 200)} on average (${lo}–${hi}% of the base)${wander}`;
  }
  if (l.kind === 'steps') {
    const period = l.period_s ?? 10;
    const st = [...(l.steps ?? [])].sort((a, b) => a.at_s - b.at_s);
    if (!st.length) return amps(d.rms_a);
    // Each step lasts until the next, the last one until the first comes round again.
    const parts = st.map((s, i) => {
      const len = (i + 1 < st.length ? st[i + 1].at_s : period + st[0].at_s) - s.at_s;
      return `${amps((d.rms_a * s.pct) / 100)} for ${Math.round(len * 10) / 10} s`;
    });
    return `${parts.join(', then ')}, again every ${period} s${wander}`;
  }
  const level = amps((d.rms_a * lo) / 100);
  return imbalance > 0 ? `${level} shared; each phase wanders ±${imbalance}% ${range}` : `always ${level}`;
}

/**
 * What a harmonic does at the sine's peak (90°): adds to it (points it), takes from it (flattens
 * it), or nothing there, leaning the wave to one side instead.
 */
function peakEffect(h: Harmonic): string {
  const v = Math.sin(((h.order * 90 + h.phase_deg) * Math.PI) / 180);
  if (v > 0.7) return 'points the peak';
  if (v < -0.7) return 'flattens the peak';
  return 'tilts the wave';
}

function angleFor(order: number, want: 'pointed' | 'flat'): number {
  const a = ((want === 'pointed' ? 90 : 270) - order * 90) % 360;
  return a < 0 ? a + 360 : a;
}

/** A source's THD for the list: one figure, or the range over its phases when each has its own. */
function thdText(s: Pick<SignalSource, 'phases' | 'harmonics' | 'phase_harmonics'>): string {
  const all = (s.phases > 1 && s.phase_harmonics?.length === s.phases ? s.phase_harmonics : [s.harmonics]).map(thdOf);
  const lo = Math.round(Math.min(...all));
  const hi = Math.round(Math.max(...all));
  if (hi === 0) return '';
  return lo === hi ? `${hi}%` : `${lo}–${hi}%`;
}

/** √(sum of %²): the harmonics together against the fundamental. */
const thdOf = (hs: Harmonic[]) => Math.sqrt(hs.reduce((a, h) => a + h.pct * h.pct, 0));

/** Two cycles of a source's shape, worked out here from its parameters (static). */
function Shape({ src, height = 26 }: { src: Pick<SignalSource, 'phases' | 'phase_deg' | 'harmonics' | 'phase_harmonics'>; height?: number }) {
  const N = 80;
  const w = 100;
  const lines = Array.from({ length: src.phases }, (_, c) =>
    Array.from({ length: N + 1 }, (_, k) => {
      // Three-phase: 120° a phase; two wires: B is A turned over.
      const x = (4 * Math.PI * k) / N + ((src.phase_deg + (src.phases === 3 ? 120 * c : 0)) * Math.PI) / 180;
      const v = harmonicsOf(src, c).reduce((v, h) => v + (h.pct / 100) * Math.sin(h.order * x + (h.phase_deg * Math.PI) / 180), Math.sin(x));
      return src.phases === 2 && c === 1 ? -v : v;
    }),
  );
  const top = Math.max(1e-9, ...lines.flat().map(Math.abs));
  return (
    <svg viewBox={`0 0 ${w} ${height}`} preserveAspectRatio="none" className="block w-full" style={{ height }}>
      {lines.map((l, c) => (
        <polyline
          key={c}
          fill="none"
          stroke={SERIES_COLORS[c]}
          strokeWidth={1.3}
          vectorEffect="non-scaling-stroke"
          points={l.map((v, k) => `${((k / N) * w).toFixed(1)},${(height / 2 - (v / top) * (height / 2 - 1.5)).toFixed(1)}`).join(' ')}
        />
      ))}
    </svg>
  );
}

export default function SourcesPage() {
  const { sources, reload } = useSources();
  const trend = useTrend();
  const [params, setParams] = useSearchParams();
  const [error, setError] = useState<string | null>(null);
  const adding = params.get('new') !== null;
  const chosen = sources?.find((s) => s.name === params.get('s')) ?? sources?.[0];
  const seedOf = useCallback((name: string) => trend?.sources.find((t) => t.name === name)?.seed ?? 1, [trend]);

  return (
    <div className="space-y-4">
      {/* As the portal's title bars: the title and a count, the button at the right, what it is below. */}
      <div>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-xl font-semibold text-gray-900 dark:text-white">
            Signal sources{sources?.length != null ? <span className="ml-2 text-base font-normal text-gray-500 dark:text-gray-400">{sources?.length}</span> : null}
          </h1>
          <Button className="ml-auto" onClick={() => setParams({ new: '' })}>
            + New source
          </Button>
        </div>
        <p className="mt-0.5 text-sm text-gray-500 dark:text-gray-400">Templates of a line&apos;s current; each drop on a site&apos;s workspace is an instance of one.</p>
      </div>
      {error && <ErrorBanner onClose={() => setError(null)}>{error}</ErrorBanner>}
      {sources === null ? (
        <Spinner />
      ) : (
        <div className="grid items-start gap-4 lg:grid-cols-[260px_minmax(0,1fr)]">
          <ScrollList>
            {sources.length === 0 && <p className="p-4 text-sm text-gray-500">No sources yet: + New source.</p>}
            {sources.map((s) => {
              const t = trend?.sources.find((x) => x.name === s.name);
              const on = !adding && chosen?.name === s.name;
              return (
                <button
                  key={s.name}
                  type="button"
                  onClick={() => setParams({ s: s.name })}
                  className={['block w-full cursor-pointer border-b border-gray-100 px-3 py-2.5 text-left last:border-b-0 dark:border-gray-800', on ? 'bg-brand-50 dark:bg-brand-500/10' : 'hover:bg-gray-50 dark:hover:bg-gray-800/50'].join(' ')}
                >
                  <div className="flex flex-wrap items-center gap-1.5">
                    <b className="text-sm break-all">{s.name}</b>
                    <PhasesBadge phases={s.phases} />
                    <Badge tone="brand">{s.phases === 2 ? `${loadName(s.load.kind)}${legLoadsOf(s) ? ' + per wire' : ''}` : loadsOf(s).map((l) => loadName(l.kind)).join(' · ')}</Badge>
                    {thdText(s) && <Badge tone="gray">THD {thdText(s)}</Badge>}
                    <span className="ml-auto shrink-0 text-xs text-gray-500">{s.rms_a} A</span>
                  </div>
                  <div className="mt-1 grid grid-cols-[3fr_7fr] gap-2">
                    <Shape src={s} />
                    <Spark values={t?.rms ?? []} hi={s.rms_a * maxLoadOf(s) * 1.1 || 1} />
                  </div>
                  <div className="text-xs text-gray-500">{s.used_by.length ? `${s.used_by.length} instance${s.used_by.length > 1 ? 's' : ''}` : 'no instance yet'}</div>
                </button>
              );
            })}
          </ScrollList>
          {adding ? (
            <Gallery
              taken={sources.map((s) => s.name)}
              onCancel={() => setParams(chosen ? { s: chosen.name } : {})}
              onCreated={(name) => {
                reload();
                setParams({ s: name });
              }}
            />
          ) : chosen ? (
            <Editor key={chosen.name} s={chosen} all={sources} seedOf={seedOf} onChanged={reload} onDeleted={() => (reload(), setParams({}))} onRenamed={(n) => (reload(), setParams({ s: n }))} onError={setError} />
          ) : null}
        </div>
      )}
    </div>
  );
}

function Editor({
  s,
  all,
  seedOf,
  onChanged,
  onDeleted,
  onRenamed,
  onError,
}: {
  s: ListedSource;
  all: ListedSource[];
  seedOf: (name: string) => number;
  onChanged: () => void;
  onDeleted: () => void;
  onRenamed: (name: string) => void;
  onError: (e: string | null) => void;
}) {
  const confirm = useConfirm();
  const [draft, setDraft] = useState<Draft>(() => draftOf(s));
  const [busy, setBusy] = useState<string | null>(null);
  const [show, setShow] = useState<'one' | 'three' | 'beside'>('one');
  const [beside, setBeside] = useState('');
  const [steady, setSteady] = useState(true);
  // Scroll's speed: 1/60 (a 60 Hz cycle a second) unless chosen otherwise (remembered in this browser).
  const [speed, setSpeed] = useState<number>(() => {
    const v = Number(localStorage.getItem(SCROLL_SPEED_KEY));
    return SCROLL_SPEEDS.includes(v) ? v : 1 / 60;
  });
  const [seconds, setSeconds] = useState(30);
  const [cycles, setCycles] = useState(1);
  const [parts, setParts] = useState(false);
  const [phaseTab, setPhaseTab] = useState(0);
  const perPhase = draft.phases > 1 && draft.phase_harmonics?.length === draft.phases;
  const perPhaseLoad = draft.phases === 3 && draft.phase_loads?.length === 3;
  const clock = useMemo(() => new Clock(), []);
  // The clock runs at Scroll's speed only while scrolling; held still, it keeps real time as before.
  useEffect(() => clock.setSpeed(steady ? 1 : speed), [clock, steady, speed]);
  const saved = JSON.stringify(draftOf(s));
  const dirty = canon(draft) !== canon(draftOf(s));
  // A saved change from elsewhere comes back with the list.
  useEffect(() => {
    if (!dirty) setDraft(JSON.parse(saved) as Draft);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saved]);

  const [key, setKey] = useState('');
  const want = JSON.stringify([draft, show, beside]);
  useEffect(() => {
    const t = window.setTimeout(() => setKey(want), key ? 200 : 0);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [want]);
  const shown: Draft = key ? (JSON.parse(key)[0] as Draft) : draft;
  const other = show === 'beside' ? all.find((x) => x.name === beside) : undefined;

  const { fetches, series } = useMemo(() => {
    const body = payload(shown);
    const mine = (seed: number): Fetch => (o) => sim.previewDraft(body, { ...o, seed });
    if (show === 'three') {
      return {
        fetches: [1, 2, 3].map((k) => mine(k)),
        series: [0, 1, 2].map((k): Series => ({ label: `copy ${k + 1}${shown.phases > 1 ? ' · A' : ''}`, feed: k, line: 0 })),
      };
    }
    const own = mine(seedOf(s.name));
    if (other) {
      return {
        fetches: [own, (o) => sim.preview(other.name, { ...o, seed: seedOf(other.name) })] as Fetch[],
        series: [
          { label: s.name, feed: 0, line: 0 },
          { label: other.name, feed: 1, line: 0 },
        ],
      };
    }
    return {
      fetches: [own],
      series: Array.from({ length: shown.phases }, (_, k): Series => ({ label: shown.phases > 1 ? sourcePhase(k + 1) : s.name, feed: 0, line: k })),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, seedOf]);
  const ranges = useMemo(() => {
    const list = [
      { s: 1, label: 'last 1 s' },
      { s: 5, label: 'last 5 s (one capture)' },
      { s: 10, label: 'last 10 s' },
      { s: 30, label: 'last 30 s' },
      { s: 120, label: 'last 2 min' },
    ];
    const steps = loadsOf(shown).filter((l) => l.kind === 'steps');
    if (steps.length) {
      const two = Math.min(600, Math.max(1, Math.round(2 * Math.max(...steps.map((l) => l.period_s ?? 10)))));
      if (!list.some((r) => r.s === two)) list.push({ s: two, label: `last ${two >= 120 ? `${Math.round((two / 60) * 10) / 10} min` : `${two} s`} (two periods)` });
      else list.find((r) => r.s === two)!.label += ' (two periods)';
      list.sort((a, b) => a.s - b.s);
    }
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(loadsOf(shown).map((l) => [l.kind, l.period_s]))]);
  useEffect(() => {
    if (!ranges.some((r) => r.s === seconds)) setSeconds(30);
  }, [ranges, seconds]);
  // The RMS kept is what the chart may show; at least 30 s, so switching ranges need not wait.
  const feeds = useFeeds(key, fetches, shown.freq_hz, clock, Math.max(30, seconds));
  // Parameters the sim-server refuses (a frequency out of range…) leave the scopes empty: say why.
  const [previewError, setPreviewError] = useState<string | null>(null);
  useEffect(() => {
    const t = window.setInterval(() => setPreviewError(feeds.current.map((f) => f.error).find(Boolean) ?? null), 500);
    return () => window.clearInterval(t);
  }, [feeds]);
  const peak = Math.max(peakOf(shown), other ? peakOf(other) : 0);
  const hi = Math.max(shown.rms_a * maxLoadOf(shown), other ? other.rms_a * maxLoadOf(other) : 0) * 1.1 || 1;

  const act = async (what: string, fn: () => Promise<unknown>, after: () => void) => {
    setBusy(what);
    onError(null);
    try {
      await fn();
      after();
    } catch (e) {
      onError(`${s.name}: ${errorText(e)}`);
    } finally {
      setBusy(null);
    }
  };
  const L = perPhaseLoad ? draft.phase_loads![phaseTab] : draft.load;
  const putLoad = (l: SourceLoad) =>
    setDraft(perPhaseLoad ? { ...draft, phase_loads: draft.phase_loads!.map((x, k) => (k === phaseTab ? l : x)) } : { ...draft, load: l });
  // The phase imbalance when the phases share the load.
  const sharedImbalance = draft.phases > 1 && !perPhaseLoad ? (draft.imbalance_pct ?? 0) : 0;
  // Two wires: each its own load, added to the shared one (null: the shared one only).
  const legs = legLoadsOf(draft);
  // Two wires a run cannot tell apart: B only ever A turned over (no load, wander or harmonics of their own).
  const wiresAlike =
    draft.phases === 2 && !legs && !sharedImbalance && !(perPhase && JSON.stringify(draft.phase_harmonics![0]) !== JSON.stringify(draft.phase_harmonics![1]));
  /**
   * A load's fields: its kind, its levels, whether lines of the source can be told apart, what it
   * comes to. imbalance: the phases' wander around it; tabKey: which phase's (resets the steps
   * editor); own: whose it is, when not the shared one ("B", "A's own"); added: on top of the
   * shared one (its low alone is not the line's); floorA: what the line always has on top of this
   * load (two wires: the least of each wire's own), for the min_amps warning.
   */
  const loadFields = (L: SourceLoad, putLoad: (l: SourceLoad) => void, imbalance: number, tabKey: number, own?: string, added = false, floorA = 0, cablesLine = true) => {
    const setLoad = (p: Partial<SourceLoad>) => putLoad({ ...L, ...p });
    const loadInfo = LOADS.find((x) => x.kind === L.kind)!;
    // Steps instances lie at most half a period apart (round the period): within the server's slide
    // (3.75 s of a 5 s capture), none can be told apart.
    const stepsNeverApart =
      L.kind === 'steps' && ((L.period_s ?? 10) / 2 <= 3.75 || new Set((L.steps ?? []).map((x) => x.pct)).size <= 1);
    // Each phase of each line wanders on its own (the line's own seed), so lines whose load never
    // comes apart still do.
    const wanderApart = imbalance > 0 && (L.kind === 'constant' || stepsNeverApart);
    return (
      <>
        <div className="w-72">
          <div className="flex gap-2">
            {LOADS.map((l) => (
              <button
                key={l.kind}
                type="button"
                onClick={() =>
                  putLoad(
                    l.kind === 'random'
                      ? { kind: 'random', slot_ms: 200, min_pct: 30, max_pct: 170 }
                      : l.kind === 'steps'
                        ? { kind: 'steps', period_s: 10, steps: [{ at_s: 0, pct: 100 }, { at_s: 4, pct: 5 }] }
                        : { kind: 'constant' },
                  )
                }
                className={[
                  'flex-1 cursor-pointer rounded-xl border px-2 pt-1.5 pb-1 text-xs',
                  L.kind === l.kind ? 'border-brand-500 bg-brand-50 text-brand-700 dark:bg-brand-500/10 dark:text-brand-400' : 'border-gray-300 dark:border-gray-700',
                ].join(' ')}
              >
                {l.label}
                <svg viewBox="0 0 60 20" className="mt-1 block h-5 w-full">
                  <polyline fill="none" stroke="currentColor" strokeWidth="1.5" points={l.icon} />
                </svg>
              </button>
            ))}
          </div>
          {cablesLine && <p className="mt-1.5 text-xs">
            <span
              className={['cursor-help', wanderApart || (loadInfo.apart && !stepsNeverApart) ? 'text-success-600 dark:text-success-400' : 'text-warning-600 dark:text-warning-400'].join(' ')}
              title={`Each drop of this source on a site's workspace is another line (#1, #2…), a cable of its own: whether the server can tell two of them apart in a run. ${
                wanderApart
                  ? `Each phase of each line wanders on its own by the phase imbalance (±${imbalance}%), with the line's own seed, so two lines differ even where the load itself does not.`
                  : stepsNeverApart
                  ? new Set((L.steps ?? []).map((x) => x.pct)).size <= 1
                    ? 'Its steps are all at one level: a steady load, in effect.'
                    : 'On a period this short they switch less than 3.75 s apart, within the server’s slide.' : loadInfo.why.charAt(0).toUpperCase() + loadInfo.why.slice(1)
              }`}
            >
              {wanderApart
                ? 'Cables on this source: distinguishable'
                : stepsNeverApart
                ? 'Cables on this source: indistinguishable'
                : (loadInfo.says ?? (loadInfo.apart ? 'Cables on this source: distinguishable' : 'Cables on this source: indistinguishable'))}
            </span>
          </p>}
        </div>
        {L.kind === 'random' && (
          <>
            <div className="flex flex-wrap items-end gap-3">
              <Num label="A new level every (ms)" value={L.slot_ms ?? 200} step={50} onChange={(v) => setLoad({ slot_ms: v })} />
              <Num label="From (%)" value={L.min_pct ?? 30} step={5} onChange={(v) => setLoad({ min_pct: v })} />
              <Num label="To (%)" value={L.max_pct ?? 170} step={5} onChange={(v) => setLoad({ max_pct: v })} />
            </div>
          </>
        )}
        {L.kind === 'constant' && (
          <div className="flex flex-wrap items-end gap-3">
            <Num label="Load (%)" value={L.pct || 100} step={5} onChange={(v) => setLoad({ pct: Math.max(1, Math.min(1000, v)) })} />
          </div>
        )}
        {L.kind === 'steps' && <StepsEditor key={tabKey} load={L} onChange={setLoad} />}
        <div className="max-w-xs self-end pb-2">
          <p className="text-xs text-gray-600 dark:text-gray-300">
            <b>Actual{own ? ` (${own})` : ''}:</b> {actualText(draft.rms_a, L, imbalance)}
          </p>
          {!added && actualLow(draft.rms_a, L, imbalance) + floorA < SERVER_MIN_AMPS && (
            <p className="mt-1 text-xs text-warning-700 dark:text-warning-400">
              Under {SERVER_MIN_AMPS} A (the server&apos;s min_amps) a channel carries no usable current: at its lowest this line is below it.
            </p>
          )}
        </div>
      </>
    );
  };
  // The parts can be drawn for one curve only: one instance (L1 of a three-phase one).
  // Editing one phase's shape: the charts follow it (bold, and taken apart).
  const focus = (perPhase || perPhaseLoad || legs) && show === 'one' ? phaseTab : null;
  // Back to one setting for all phases: the phase being edited's is kept; if the phases differ, the
  // others' go, so ask first.
  const toShared = async (what: 'harmonics' | 'load') => {
    const list: unknown[] = (what === 'harmonics' ? draft.phase_harmonics : draft.phase_loads) ?? [];
    const differ = new Set(list.map((x) => JSON.stringify(x))).size > 1;
    if (differ) {
      const ok = await confirm({
        title: `Same ${what} on all phases?`,
        message: `The phases have different ${what}. ${sourcePhase(phaseTab + 1)}'s (the phase shown) goes on ${draft.phases === 2 ? 'both' : 'all three'}; the other ${draft.phases === 2 ? "wire's" : "phases'"} settings are dropped.`,
        confirm: `Use ${sourcePhase(phaseTab + 1)}'s on all`,
      });
      if (!ok) return;
    }
    if (what === 'harmonics') setDraft({ ...draft, harmonics: draft.phase_harmonics?.[phaseTab] ?? draft.harmonics, phase_harmonics: null });
    else setDraft({ ...draft, load: draft.phase_loads?.[phaseTab] ?? draft.load, phase_loads: null });
  };
  const fi = focus ?? 0;
  const showParts = parts && show === 'one' && harmonicsOf(shown, fi).length > 0;

  return (
    <Card
      header={
        <div className="flex flex-wrap items-center gap-2">
          <SourceName name={s.name} dirty={dirty} onRename={(to) => sim.renameSource(s.name, to).then(() => onRenamed(to))} />
          <PhasesBadge phases={s.phases} />
          {dirty && <Badge tone="warning">not saved: devices still read the saved one</Badge>}
          <UsedBy list={s.used_by} />
          <span className="ml-auto flex gap-2">
            <Button size="sm" disabled={!dirty} loading={busy === 'save'} onClick={() => void act('save', () => sim.updateSource(s.name, payload(draft)), onChanged)}>
              Save
            </Button>
            <Button size="sm" variant="secondary" disabled={!dirty} onClick={() => setDraft(draftOf(s))}>
              Undo
            </Button>
            <Button
              size="sm"
              variant="destructive"
              disabled={s.used_by.length > 0}
              title={s.used_by.length > 0 ? 'Sites have instances of it: delete them first' : undefined}
              loading={busy === 'delete'}
              onClick={() =>
                void confirm({ title: `Delete the source ${s.name}?`, confirm: 'Delete', danger: true }).then(
                  (ok) => {
                    if (ok) void act('delete', () => sim.deleteSource(s.name), onDeleted);
                  },
                )
              }
            >
              Delete
            </Button>
          </span>
        </div>
      }
    >
      {s.warnings.map((w) => (
        <p key={w} className="mb-3 rounded-lg bg-warning-50 px-3 py-1.5 text-sm text-warning-700 dark:bg-warning-500/10 dark:text-warning-400">
          {w}
        </p>
      ))}
      <div className="mb-3 space-y-2">
        {previewError && <ErrorBanner>Cannot show these parameters: {previewError}</ErrorBanner>}
        <div className="flex flex-wrap items-center gap-2 text-xs text-gray-600 dark:text-gray-300">
          Draw on the charts
          <select className={`${inputClass} py-1 text-xs`} value={show} onChange={(e) => setShow(e.target.value as typeof show)}>
            <option value="one">this source (one line{draft.phases === 3 ? ': A–C' : draft.phases === 2 ? ': A, B' : ''})</option>
            <option value="three">three copies of this source (seeds 1–3): how much they differ</option>
            <option value="beside">this source next to another…</option>
          </select>
          {show === 'beside' && (
            <select className={`${inputClass} py-1 text-xs`} value={beside} onChange={(e) => setBeside(e.target.value)}>
              <option value="">—</option>
              {all
                .filter((x) => x.name !== s.name)
                .map((x) => (
                  <option key={x.name} value={x.name}>
                    {x.name}
                  </option>
                ))}
            </select>
          )}
          <span className="text-gray-500 dark:text-gray-400">the line itself, before any device&apos;s measurement error{dirty ? '; showing the changes not saved yet' : ''}</span>
        </div>
        {show === 'three' && loadOf(draft, 0).kind !== 'random' && <p className="text-xs text-warning-700 dark:text-warning-400">Not a varying load: the three instances lie on top of each other.</p>}
      </div>
      <div className="space-y-3">
        <div className="grid items-start gap-3 lg:grid-cols-[2fr_3fr]">
          <Section n={1} title="Waveform: sine">
            <div className="flex flex-wrap items-end gap-3">
              <Num label="Base current (A rms, at 100% load)" value={draft.rms_a} step={1} onChange={(v) => setDraft({ ...draft, rms_a: v })} />
              <Num label="Frequency (Hz)" value={draft.freq_hz} step={0.01} min={40} max={70} onChange={(v) => setDraft({ ...draft, freq_hz: v })} />
              <Num label="Phase angle (°)" value={draft.phase_deg} step={5} onChange={(v) => setDraft({ ...draft, phase_deg: v })} />
              <div className="flex flex-col gap-1 text-xs text-gray-600 dark:text-gray-300">
                Phases
                <span className="py-1.5 text-sm text-gray-800 dark:text-gray-100">
                  {draft.phases === 3 ? 'Three-phase (A, B, C, 120° apart)' : draft.phases === 2 ? 'Two wires (A, B), 180° apart' : 'Single-phase'}{' '}
                  <span className="text-xs text-gray-500 dark:text-gray-400">set when the source was created</span>
                </span>
              </div>
              {draft.phases > 1 && !perPhaseLoad && (
                <span
                  title={
                    draft.phases === 2
                      ? "Each wire's share of the shared load wanders on its own up to ± this %. 0: the two carry it exactly"
                      : "Each phase's load wanders on its own up to ± this % around the load the three share: a real feeder's phases carry different loads. 0: the three share one load exactly"
                  }
                >
                  <Num label="Phase imbalance (±%)" value={draft.imbalance_pct ?? 0} step={5} onChange={(v) => setDraft({ ...draft, imbalance_pct: Math.max(0, Math.min(100, v)) })} />
                </span>
              )}
            </div>
          </Section>
          <Section n={2} title="Waveform: harmonics">
            {draft.phases > 1 && (
              <div className="mb-2.5 flex flex-wrap items-center gap-3 text-xs">
                <span className="text-gray-500">Shape</span>
                <label className="flex items-center gap-1.5" title="One set of harmonics on every phase: a three-phase machine (motor, drive) draws alike on each">
                  <input type="radio" checked={!perPhase} onChange={() => void toShared('harmonics')} /> same on all phases
                </label>
                <label className="flex items-center gap-1.5" title="Each phase its own: a feeder whose phases carry different single-phase loads (lighting on one, computers on another)">
                  <input
                    type="radio"
                    checked={perPhase}
                    onChange={() => setDraft({ ...draft, phase_harmonics: Array.from({ length: draft.phases }, () => draft.harmonics.map((h) => ({ ...h }))) })}
                  />{' '}
                  per phase
                </label>
                {perPhase && <PhaseTabs n={draft.phases} tab={phaseTab} onTab={setPhaseTab} />}
              </div>
            )}
            {perPhase ? (
              <HarmonicsEditor
                key={phaseTab}
                phase={phaseTab}
                list={draft.phase_harmonics![phaseTab]}
                freq={draft.freq_hz}
                onChange={(l) => setDraft({ ...draft, phase_harmonics: draft.phase_harmonics!.map((x, k) => (k === phaseTab ? l : x)) })}
              />
            ) : (
              <HarmonicsEditor list={draft.harmonics} freq={draft.freq_hz} onChange={(harmonics) => setDraft({ ...draft, harmonics })} />
            )}
          </Section>
        </div>
          <div className="rounded-xl border border-gray-200 p-3 dark:border-gray-800">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <b className="text-sm">Waveform</b>
              <Live />
              <span className="ml-auto" />
              <label
                className={['flex items-center gap-1.5', harmonicsOf(draft, fi).length && show === 'one' ? '' : 'cursor-not-allowed text-gray-400 dark:text-gray-500'].join(' ')}
                title={harmonicsOf(draft, fi).length ? (show === 'one' ? 'Draw the fundamental and each harmonic under the waveform' : 'Only when drawing this source alone (one line)') : 'No harmonics: the waveform is the fundamental alone'}
              >
                <input type="checkbox" checked={parts} disabled={!harmonicsOf(draft, fi).length || show !== 'one'} onChange={(e) => setParts(e.target.checked)} />
                Show components
              </label>
              <select className={`${inputClass} py-1 text-xs`} value={steady ? 'steady' : 'scroll'} onChange={(e) => setSteady(e.target.value === 'steady')}>
                <option value="steady">Steady (held still, like a scope)</option>
                <option value="scroll">Scroll</option>
              </select>
              {!steady && (
                <select
                  className={`${inputClass} py-1 text-xs`}
                  value={speed}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    setSpeed(v);
                    localStorage.setItem(SCROLL_SPEED_KEY, String(v));
                  }}
                >
                  <option value={1}>real time</option>
                  <option value={0.1}>1/10 speed</option>
                  <option value={0.02}>1/50 speed</option>
                  <option value={1 / 60}>1/60 speed</option>
                </select>
              )}
            </div>
            <div className="mt-1.5">
              <WaveScope feeds={feeds} series={series} clock={clock} freq={shown.freq_hz} peak={peak} steady={steady} components={showParts ? harmonicsOf(shown, fi) : null} focus={focus} height={240} />
            </div>
            <Legend series={showParts ? series.slice(fi, fi + 1) : series} />
            {showParts && (
              <div className="mt-1 flex flex-wrap gap-3 text-xs text-gray-500">
                <span>made of:</span>
                <span className="flex items-center gap-1.5">
                  <span className="inline-block w-3.5 border-t-2 border-dashed" style={{ borderColor: SERIES_COLORS[0] }} />
                  fundamental {shown.freq_hz} Hz
                </span>
                {harmonicsOf(shown, fi).map((h, n) => (
                  <span key={n} className="flex items-center gap-1.5">
                    <span className="inline-block h-[2px] w-3.5 rounded" style={{ background: COMPONENT_COLORS[n % COMPONENT_COLORS.length] }} />
                    harmonic {h.order} · {Math.round(h.order * shown.freq_hz)} Hz · {h.pct}% · {h.phase_deg}°
                  </span>
                ))}
                <span>— the thick line is their sum</span>
              </div>
            )}
          </div>
          <Section n={3} title="Load (RMS)">
            {draft.phases === 2 ? (
              <div className="space-y-4">
                <div>
                  <p className="mb-1.5 text-xs font-semibold text-gray-700 dark:text-gray-200">Shared by both wires — A gets +i, B gets −i</p>
                  <div className="flex flex-wrap items-start gap-x-6 gap-y-3">
                    {loadFields(
                      draft.load,
                      (l) => setDraft({ ...draft, load: l }),
                      sharedImbalance,
                      -1,
                      undefined,
                      false,
                      legs ? Math.min(...legs.map((l) => actualLow(draft.rms_a, l))) : 0,
                      // Each wire its own load too: one line for the source, under the wires (not one per editor).
                      !legs,
                    )}
                  </div>
                </div>
                <div>
                  <div className="mb-1.5 flex flex-wrap items-center gap-3 text-xs">
                    <b className="text-gray-700 dark:text-gray-200">Each wire&apos;s own</b>
                    <label className="flex items-center gap-1.5" title="The shared load only: B is always A turned over">
                      <input type="radio" checked={!legs} onChange={() => setDraft({ ...draft, leg_loads: null })} /> none
                    </label>
                    <label className="flex items-center gap-1.5" title="Each wire its own load on top of the shared one (lights on A, a fridge on B)">
                      <input
                        type="radio"
                        checked={!!legs}
                        onChange={() =>
                          setDraft({
                            ...draft,
                            leg_loads: [
                              { kind: 'random', slot_ms: 3000, min_pct: 20, max_pct: 60 },
                              { kind: 'steps', period_s: 17, steps: [{ at_s: 0, pct: 40 }, { at_s: 7, pct: 5 }] },
                            ],
                          })
                        }
                      />{' '}
                      per wire
                    </label>
                    {legs && <PhaseTabs n={2} tab={Math.min(phaseTab, 1)} onTab={setPhaseTab} />}
                  </div>
                  {legs ? (
                    <div className="flex flex-wrap items-start gap-x-6 gap-y-3 rounded-lg border-2 p-2.5" style={{ borderColor: SERIES_COLORS[Math.min(phaseTab, 1)] }}>
                      <p className="w-full text-xs font-semibold" style={{ color: SERIES_COLORS[Math.min(phaseTab, 1)] }}>
                        Editing {sourcePhase(Math.min(phaseTab, 1) + 1)}&apos;s own
                      </p>
                      {loadFields(
                        legs[Math.min(phaseTab, 1)],
                        (l) => setDraft({ ...draft, leg_loads: legs.map((x, k) => (k === Math.min(phaseTab, 1) ? l : x)) }),
                        0,
                        Math.min(phaseTab, 1),
                        `${sourcePhase(Math.min(phaseTab, 1) + 1)}'s own`,
                        true,
                        0,
                        false,
                      )}
                    </div>
                  ) : null}
                  <p className="mt-2 text-xs text-gray-600 dark:text-gray-300">
                    <span className="font-mono">{legs ? "A = shared + A's own · B = − shared + B's own" : 'A = shared · B = − shared'}</span>
                  </p>
                  <p className={['mt-1 text-xs', wiresAlike ? 'text-warning-700 dark:text-warning-400' : 'text-success-600 dark:text-success-400'].join(' ')}>
                    {wiresAlike
                      ? 'A and B (the two wires of one cable): indistinguishable. B is only ever A turned over, so a run cannot tell which wire is which: for testing "phases unclear".'
                      : `A and B (the two wires of one cable): distinguishable (${legs ? "each wire's own load" : sharedImbalance ? 'each wire wanders on its own' : 'each wire its own harmonics'}).`}
                  </p>
                  {legs && (() => {
                    // One verdict for the lines: they come apart if the shared load or either wire's own does.
                    const all = [linesApart(draft.load, sharedImbalance), ...legs.map((l) => linesApart(l, 0))];
                    const k = all.includes('apart') ? 'apart' : all.includes('often_not') ? 'often_not' : 'never';
                    return (
                      <p
                        className={['mt-1 text-xs', k === 'apart' ? 'text-success-600 dark:text-success-400' : 'text-warning-600 dark:text-warning-400'].join(' ')}
                        title="Each drop of this source on a site's workspace is another line (#1, #2…), a cable of its own: whether the server can tell two of them apart in a run. Each wire's own load follows the line's own seed, like the shared one."
                      >
                        {CABLES_LINE[k]}
                        {k === 'apart' ? ` (${all[0] === 'apart' ? 'the shared load' : "a wire's own load"} differs from line to line)` : ''}
                      </p>
                    );
                  })()}
                </div>
              </div>
            ) : (
              <>
            {draft.phases === 3 && (
              <div className="mb-2.5 flex flex-wrap items-center gap-3 text-xs">
                <span className="text-gray-500">Load</span>
                <label className="flex items-center gap-1.5" title="One load on every phase, each wandering on its own by the phase imbalance: a three-phase machine, or a fairly even feeder">
                  <input type="radio" checked={!perPhaseLoad} onChange={() => void toShared('load')} /> same on all phases
                </label>
                <label className="flex items-center gap-1.5" title="Each phase its own load: a feeder whose phases carry different single-phase loads (lighting steady on one, an air conditioner switching on another)">
                  <input
                    type="radio"
                    checked={perPhaseLoad}
                    onChange={() => setDraft({ ...draft, phase_loads: [0, 1, 2].map(() => ({ ...draft.load, steps: draft.load.steps?.map((x) => ({ ...x })) })) })}
                  />{' '}
                  per phase
                </label>
                {perPhaseLoad && <PhaseTabs n={3} tab={phaseTab} onTab={setPhaseTab} />}
              </div>
            )}
            <div
              className={['flex flex-wrap items-start gap-x-6 gap-y-3', perPhaseLoad ? 'rounded-lg border-2 p-2.5' : ''].join(' ')}
              style={perPhaseLoad ? { borderColor: SERIES_COLORS[phaseTab] } : undefined}
            >
              {perPhaseLoad && (
                <p className="w-full text-xs font-semibold" style={{ color: SERIES_COLORS[phaseTab] }}>
                  Editing {sourcePhase(phaseTab + 1)}
                </p>
              )}
              {loadFields(L, putLoad, sharedImbalance, perPhaseLoad ? phaseTab : -1, perPhaseLoad ? sourcePhase(phaseTab + 1) : undefined)}
            </div>
              </>
            )}
          </Section>
          <div className="rounded-xl border border-gray-200 p-3 dark:border-gray-800">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <b className="text-sm">Load (RMS)</b>
              <Live />
<select
                className={`${inputClass} ml-auto py-1 text-xs`}
                value={cycles}
                onChange={(e) => setCycles(Number(e.target.value))}
                title="How many mains cycles each value covers, as a watch's readings (the portal's live monitor) do: the more, the more the faster swings even out"
              >
                {[1, 5, 10, 50].map((n) => (
                  <option key={n} value={n}>
                    {n === 1 ? 'every cycle' : `${n} cycles a value`}
                  </option>
                ))}
              </select>
              <select className={`${inputClass} py-1 text-xs`} value={seconds} onChange={(e) => setSeconds(Number(e.target.value))}>
                {ranges.map((r) => (
                  <option key={r.s} value={r.s}>
                    {r.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="mt-1.5">
              <RmsScope feeds={feeds} series={series} hi={hi} seconds={seconds} cycles={cycles} focus={focus} height={200} />
            </div>
          </div>
      </div>
      <div className="mt-5">
        <CaptureView feeds={feeds} series={series} clock={clock} peak={peak} resetKey={key} focus={focus} />
      </div>
    </Card>
  );
}

function Gallery({ taken, onCancel, onCreated }: { taken: string[]; onCancel: () => void; onCreated: (name: string) => void }) {
  const [pick, setPick] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ex = EXAMPLES.find((e) => e.key === pick);
  const create = async () => {
    if (!ex) return;
    setBusy(true);
    setError(null);
    try {
      const n = name.trim();
      await sim.createSource({ ...ex.src, name: n });
      onCreated(n);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    // As a Card, with its header of its own: sticky under the top bar, so Name and Create stay in
    // sight while the examples scroll (no need to scroll down after picking one).
    <div className="rounded-2xl border border-gray-200 bg-white shadow-sm dark:border-gray-800 dark:bg-gray-900">
      <div className="sticky top-16 z-10 rounded-t-2xl border-b border-gray-100 bg-white/95 px-5 py-3 backdrop-blur dark:border-gray-800 dark:bg-gray-900/95">
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (ex && name.trim() && !busy) void create();
          }}
        >
          <span className="text-base font-semibold text-gray-900 dark:text-white">New source</span>
          <span className="ml-auto" />
          <input
            aria-label="Name"
            className={`${inputClass} w-48 py-1.5 font-mono text-sm`}
            placeholder={ex ? 'Name' : 'pick an example first'}
            disabled={!ex}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <Button type="submit" size="sm" loading={busy} disabled={!ex || !name.trim()}>
            {ex ? `Create ${ex.label.toLowerCase()}` : 'Create'}
          </Button>
          <Button size="sm" variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
        </form>
        <div className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">Start from an example; every parameter except phases can be changed after.</div>
      </div>
      <div className="p-5">
        {error && (
          <div className="mb-3">
            <ErrorBanner onClose={() => setError(null)}>{error}</ErrorBanner>
          </div>
        )}
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {EXAMPLES.map((e) => (
            <button
              key={e.key}
              type="button"
              onClick={() => {
                setPick(e.key);
                let n = e.name;
                for (let k = 2; taken.includes(n); k++) n = `${e.name}-${k}`;
                setName(n);
              }}
              className={['cursor-pointer rounded-xl border p-3 text-left', pick === e.key ? 'border-brand-500 bg-brand-50 dark:bg-brand-500/10' : 'border-gray-200 hover:border-brand-400 dark:border-gray-800'].join(' ')}
            >
              <div className="flex items-center gap-1.5">
                <b className="text-sm">{e.label}</b>
                <PhasesBadge phases={e.src.phases} />
              </div>
              <Thumb src={e.src} />
              <div className="text-xs text-gray-500 dark:text-gray-400">{e.why}</div>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

/** An example's two cycles and its last 10 s of current, read again every second. */
function Thumb({ src }: { src: Omit<Draft, 'name'> }) {
  const [p, setP] = useState<{ wave: number[][]; rms: number[][] } | null>(null);
  useEffect(() => {
    let stop = false;
    const body = src;
    const load = () => {
      const now = Date.now() * 1000;
      Promise.all([sim.previewDraft(body, { ms: 10000, from: now - 10e6, waveMs: 0 }), sim.previewDraft(body, { ms: 40, from: now - 40e3, waveMs: 40 })])
        .then(([long, short]) => !stop && setP({ wave: short.lines.map((l) => l.wave), rms: long.lines.map((l) => l.rms.filter((_, i) => i % 5 === 0)) }))
        .catch(() => undefined);
    };
    load();
    const t = window.setInterval(load, 1000);
    return () => {
      stop = true;
      window.clearInterval(t);
    };
  }, [src]);
  const peak = peakOf(src);
  const H = 56;
  return (
    <div className="my-2 grid grid-cols-2 gap-2">
      <svg viewBox={`0 0 100 ${H}`} preserveAspectRatio="none" className="block w-full" style={{ height: H }}>
        {p?.wave.map((w, k) => (
          <polyline
            key={k}
            fill="none"
            stroke={SERIES_COLORS[k]}
            strokeWidth={1.3}
            vectorEffect="non-scaling-stroke"
            points={w.map((v, i) => `${((i / Math.max(w.length - 1, 1)) * 100).toFixed(1)},${(H / 2 - (v / peak) * (H / 2 - 2)).toFixed(1)}`).join(' ')}
          />
        ))}
      </svg>
      <Spark values={p?.rms ?? []} hi={src.rms_a * maxLoadOf(src) * 1.1} height={H} />
    </div>
  );
}

/** A steps load: its period and the % from each second; each step holds until the next, wrapping round. */
function StepsEditor({ load, onChange }: { load: SourceLoad; onChange: (p: Partial<SourceLoad>) => void }) {
  const period = load.period_s ?? 10;
  const steps = load.steps ?? [];
  const set = (next: { at_s: number; pct: number }[]) => onChange({ steps: [...next].sort((a, b) => a.at_s - b.at_s) });
  const top = Math.max(100, ...steps.map((s) => s.pct));
  const W = 160;
  const H = 44;
  const sorted = [...steps].sort((a, b) => a.at_s - b.at_s);
  // Before the first step, the last one still holds (from the period before).
  const pts: string[] = [];
  const y = (pct: number) => (H - 3 - (pct / top) * (H - 6)).toFixed(1);
  if (sorted.length) {
    let cur = sorted[sorted.length - 1].pct;
    pts.push(`0,${y(cur)}`);
    for (const st of sorted) {
      const x = ((st.at_s / period) * W).toFixed(1);
      pts.push(`${x},${y(cur)}`, `${x},${y(st.pct)}`);
      cur = st.pct;
    }
    pts.push(`${W},${y(cur)}`);
  }
  return (
    <div className="flex flex-wrap items-start gap-4">
      <Num label="Repeats every (s)" value={period} step={1} onChange={(v) => onChange({ period_s: v, steps: steps.filter((s) => s.at_s < v) })} />
      <div className="text-xs">
        <div className="grid grid-cols-[4.5rem_4.5rem_auto] items-center gap-x-1.5 gap-y-1">
          <span className="text-gray-500">From (s)</span>
          <span className="text-gray-500">Load (%)</span>
          <span />
          {steps.map((st, i) => (
            <Fragment key={i}>
              <SmallNum value={st.at_s} min={0} max={Math.max(0, period - 0.01)} step={0.5} onChange={(v) => set(steps.map((x, j) => (j === i ? { ...x, at_s: v } : x)))} />
              <SmallNum value={st.pct} min={0} max={1000} step={5} onChange={(v) => set(steps.map((x, j) => (j === i ? { ...x, pct: v } : x)))} />
              <button
                type="button"
                className="cursor-pointer justify-self-start px-1 text-gray-500 enabled:hover:text-error-500 disabled:cursor-not-allowed disabled:text-gray-300 dark:disabled:text-gray-600"
                disabled={steps.length <= 1}
                onClick={() => set(steps.filter((_, j) => j !== i))}
                aria-label="Remove"
              >
                ✕
              </button>
            </Fragment>
          ))}
        </div>
        <div className="mt-1.5">
          <Chip
            onClick={() => {
              const last = sorted.length ? sorted[sorted.length - 1].at_s : 0;
              set([...steps, { at_s: Math.round(((last + period) / 2) * 10) / 10, pct: 50 }]);
            }}
          >
            + step
          </Chip>
        </div>
      </div>
      <div className="text-xs text-gray-500">
        <svg viewBox={`0 0 ${W} ${H}`} className="block rounded border border-gray-200 dark:border-gray-800" style={{ width: W, height: H }}>
          <polyline fill="none" stroke={SERIES_COLORS[0]} strokeWidth={1.6} points={pts.join(' ')} />
        </svg>
        <div className="mt-0.5 flex justify-between" style={{ width: W }}>
          <span>0 s</span>
          <span>one period</span>
          <span>{period} s</span>
        </div>
      </div>
    </div>
  );
}

/** L1–L3, in the phases' colours: which phase the per-phase settings show (one choice for all of them). */
function PhaseTabs({ n, tab, onTab }: { n: number; tab: number; onTab: (k: number) => void }) {
  return (
    <span className="inline-flex overflow-hidden rounded-lg border border-gray-300 dark:border-gray-700">
      {Array.from({ length: n }, (_, k) => k).map((k) => (
        <button
          key={k}
          type="button"
          onClick={() => onTab(k)}
          className={['cursor-pointer px-3 py-0.5', tab === k ? 'text-white' : 'hover:bg-gray-100 dark:hover:bg-gray-800'].join(' ')}
          style={tab === k ? { background: SERIES_COLORS[k] } : undefined}
        >
          {sourcePhase(k + 1)}
        </button>
      ))}
    </span>
  );
}

function Live() {
  return (
    <span className="inline-flex items-center gap-1 text-[11px] text-success-600 dark:text-success-400">
      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-success-500" />
      live
    </span>
  );
}

function Legend({ series }: { series: Series[] }) {
  return (
    <div className="mt-1 flex flex-wrap gap-3 text-xs text-gray-500">
      {series.map((s, i) => (
        <span key={i} className="flex items-center gap-1.5">
          <span className="inline-block h-[3px] w-3.5 rounded" style={{ background: SERIES_COLORS[i % SERIES_COLORS.length] }} />
          {s.label}
        </span>
      ))}
    </div>
  );
}

/**
 * A source's name, and renaming it: its instances on sites follow (their lines stay the same). Not
 * while there are changes not saved: the editor starts afresh under the new name.
 */
function SourceName({ name, dirty, onRename }: { name: string; dirty: boolean; onRename: (to: string) => Promise<void> }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    const to = text.trim();
    if (!to || to === name) {
      setEditing(false);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onRename(to);
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  };
  if (!editing)
    return (
      <span className="flex items-center gap-2">
        <span className="text-base font-semibold text-gray-900 dark:text-white">{name}</span>
        <button
          type="button"
          className="cursor-pointer text-xs text-brand-600 hover:underline disabled:cursor-not-allowed disabled:text-gray-400 disabled:no-underline dark:text-brand-400"
          disabled={dirty}
          title={dirty ? 'Save or undo the changes first' : 'Rename: its lines on sites follow'}
          onClick={() => {
            setText(name);
            setError(null);
            setEditing(true);
          }}
        >
          Rename
        </button>
      </span>
    );
  return (
    <span className="flex flex-wrap items-center gap-2">
      <input
        className={`${inputClass} w-48 py-1 font-mono`}
        value={text}
        autoFocus
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') void submit();
          if (e.key === 'Escape') setEditing(false);
        }}
      />
      <Button size="xs" loading={busy} onClick={() => void submit()}>
        Save name
      </Button>
      <Button size="xs" variant="secondary" onClick={() => setEditing(false)}>
        Cancel
      </Button>
      {error && <span className="text-xs text-error-600 dark:text-error-400">{error}</span>}
    </span>
  );
}

function HarmonicsEditor({ list, freq, phase, onChange }: { list: Harmonic[]; freq: number; phase?: number; onChange: (l: Harmonic[]) => void }) {
  // Per phase: framed in the phase's colour and named, so it is plain which phase is being edited.
  const framed = phase !== undefined;
  return (
    <div className={framed ? 'rounded-lg border-2 p-2.5' : ''} style={framed ? { borderColor: SERIES_COLORS[phase] } : undefined}>
              {framed && (
                <p className="mb-1.5 text-xs font-semibold" style={{ color: SERIES_COLORS[phase] }}>
                  Editing {sourcePhase(phase + 1)}
                </p>
              )}
              {list.length === 0 && <p className="text-xs text-gray-500">none: a clean sine</p>}
              {list.length > 0 && (
                <p
                  className="mb-2 w-fit cursor-help text-xs font-semibold"
                  title="Total harmonic distortion: all harmonics together against the sine, √(sum of %²). A sine is 0%; electronics often 80–120%, drives about 25–40%."
                >
                  THD{framed ? ` (${sourcePhase(phase + 1)})` : ''} {thdOf(list).toFixed(0)}%
                  <span className="ml-2 font-mono font-normal text-gray-500 dark:text-gray-400">
                    = √({list.map((h) => `${h.pct}²`).join(' + ')}) = √{Math.round(list.reduce((a, h) => a + h.pct * h.pct, 0))}
                  </span>
                </p>
              )}
              {list.length > 0 && (
                <div className="grid grid-cols-[0.75rem_3.5rem_4rem_4.5rem_4.5rem_auto_auto] items-center gap-x-1.5 gap-y-1 text-xs whitespace-nowrap">
                  <span />
                  <span className="cursor-help text-gray-500" title={`The nth harmonic: n × ${freq} Hz, also called its order (1 is the sine itself, so from 2)`}>
                    Harmonic
                  </span>
                  <span className="text-gray-500">Frequency</span>
                  <span className="cursor-help text-gray-500" title="Its size against the sine">
                    % of sine
                  </span>
                  <span className="cursor-help text-gray-500" title="Phase angle: where it sits on the sine, which turns the peak pointed or flat">
                    Angle (°)
                  </span>
                  <span
                    className="cursor-help text-gray-500"
                    title="What this harmonic does at the sine's peak; click to set the angle that gives a pointed or a flat peak. Neither lit: it tilts the wave to one side instead"
                  >
                    Peak (sets the angle)
                  </span>
                  <span />
                  {list.map((h, i) => {
                    const set = (p: Partial<Harmonic>) => onChange(list.map((x, j) => (j === i ? { ...x, ...p } : x)));
                    return (
                      <Fragment key={i}>
                        <span
                          className="h-2.5 w-2.5 rounded-full"
                          style={{ background: COMPONENT_COLORS[i % COMPONENT_COLORS.length] }}
                          title="Its colour under the waveform (Show components)"
                        />
                        <SmallNum value={h.order} min={2} max={25} onChange={(v) => set({ order: Math.round(v) })} />
                        <span className="font-mono text-gray-500">{Math.round(h.order * freq)} Hz</span>
                        <SmallNum value={h.pct} min={0} max={100} step={5} onChange={(v) => set({ pct: v })} />
                        <SmallNum value={h.phase_deg} min={-360} max={360} step={15} onChange={(v) => set({ phase_deg: v })} />
                        <span className="flex items-center gap-1.5">
                          <PeakButton
                            kind="pointed"
                            on={peakEffect(h) === 'points the peak'}
                            title={`Set the angle to ${angleFor(h.order, 'pointed')}°: at the sine's peak this harmonic is at its own highest, so it adds to the peak and makes it pointed`}
                            onClick={() => set({ phase_deg: angleFor(h.order, 'pointed') })}
                          />
                          <PeakButton
                            kind="flat"
                            on={peakEffect(h) === 'flattens the peak'}
                            title={`Set the angle to ${angleFor(h.order, 'flat')}°: at the sine's peak this harmonic is at its own lowest, so it takes from the peak and flattens it`}
                            onClick={() => set({ phase_deg: angleFor(h.order, 'flat') })}
                          />
                          {peakEffect(h) === 'tilts the wave' && <span className="text-gray-500">tilted</span>}
                        </span>
                        <button type="button" className="cursor-pointer justify-self-start px-1 text-gray-500 hover:text-error-500" onClick={() => onChange(list.filter((_, j) => j !== i))} aria-label="Remove">
                          ✕
                        </button>
                        {h.order % 2 === 0 && (
                          <p className="col-span-7 text-warning-700 dark:text-warning-400">
                            Even orders are rare in practice: they make the positive and negative halves differ (a fault, or half-wave rectifying).
                          </p>
                        )}
                      </Fragment>
                    );
                  })}
                </div>
              )}
              <div className="mt-2 flex flex-wrap gap-1.5">
                <Chip onClick={() => onChange([...list, { order: list.length ? list[list.length - 1].order + 2 : 3, pct: 10, phase_deg: 0 }])}>
                  + add
                </Chip>
                {HARM_PRESETS.map((p) => (
                  <Chip key={p.label} onClick={() => onChange(p.h)}>
                    {p.label}
                  </Chip>
                ))}
              </div>
    </div>
  );
}

function PeakButton({ kind, on, title, onClick }: { kind: 'pointed' | 'flat'; on: boolean; title: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      className={[
        'flex cursor-pointer items-center gap-1 rounded-full border px-2 py-0.5 text-xs',
        on ? 'border-brand-500 bg-brand-50 text-brand-700 dark:bg-brand-500/15 dark:text-brand-300' : 'border-gray-300 bg-white text-gray-600 hover:border-brand-500 dark:border-gray-600 dark:bg-gray-900 dark:text-gray-300', // rule 7: off is a solid grey edge, not dashed
      ].join(' ')}
    >
      <svg viewBox="0 0 24 12" className="h-3 w-5">
        <polyline
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          points={kind === 'pointed' ? '0,11 7,10 10,6 12,1 14,6 17,10 24,11' : '0,11 3,6 6,3 18,3 21,6 24,11'}
        />
      </svg>
      {kind}
    </button>
  );
}

function Chip({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="cursor-pointer rounded-full border border-gray-300 bg-white px-2.5 py-0.5 text-xs hover:border-brand-500 dark:border-gray-600 dark:bg-gray-900">
      {children}
    </button>
  );
}

/** A number that takes effect as it is typed (once it is a number). */
function Num({ label, value, step, min, max, onChange }: { label: string; value: number; step: number; min?: number; max?: number; onChange: (v: number) => void }) {
  const [text, setText] = useState(String(value));
  const n = Number(text);
  const bad = text.trim() !== '' && Number.isFinite(n) && ((min !== undefined && n < min) || (max !== undefined && n > max));
  useEffect(() => {
    if (Number(text) !== value) setText(String(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return (
    <label className="flex flex-col gap-1 text-xs text-gray-600 dark:text-gray-300">
      {label}
      <input
        type="number"
        aria-invalid={bad}
        className={`${inputClass} w-28 ${bad ? '!border-error-500' : ''}`}
        step={step}
        min={min}
        max={max}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          const v = Number(e.target.value);
          const inRange = (min === undefined || v >= min) && (max === undefined || v <= max);
          if (e.target.value.trim() !== '' && Number.isFinite(v) && inRange) onChange(v);
        }}
        onBlur={() => !bad && setText(String(value))}
      />
      {bad && (
        <span className="text-error-600 dark:text-error-400">
          {min}…{max}
        </span>
      )}
    </label>
  );
}

/** A small number that takes effect as it is typed, once it is a number within min–max. */
function SmallNum({ value, min, max, step = 1, onChange }: { value: number; min: number; max: number; step?: number; onChange: (v: number) => void }) {
  const [text, setText] = useState(String(value));
  useEffect(() => {
    if (Number(text) !== value) setText(String(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return (
    <input
      type="number"
      min={min}
      max={max}
      step={step}
      className={`${inputClass} w-full !px-1.5 !py-0.5`}
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        const n = Number(e.target.value);
        if (e.target.value.trim() !== '' && Number.isFinite(n) && n >= min && n <= max) onChange(n);
      }}
      onBlur={() => setText(String(value))}
    />
  );
}

/** Where a source is used, by site: "on SIM-BIG ×2 · SIM-S5B ×100", each a link to that site's workspace. */
function UsedBy({ list }: { list: string[] }) {
  if (list.length === 0) return <span className="text-xs text-gray-500 dark:text-gray-400">no instance yet</span>;
  const bySite = new Map<string, number>();
  for (const u of list) {
    const site = u.split(': ')[0];
    bySite.set(site, (bySite.get(site) ?? 0) + 1);
  }
  return (
    <span className="text-xs text-gray-500 dark:text-gray-400">
      on{' '}
      {[...bySite.entries()].map(([site, n], k) => (
        <Fragment key={site}>
          {k > 0 && ' · '}
          <Link to={`/sites/${encodeURIComponent(site)}?tab=map`} className="text-brand-600 hover:underline dark:text-brand-400" title={`${n} instance${n === 1 ? '' : 's'} on ${site}: open its map`}>
            {site}
          </Link>
          {n > 1 && ` ×${n}`}
        </Fragment>
      ))}
    </span>
  );
}
