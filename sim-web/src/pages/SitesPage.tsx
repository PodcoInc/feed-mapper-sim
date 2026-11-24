import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { errorText, sim } from '../api/client';
import type { Site, SiteDomain } from '../api/types';
import { Badge, Button, Card, ErrorBanner, inputClass, Spinner } from '../components/ui';

/**
 * The app backend's sites (design §6): external id, name, which app users may enter; open one for
 * its cable ends and their wires. Making a site does not call mapper-server: its domain appears
 * when the first device is assigned.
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
        <Card>
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-gray-500 dark:text-gray-400">
                <th className="pr-4 pb-1 font-medium">Site</th>
                <th className="pr-4 pb-1 font-medium">Members</th>
                <th className="pr-4 pb-1 font-medium">Cable ends</th>
                <th className="pb-1 font-medium">On mapper-server</th>
              </tr>
            </thead>
            <tbody>
              {sites.map((s) => (
                <SiteRow key={s.external_id} site={s} />
              ))}
            </tbody>
          </table>
        </Card>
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

function SiteRow({ site }: { site: Site }) {
  const [domain, setDomain] = useState<SiteDomain | null>(null);
  useEffect(() => {
    sim
      .siteDomain(site.external_id)
      .then(setDomain)
      .catch(() => setDomain(null));
  }, [site.external_id]);
  const heads = site.cable_ends.filter((e) => e.side === 'head').length;
  const tails = site.cable_ends.filter((e) => e.side === 'tail').length;
  return (
    <tr className="border-t border-gray-100 dark:border-gray-800">
      <td className="py-2 pr-4">
        <Link to={`/sites/${encodeURIComponent(site.external_id)}`} className="font-medium text-brand-600 hover:underline dark:text-brand-400">
          {site.name}
        </Link>{' '}
        <span className="font-mono text-xs text-gray-500">{site.external_id}</span>
      </td>
      <td className="py-2 pr-4">{site.members.join(', ') || '—'}</td>
      <td className="py-2 pr-4">
        {heads} head{heads === 1 ? '' : 's'} · {tails} tail{tails === 1 ? '' : 's'}
        {site.cable_ends.length > heads + tails ? ` · ${site.cable_ends.length - heads - tails} either` : ''}
      </td>
      <td className="py-2">
        {domain === null ? (
          <Badge tone="gray">?</Badge>
        ) : domain.exists ? (
          <Badge tone="success">
            domain · {domain.devices} device{domain.devices === 1 ? '' : 's'}
          </Badge>
        ) : (
          <Badge tone="warning">no domain yet</Badge>
        )}
      </td>
    </tr>
  );
}
