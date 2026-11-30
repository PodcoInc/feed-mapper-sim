import type { CableEnd, DeviceView, Issue } from '../api/app';
import { HeadIcon, TailIcon } from '../pages/site/Workspace';
import { endBox, idleBox } from './cableEnd';
import { chColor } from './channels';
import { type Status, STATUS, StatusChip } from './StatusChip';

/**
 * A cable end as a card, the same on the app's Map and Results: its icon and name, a status chip and
 * a tag when the tail is yours on the first line; then its device (online or not), whose tail it is
 * when not yours, and its CT model; then each channel's current. One without a device shows only its
 * name and `action` (e.g. "+ Install").
 */
export function CableEndCard({
  side,
  name,
  id,
  end,
  device,
  user,
  status,
  issues = [],
  action,
  selected = false,
  faded = false,
  onClick,
}: {
  side: 'head' | 'tail';
  name: string;
  /** Its cable end id, for the lines drawn to it (`data-end`). */
  id: string;
  /** Its configuration (device, channels and CTs, owner); none when no device is on it. */
  end?: CableEnd;
  /** The device's live state: online, name, each channel's current. */
  device?: DeviceView;
  /** Who is looking: their own tail gets the tag. */
  user: string;
  status?: Status | null;
  /** The device's warnings: a ⚠ with them on hover. */
  issues?: Issue[];
  /** Beside the name when no device is on it, e.g. "+ Install". */
  action?: React.ReactNode;
  selected?: boolean;
  faded?: boolean;
  onClick?: () => void;
}) {
  const Tag = onClick ? 'button' : 'div';
  const look = [
    'mb-2.5 block w-full text-left shadow-sm',
    onClick ? 'cursor-pointer hover:shadow-md' : '',
    selected ? 'ring-2 ring-brand-400' : '',
    faded ? 'opacity-50' : '',
  ].join(' ');
  if (!end)
    return (
      <Tag type={onClick ? 'button' : undefined} data-end={id} onClick={onClick} className={`${look} px-3 py-2 ${idleBox(side)}`}>
        <div className="flex items-center gap-1.5">
          <span className="text-sm font-semibold text-gray-500 dark:text-gray-400">{name}</span>
          {status && <StatusChip status={status} className="!px-1.5 !py-0 text-[10px]" />}
          <span className="ml-auto shrink-0">{action}</span>
        </div>
        <div className="mt-1 text-[11px] text-gray-500 dark:text-gray-400">no device yet</div>
      </Tag>
    );
  const mine = isMine(end, user);
  return (
    <Tag
      type={onClick ? 'button' : undefined}
      data-end={id}
      onClick={onClick}
      title={issues.map((w) => `${w.kind}${w.channels ? ` ch${w.channels.join(',')}` : ''}`).join('\n') || undefined}
      className={`${look} overflow-hidden ${endBox(side)}`}
    >
      <div className="flex items-center gap-1.5 px-2.5 pt-1.5">
        {side === 'head' ? <HeadIcon /> : <TailIcon />}
        <b className="shrink-0 text-sm">{name}</b>
        {issues.length > 0 && <span className="text-warning-500">⚠</span>}
        <span className="ml-auto" />
        {status && <StatusChip status={status} className="!px-1.5 !py-0 text-[10px]" />}
        {mine && <MineTag />}
      </div>
      <div className="px-2.5 pt-0.5 pb-1.5">
        <EndInfoLine end={end} device={device} user={user} />
        <Amps chans={end.channels.map((c) => ({ ch: c.channel, a: device?.channels.find((x) => x.channel === c.channel)?.rms_a ?? null }))} />
      </div>
    </Tag>
  );
}

/** A tail that is this user's own (theirs to run and settle). */
export const isMine = (end: CableEnd | undefined, user: string) => !!end && end.side === 'tail' && !!end.user && end.user.id === user;

/**
 * A cable end's second line, wherever it is drawn as a card: its device (a dot, green when online),
 * whose tail it is when not yours, and the CT model of its channels.
 */
export function EndInfoLine({ end, device, user }: { end: CableEnd; device?: DeviceView; user: string }) {
  const other = end.side === 'tail' && end.user && end.user.id !== user;
  const model = [...new Set(end.channels.map((c) => c.ct).filter(Boolean))].join(', ');
  return (
    <div
      className="flex min-w-0 items-center gap-1 truncate text-[11px] text-gray-600 dark:text-gray-300"
      title={`Device ${device?.name ?? ''} ${end.device_id}: ${device?.online ? 'online' : 'offline'}`}
    >
      <span className={['h-1.5 w-1.5 shrink-0 rounded-full', device?.online ? 'bg-success-500' : 'border border-gray-400'].join(' ')} />
      <span className="truncate">
        {device?.name ?? end.device_id.slice(-5)}
        {device && !device.online && ' · offline'}
        {other && ` · ${end.user?.name ?? end.user?.id}`}
        {/* The CT model chosen for its channels (one, as a rule). */}
        {model && (
          <>
            {' · '}
            <span className="font-mono">{model}</span>
          </>
        )}
      </span>
    </div>
  );
}

/** Each channel's current: "ch1 25.9 A", or one value a channel in its colour. */
function Amps({ chans }: { chans: { ch: number; a: number | null }[] }) {
  const v = (a: number | null) => (a === null ? '—' : a.toFixed(1));
  if (chans.length === 1)
    return (
      <div className="mt-0.5 font-mono text-xs">
        <span style={{ color: chColor(chans[0].ch) }}>ch{chans[0].ch}</span> <span className="text-gray-800 dark:text-gray-100">{v(chans[0].a)} A</span>
      </div>
    );
  return (
    <div className="mt-0.5 truncate font-mono text-[11px]" title={chans.map((c) => `ch${c.ch} ${v(c.a)} A`).join(' · ')}>
      {chans.map((c) => (
        <span key={c.ch} className="mr-1.5" style={{ color: chColor(c.ch) }}>
          {v(c.a)}
        </span>
      ))}
      <span className="text-gray-800 dark:text-gray-100">A</span>
    </div>
  );
}

/** A tag in a tail's corner: it is yours (on your device; you run its tests and settle its results). */
export function MineTag() {
  return (
    <span
      title="Your tail: it is on your device, you run its tests and settle its results"
      aria-label="Your tail"
      className="inline-grid size-5 shrink-0 place-items-center rounded-full bg-brand-500/15 text-brand-600 dark:text-brand-300"
    >
      <svg viewBox="0 0 16 16" className="size-3" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" aria-hidden>
        <circle cx="8" cy="5.5" r="2.5" />
        <path d="M3 14c.6-2.6 2.6-4 5-4s4.4 1.4 5 4" />
      </svg>
    </span>
  );
}

/** What the lines between heads and tails mean, under the Map and the Results. */
export function LineLegend({ extra }: { extra?: string }) {
  return (
    <div className="flex flex-wrap gap-x-4 text-xs text-gray-500 dark:text-gray-400">
      <span>
        <span style={{ color: STATUS.matched.color }}>━</span> matched
      </span>
      <span>
        <span style={{ color: STATUS.to_confirm.color }}>╌</span> to confirm
      </span>
      <span>
        <span style={{ color: STATUS.conflict.color }}>━</span> conflict
      </span>
      {extra && <span>{extra}</span>}
    </div>
  );
}

/**
 * A cable end in a line of text (a run's card): its name in a small tag shaped as its card is, a head
 * square with a blue stripe on the left, a tail round with an orange stripe on the right. `unsure`:
 * a dashed outline (the heads a run could not choose between).
 */
export function EndPill({ side, name, unsure = false }: { side: 'head' | 'tail'; name: string; unsure?: boolean }) {
  return (
    <span
      className={[
        'inline-flex max-w-full shrink-0 items-center gap-1 px-1.5 py-px text-xs font-semibold text-gray-800 dark:text-gray-100',
        side === 'head'
          ? 'rounded border border-l-[3px] border-brand-500 bg-brand-500/10'
          : 'rounded-full border border-r-[3px] border-warning-500 bg-warning-500/10',
        unsure ? '!border-dashed' : '',
      ].join(' ')}
    >
      {side === 'head' ? <HeadIcon /> : <TailIcon />}
      <span className="truncate">{name}</span>
    </span>
  );
}
