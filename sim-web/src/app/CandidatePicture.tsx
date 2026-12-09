/**
 * A run that could not tell (or not which phase goes where): this tail on the right, each head it
 * could be on at the left, an orange dashed line to each, as the map draws them when the tail is
 * picked. With one head that fits another tail as well, that tail under this one, a grey dashed
 * line to the head ("fits as well"). Drawn at the sheet's top, so the lines are seen even where the
 * sheet covers the map.
 */
export function CandidatePicture({ tail, heads, rival }: { tail: string; heads: string[]; rival?: string | null }) {
  if (!heads.length) return null;
  const RH = 26;
  const GAP = 8;
  const rows = Math.max(heads.length, rival ? 2 : 1);
  const H = rows * RH + (rows - 1) * GAP;
  const y = (i: number) => i * (RH + GAP);
  const tailY = rival ? 0 : (H - RH) / 2;
  const box = 'stroke-[1.5]';
  return (
    <svg viewBox={`0 0 320 ${H}`} className="block w-full" style={{ maxHeight: H }} role="img" aria-label={`${tail}: maybe on ${heads.join(' or ')}`}>
      {heads.map((h, i) => (
        <path
          key={`l${h}`}
          d={`M112,${y(i) + RH / 2} C160,${y(i) + RH / 2} 160,${tailY + RH / 2} 208,${tailY + RH / 2}`}
          fill="none"
          className="stroke-warning-500"
          strokeWidth={2}
          strokeDasharray="5 4"
        />
      ))}
      {rival && (
        <path
          d={`M112,${RH / 2} C160,${RH / 2} 160,${y(1) + RH / 2} 208,${y(1) + RH / 2}`}
          fill="none"
          className="stroke-gray-400 dark:stroke-gray-500"
          strokeWidth={1.6}
          strokeDasharray="3 4"
        />
      )}
      {heads.map((h, i) => (
        <g key={h}>
          <rect x={1} y={y(i) + 1} width={110} height={RH - 2} rx={6} className={`fill-brand-50 stroke-brand-500 dark:fill-brand-500/15 ${box}`} />
          <text x={56} y={y(i) + RH / 2 + 4} textAnchor="middle" className="fill-gray-900 text-[12px] font-semibold dark:fill-white">
            {h}
          </text>
        </g>
      ))}
      <rect x={209} y={tailY + 1} width={110} height={RH - 2} rx={6} className={`fill-orange-50 stroke-warning-500 dark:fill-warning-500/15 ${box}`} />
      <text x={264} y={tailY + RH / 2 + 4} textAnchor="middle" className="fill-gray-900 text-[12px] font-semibold dark:fill-white">
        {tail}
      </text>
      {rival && (
        <g>
          <rect x={209} y={y(1) + 1} width={110} height={RH - 2} rx={6} className={`fill-white stroke-gray-300 dark:fill-gray-900 dark:stroke-gray-600 ${box}`} />
          <text x={264} y={y(1) + RH / 2 + 4} textAnchor="middle" className="fill-gray-600 text-[11px] dark:fill-gray-300">
            {rival} · fits as well
          </text>
        </g>
      )}
    </svg>
  );
}
