/**
 * "Sim 0.1.0 · 9aea838" from VITE_APP_VERSION / VITE_APP_REVISION (make image), else "Sim dev", as the
 * portal's "Portal …". `short`: the version alone, for the folded sidebar.
 */
export function simVersion(env: { VITE_APP_VERSION?: string; VITE_APP_REVISION?: string } = import.meta.env): { full: string; short: string } {
  const v = env.VITE_APP_VERSION?.trim();
  const r = env.VITE_APP_REVISION?.trim();
  if (!v) return { full: 'Sim dev', short: 'dev' };
  return { full: r ? `Sim ${v} · ${r}` : `Sim ${v}`, short: v };
}
