import { useCallback, useEffect, useState } from 'react';
import { errorText, sim } from '../api/client';
import type { Site, SiteCableEnd, SiteDomain } from '../api/types';
import { Badge, Button, Card, ErrorBanner, inputClass, Spinner } from '../components/ui';

/**
 * The app backend's sites (design §6): external id, name, which app users may enter, and the cable
 * ends (breakers, panel feeds) to pick from when installing. Making a site does not call
 * mapper-server: its domain appears when the first device is assigned.
 */
export default function SitesPage() {
  const [sites, setSites] = useState<Site[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(() => sim.sites().then(setSites).catch((e) => setError(errorText(e))), []);
  useEffect(() => {
    void reload();
  }, [reload]);
  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-gray-900 dark:text-white">Sites</h1>
        <p className="mt-1 text-sm text-gray-600 dark:text-gray-300">
          Sites belong to the app&apos;s backend, here the sim-server. A token allows the sites its user is a member of; a change of members takes
          effect with the user&apos;s next token.
        </p>
      </div>
      {error && <ErrorBanner onClose={() => setError(null)}>{error}</ErrorBanner>}
      <NewSite onDone={() => void reload()} />
      {sites === null ? (
        <Spinner />
      ) : sites.length === 0 ? (
        <p className="text-sm text-gray-500 dark:text-gray-400">No sites yet.</p>
      ) : (
        sites.map((s) => <SiteCard key={s.external_id} site={s} onChange={() => void reload()} />)
      )}
    </div>
  );
}

const splitList = (s: string) =>
  s
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);

function NewSite({ onDone }: { onDone: () => void }) {
  const [id, setId] = useState('');
  const [name, setName] = useState('');
  const [members, setMembers] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      await sim.createSite({ external_id: id.trim(), name: name.trim(), members: splitList(members), cable_ends: [] });
      setId('');
      setName('');
      setMembers('');
      onDone();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card header={<span className="font-medium">New site</span>}>
      <div className="flex flex-wrap items-end gap-3 text-sm">
        <label className="flex flex-col gap-1">
          External id
          <input className={`${inputClass} w-40`} value={id} onChange={(e) => setId(e.target.value)} placeholder="SITE-40" />
        </label>
        <label className="flex flex-col gap-1">
          Name
          <input className={`${inputClass} w-48`} value={name} onChange={(e) => setName(e.target.value)} placeholder="Site 40" />
        </label>
        <label className="flex flex-col gap-1">
          Members (user ids, comma separated)
          <input className={`${inputClass} w-56`} value={members} onChange={(e) => setMembers(e.target.value)} placeholder="ken, amy" />
        </label>
        <Button size="sm" loading={busy} disabled={!id.trim()} onClick={() => void create()}>
          Create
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

function SiteCard({ site, onChange }: { site: Site; onChange: () => void }) {
  const [name, setName] = useState(site.name);
  const [members, setMembers] = useState(site.members.join(', '));
  const [ends, setEnds] = useState<SiteCableEnd[]>(site.cable_ends);
  const [domain, setDomain] = useState<SiteDomain | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    sim
      .siteDomain(site.external_id)
      .then(setDomain)
      .catch(() => setDomain(null));
  }, [site.external_id]);

  const dirty =
    name !== site.name || members !== site.members.join(', ') || JSON.stringify(ends) !== JSON.stringify(site.cable_ends);

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await sim.updateSite(site.external_id, { name: name.trim(), members: splitList(members), cable_ends: ends });
      onChange();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    if (
      !window.confirm(
        `Delete site ${site.external_id} from the simulator? Only the simulator's record goes: on mapper-server its domain, assignments and results stay.`,
      )
    )
      return;
    try {
      await sim.deleteSite(site.external_id);
      onChange();
    } catch (e) {
      setError(errorText(e));
    }
  };
  const setEnd = (i: number, p: Partial<SiteCableEnd>) => setEnds(ends.map((e, k) => (k === i ? { ...e, ...p } : e)));

  return (
    <Card
      header={
        <div className="flex flex-wrap items-center gap-3">
          <span className="font-semibold text-gray-900 dark:text-white">{site.external_id}</span>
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
          <span className="ml-auto flex gap-2">
            <Button size="xs" disabled={!dirty} loading={busy} onClick={() => void save()}>
              Save
            </Button>
            <Button
              size="xs"
              variant="secondary"
              disabled={!dirty}
              onClick={() => {
                setName(site.name);
                setMembers(site.members.join(', '));
                setEnds(site.cable_ends);
              }}
            >
              Undo
            </Button>
            <Button size="xs" variant="ghost" onClick={() => void remove()}>
              Delete
            </Button>
          </span>
        </div>
      }
    >
      <div className="space-y-4 text-sm">
        <div className="flex flex-wrap gap-3">
          <label className="flex flex-col gap-1">
            Name
            <input className={`${inputClass} w-56`} value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <label className="flex flex-col gap-1">
            Members (user ids)
            <input className={`${inputClass} w-72`} value={members} onChange={(e) => setMembers(e.target.value)} />
          </label>
        </div>
        <div>
          <div className="mb-1 font-medium text-gray-700 dark:text-gray-200">Cable ends to pick from</div>
          <p className="mb-2 text-xs text-gray-500 dark:text-gray-400">
            Like the breakers and panel feeds on the app&apos;s panel twin. Side and phases only preselect choices when installing.
          </p>
          <table className="text-sm">
            <thead>
              <tr className="text-left text-xs text-gray-500 dark:text-gray-400">
                <th className="pr-2 pb-1 font-medium">External id</th>
                <th className="pr-2 pb-1 font-medium">Name</th>
                <th className="pr-2 pb-1 font-medium">Side</th>
                <th className="pr-2 pb-1 font-medium">Phases</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {ends.map((e, i) => (
                <tr key={i}>
                  <td className="pr-2 pb-1">
                    <input className={`${inputClass} w-32`} value={e.external_id} onChange={(ev) => setEnd(i, { external_id: ev.target.value })} />
                  </td>
                  <td className="pr-2 pb-1">
                    <input className={`${inputClass} w-48`} value={e.name} onChange={(ev) => setEnd(i, { name: ev.target.value })} />
                  </td>
                  <td className="pr-2 pb-1">
                    <select className={inputClass} value={e.side ?? ''} onChange={(ev) => setEnd(i, { side: ev.target.value as SiteCableEnd['side'] })}>
                      <option value="">either</option>
                      <option value="head">head</option>
                      <option value="tail">tail</option>
                    </select>
                  </td>
                  <td className="pr-2 pb-1">
                    <select className={inputClass} value={e.phases} onChange={(ev) => setEnd(i, { phases: Number(ev.target.value) as 1 | 3 })}>
                      <option value={1}>1</option>
                      <option value={3}>3</option>
                    </select>
                  </td>
                  <td className="pb-1">
                    <Button size="xs" variant="ghost" onClick={() => setEnds(ends.filter((_, k) => k !== i))}>
                      Remove
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <Button size="xs" variant="soft" className="mt-1" onClick={() => setEnds([...ends, { external_id: '', name: '', side: '', phases: 1 }])}>
            Add a cable end
          </Button>
        </div>
        {error && <ErrorBanner onClose={() => setError(null)}>{error}</ErrorBanner>}
      </div>
    </Card>
  );
}
