import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { errorText, sim } from '../../api/client';
import type { Site } from '../../api/types';
import { useAppUser } from '../../app/UserBar';
import { Card, ErrorBanner, Spinner } from '../../components/ui';

/** The app after signing in: choose the site you are working at (the sites you are a member of). */
export default function SitesListPage() {
  const { user = '' } = useParams();
  const { appUser } = useAppUser(user);
  const [sites, setSites] = useState<Site[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    sim
      .sites(user)
      .then(setSites)
      .catch((e) => setError(errorText(e)));
  }, [user]);
  return (
    <div className="mx-auto max-w-md space-y-4">
      <div>
        <h1 className="text-xl font-semibold text-gray-900 dark:text-white">Hello, {appUser?.name ?? user}</h1>
        <p className="text-sm text-gray-500 dark:text-gray-400">Choose the site you are working at</p>
      </div>
      {error && <ErrorBanner onClose={() => setError(null)}>{error}</ErrorBanner>}
      {sites === null && !error && <Spinner />}
      {sites?.length === 0 && (
        <Card>
          <p className="text-sm text-gray-500">
            You are not a member of any site. Add {user} to a site in the simulator (Sites → a site → Settings), then sign in again.
          </p>
        </Card>
      )}
      <div className="space-y-2">
        {sites?.map((s) => (
          <Link
            key={s.external_id}
            to={`/app/u/${encodeURIComponent(user)}/sites/${encodeURIComponent(s.external_id)}`}
            className="flex items-center gap-3 rounded-xl border border-gray-200 bg-white px-4 py-3 hover:border-brand-400 dark:border-gray-800 dark:bg-gray-900"
          >
            <span className="font-medium text-gray-900 dark:text-white">{s.name}</span>
            <span className="font-mono text-xs text-gray-500">{s.external_id}</span>
            <span className="ml-auto text-gray-400">›</span>
          </Link>
        ))}
      </div>
    </div>
  );
}
