import { chColor } from './channels';
import { WIRE_CH_CLASS, wireName } from './explain';

/**
 * A channel pair by its wires, as the maps say it: "L1 → L3" in the wires' colours, each device
 * channel small after it ("L ch1 → L ch2" on a 1-phase cable). With no wire recorded for either side
 * (never worked out by order): the channels, as before ("ch1 → ch3").
 */
export function WirePairLabel({ h, t, phases }: { h: { ch: number; wire?: number | null }; t: { ch: number; wire?: number | null }; phases: number }) {
  if (!h.wire || !t.wire)
    return (
      <span className="inline-flex items-center gap-1">
        <span className="inline-block size-2 rounded-full" style={{ background: chColor(h.ch) }} />
        ch{h.ch} → ch{t.ch}
      </span>
    );
  const side = (wire: number, ch: number) => (
    <span className="inline-flex items-baseline gap-0.5">
      <b style={{ color: chColor(wire) }}>{wireName(wire, phases)}</b>
      <span className={`text-[10px] ${WIRE_CH_CLASS}`}>ch{ch}</span>
    </span>
  );
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap">
      <span className="inline-block size-2 rounded-full" style={{ background: chColor(h.wire) }} />
      {side(h.wire, h.ch)} → {side(t.wire, t.ch)}
    </span>
  );
}

/** One channel by its wire ("L1 ch2"; "L ch1" on one phase); no wire recorded: the channel only. */
export function WireTag({ ch, wire, phases }: { ch: number; wire?: number | null; phases: number }) {
  if (!wire)
    return (
      <span className="inline-flex items-center gap-1">
        <span className="inline-block size-2 rounded-full" style={{ background: chColor(ch) }} />
        ch{ch}
      </span>
    );
  return (
    <span className="inline-flex items-baseline gap-0.5 whitespace-nowrap">
      <b style={{ color: chColor(wire) }}>{wireName(wire, phases)}</b>
      <span className={`text-[10px] ${WIRE_CH_CLASS}`}>ch{ch}</span>
    </span>
  );
}
