/**
 * Finding a device by what a person types: its name (contains, any case), or its MAC written any way:
 * dashes, colons and spaces are left out of both sides, so "0252350000F1", "02-52-35", "00:00:f1" and
 * "52350000" all find 02-52-35-00-00-F1. The MAC is still shown with its dashes.
 */
export const bareMac = (s: string) => s.toLowerCase().replace(/[-:\s]/g, '');

export function deviceMatches(query: string, d: { name?: string | null; mac: string }): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  if ((d.name ?? '').toLowerCase().includes(q)) return true;
  const bare = bareMac(q);
  return bare.length > 0 && bareMac(d.mac).includes(bare);
}
