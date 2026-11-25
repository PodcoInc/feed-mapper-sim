import { useEffect, useState } from 'react';
import { errorText, sim } from '../api/client';
import type { Harmonic, ListedSource, SignalSource, SourceLoad } from '../api/types';
import { LineChart } from '../components/LineChart';
import { Badge, Button, Card, ErrorBanner, inputClass, Spinner } from '../components/ui';
import { useSources } from '../context/useSources';

const TEMPLATES = [
  { value: 'varying', label: 'Varying load', hint: 'A new random level every 200 ms (30–170 %), smoothly joined' },
  { value: 'steady', label: 'Steady load', hint: 'A constant load: hard to tell from another constant one' },
  { value: 'motor', label: 'Motor start/stop', hint: 'On for 4 s, nearly off for 6 s, again and again' },
  { value: 'three_phase', label: 'Three-phase', hint: 'Conductors L1, L2, L3 at 0°, 120°, 240°, one varying load' },
];

export default function SourcesPage() {
  const { sources, reload } = useSources();
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="mx-auto max-w-7xl space-y-5">
      <div>
        <h1 className="text-xl font-semibold text-gray-900 dark:text-white">Signal sources</h1>
        <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
          A source is a template: what the current on a kind of line looks like over time. On a site's workspace, each drop
          of a source is an instance of it, one real line with a seed of its own; a head and a tail slot on the same instance
          are the two ends of one cable, so they should match. How the load varies over time is what tells lines apart: two
          instances of a varying source look alike but differ, two of a steady one cannot be told apart. Open a preview and it
          follows your edits before you save them.
        </p>
      </div>
      {error && <ErrorBanner onClose={() => setError(null)}>{error}</ErrorBanner>}
      <NewSource onCreated={reload} onError={setError} />
      {sources === null ? (
        <div className="flex justify-center py-12 text-gray-500">
          <Spinner />
        </div>
      ) : sources.length === 0 ? (
        <p className="py-8 text-center text-sm text-gray-500 dark:text-gray-400">No sources yet.</p>
      ) : (
        <div className="space-y-4">
          {sources.map((s) => (
            <SourceCard key={s.name} s={s} all={sources} onChanged={reload} onError={setError} />
          ))}
        </div>
      )}
    </div>
  );
}

function NewSource({ onCreated, onError }: { onCreated: () => void; onError: (e: string | null) => void }) {
  const [name, setName] = useState('');
  const [template, setTemplate] = useState('varying');
  const [rms, setRms] = useState('20');
  const [busy, setBusy] = useState(false);
  const create = async () => {
    setBusy(true);
    onError(null);
    try {
      await sim.createSource({ name: name.trim(), template, rms_a: Number(rms) || undefined });
      setName('');
      onCreated();
    } catch (e) {
      onError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card>
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void create();
        }}
      >
        <label className="flex flex-col gap-1 text-xs text-gray-600 dark:text-gray-300">
          Name
          <input className={`${inputClass} w-48 font-mono`} placeholder="e.g. MDB-F1" value={name} onChange={(e) => setName(e.target.value)} required />
        </label>
        <label className="flex flex-col gap-1 text-xs text-gray-600 dark:text-gray-300">
          Template
          <select className={inputClass} value={template} onChange={(e) => setTemplate(e.target.value)} title={TEMPLATES.find((t) => t.value === template)?.hint}>
            {TEMPLATES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-gray-600 dark:text-gray-300">
          Current (A rms)
          <input type="number" className={`${inputClass} w-24`} min={0} step={1} value={rms} onChange={(e) => setRms(e.target.value)} />
        </label>
        <Button type="submit" loading={busy} disabled={!name.trim()}>
          New source
        </Button>
        <span className="text-xs text-gray-500 dark:text-gray-400">{TEMPLATES.find((t) => t.value === template)?.hint}</span>
      </form>
    </Card>
  );
}

const num = (v: string, fallback: number) => (v.trim() === '' || !Number.isFinite(Number(v)) ? fallback : Number(v));

function SourceCard({ s, all, onChanged, onError }: { s: ListedSource; all: ListedSource[]; onChanged: () => void; onError: (e: string | null) => void }) {
  const [draft, setDraft] = useState<SignalSource>(() => strip(s));
  const [busy, setBusy] = useState<string | null>(null);
  const [showPreview, setShowPreview] = useState(false);
  // Edits are kept until saved; a saved change from elsewhere comes back with the list.
  const dirty = JSON.stringify(draft) !== JSON.stringify(strip(s));
  useEffect(() => {
    if (!dirty) setDraft(strip(s));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s]);

  const act = async (what: string, fn: () => Promise<unknown>) => {
    setBusy(what);
    onError(null);
    try {
      await fn();
      onChanged();
    } catch (e) {
      onError(`${s.name}: ${errorText(e)}`);
    } finally {
      setBusy(null);
    }
  };
  const load = draft.load;
  const setLoad = (l: Partial<SourceLoad>) => setDraft({ ...draft, load: { ...load, ...l } });

  return (
    <Card
      header={
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-sm font-semibold text-gray-900 dark:text-white">{s.name}</span>
          {s.phases === 3 && <Badge tone="violet">three-phase</Badge>}
          <Badge tone="brand">{load.kind}</Badge>
          <span className="text-xs text-gray-500 dark:text-gray-400">
            {s.rms_a} A · {s.freq_hz} Hz{s.phase_deg ? ` · ${s.phase_deg}°` : ''}
          </span>
          {s.used_by.length === 0 ? (
            <span className="text-xs text-gray-500 dark:text-gray-400">no instance on any site</span>
          ) : (
            s.used_by.map((u) => (
              <Badge key={u} tone="gray" className="font-mono">
                {u}
              </Badge>
            ))
          )}
          <span className="ml-auto flex gap-2">
            <Button variant="soft" size="sm" onClick={() => setShowPreview((v) => !v)}>
              {showPreview ? 'Hide preview' : 'Preview'}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={s.used_by.length > 0}
              title={s.used_by.length > 0 ? 'Sites have instances of it: delete them first' : undefined}
              loading={busy === 'delete'}
              onClick={() => {
                if (window.confirm(`Delete the source ${s.name}?`)) void act('delete', () => sim.deleteSource(s.name));
              }}
            >
              Delete
            </Button>
          </span>
        </div>
      }
    >
      <div className="space-y-4">
        {s.warnings.map((w) => (
          <p key={w} className="rounded-lg bg-warning-50 px-3 py-1.5 text-sm text-warning-700 dark:bg-warning-500/10 dark:text-warning-400">
            {w}
          </p>
        ))}
        <div className="flex flex-wrap items-end gap-4 text-xs text-gray-600 dark:text-gray-300">
          <Num label="Current (A rms)" value={draft.rms_a} step={1} onChange={(v) => setDraft({ ...draft, rms_a: v })} />
          <Num label="Frequency (Hz)" value={draft.freq_hz} step={0.01} onChange={(v) => setDraft({ ...draft, freq_hz: v })} />
          <Num label="Phase (°)" value={draft.phase_deg} step={1} onChange={(v) => setDraft({ ...draft, phase_deg: v })} />
          <label className="flex flex-col gap-1">
            Conductors
            <select className={inputClass} value={draft.phases} onChange={(e) => setDraft({ ...draft, phases: Number(e.target.value) as 1 | 3 })}>
              <option value={1}>1 (single-phase)</option>
              <option value={3}>3 (L1–L3 at +0°, +120°, +240°)</option>
            </select>
          </label>
          <label className="flex flex-col gap-1">
            Load
            <select className={inputClass} value={load.kind} onChange={(e) => setDraft({ ...draft, load: defaultsFor(e.target.value as SourceLoad['kind'], load) })}>
              <option value="random">random</option>
              <option value="constant">constant</option>
              <option value="steps">steps</option>
            </select>
          </label>
          {load.kind === 'random' && (
            <>
              <Num label="Every (ms)" value={load.slot_ms ?? 200} step={10} onChange={(v) => setLoad({ slot_ms: v })} />
              <Num label="From (%)" value={load.min_pct ?? 30} step={5} onChange={(v) => setLoad({ min_pct: v })} />
              <Num label="To (%)" value={load.max_pct ?? 170} step={5} onChange={(v) => setLoad({ max_pct: v })} />
            </>
          )}
          {load.kind === 'steps' && (
            <>
              <Num label="Period (s)" value={load.period_s ?? 10} step={1} onChange={(v) => setLoad({ period_s: v })} />
              <label className="flex flex-col gap-1">
                Steps (at s : %, …)
                <input
                  className={`${inputClass} w-56 font-mono`}
                  defaultValue={(load.steps ?? []).map((st) => `${st.at_s}:${st.pct}`).join(', ')}
                  onBlur={(e) =>
                    setLoad({
                      steps: e.target.value
                        .split(',')
                        .map((p) => p.split(':').map((x) => Number(x.trim())))
                        .filter((p) => p.length === 2 && p.every(Number.isFinite))
                        .map(([at_s, pct]) => ({ at_s, pct })),
                    })
                  }
                />
              </label>
            </>
          )}
        </div>
        <Harmonics list={draft.harmonics} onChange={(harmonics) => setDraft({ ...draft, harmonics })} />
        <div className="flex gap-2">
          <Button size="sm" disabled={!dirty} loading={busy === 'save'} onClick={() => void act('save', () => sim.updateSource(s.name, payload(draft)))}>
            Save
          </Button>
          {dirty && (
            <Button variant="ghost" size="sm" onClick={() => setDraft(strip(s))}>
              Undo changes
            </Button>
          )}
          {dirty && <span className="self-center text-xs text-warning-700 dark:text-warning-400">Not saved: the devices still read the saved parameters.</span>}
        </div>
        {showPreview && <Preview draft={draft} dirty={dirty} all={all} />}
      </div>
    </Card>
  );
}

function strip(s: ListedSource | SignalSource): SignalSource {
  const { name, phases, freq_hz, rms_a, phase_deg, harmonics, load } = s;
  return { name, phases, freq_hz, rms_a, phase_deg, harmonics, load };
}

function payload(d: SignalSource): Partial<SignalSource> {
  const { phases, freq_hz, rms_a, phase_deg, harmonics, load } = d;
  return { phases, freq_hz, rms_a, phase_deg, harmonics, load };
}

function defaultsFor(kind: SourceLoad['kind'], cur: SourceLoad): SourceLoad {
  if (kind === 'random') return { kind, slot_ms: cur.slot_ms ?? 200, min_pct: cur.min_pct ?? 30, max_pct: cur.max_pct ?? 170 };
  if (kind === 'steps') return { kind, period_s: 10, steps: [{ at_s: 0, pct: 100 }, { at_s: 4, pct: 5 }] };
  return { kind };
}

function Num({ label, value, step, onChange }: { label: string; value: number; step: number; onChange: (v: number) => void }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  return (
    <label className="flex flex-col gap-1">
      {label}
      <input
        type="number"
        className={`${inputClass} w-28`}
        step={step}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => onChange(num(text, value))}
      />
    </label>
  );
}

function Harmonics({ list, onChange }: { list: Harmonic[]; onChange: (l: Harmonic[]) => void }) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-gray-600 dark:text-gray-300">
      <span>Harmonics</span>
      {list.length === 0 && <span className="text-gray-400">none</span>}
      {list.map((h, i) => (
        <span key={i} className="flex items-center gap-1 rounded-lg bg-gray-100 px-2 py-1 dark:bg-gray-800">
          order
          <input
            type="number"
            className={`${inputClass} w-14 !px-1.5 !py-0.5`}
            min={2}
            max={25}
            value={h.order}
            onChange={(e) => onChange(list.map((x, j) => (j === i ? { ...x, order: Number(e.target.value) } : x)))}
          />
          %
          <input
            type="number"
            className={`${inputClass} w-16 !px-1.5 !py-0.5`}
            min={0}
            max={100}
            value={h.pct}
            onChange={(e) => onChange(list.map((x, j) => (j === i ? { ...x, pct: Number(e.target.value) } : x)))}
          />
          <button type="button" className="cursor-pointer px-1 text-gray-500 hover:text-error-500" onClick={() => onChange(list.filter((_, j) => j !== i))} aria-label="Remove">
            ✕
          </button>
        </span>
      ))}
      <Button variant="ghost" size="xs" onClick={() => onChange([...list, { order: list.length ? list[list.length - 1].order + 2 : 3, pct: 10, phase_deg: 0 }])}>
        + Add
      </Button>
    </div>
  );
}

const INSTANCES = '#instances';

/**
 * 200 ms of waveform and 10 s of per-cycle RMS from the same moment: an instance of the source
 * (every conductor of a three-phase one), three instances (seeds 1–3) to see how much they differ,
 * or beside another source. It follows the edits as they are made (the parameters not saved yet).
 */
function Preview({ draft, dirty, all }: { draft: SignalSource; dirty: boolean; all: ListedSource[] }) {
  const name = draft.name;
  const key = JSON.stringify(draft);
  const [other, setOther] = useState('');
  const [data, setData] = useState<{ wave: { label: string; values: number[] }[]; rms: { label: string; values: number[] }[]; waveHz: number } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let stop = false;
    // A moment after the last edit, not on every keystroke.
    const timer = setTimeout(() => {
      const from = Date.now() * 1000;
      const src = JSON.parse(key) as SignalSource;
      const me = dirty ? `${name} (not saved)` : name;
      const mine = (ms: number, seed = 1) => sim.previewDraft(src, ms, from, seed);
      const run = async () => {
        if (other === INSTANCES) {
          const short = await Promise.all([1, 2, 3].map((k) => mine(200, k)));
          const long = await Promise.all([1, 2, 3].map((k) => mine(10_000, k)));
          return {
            waveHz: short[0].wave_hz,
            wave: short.map((p, k) => ({ label: `#${k + 1}`, values: p.lines[0].wave })),
            rms: long.map((p, k) => ({ label: `#${k + 1}`, values: p.lines[0].rms })),
          };
        }
        const [a, aLong] = await Promise.all([mine(200), mine(10_000)]);
        if (other) {
          const [b, bLong] = await Promise.all([sim.preview(other, 200, from), sim.preview(other, 10_000, from)]);
          return {
            waveHz: a.wave_hz,
            wave: [
              { label: me, values: a.lines[0].wave },
              { label: other, values: b.lines[0].wave },
            ],
            rms: [
              { label: me, values: aLong.lines[0].rms },
              { label: other, values: bLong.lines[0].rms },
            ],
          };
        }
        const multi = a.lines.length > 1;
        return {
          waveHz: a.wave_hz,
          wave: a.lines.map((l, k) => ({ label: multi ? `${me} L${k + 1}` : me, values: l.wave })),
          rms: aLong.lines.slice(0, 1).map((l) => ({ label: multi ? `${me} L1` : me, values: l.rms })),
        };
      };
      run()
        .then((d) => {
          if (stop) return;
          setData(d);
          setErr(null);
        })
        .catch((e) => !stop && setErr(errorText(e)));
    }, 250);
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [key, other, tick, dirty, name]);

  return (
    <div className="space-y-3 rounded-xl border border-gray-100 p-3 dark:border-gray-800">
      <div className="flex flex-wrap items-center gap-2 text-xs text-gray-600 dark:text-gray-300">
        Show
        <select className={inputClass} value={other} onChange={(e) => setOther(e.target.value)}>
          <option value="">one instance</option>
          <option value={INSTANCES}>three instances (how much they differ)</option>
          {all
            .filter((x) => x.name !== name)
            .map((x) => (
              <option key={x.name} value={x.name}>
                beside {x.name}
              </option>
            ))}
        </select>
        <Button variant="secondary" size="xs" onClick={() => setTick((t) => t + 1)}>
          Now again
        </Button>
        <span className="text-gray-500 dark:text-gray-400">
          The line itself, without any device's measurement error{dirty ? '; showing the changes not saved yet' : ''}.
        </span>
      </div>
      {other === INSTANCES && draft.load.kind !== 'random' && (
        <p className="text-xs text-warning-700 dark:text-warning-400">The load is not random: every instance has the same current, so the three curves lie on top of each other.</p>
      )}
      {err && <ErrorBanner>{err}</ErrorBanner>}
      {data && (
        <>
          <div>
            <p className="mb-1 text-xs font-medium text-gray-700 dark:text-gray-200">Waveform, 200 ms</p>
            <LineChart stepMs={1000 / data.waveHz} series={data.wave} />
          </div>
          <div>
            <p className="mb-1 text-xs font-medium text-gray-700 dark:text-gray-200">RMS of each cycle, 10 s: how the load varies</p>
            <LineChart stepMs={10_000 / Math.max(data.rms[0].values.length - 1, 1)} series={data.rms} />
          </div>
        </>
      )}
    </div>
  );
}
