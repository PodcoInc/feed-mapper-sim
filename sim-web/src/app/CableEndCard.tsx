import { ColTitle } from '../components/ui/rules';
import { noDeviceTip, wireName } from './explain';
import { NoDeviceIcon } from './NoDeviceIcon';
import { PhaseChip } from './PhaseChip';
import type { CableEnd, DeviceView, Issue, UserRef } from '../api/app';
import { HeadIcon, TailIcon } from '../pages/site/Workspace';
import { endBox, idleBox } from './cableEnd';
import { chColor } from './channels';
import { type Status, STATUS, StatusChip } from './StatusChip';
import { WatchTag } from './WatchTag';
import { GoneChip, LineBadge, lineDash, strokeOf, type LineKey } from './lineStates';
import { noteClass, readingOf } from './reading';
import { useNow } from './UserBar';
import { issueSentence } from './startCheck';
import { ampsText } from './current';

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
  live = false,
  linked = [],
  wires = 0,
  phases,
  action,
  selected = false,
  ringed = false,
  faded = false,
  gone = null,
  later = null,
  statusDetail,
  note,
  noReading,
  kept,
  owner,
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
  /** Nothing of its own stands (not right, replaced, cleared): where it went, in place of the status. */
  gone?: LineKey | null;
  /** Its result was replaced but its run's suggestion still stands: a grey tag ("⇄ Replaced later") beside the status. */
  later?: LineKey | null;
  /** After the status, why (P3): "Cannot tell · no current". */
  statusDetail?: string;
  /** The device's warnings: a ⚠ with them on hover. */
  issues?: Issue[];
  /** Someone watches its device's current (`watched`): a WATCHING tag after its device. */
  live?: boolean;
  /** Its wires (L1…) with a line drawn to them: their ports are filled. */
  linked?: number[];
  /** Its cable's wires (L1…): its phases, or more when a line names a higher one; 0: not known. */
  wires?: number;
  /** Its cable's phases (1: its one wire is "L"). */
  phases?: number | null;
  /** Beside the name when no device is on it, e.g. "+ Install". */
  action?: React.ReactNode;
  selected?: boolean;
  /** A head the selected tail could be on (Cannot tell): an orange ring. */
  ringed?: boolean;
  faded?: boolean;
  /** One more line on the card: the heads a run could not choose between, or why it could not tell. */
  note?: React.ReactNode;
  /** The last run could not use this end's recording ("No current", "Above CT range", "No recording"): an orange ≈ chip. */
  noReading?: string | null;
  /** No device on it now, its result kept (its device was taken off, `at` when): the dashed slot. */
  kept?: { at: string | null };
  /** Whose tail it is, by its result (kept when no device is on it); else its configuration's. */
  owner?: UserRef | null;
  onClick?: () => void;
}) {
  // Its currents: from its device's last report, or live while watched.
  const now = useNow(10_000);
  const reading = readingOf(device, now);
  const Tag = onClick ? 'button' : 'div';
  const look = [
    'mb-2.5 block w-full text-left shadow-sm',
    onClick ? 'cursor-pointer hover:shadow-md' : '',
    selected ? 'ring-2 ring-brand-500 ring-offset-1 dark:ring-offset-gray-900' : ringed ? 'ring-2 ring-warning-500 ring-offset-1 dark:ring-offset-gray-900' : '',
    // Not tested: grey fill and edge over its colours (the chip says so too), not faded.
    faded ? '!border-gray-300 !bg-gray-100 dark:!border-gray-600 dark:!bg-gray-800' : '',
  ].join(' ');
  // Its device was taken off, its result stays: its own box and status, the no-device icon by its
  // name (its words on hover; the sheet explains). A device goes on with + Install on the site page.
  if (!end && kept)
    return (
      <Tag type={onClick ? 'button' : undefined} data-end={id} onClick={onClick} className={`${look} ${endBox(side)}`}>
        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 px-2.5 py-1.5">
          {side === 'head' ? <HeadIcon /> : <TailIcon />}
          <b className="shrink-0 text-sm">{name}</b>
          <NoDeviceIcon title={noDeviceTip(true)} />
          {/* Its phases, as on every card (the cable's, kept with no device on it). */}
          <PhaseChip phases={phases} />
          <span className="ml-auto" />
          {gone ? <GoneChip k={gone} className="shrink-0 !px-1.5 !py-0 text-[10px]" /> : status && <StatusChip status={status} className="shrink-0 !px-1.5 !py-0 text-[10px]" />}
          {action && <span className="shrink-0">{action}</span>}
        </div>
        {/* Whose tail, with no device on it too (by its result). */}
        {side === 'tail' && owner && (
          <div className="-mt-1 flex px-2.5 pb-1.5">
            <OwnerTag owner={owner} user={user} />
          </div>
        )}
        {/* Its cable's wires stay, with no device on them: the lines still reach their ports. */}
        {wires > 0 && (
          <div className="px-2.5 pb-1.5">
            <Amps title={noDeviceTip(true)} id={id} side={side} linked={linked} phases={phases} wires={wires} chans={[]} />
          </div>
        )}
      </Tag>
    );
  if (!end)
    return (
      <Tag type={onClick ? 'button' : undefined} data-end={id} onClick={onClick} className={`${look} px-3 py-2 ${idleBox(side)}`}>
        <div className="flex items-center gap-1.5">
          <span className="text-sm font-semibold text-gray-500 dark:text-gray-400">{name}</span>
          <PhaseChip phases={phases} />
          {gone ? <GoneChip k={gone} className="!px-1.5 !py-0 text-[10px]" /> : status && <StatusChip status={status} className="!px-1.5 !py-0 text-[10px]" />}
          {action && <span className="ml-auto shrink-0">{action}</span>}
        </div>
        <div className="mt-1 text-[11px] text-gray-500 dark:text-gray-400">no device yet</div>
      </Tag>
    );
  return (
    <Tag
      type={onClick ? 'button' : undefined}
      data-end={id}
      onClick={onClick}
      // Its warnings in words (as the Run button's line says them), on hover.
      title={issues.map((w) => issueSentence(w, () => name)).join('\n') || undefined}
      className={`${look} ${endBox(side)}`}
    >
      {/* First row: its mark, its name and its state (the chip goes under the name when the card
          is too narrow for both). Nothing on a card is cut to a few letters (M5). */}
      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 px-2.5 pt-1.5">
        {side === 'head' ? <HeadIcon /> : <TailIcon />}
        <b className="shrink-0 text-sm">{name}</b>
        <PhaseChip phases={end?.phases} />
        {issues.length > 0 && <span className="text-warning-500">⚠</span>}
        <span className="ml-auto" />
        {gone ? (
          <GoneChip k={gone} className="shrink-0 !px-1.5 !py-0 text-[10px]" />
        ) : (
          status && <StatusChip status={status} detail={statusDetail} className={`!px-1.5 !py-0 text-[10px] ${statusDetail ? 'min-w-0 !whitespace-normal' : 'shrink-0'}`} />
        )}
        {!gone && later && <GoneChip k={later} className="shrink-0 !px-1.5 !py-0 text-[10px]" />}
      </div>
      <div className="px-2.5 pt-0.5 pb-1.5">
        {/* Second row: whose tail, then its device and CT, on as many lines as they need. */}
        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
          <OwnerTag end={end} owner={owner} user={user} />
          <EndInfoLine end={end} device={device} wrap ct={false} />
          {live && <WatchTag state="watching" small />}
          {/* Offline is said on the device's line already. */}
          {reading.note?.tone === 'late' && (
            <span className={`min-w-0 text-[10px] ${noteClass(reading.note.tone)}`} title={reading.title}>
              {reading.note.text}
            </span>
          )}
        </div>
        {noReading && (
          <div className="mt-0.5">
            <span
              title="The last run could not compare it: lines to it may be missing"
              className="inline-flex items-center gap-1 rounded-full bg-warning-50 px-1.5 text-[10px] font-semibold text-warning-700 dark:bg-warning-500/15 dark:text-warning-400"
            >
              ≈ {noReading}
            </span>
          </div>
        )}
        {note && <div className="mt-0.5 text-[11px] leading-snug text-gray-700 dark:text-gray-200">{note}</div>}
        <Amps
          title={reading.title}
          id={id}
          side={side}
          linked={linked}
          phases={end.phases}
          wires={Math.max(wires, end.phases ?? end.channels.length)}
          // The device's channel on each wire: by its phase, else by order (as the server fills it).
          chans={end.channels.map((c, j) => ({ w: c.phase ?? j + 1, ch: c.channel, a: device?.channels.find((x) => x.channel === c.channel)?.rms_a ?? null }))}
        />
      </div>
    </Tag>
  );
}

/**
 * A cable end's second line, wherever it is drawn as a card: its device (a dot, green when online)
 * and the CT model of its channels (whose tail it is: the OwnerTag in the corner).
 */
/** `ct`: the CT model after the device (a map's card leaves it to the sheet: it would wrap). */
export function EndInfoLine({ end, device, wrap = false, ct = true }: { end: CableEnd; device?: DeviceView; wrap?: boolean; ct?: boolean }) {
  const model = ct ? [...new Set(end.channels.map((c) => c.ct).filter(Boolean))].join(', ') : '';
  return (
    <div
      // `wrap`: on a map's card, never cut: a long device name goes on to a second line.
      className={['flex min-w-0 items-center gap-1 text-[11px] text-gray-600 dark:text-gray-300', wrap ? '' : 'truncate'].join(' ')}
      title={`Device ${device?.name ?? ''} ${end.device_id}: ${device?.online ? 'online' : 'offline'}`}
    >
      <span className={['h-1.5 w-1.5 shrink-0 rounded-full', device?.online ? 'bg-success-500' : 'border border-gray-400'].join(' ')} />
      <span className={wrap ? 'min-w-0 break-words' : 'truncate'}>
        {device?.name ?? end.device_id.slice(-5)}
        {device && !device.online && (
          <>
            {' · '}
            <span className="font-medium text-error-600 dark:text-error-400">Offline</span>
          </>
        )}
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

/**
 * Each of its cable's wires on a row of its own (L1…, "L" on one phase) in its colour: the device's
 * channel on it and its current when a device is on it ("—" when none), and its port on the card's
 * edge facing the other side (a head's right, a tail's left), a ring in the wire's colour; filled
 * when a line is drawn to it.
 */
function Amps({
  title,
  id,
  side,
  linked,
  phases,
  wires,
  chans,
}: {
  /** How current the numbers are (readingOf). */
  title: string;
  id: string;
  side: 'head' | 'tail';
  linked: number[];
  phases?: number | null;
  wires: number;
  /** The device's channels: `w` the wire each is on. */
  chans: { w: number; ch: number; a: number | null }[];
}) {
  // Out past the padding (10px) and the border (1.5px), centred on the card's edge.
  const edge = 'calc(-0.625rem - 1.5px - 6px)';
  return (
    <div className="mt-0.5 min-w-0 flex-1 font-mono text-[11px]">
      {Array.from({ length: wires }, (_, i) => i + 1).map((w) => {
        const on = linked.includes(w);
        const c = chans.find((x) => x.w === w);
        return (
          <div key={w} className="relative flex h-5 items-center gap-1.5">
            <span
              data-ch={`${id}|${w}`}
              className="absolute top-1/2 h-3 w-3 -translate-y-1/2 rounded-full border-[2.5px] bg-white dark:bg-gray-900"
              style={{ borderColor: chColor(w), [side === 'head' ? 'right' : 'left']: edge, ...(on ? { background: chColor(w) } : {}) }}
            />
            <span className="w-5 font-semibold" style={{ color: chColor(w) }}>
              {wireName(w, phases)}
            </span>
            {c && <span className="text-gray-500 dark:text-gray-400">ch{c.ch}</span>}
            <span className="ml-auto text-gray-800 dark:text-gray-100" title={title}>{!c || c.a === null ? '—' : `${ampsText(c.a)} A`}</span>
          </div>
        );
      })}
    </div>
  );
}

/**
 * A line's wire pairs; when the result has none and each end has one wire (1-phase), the one pair
 * there can be, so the line still joins the two ports.
 */
export function fillPairs(pairs: number[][] | null, headWires: number, tailWires: number): number[][] | null {
  if (pairs?.length) return pairs;
  return headWires === 1 && tailWires === 1 ? [[1, 1]] : null;
}

/** Each cable end's wires (L1…) with a line drawn to them, from the lines of a board. */
export function linkedChannels(lines: { head: string; tail: string; pairs: number[][] | null }[]): Map<string, number[]> {
  const m = new Map<string, number[]>();
  const add = (id: string, ch: number) => m.set(id, [...(m.get(id) ?? []), ch]);
  for (const l of lines)
    for (const [h, t] of l.pairs ?? []) {
      add(l.head, h);
      add(l.tail, t);
    }
  return m;
}

/**
 * A tail's owner on its card (and its sheet): your own tail solid in the brand colour, "● Yours"; someone
 * else's their name on grey. Heads have no owner. `owner`, when given (null too), wins over `end.user`:
 * the results' owner, kept after its device is taken off.
 */
export function OwnerTag({ end, owner, user }: { end?: Pick<CableEnd, 'side' | 'user'>; owner?: UserRef | null; user: string }) {
  const who = owner !== undefined ? owner : end?.user;
  if ((end && end.side !== 'tail') || !who) return null;
  const mine = who.id === user;
  const name = who.name ?? who.id;
  if (mine)
    return (
      <span
        title="Your tail: you run its tests and settle its results"
        className="inline-flex max-w-full min-w-0 items-center gap-1 rounded-full bg-brand-600 px-1.5 py-px text-[10.5px] font-semibold whitespace-nowrap text-white dark:bg-brand-500"
      >
        <span className="size-1.5 shrink-0 rounded-full bg-white" aria-hidden />
        <span className="truncate">Yours</span>
      </span>
    );
  return (
    <span
      title={`${name}'s tail: ${name} runs its tests and settles its results`}
      className="inline-flex max-w-full min-w-0 items-center gap-1 rounded-full bg-gray-500/15 px-1.5 py-px text-[10.5px] font-semibold whitespace-nowrap text-gray-600 dark:text-gray-300"
    >
      <svg viewBox="0 0 16 16" className="size-3 shrink-0" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" aria-hidden>
        <circle cx="8" cy="5.5" r="2.5" />
        <path d="M3 14c.6-2.6 2.6-4 5-4s4.4 1.4 5 4" />
      </svg>
      <span className="truncate">{name}</span>
    </span>
  );
}

/** Above a board's column: "Heads" or "Tails", and that its cards show each channel's current. */
export function ColumnTitle({ children, right }: { children: string; right?: React.ReactNode }) {
  return (
    <ColTitle main={children} sub="current now" subTitle="Each channel's current now, as its device last reported it (a run's own currents are in its sheet)" className="mb-2" right={right} />
  );
}

/**
 * A cable end in a line of text (a run's card): its name in a small tag shaped as its card is, a head
 * square with a blue stripe on the left, a tail round with an orange stripe on the right. `unsure`:
 * a grey edge (the heads a run could not choose between; no dashes, rule 7).
 */
export function EndPill({ side, name, unsure = false }: { side: 'head' | 'tail'; name: string; unsure?: boolean }) {
  return (
    <span
      className={[
        'inline-flex max-w-full shrink-0 items-center gap-1 px-1.5 py-px text-xs font-semibold text-gray-800 dark:text-gray-100',
        side === 'head'
          ? 'rounded border border-l-[3px] border-brand-500 bg-brand-500/10'
          : 'rounded-full border border-r-[3px] border-warning-500 bg-warning-500/10',
        unsure ? '!border-gray-400 !bg-gray-50 dark:!border-gray-500 dark:!bg-gray-800' : '',
      ].join(' ')}
    >
      {side === 'head' ? <HeadIcon /> : <TailIcon />}
      <span className="truncate">{name}</span>
    </span>
  );
}

/** A status as the line of a pair that stands now (Results, the Map). */
export const lineKeyOf = (status: Status): LineKey | null =>
  status === 'matched' || status === 'to_confirm' || status === 'conflict' || status === 'cannot_tell' || status === 'phases_unclear' ? status : null;

/** Where the cards and their channel rows are on a board, measured: `end id` and `end id|channel`. */
export function measureBoard(b: HTMLElement): Map<string, DOMRect> {
  const r0 = b.getBoundingClientRect();
  const at = new Map<string, DOMRect>();
  b.querySelectorAll<HTMLElement>('[data-end], [data-ch]').forEach((el) => {
    const r = el.getBoundingClientRect();
    at.set(el.dataset.end ?? el.dataset.ch!, new DOMRect(r.left - r0.left, r.top - r0.top, r.width, r.height));
  });
  return at;
}

/**
 * The lines of one cable between a head card and a tail card: one a channel pair, from the head's
 * channel row to the tail's, in the head channel's colour (phases unclear orange; a conflict keeps the
 * channel colours, its badge says it), dashed when the run could not tell, with
 * the state's badge in their middle. Without its channel pairs (several channels, which goes where
 * unknown), one line card to card: orange dashed when the run could not tell, else neutral grey.
 */
/**
 * A line from one card's port to the other's: an S whose bends take 30 px on a phone and grow with the
 * gap between the columns on a wider screen (a wide gap with 30 px bends read as one straight ribbon).
 */
export function curve(x1: number, y1: number, x2: number, y2: number): string {
  // A phone's gap (well under 150 px) keeps its 30 px bends exactly.
  const c = x2 - x1 >= 150 ? (x2 - x1) * 0.4 : 30;
  return `M${x1},${y1} C${x1 + c},${y1} ${x2 - c},${y2} ${x2},${y2}`;
}

export function CableLines({
  at,
  head,
  tail,
  pairs,
  status,
  lineKey,
  onTap,
  person = false,
}: {
  at: Map<string, DOMRect>;
  head: string;
  tail: string;
  pairs: number[][] | null;
  status?: Status;
  /** A decided result: its badge carries the person mark. */
  person?: boolean;
  /** The line's state when not one of the live statuses (a grey one: replaced, cleared, not right). */
  lineKey?: LineKey;
  /** A tap on the line (its badge or a wire): open its tail. */
  onTap?: () => void;
}) {
  const h = at.get(head);
  const t = at.get(tail);
  if (!h || !t) return null;
  const k = lineKey ?? (status ? lineKeyOf(status) : null);
  const unsure = status === 'cannot_tell' || status === 'phases_unclear';
  const dash = lineDash(unsure ? 'dashed' : 'solid');
  const tap = onTap ? { onClick: onTap, className: 'pointer-events-auto cursor-pointer' } : {};
  const path = (y1: number, y2: number, x1 = h.right, x2 = t.left) => curve(x1, y1, x2, y2);
  const rows = (pairs ?? []).map(([hc, tc]) => ({ hc, a: at.get(`${head}|${hc}`), b: at.get(`${tail}|${tc}`) }));
  // A conflict of several channels (lines audit P4): one grey line between brackets, not a line a
  // channel; what matters is that the head is taken, not which phase goes where.
  const conflictBracket = k === 'conflict' && rows.length > 1;
  // The tail has no device now (no ports; cable-end-persist), the head has: one line, as the portal's
  // Map draws it, from the head's middle channel's port (its colour) all the way to the tail card's
  // left edge at its middle, the badge at its middle. (Not the short grey stub between the cards: it
  // read as a broken line.)
  const tailHasPorts = [...at.keys()].some((key) => key.startsWith(`${tail}|`));
  if (rows.length && !conflictBracket && !tailHasPorts && rows.every((r) => r.a && !r.b)) {
    const mid = [...rows].sort((x, y) => x.hc - y.hc)[Math.floor((rows.length - 1) / 2)];
    const x1 = mid.a!.left + mid.a!.width / 2;
    const y1 = mid.a!.top + mid.a!.height / 2;
    const ty = t.top + t.height / 2;
    return (
      <>
        <path d={path(y1, ty, x1, t.left)} fill="none" stroke={strokeOf(k, mid.hc)} strokeWidth={2.2} strokeDasharray={dash} />
        {k && (
          <g {...tap}>
            <LineBadge k={k} cx={(x1 + t.left) / 2} cy={(y1 + ty) / 2} r={8} person={person} />
          </g>
        )}
      </>
    );
  }
  if (!rows.length || rows.some((r) => !r.a || !r.b) || conflictBracket) {
    // One line for the cable: from the middle of each card's channel column (not a channel's port,
    // which would read as that channel's pair), else the card's middle.
    const mid = (id: string, r: DOMRect) => {
      const ys = [...at.entries()].filter(([k]) => k.startsWith(`${id}|`)).map(([, v]) => v.top + v.height / 2);
      return ys.length ? (Math.min(...ys) + Math.max(...ys)) / 2 : r.top + r.height / 2;
    };
    const y1 = mid(head, h);
    const y2 = mid(tail, t);
    // Phases unclear on cards of several channels (H3, as the portal draws it): a bracket over each
    // card's ports and one dashed line between the brackets; no channel's pair is guessed.
    const portsOf = (id: string) =>
      [...at.entries()].filter(([key]) => key.startsWith(`${id}|`)).map(([, v]) => ({ x: v.left + v.width / 2, y: v.top + v.height / 2 }));
    const hp = portsOf(head);
    const tp = portsOf(tail);
    if ((status === 'phases_unclear' || conflictBracket) && hp.length > 1 && tp.length > 1) {
      const B = 9;
      const bracket = (ps: { x: number; y: number }[], dir: 1 | -1) => {
        const bx = ps[0].x + dir * B;
        const ys = ps.map((p) => p.y);
        return { d: ps.map((p) => `M${p.x},${p.y} H${bx}`).join(' ') + ` M${bx},${Math.min(...ys)} V${Math.max(...ys)}`, x: bx, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
      };
      const bh = bracket(hp, 1);
      const bt = bracket(tp, -1);
      const ink = conflictBracket ? 'var(--color-gray-500)' : STATUS.phases_unclear.color;
      return (
        <>
          <path d={bh.d} fill="none" stroke={ink} strokeWidth={2} />
          <path d={bt.d} fill="none" stroke={ink} strokeWidth={2} />
          <path d={path(bh.y, bt.y, bh.x, bt.x)} fill="none" stroke={ink} strokeWidth={2.2} strokeDasharray={dash} />
          {k && (
            <g {...tap}>
              <LineBadge k={k} cx={(bh.x + bt.x) / 2} cy={(bh.y + bt.y) / 2} r={8} person={person} />
            </g>
          )}
        </>
      );
    }
    return (
      <>
        {/* Stopped short of the cards' ports (rings of r 6 on their edges), thicker: a cable, no channel's pair. */}
        <path d={path(y1, y2, h.right + 10, t.left - 10)} fill="none" stroke={unsure ? STATUS.cannot_tell.color : 'var(--color-gray-400)'} strokeWidth={3.5} strokeLinecap="round" strokeDasharray={dash} />
        {k && (
          <g {...tap}>
            <LineBadge k={k} cx={(h.right + t.left) / 2} cy={(y1 + y2) / 2} r={8} person={person} />
          </g>
        )}
      </>
    );
  }
  const ends = rows.map(({ a, b }) => ({ x1: a!.left + a!.width / 2, y1: a!.top + a!.height / 2, x2: b!.left + b!.width / 2, y2: b!.top + b!.height / 2 }));
  let cx = ends.reduce((n, e) => n + (e.x1 + e.x2) / 2, 0) / ends.length;
  let cy = ends.reduce((n, e) => n + (e.y1 + e.y2) / 2, 0) / ends.length;
  // A conflict's badge near its own tail, on its line: in the middle it sits where the lines of a
  // narrow column cross, and reads as another cable's (lines audit P4).
  if (k === 'conflict' && ends.length === 1) {
    const e = ends[0];
    const u = 0.8;
    const bez = (a: number, b: number, c: number, d: number) => (1 - u) ** 3 * a + 3 * (1 - u) ** 2 * u * b + 3 * (1 - u) * u ** 2 * c + u ** 3 * d;
    cx = bez(e.x1, e.x1 + 30, e.x2 - 30, e.x2);
    cy = bez(e.y1, e.y1, e.y2, e.y2);
  }
  return (
    <>
      {ends.map((e, i) => (
        // Every line keeps its channel's colour, a conflict too: the badge says the state.
        <path key={rows[i].hc} d={path(e.y1, e.y2, e.x1, e.x2)} fill="none" stroke={strokeOf(k, rows[i].hc)} strokeWidth={2.2} strokeDasharray={dash} />
      ))}
      {k && (
        <g {...tap}>
          <LineBadge k={k} cx={cx} cy={cy} r={8} person={person} />
        </g>
      )}
    </>
  );
}

/**
 * A tail the run could not choose a head for (Cannot tell): a dashed line from each head it could be
 * on, meeting at the tail's port (H3, as the portal draws it); port to port in the channel's colour
 * when both have one channel; several channels, a bracket over each candidate's ports and the tail's,
 * one line a candidate meeting at the badge. Drawn only while that tail is selected, so
 * the board stays readable; its badge (EdgeBadge) sits just before the meeting point.
 */
export function CandidateLines({ at, heads, tail }: { at: Map<string, DOMRect>; heads: string[]; tail: string }) {
  const t = at.get(tail);
  if (!t) return null;
  const portsOf = (id: string) => [...at.entries()].filter(([key]) => key.startsWith(`${id}|`));
  const tp = portsOf(tail);
  // Several channels (H3, as the portal draws it): a bracket over each candidate's ports and the
  // tail's, one dashed line from each candidate, all meeting where the tail's badge is (EdgeBadge).
  if (tp.length > 1) {
    const B = 9;
    const pts = (es: [string, DOMRect][]) => es.map(([, v]) => ({ x: v.left + v.width / 2, y: v.top + v.height / 2 }));
    const bracket = (ps: { x: number; y: number }[], dir: 1 | -1) => {
      const bx = ps[0].x + dir * B;
      const ys = ps.map((p) => p.y);
      return { d: ps.map((p) => `M${p.x},${p.y} H${bx}`).join(' ') + ` M${bx},${Math.min(...ys)} V${Math.max(...ys)}`, x: bx, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
    };
    const bt = bracket(pts(tp), -1);
    const meet = { x: t.left - 14, y: bt.y };
    const orange = STATUS.cannot_tell.color;
    return (
      <>
        <path d={bt.d} fill="none" stroke={orange} strokeWidth={2} />
        {heads.map((id) => {
          const hp = portsOf(id);
          if (hp.length < 2) return null;
          const bh = bracket(pts(hp), 1);
          return (
            <g key={id}>
              <path d={bh.d} fill="none" stroke={orange} strokeWidth={2} />
              <path d={curve(bh.x, bh.y, meet.x, meet.y)} fill="none" stroke={orange} strokeWidth={2.2} strokeDasharray={lineDash('dashed')} />
            </g>
          );
        })}
      </>
    );
  }
  const tOne = tp.length === 1 ? tp[0][1] : null;
  const x2 = tOne ? tOne.left + tOne.width / 2 : t.left;
  const y2 = tOne ? tOne.top + tOne.height / 2 : t.top + t.height / 2;
  return (
    <>
      {heads.map((id) => {
        const h = at.get(id);
        if (!h) return null;
        const hp = portsOf(id);
        const hOne = tOne && hp.length === 1 ? hp[0] : null;
        const x1 = hOne ? hOne[1].left + hOne[1].width / 2 : h.right;
        const y1 = hOne ? hOne[1].top + hOne[1].height / 2 : h.top + h.height / 2;
        const ch = hOne ? Number(hOne[0].split('|')[1]) : null;
        return (
          <path
            key={id}
            d={curve(x1, y1, x2, y2)}
            fill="none"
            stroke={ch ? strokeOf('cannot_tell', ch) : STATUS.cannot_tell.color}
            strokeWidth={2.5}
            strokeDasharray={lineDash('dashed')}
          />
        );
      })}
    </>
  );
}

/**
 * A tail with no line to draw (no head; cannot tell, the heads not drawn): its badge just left of
 * its card, with a short stub to it when the run could not tell (none for no head).
 */
export function EdgeBadge({ at, tail, k, stub = false, onTap }: { at: Map<string, DOMRect>; tail: string; k: LineKey; stub?: boolean; onTap?: () => void }) {
  const t = at.get(tail);
  if (!t) return null;
  // Level with the middle of its ports (where its candidates' lines meet), else the card's middle.
  const ys = [...at.entries()].filter(([key]) => key.startsWith(`${tail}|`)).map(([, v]) => v.top + v.height / 2);
  const y = ys.length ? (Math.min(...ys) + Math.max(...ys)) / 2 : t.top + t.height / 2;
  const x = t.left - 14;
  return (
    <g onClick={onTap} className={onTap ? 'pointer-events-auto cursor-pointer' : undefined}>
      {stub && <line x1={x} y1={y} x2={t.left} y2={y} stroke={STATUS.cannot_tell.color} strokeWidth={2.5} strokeDasharray={lineDash('dashed', 0.6)} />}
      <LineBadge k={k} cx={x} cy={y} r={8} />
    </g>
  );
}
