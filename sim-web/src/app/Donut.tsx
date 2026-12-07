/** A ring of parts (each a count and a colour), the total in the middle: a run's tails, a site's tails. */
export function Donut({
  parts,
  total,
  label,
  className = 'size-24',
}: {
  parts: { k: string; n: number; color: string; label: string }[];
  total: number;
  /** Under the total (e.g. "tails"); none on a small ring. */
  label?: string;
  className?: string;
}) {
  const R = 40;
  const C = 2 * Math.PI * R;
  let at = 0;
  return (
    <svg viewBox="0 0 100 100" className={`${className} shrink-0`} role="img" aria-label={parts.filter((p) => p.n).map((p) => `${p.label} ${p.n}`).join(', ')}>
      <circle cx={50} cy={50} r={R} fill="none" strokeWidth={14} className="stroke-gray-100 dark:stroke-gray-800" />
      {total > 0 &&
        parts
          .filter((p) => p.n)
          .map((p) => {
            const len = (p.n / total) * C;
            const el = (
              <circle
                key={p.k}
                cx={50}
                cy={50}
                r={R}
                fill="none"
                stroke={p.color}
                strokeWidth={14}
                strokeDasharray={`${Math.max(0, len - 1.5)} ${C - Math.max(0, len - 1.5)}`}
                strokeDashoffset={-at}
                transform="rotate(-90 50 50)"
              />
            );
            at += len;
            return el;
          })}
      <text x={50} y={label ? 49 : 58} textAnchor="middle" fontSize={label ? 20 : 26} fontWeight={700} className="fill-gray-900 dark:fill-white">
        {total}
      </text>
      {label && (
        <text x={50} y={64} textAnchor="middle" fontSize={10} className="fill-gray-500 dark:fill-gray-400">
          {label}
        </text>
      )}
    </svg>
  );
}
