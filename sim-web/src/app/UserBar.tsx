import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { errorText, sim } from '../api/client';
import type { AppUser } from '../api/types';

/** The user as the sim-server holds them, read again every 10 s (auto renew changes the token). */
export function useAppUser(user: string) {
  const [u, setU] = useState<AppUser | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(
    () =>
      sim
        .user(user)
        .then((v) => {
          setU(v);
          setError(null);
          return v;
        })
        .catch((e) => {
          setError(errorText(e));
          return null;
        }),
    [user],
  );
  useEffect(() => {
    void reload();
    const t = window.setInterval(() => void reload(), 10000);
    return () => window.clearInterval(t);
  }, [reload]);
  return { appUser: u, error, reload };
}

export function useNow(everyMs = 1000): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), everyMs);
    return () => window.clearInterval(t);
  }, [everyMs]);
  return now;
}

export function left(ms: number): string {
  if (ms <= 0) return 'expired';
  const s = Math.floor(ms / 1000);
  if (s >= 3600) return `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`;
  if (s >= 60) return `${Math.floor(s / 60)} min ${s % 60} s`;
  return `${s} s`;
}

export const RENEWED = 'sim:token-renewed';
/** A call was refused for the token (401); its detail is the user. */
export const SIGNED_OUT = 'sim:signed-out';

/** Runs `fn` after the user got a new token from the header menu (pages reconnect or reload). */
export function useTokenRenewed(fn: () => void) {
  useEffect(() => {
    window.addEventListener(RENEWED, fn);
    return () => window.removeEventListener(RENEWED, fn);
  }, [fn]);
}

/**
 * Who uses the app, in its top bar: the name; tapping it opens Sign out (as a real app has). The
 * token, Switch user and the portal are the simulator's: in the SIMULATOR panel beside the app.
 */
export function UserMenu({ user }: { user: string }) {
  const { appUser } = useAppUser(user);
  const nav = useNavigate();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [open]);

  return (
    <div ref={box} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex cursor-pointer items-center gap-1.5 rounded-full border border-gray-200 px-2.5 py-1 text-sm hover:bg-gray-50 dark:border-gray-700 dark:hover:bg-white/5"
      >
        <span className="font-medium text-gray-800 dark:text-gray-100">{appUser?.name ?? user}</span>
        <span className="text-xs text-gray-400">▾</span>
      </button>
      {open && (
        <div className="absolute right-0 top-full z-30 mt-2 w-52 rounded-xl border border-gray-200 bg-white p-3 text-sm shadow-lg dark:border-gray-700 dark:bg-gray-900">
          <div className="font-semibold text-gray-900 dark:text-white">{appUser?.name ?? user}</div>
          <button
            type="button"
            className="mt-2 w-full cursor-pointer rounded-lg border border-gray-200 px-2 py-1 text-left text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-200 dark:hover:bg-white/5"
            onClick={() => void sim.dropToken(user).finally(() => nav('/app'))}
          >
            Sign out
          </button>
        </div>
      )}
    </div>
  );
}
