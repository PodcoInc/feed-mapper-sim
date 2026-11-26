import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { errorText, sim } from '../api/client';
import type { Site, SiteDomain, VerdictSummary } from '../api/types';
import { Badge, Button, Card, ErrorBanner, inputClass, Spinner } from '../components/ui';
import { SiteDetail, type SiteTab } from './SiteDetailPage';

/**
 * Sites (design §6), like Devices and Signal sources: the app backend's sites on the left, the
 * chosen one on the right with its tabs. On the Workspace tab the list folds to a narrow strip so
 * the canvas has the width; the site's name above it switches sites. Making a site does not call
 * mapper-server: its domain appears when the first device is assigned.
 */
export default function SitesPage() {
  const { site: id } = useParams();
  const nav = useNavigate();
  const [params] = useSearchParams();
  const adding = params.get('new') !== null;
  const t = params.get('tab');
  const tab: SiteTab = t === 'runs' || t === 'workspace' ? t : 'summary';
  const [sites, setSites] = useState<Site[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(() => sim.sites().then(setSites).catch((e) => setError(errorText(e))), []);
  useEffect(() => {
    void reload();
  }, [reload]);
  const chosen = sites?.find((s) => s.external_id === id) ?? (id ? undefined : sites?.[0]);
  // Shown for a while on the Workspace tab after ▸; folded again on another site or tab.
  const [peek, setPeek] = useState(false);
  useEffect(() => setPeek(false), [id, tab]);
  const fold = !adding && Boolean(chosen) && tab === 'workspace' && !peek;
  const go = (siteId: string, keepTab = true) => nav(`/sites/${encodeURIComponent(siteId)}${keepTab && tab !== 'summary' ? `?tab=${tab}` : ''}`);
  const put = (s: Site) => setSites((l) => (l ?? []).map((x) => (x.external_id === s.external_id ? s : x)));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-xl font-semibold text-gray-900 dark:text-white">Sites</h1>
        <span className="text-sm text-gray-500 dark:text-gray-400">a site is a mapper-server domain: its terminals, the lines on them, and the runs made there</span>
        <Button className="ml-auto" onClick={() => nav('/sites?new')}>
          + New site
        </Button>
      </div>
      {error && <ErrorBanner onClose={() => setError(null)}>{error}</ErrorBanner>}
      {sites === null ? (
        <Spinner />
      ) : (
        <div className={['grid items-start gap-4', fold ? 'lg:grid-cols-[44px_minmax(0,1fr)]' : 'lg:grid-cols-[290px_minmax(0,1fr)]'].join(' ')}>
          {fold ? (
            <div className="hidden flex-col items-center gap-2.5 rounded-2xl border border-gray-200 bg-white py-2.5 lg:flex dark:border-gray-800 dark:bg-gray-900">
              <button
                type="button"
                title="Show the sites"
                onClick={() => setPeek(true)}
                className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg border border-gray-300 text-xs hover:border-brand-500 dark:border-gray-700"
              >
                ▸
              </button>
              <span className="text-xs text-gray-500 [writing-mode:vertical-rl] dark:text-gray-400">Sites</span>
            </div>
          ) : (
            <SiteList sites={sites} chosen={adding ? undefined : chosen?.external_id} onChoose={(s) => go(s)} onFold={tab === 'workspace' && peek ? () => setPeek(false) : undefined} />
          )}
          {adding ? (
            <NewSite
              onCancel={() => nav(chosen ? `/sites/${encodeURIComponent(chosen.external_id)}` : '/sites')}
              onCreated={(s) => {
                setSites((l) => [...(l ?? []), s]);
                go(s.external_id, false);
              }}
            />
          ) : chosen ? (
            <SiteDetail
              key={chosen.external_id}
              site={chosen}
              sites={sites}
              tab={tab}
              switcher={fold}
              onSwitch={(s) => go(s)}
              onSaved={put}
              onDeleted={() => {
                setSites((l) => (l ?? []).filter((x) => x.external_id !== chosen.external_id));
                nav('/sites');
              }}
            />
          ) : (
            <Card>
              <p className="text-sm text-gray-500 dark:text-gray-400">{id ? `No site ${id}.` : 'No sites yet: + New site.'}</p>
            </Card>
          )}
        </div>
      )}
    </div>
  );
}

/** Each site with what is worth a glance: its domain on mapper-server, its terminals, its last run. */
function SiteList({ sites, chosen, onChoose, onFold }: { sites: Site[]; chosen?: string; onChoose: (id: string) => void; onFold?: () => void }) {
  const [q, setQ] = useState('');
  const shown = useMemo(
    () => sites.filter((s) => !q.trim() || `${s.name} ${s.external_id}`.toLowerCase().includes(q.trim().toLowerCase())),
    [sites, q],
  );
  return (
    <div className="overflow-hidden rounded-2xl border border-gray-200 bg-white dark:border-gray-800 dark:bg-gray-900">
      <div className="flex gap-2 border-b border-gray-100 p-2.5 dark:border-gray-800">
        <input className={`${inputClass} w-full`} placeholder="Search name or id" value={q} onChange={(e) => setQ(e.target.value)} />
        {onFold && (
          <Button variant="secondary" size="sm" title="Fold the list" onClick={onFold}>
            ◂
          </Button>
        )}
      </div>
      {shown.length === 0 && <p className="p-4 text-sm text-gray-500 dark:text-gray-400">No sites{q ? ' match' : ''}.</p>}
      {shown.map((s) => (
        <SiteRow key={s.external_id} site={s} on={s.external_id === chosen} onClick={() => onChoose(s.external_id)} />
      ))}
    </div>
  );
}

function SiteRow({ site, on, onClick }: { site: Site; on: boolean; onClick: () => void }) {
  const [domain, setDomain] = useState<SiteDomain | null>(null);
  const [last, setLast] = useState<VerdictSummary | null | undefined>(undefined);
  useEffect(() => {
    let stop = false;
    const load = () => {
      sim
        .siteDomain(site.external_id)
        .then((d) => !stop && setDomain(d))
        .catch(() => undefined);
      sim
        .verdicts(site.external_id)
        .then((l) => !stop && setLast(l[0] ?? null))
        .catch(() => undefined);
    };
    load();
    const t = window.setInterval(load, 15000);
    return () => {
      stop = true;
      window.clearInterval(t);
    };
  }, [site.external_id]);
  return (
    <button
      type="button"
      onClick={onClick}
      className={[
        'block w-full cursor-pointer border-b border-l-[3px] border-b-gray-100 py-2.5 pr-3 pl-[13px] text-left last:border-b-0 dark:border-b-gray-800',
        on ? 'border-l-brand-500 bg-brand-100 dark:bg-brand-500/25' : 'border-l-transparent hover:bg-gray-50 dark:hover:bg-gray-800/50',
      ].join(' ')}
    >
      <div className="flex items-center gap-2">
        <span className={['truncate text-sm', on ? 'font-semibold text-brand-700 dark:text-white' : 'font-medium'].join(' ')}>{site.name || site.external_id}</span>
        <span className="ml-auto shrink-0">
          {domain === null ? null : domain.exists ? <Badge tone="success">domain</Badge> : <Badge tone="warning">no domain yet</Badge>}
        </span>
      </div>
      <div className="font-mono text-[11px] text-gray-500 dark:text-gray-400">{site.external_id}</div>
      <div className="mt-0.5 flex flex-wrap gap-x-2.5 text-xs text-gray-500 dark:text-gray-400">
        {domain?.exists && (
          <span>
            {domain.devices} device{domain.devices === 1 ? '' : 's'}
          </span>
        )}
        <span>
          {site.terminals.length} terminal{site.terminals.length === 1 ? '' : 's'}
        </span>
        <LastRun v={last} />
      </div>
    </button>
  );
}

/** The last run in a few words: green when every answer was right, red when one was wrong or it failed. */
function LastRun({ v }: { v: VerdictSummary | null | undefined }) {
  if (v === undefined) return null;
  if (v === null) return <span>no runs yet</span>;
  if (v.state === 'failed') return <span className="text-error-600 dark:text-error-400">last run: failed{v.failure_reason ? ` · ${v.failure_reason}` : ''}</span>;
  if (v.state !== 'done') return <span>last run: {v.state}</span>;
  const c = v.counts ?? ({} as Record<string, number>);
  const parts = (['wrong', 'missed', 'undecided', 'correct', 'unexpected'] as const).filter((k) => c[k]).map((k) => `${c[k]} ${k}`);
  const bad = Boolean(c.wrong || c.missed || c.unexpected);
  return <span className={bad ? 'text-error-600 dark:text-error-400' : 'text-success-600 dark:text-success-400'}>last run: {parts.join(' · ') || 'no ends'}</span>;
}

function NewSite({ onCancel, onCreated }: { onCancel: () => void; onCreated: (s: Site) => void }) {
  const [id, setId] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      onCreated(await sim.createSite({ external_id: id.trim(), name: name.trim() }));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card header={<span className="font-medium">New site</span>}>
      <p className="mb-3 text-sm text-gray-500 dark:text-gray-400">
        Sites belong to the app&apos;s backend, here the sim-server. Every app user may enter it (with their next token); mapper-server makes its
        domain when the first device is assigned.
      </p>
      <form
        className="flex flex-wrap items-end gap-3 text-sm"
        onSubmit={(e) => {
          e.preventDefault();
          void create();
        }}
      >
        <label className="flex flex-col gap-1 text-xs text-gray-600 dark:text-gray-300">
          External id
          <input className={`${inputClass} w-40`} value={id} onChange={(e) => setId(e.target.value)} placeholder="SITE-40" />
        </label>
        <label className="flex flex-col gap-1 text-xs text-gray-600 dark:text-gray-300">
          Name
          <input className={`${inputClass} w-48`} value={name} onChange={(e) => setName(e.target.value)} placeholder="Site 40" />
        </label>
        <Button type="submit" loading={busy} disabled={!id.trim()}>
          Create
        </Button>
        <Button variant="secondary" onClick={onCancel}>
          Cancel
        </Button>
      </form>
      {error && (
        <div className="mt-3">
          <ErrorBanner onClose={() => setError(null)}>{error}</ErrorBanner>
        </div>
      )}
    </Card>
  );
}
