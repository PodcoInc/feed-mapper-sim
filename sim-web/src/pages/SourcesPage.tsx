import { useEffect, useState } from 'react';
import { errorText, sim } from '../api/client';
import type { Harmonic, ListedSource, SignalSource, SourceLoad, SourcePreview } from '../api/types';
import { LineChart } from '../components/LineChart';
import { Badge, Button, Card, ErrorBanner, inputClass, Spinner, Toggle } from '../components/ui';
import { useSources } from '../context/useSources';

const TEMPLATES = [
  { value: 'varying', label: 'Varying load', hint: 'A new random level every 200 ms (30–170 %), smoothly joined' },
  { value: 'steady', label: 'Steady load', hint: 'A constant load: hard to tell from another constant one' },
  { value: 'motor', label: 'Motor start/stop', hint: 'On for 4 s, nearly off for 6 s, again and again' },
  { value: 'three_phase', label: 'Three phases', hint: 'NAME.L1, .L2, .L3 at 0°, 120°, 240°, one load' },
];

export default function SourcesPage() {
  const { sources, reload } = useSources();
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="mx-auto max-w-7xl space-y-5">
      <div>
        <h1 className="text-xl font-semibold text-gray-900 dark:text-white">Signal sources</h1>
        <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
          A source is the current on one conductor over time. On a site's page each wire of a cable end carries a source:
          a head wire and a tail wire on the same source are the two ends of one cable, so they should match. How the load
          varies over time is what tells lines apart; open a preview and it follows your edits before you save them.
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
          <Badge tone="brand">{load.kind}</Badge>
          <span className="text-xs text-gray-500 dark:text-gray-400">
            {s.rms_a} A · {s.freq_hz} Hz{s.phase_deg ? ` · ${s.phase_deg}°` : ''}
          </span>
          <span className="flex items-center gap-1 text-xs text-gray-600 dark:text-gray-300" title="Off: a tripped breaker; every wire on it, both ends, reads nothing">
            <Toggle on={s.on} label={s.on ? `Switch ${s.name} off` : `Switch ${s.name} on`} disabled={busy !== null} onChange={(on) => void act('on', () => sim.updateSource(s.name, { on }))} />
            {s.on ? 'on' : 'off'}
          </span>
          {s.used_by.length === 0 ? (
            <span className="text-xs text-gray-500 dark:text-gray-400">no wire carries it</span>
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
              variant="secondary"
              size="sm"
              loading={busy === 'copy'}
              title="A new source with these parameters; a varying load gets a seed of its own: alike, but another line"
              onClick={() => {
                const name = window.prompt(`Copy ${s.name} as a new source named:`, `${s.name}-2`)?.trim();
                if (name) void act('copy', () => sim.createSource({ name, copy_of: s.name }));
              }}
            >
              Copy as new
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={s.used_by.length > 0}
              title={s.used_by.length > 0 ? 'Wires carry it: give them another source first' : undefined}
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
              <Num label="Seed (0: from the name)" value={load.seed ?? 0} step={1} onChange={(v) => setLoad({ seed: v })} />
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
  const { name, on, freq_hz, rms_a, phase_deg, harmonics, load } = s;
  return { name, on, freq_hz, rms_a, phase_deg, harmonics, load };
}

function payload(d: SignalSource): Partial<SignalSource> {
  const { freq_hz, rms_a, phase_deg, harmonics, load } = d;
  return { freq_hz, rms_a, phase_deg, harmonics, load };
}

function defaultsFor(kind: SourceLoad['kind'], cur: SourceLoad): SourceLoad {
  if (kind === 'random') return { kind, slot_ms: 200, min_pct: 30, max_pct: 170, seed: cur.seed ?? 0 };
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

/**
 * 200 ms of waveform and 10 s of per-cycle RMS from the same moment, optionally beside another
 * source. It follows the edits as they are made (the parameters not saved yet).
 */
function Preview({ draft, dirty, all }: { draft: SignalSource; dirty: boolean; all: ListedSource[] }) {
  const name = draft.name;
  const key = JSON.stringify(draft);
  const [other, setOther] = useState('');
  const [data, setData] = useState<{ a: SourcePreview; b?: SourcePreview; aLong: SourcePreview; bLong?: SourcePreview } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let stop = false;
    // A moment after the last edit, not on every keystroke.
    const timer = setTimeout(() => {
      const from = Date.now() * 1000;
      const src = { ...(JSON.parse(key) as SignalSource), on: true };
      const mine = (ms: number) => sim.previewDraft(src, ms, from);
      const get = (n: string, ms: number) => sim.preview(n, ms, from);
      Promise.all([mine(200), mine(10_000), other ? get(other, 200) : undefined, other ? get(other, 10_000) : undefined])
        .then(([a, aLong, b, bLong]) => {
          if (stop) return;
          setData({ a, aLong, b, bLong });
          setErr(null);
        })
        .catch((e) => !stop && setErr(errorText(e)));
    }, 250);
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [key, other, tick]);

  return (
    <div className="space-y-3 rounded-xl border border-gray-100 p-3 dark:border-gray-800">
      <div className="flex flex-wrap items-center gap-2 text-xs text-gray-600 dark:text-gray-300">
        Compare with
        <select className={inputClass} value={other} onChange={(e) => setOther(e.target.value)}>
          <option value="">—</option>
          {all
            .filter((x) => x.name !== name)
            .map((x) => (
              <option key={x.name} value={x.name}>
                {x.name}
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
      {err && <ErrorBanner>{err}</ErrorBanner>}
      {data && (
        <>
          <div>
            <p className="mb-1 text-xs font-medium text-gray-700 dark:text-gray-200">Waveform, 200 ms</p>
            <LineChart
              stepMs={1000 / data.a.wave_hz}
              series={[{ label: dirty ? `${name} (not saved)` : name, values: data.a.wave }, ...(data.b && other ? [{ label: other, values: data.b.wave }] : [])]}
            />
          </div>
          <div>
            <p className="mb-1 text-xs font-medium text-gray-700 dark:text-gray-200">RMS of each cycle, 10 s: how the load varies</p>
            <LineChart
              stepMs={10_000 / Math.max(data.aLong.rms.length - 1, 1)}
              series={[{ label: dirty ? `${name} (not saved)` : name, values: data.aLong.rms }, ...(data.bLong && other ? [{ label: other, values: data.bLong.rms }] : [])]}
            />
          </div>
        </>
      )}
    </div>
  );
}
