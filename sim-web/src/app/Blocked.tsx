import { useState } from 'react';
import { Button } from '../components/ui';
import { useSite } from './SiteLayout';
import { renewToken } from './UserBar';

const WORDS = {
  signed_out: {
    title: 'Signed out',
    text: 'Your token has expired or there is none: get a new token to go on. What is on screen may be out of date.',
    look: 'border-error-300 bg-error-50 text-error-800 dark:border-error-500/40 dark:bg-error-500/15 dark:text-error-200',
  },
  unreachable: {
    title: 'Cannot reach the server',
    text: 'Trying again… What is on screen may be out of date.',
    look: 'border-warning-300 bg-warning-50 text-warning-800 dark:border-warning-500/40 dark:bg-warning-500/15 dark:text-warning-200',
  },
} as const;

/** What to do about it: a new token, or try now. */
function Act({ user, kind }: { user: string; kind: 'signed_out' | 'unreachable' }) {
  const d = useSite();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const act = async () => {
    setBusy(true);
    setError(null);
    try {
      if (kind === 'signed_out') await renewToken(user);
      else d.reconnect();
    } catch {
      // The code and address stay out of it: say what to do.
      setError(kind === 'signed_out' ? 'Could not get a new token: the server did not answer. Try again in a moment.' : 'Still no answer: trying again.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Button size="sm" variant={kind === 'signed_out' ? 'danger' : 'secondary'} loading={busy} onClick={() => void act()}>
        {kind === 'signed_out' ? 'Get a new token' : 'Try now'}
      </Button>
      {error && <p className="mt-1 text-xs break-words">{error}</p>}
    </>
  );
}

/**
 * The banner on every site page while the app cannot show the site as it is now (signed out, or
 * the server cannot be reached): what happened and what to do, above whatever is still on screen.
 */
export function BlockedBanner({ user }: { user: string }) {
  const { blocked } = useSite();
  if (!blocked) return null;
  const w = WORDS[blocked];
  return (
    <div role="alert" className={`mb-3 flex flex-wrap items-center gap-3 rounded-xl border px-3.5 py-2.5 text-sm break-words ${w.look}`}>
      <div className="min-w-0 flex-1">
        <b>{w.title}</b>
        <span className="block text-xs">{w.text}</span>
      </div>
      <Act user={user} kind={blocked} />
    </div>
  );
}

/**
 * In place of the site's board or device list when there is no state to show: nothing is drawn that
 * would look like real state ("0 installed", every device free). `loading`: not read yet.
 */
export function BlockedBox({ user, loading }: { user: string; loading?: boolean }) {
  const { blocked } = useSite();
  if (!blocked)
    return loading ? <p className="rounded-xl border border-dashed border-gray-300 p-6 text-center text-sm text-gray-500 dark:border-gray-700 dark:text-gray-400">Reading the site…</p> : null;
  const w = WORDS[blocked];
  return (
    <div className={`rounded-xl border p-5 text-center text-sm ${w.look}`}>
      <b className="block text-base">{w.title}</b>
      <p className="mt-1 mb-3">{blocked === 'signed_out' ? 'Get a new token to see this site and install or run.' : 'The site is shown again as soon as the server answers.'}</p>
      <Act user={user} kind={blocked} />
    </div>
  );
}
