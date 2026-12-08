/**
 * The build this simulator is: "Sim 0.1.0 · 9aea838" from the image build's VITE_APP_VERSION and
 * VITE_APP_REVISION (make image), "Sim dev" otherwise, as the portal says "Portal …". `short` is the
 * folded sidebar's: the version alone ("0.1.0", or "dev").
 */
export function simVersion(env: { VITE_APP_VERSION?: string; VITE_APP_REVISION?: string } = import.meta.env): { full: string; short: string } {
  const v = env.VITE_APP_VERSION?.trim();
  const r = env.VITE_APP_REVISION?.trim();
  if (!v) return { full: 'Sim dev', short: 'dev' };
  return { full: r ? `Sim ${v} · ${r}` : `Sim ${v}`, short: v };
}
