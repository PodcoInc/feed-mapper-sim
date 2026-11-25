import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { errorText, sim } from '../api/client';
import type { Site, SiteDomain } from '../api/types';
import { Badge, Button, Card, ErrorBanner, inputClass, Spinner } from '../components/ui';
import { useSim } from '../context/SimContext';
import { useSources } from '../context/useSources';
import { SiteRuns } from './site/SiteRuns';
import { Workspace } from './site/Workspace';
import { useConfirm } from '../components/ui/Confirm';

const splitList = (s: string) =>
  s
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);

/**
 * One site (design §6, §10), like the portal's domain page: back link, title, id, tabs. Workspace:
 * the terminals really on the site and the lines on them (the simulator's); Runs: its runs with
 * the simulator's verdicts; Settings: the app backend's name and members, and deleting.
 */
export default function SiteDetailPage() {
  const { site: id = '' } = useParams();
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'settings' ? 'settings' : params.get('tab') === 'runs' ? 'runs' : 'workspace';
  const [site, setSite] = useState<Site | null>(null);
  const [domain, setDomain] = useState<SiteDomain | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { sources } = useSources();
  const { devices } = useSim();
  const deviceList = useMemo(() => [...devices.values()], [devices]);

  const load = useCallback(
    () =>
      sim
        .site(id)
        .then(setSite)
        .catch((e) => setError(errorText(e))),
    [id],
  );
  useEffect(() => {
    void load();
    sim
      .siteDomain(id)
      .then(setDomain)
      .catch(() => setDomain(null));
  }, [load, id]);

  const tabClass = (on: boolean) =>
    ['border-b-2 px-3 py-2 text-sm font-medium', on ? 'border-brand-500 text-brand-600 dark:text-brand-400' : 'border-transparent text-gray-500 hover:text-gray-700 dark:hover:text-gray-300'].join(' ');

  return (
    <div className="space-y-4">
      <div>
        <Link to="/sites" className="text-sm text-gray-500 hover:underline">
          ← Sites
        </Link>
        <div className="mt-1 flex flex-wrap items-center gap-3">
          <h1 className="text-xl font-semibold text-gray-900 dark:text-white">{site?.name ?? id}</h1>
          <span className="ml-auto">
            {domain === null ? (
              <Badge tone="gray">domain: ?</Badge>
            ) : domain.exists ? (
              <Badge tone="success" title={`config_version ${domain.config_version}`}>
                domain on mapper-server · {domain.devices} device{domain.devices === 1 ? '' : 's'}
              </Badge>
            ) : (
              <Badge tone="warning" title="mapper-server makes it when the first device is assigned">
                no domain on mapper-server yet
              </Badge>
            )}
          </span>
        </div>
        <div className="font-mono text-xs text-gray-500">
          {id}
          {site && site.members.length > 0 ? ` · members ${site.members.join(', ')}` : ''}
        </div>
      </div>
      <div className="flex gap-1 border-b border-gray-200 dark:border-gray-800">
        <button type="button" className={tabClass(tab === 'workspace')} onClick={() => setParams({})}>
          Workspace
        </button>
        <button type="button" className={tabClass(tab === 'runs')} onClick={() => setParams({ tab: 'runs' })}>
          Runs
        </button>
        <button type="button" className={tabClass(tab === 'settings')} onClick={() => setParams({ tab: 'settings' })}>
          Settings
        </button>
      </div>
      {error && <ErrorBanner onClose={() => setError(null)}>{error}</ErrorBanner>}
      {!site && !error && <Spinner />}
      {site && sources && tab === 'workspace' && <Workspace key={site.external_id} site={site} sources={sources} devices={deviceList} onSaved={setSite} />}
      {site && tab === 'runs' && <SiteRuns site={site} />}
      {site && tab === 'settings' && <Settings key={JSON.stringify([site.name, site.members])} site={site} onSaved={setSite} onDeleted={() => nav('/sites')} />}
    </div>
  );
}

function Settings({ site, onSaved, onDeleted }: { site: Site; onSaved: (s: Site) => void; onDeleted: () => void }) {
  const confirm = useConfirm();
  const [name, setName] = useState(site.name);
  const [members, setMembers] = useState(site.members.join(', '));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const dirty = name !== site.name || members !== site.members.join(', ');

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      onSaved(await sim.updateSite(site.external_id, { name: name.trim(), members: splitList(members) }));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    const ok = await confirm({
      title: `Delete site ${site.external_id}?`,
      message: "Only the simulator's record goes: on mapper-server its domain, assignments and results stay.",
      confirm: 'Delete',
      danger: true,
    });
    if (!ok) return;
    try {
      await sim.deleteSite(site.external_id);
      onDeleted();
    } catch (e) {
      setError(errorText(e));
    }
  };

  return (
    <Card header={<span className="font-medium">Settings</span>} className="max-w-2xl">
      <div className="flex flex-wrap gap-3 text-sm">
        <label className="flex flex-col gap-1">
          Name
          <input className={`${inputClass} w-56`} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="flex flex-col gap-1">
          Members (app user ids, who may enter it in the app)
          <input className={`${inputClass} w-72`} value={members} onChange={(e) => setMembers(e.target.value)} />
        </label>
      </div>
      <div className="mt-4 flex gap-2">
        <Button size="sm" disabled={!dirty} loading={busy} onClick={() => void save()}>
          Save
        </Button>
        <Button size="sm" variant="ghost" onClick={() => void remove()}>
          Delete site
        </Button>
      </div>
      {error && (
        <div className="mt-3">
          <ErrorBanner onClose={() => setError(null)}>{error}</ErrorBanner>
        </div>
      )}
    </Card>
  );
}
