import { CopyButton } from '../components/ui/CopyButton';
import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { sim } from '../api/client';
import type { Site, SiteDomain } from '../api/types';
import { Badge, inputClass, Spinner } from '../components/ui';
import { useSim } from '../context/SimContext';
import { useSources } from '../context/useSources';
import { SiteRuns } from './site/SiteRuns';
import { SiteSummary } from './site/SiteSummary';
import { Workspace } from './site/Workspace';

export type SiteTab = 'summary' | 'workspace' | 'runs';

/**
 * One site (design §6, §10), the right side of the Sites page: name, id and domain, then tabs.
 * Summary (first): what is on the site and how its runs went; Workspace: the terminals really on
 * the site and the lines on them (the simulator's); Runs: its runs with the simulator's verdicts.
 * switcher: the name is a list of the sites to switch to (the site list is folded away).
 */
export function SiteDetail({
  site,
  sites,
  tab,
  switcher,
  onShowList,
  onSwitch,
  onSaved,
  onDeleted,
}: {
  site: Site;
  sites: Site[];
  tab: SiteTab;
  switcher: boolean;
  /** With switcher: show the folded-away site list. */
  onShowList?: () => void;
  onSwitch: (id: string) => void;
  onSaved: (s: Site) => void;
  onDeleted: () => void;
}) {
  const id = site.external_id;
  const [, setParams] = useSearchParams();
  const [domain, setDomain] = useState<SiteDomain | null>(null);
  const { sources } = useSources();
  const { devices, me } = useSim();
  const deviceList = useMemo(() => [...devices.values()], [devices]);

  useEffect(() => {
    sim
      .siteDomain(id)
      .then(setDomain)
      .catch(() => setDomain(null));
  }, [id]);

  // As the portal's site tabs: only the chosen one bold, its underline on the divider.
  const tabClass = (on: boolean) =>
    [
      '-mb-px cursor-pointer px-3 py-2 text-sm whitespace-nowrap',
      on ? 'border-b-2 border-brand-500 font-medium text-brand-600 dark:text-brand-400' : 'text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200',
    ].join(' ');

  return (
    <div className="rounded-2xl border border-gray-200 bg-white dark:border-gray-800 dark:bg-gray-900">
      <div className="flex flex-wrap items-center gap-3 px-4 pt-3.5 md:px-5">
        {switcher && onShowList && (
          <button
            type="button"
            title="Show the list of sites"
            onClick={onShowList}
            className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-gray-300 text-sm text-gray-600 hover:border-brand-500 hover:text-brand-600 dark:border-gray-700 dark:text-gray-300"
          >
            ☰
          </button>
        )}
        {switcher ? (
          <select className={`${inputClass} py-1 text-base font-semibold`} value={id} onChange={(e) => onSwitch(e.target.value)} aria-label="Site" title="Switch to another site">
            {sites.map((s) => (
              <option key={s.external_id} value={s.external_id}>
                {s.name || s.external_id}
              </option>
            ))}
          </select>
        ) : (
          <h2 className="text-lg font-semibold text-gray-900 dark:text-white">{site.name || id}</h2>
        )}
        {/* As the portal's site header: the id with a copy button, the config version, a link across. */}
        <span className="flex items-center gap-1 font-mono text-xs text-gray-500 dark:text-gray-400">
          {id}
          <CopyButton text={id} label="Copy site id" />
          {domain?.exists && <span>· config v{domain.config_version}</span>}
        </span>
        {domain === null || me?.target_ok === false ? (
          <Badge tone="error" title="mapper-server does not answer: what is shown may be out of date">
            Cannot reach mapper-server
          </Badge>
        ) : domain.exists ? (
          <Badge tone="success" title="The site is on the portal (it has devices)">
            On the portal · {domain.devices} device{domain.devices === 1 ? '' : 's'}
          </Badge>
        ) : (
          <Badge tone="gray" title="It is on the portal once the app installs its first device">
            Not on the portal yet
          </Badge>
        )}
        {domain?.exists && me?.portal_url && (
          <a className="ml-auto text-sm text-brand-600 hover:underline dark:text-brand-400" href={`${me.portal_url}/domains/${encodeURIComponent(id)}`} target="_blank" rel="noreferrer">
            Portal ↗
          </a>
        )}
      </div>
      <div className="mt-2 flex gap-1 overflow-x-auto overflow-y-hidden border-b border-gray-200 px-3 md:px-4 dark:border-gray-800">
        <button type="button" className={tabClass(tab === 'summary')} onClick={() => setParams({})}>
          Overview
        </button>
        <button type="button" className={tabClass(tab === 'workspace')} onClick={() => setParams({ tab: 'workspace' })}>
          Workspace
        </button>
        <button type="button" className={tabClass(tab === 'runs')} onClick={() => setParams({ tab: 'runs' })}>
          Runs
        </button>
      </div>
      <div className="p-4 md:p-5">
        {tab === 'summary' && <SiteSummary key={id} site={site} devices={deviceList} names={domain?.names} onSaved={onSaved} onDeleted={onDeleted} />}
        {tab === 'workspace' && (sources ? <Workspace key={id} site={site} sources={sources} devices={deviceList} onSaved={onSaved} /> : <Spinner />)}
        {tab === 'runs' && <SiteRuns site={site} />}
      </div>
    </div>
  );
}
