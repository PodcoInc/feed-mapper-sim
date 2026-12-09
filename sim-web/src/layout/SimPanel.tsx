import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { errorText, sim } from '../api/client';
import { Badge, Button, inputClass } from '../components/ui';
import { AppMessages } from '../app/AppMessages';
import { useSimHints } from '../app/simHints';
import { left, RENEWED, useAppUser, useNow } from '../app/UserBar';
import { when } from '../app/results';
import { TtlSelect } from '../pages/UsersPage';

/** The app frame's size on a wide screen: a phone, a tablet, or all the room left of the panel. */
export type FrameSize = 'phone' | 'tablet' | 'wide';
export const FRAME_SIZE_KEY = 'feed_mapper_sim_app_size';
const SIZES: [FrameSize, string][] = [
  ['phone', 'Phone 390'],
  ['tablet', 'Tablet 768'],
  ['wide', 'Wide'],
];

const LINK = 'font-medium text-violet-700 hover:underline dark:text-violet-300';

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="border-b border-violet-100 px-4 py-2.5 text-sm dark:border-violet-500/20">
      <div className="mb-1 text-[11px] font-semibold tracking-wide text-violet-700 uppercase dark:text-violet-300">{label}</div>
      {children}
    </div>
  );
}

/** Who the app acts as, and their token: what the app's backend (the sim-server) holds. */
function Acting({ user }: { user: string }) {
  const { appUser, error, reload } = useAppUser(user);
  const now = useNow();
  const [busy, setBusy] = useState(false);
  const [renewError, setRenewError] = useState<string | null>(null);
  const t = appUser?.token;
  const ms = t ? Date.parse(t.expires_at) - now : 0;
  // A saved auto-renew user whose token could not be got: no token, not "expired" (why: renew_error).
  const none = !t || (!!t.renew_error && ms <= 0);
  const renew = async () => {
    setBusy(true);
    setRenewError(null);
    try {
      await sim.issueToken(user, {});
      await reload();
      window.dispatchEvent(new Event(RENEWED));
    } catch (e) {
      setRenewError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Row label="Acting as">
        <div className="flex items-center gap-2">
          <b className="text-gray-900 dark:text-white">{appUser?.name ?? user}</b>
          <span className="font-mono text-xs text-gray-500">{user}</span>
          <Link to="/app" className={`ml-auto text-xs ${LINK}`}>
            Switch user
          </Link>
        </div>
      </Row>
      <Row label="Token">
        <div className="flex flex-wrap items-center gap-1.5">
          {error && <Badge tone="error">{error}</Badge>}
          {appUser && none && (
            <Badge tone="error" title={t?.renew_error}>
              no token
            </Badge>
          )}
          {t && !none && (
            <Badge tone={ms <= 0 ? 'error' : ms < 120000 ? 'warning' : 'success'} title={`Expires at ${when(t.expires_at)}`}>
              {ms <= 0 ? 'expired' : `${left(ms)} left`}
            </Badge>
          )}
          {t?.auto_renew ? <Badge tone="brand">auto renew</Badge> : appUser && <Badge tone="gray">no auto renew</Badge>}
          <Button size="xs" variant={none || ms <= 0 ? 'primary' : 'soft'} className="ml-auto" loading={busy} onClick={() => void renew()}>
            Get a new token
          </Button>
        </div>
        {t?.renew_error && <p className="mt-1 text-xs text-error-600 dark:text-error-400">{t.renew_error}</p>}
        {renewError && <p className="mt-1 text-xs text-error-600 dark:text-error-400">{renewError}</p>}
      </Row>
    </>
  );
}

/** A new app user, made and signed in (the app's sign-in screen only picks one). */
function NewUser() {
  const nav = useNavigate();
  const [id, setId] = useState('');
  const [name, setName] = useState('');
  const [ttl, setTtl] = useState(3600);
  const [autoRenew, setAutoRenew] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const add = async () => {
    setBusy(true);
    setError(null);
    try {
      await sim.issueToken(id.trim(), { name: name.trim() || undefined, ttl_s: ttl, auto_renew: autoRenew });
      nav(`/app/u/${encodeURIComponent(id.trim())}/sites`);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Row label="App users">
      <div className="flex gap-2">
        <input className={`${inputClass} w-24`} placeholder="id, e.g. joe" value={id} onChange={(e) => setId(e.target.value)} />
        <input className={`${inputClass} min-w-0 flex-1`} placeholder="name" value={name} onChange={(e) => setName(e.target.value)} />
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-gray-600 dark:text-gray-300">
        Token lasts <TtlSelect value={ttl} onChange={setTtl} />
        <label className="flex cursor-pointer items-center gap-1">
          <input type="checkbox" checked={autoRenew} onChange={(e) => setAutoRenew(e.target.checked)} /> auto renew
        </label>
        <Button size="xs" className="ml-auto" disabled={!id.trim()} loading={busy} onClick={() => void add()}>
          Add and sign in
        </Button>
      </div>
      {error && <p className="mt-1 text-xs text-error-600 dark:text-error-400">{error}</p>}
      <p className="mt-2 text-xs">
        <Link to="/users" className={LINK}>
          Every app user, token time, auto renew: Simulator → App users
        </Link>
      </p>
    </Row>
  );
}

/**
 * The SIMULATOR panel, beside the app and never inside it: who the app acts as and their token, this
 * run in the portal, links to the simulator's devices and site, the notes the app's pages leave for
 * the simulator user, and the app's WebSocket messages. Every portal link of the app's area is here.
 */
export function SimPanel({
  user,
  site,
  run,
  portal,
  onClose,
  size,
  setSize,
}: {
  user?: string;
  site?: string;
  run?: string | null;
  portal?: string;
  onClose?: () => void;
  /** The frame's size (wide screens only; a phone shows the app full screen). */
  size?: FrameSize;
  setSize?: (v: FrameSize) => void;
}) {
  const hints = useSimHints();
  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden rounded-2xl border-2 border-violet-300 bg-white dark:border-violet-500/50 dark:bg-gray-900">
      <div className="flex items-center gap-2 bg-violet-600 px-4 py-2 text-white">
        <b className="tracking-wider">SIMULATOR</b>
        <span className="text-xs text-violet-100">beside the app, never inside it</span>
        <Link to="/sites" className="ml-auto text-xs font-semibold whitespace-nowrap text-white hover:underline">
          ‹ Simulator
        </Link>
        {onClose && (
          <button type="button" aria-label="Close" onClick={onClose} className="cursor-pointer px-1 text-xl leading-none text-white">
            ×
          </button>
        )}
      </div>
      <div className="shrink-0 overflow-y-auto" style={{ maxHeight: user ? '55%' : undefined }}>
        {size && setSize && (
          <div className="hidden lg:block">
            <Row label="Screen size">
              <div className="inline-flex overflow-hidden rounded-lg border border-violet-300 dark:border-violet-500/50" role="group" aria-label="Screen size">
                {SIZES.map(([v, label]) => (
                  <button
                    key={v}
                    type="button"
                    aria-pressed={size === v}
                    onClick={() => setSize(v)}
                    className={[
                      'cursor-pointer px-3 py-1 text-xs font-semibold',
                      size === v ? 'bg-violet-600 text-white' : 'bg-white text-violet-700 hover:bg-violet-50 dark:bg-gray-900 dark:text-violet-300 dark:hover:bg-violet-500/10',
                    ].join(' ')}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </Row>
          </div>
        )}
        {user ? <Acting user={user} /> : <NewUser />}
        {run && portal && (
          <Row label="This run">
            <a href={`${portal}/runs/${run}`} target="_blank" rel="noreferrer" className={LINK} title="Its waveforms, scores and match graph">
              Open in portal ↗
            </a>
          </Row>
        )}
        {site && (
          <Row label="Devices, clamps, wiring">
            <a href="/devices" target="_blank" rel="noreferrer" className={LINK}>
              Simulator → Devices ↗
            </a>
            <span className="text-gray-400"> · </span>
            <a href={`/sites/${encodeURIComponent(site)}`} target="_blank" rel="noreferrer" className={LINK}>
              This site&apos;s workspace ↗
            </a>
          </Row>
        )}
        {hints.map((h, i) => (
          <Row key={i} label="Note">
            <p className="text-gray-700 dark:text-gray-200">{h.text}</p>
            {h.links?.map((l) => (
              <a key={l.href} href={l.href} target="_blank" rel="noreferrer" className={`mt-1 block text-xs ${LINK}`}>
                {l.label}
              </a>
            ))}
          </Row>
        ))}
      </div>
      {user && <AppMessages user={user} site={site} />}
    </div>
  );
}
