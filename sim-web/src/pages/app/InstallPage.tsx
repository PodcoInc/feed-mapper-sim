import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { AppError, type Assignment, type CtType, type DeviceListItem } from '../../api/app';
import { errorText, sim } from '../../api/client';
import type { SimDevice, Site, Terminal } from '../../api/types';
import { chColor } from '../../app/channels';
import InstallList from './InstallList';
import { OwnerTag } from '../../app/CableEndCard';
import { Sheet } from '../../app/Sheet';
import { endBox, notInstalledEdge } from '../../app/cableEnd';
import { useSite } from '../../app/SiteLayout';
import { appErrorNode } from '../../app/ErrorText';
import { BlockedBanner, BlockedBox } from '../../app/Blocked';
import { HeadIcon, TailIcon } from '../site/Workspace';
import { useTokenRenewed } from '../../app/UserBar';
import { Badge, Button, Card, ErrorBanner, inputClass } from '../../components/ui';
import { EndFilter, passesEndFilter, type EndFilterValue } from '../../app/EndFilter';
import { useConfirm } from '../../components/ui/Confirm';
import { WatchTag } from '../../app/WatchTag';
import { useSim } from '../../context/SimContext';
import { SideBadge } from '../../components/ui/rules';
import { draftView, isPhases, noDeviceTip, phasesWord, phaseSlots, sameDraft, tapPort, wireName, type InstallDraft, type Phases } from '../../app/explain';
import { PhaseChip, phasesShort } from '../../app/PhaseChip';
import { deviceMatches } from '../../app/deviceSearch';
import { NoDeviceIcon } from '../../app/NoDeviceIcon';
import { useSimHint } from '../../app/simHints';
import { defaultSlots, effectiveSlots, pickSlot, sameSlots, wiringWords, type Slots } from '../../app/wiring';
import { changeStep1, differing, fromSaved, NO_OWN, overRange, portModels, setPortModel, type Own } from '../../app/ctPorts';
import { ampsText, MIN_CURRENT_A } from '../../app/current';

const CT_KEY = 'feed_mapper_sim_last_ct';

/** A box on this page (as Card, without its header and wide padding: room is short on a phone). */
const BOX = 'rounded-2xl border border-gray-200 bg-white shadow-sm dark:border-gray-800 dark:bg-gray-900';

/** One step of installing: its number and title, a hint beside them, then its content. */
/** `status`: a word at the right of its title, e.g. "Saved". */
function Step({ n, title, hint, status, children }: { n: number; title: string; hint?: string; status?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className={`${BOX} p-3.5`}>
      {/* The hint wraps onto its own line when it does not fit: never cut. */}
      <div className="mb-2.5 flex flex-wrap items-baseline gap-x-2">
        <b className="shrink-0 text-[15px] text-gray-900 dark:text-white">
          {n} · {title}
        </b>
        {hint && <span className="text-xs text-gray-500 dark:text-gray-400">{hint}</span>}
        {status && <span className="ml-auto shrink-0 text-xs font-semibold text-success-700 dark:text-success-400">{status}</span>}
      </div>
      {children}
    </section>
  );
}

/**
 * A wire from a port's socket (x1, y1) to a phase (x2, y2): an S-curve whose control points stay
 * between the two ends, so it never bends back on itself however short the gap.
 */
function wire(x1: number, y1: number, x2: number, y2: number): string {
  const d = (x2 - x1) / 2;
  return `M${x1},${y1} C${x1 + d},${y1} ${x2 - d},${y2} ${x2},${y2}`;
}

/** A device drawn on this page, in the page's theme: white casing in light, grey in dark. */
const DEVICE_BODY =
  'border border-gray-300 bg-gradient-to-b from-white to-gray-50 text-gray-900 shadow-md dark:border-gray-600 dark:from-gray-800 dark:to-gray-800 dark:text-white';

/**
 * Steps 3–5 of the app, installing a device on a cable end (?end=, a terminal of the site) or
 * checking one already on (?mac=). Choose the device from the simulator's devices (the app would
 * scan a QR code), then its CT model, then tap the CT ports that have a CT on the cable: the first
 * tap assigns it, each later change updates the assignment. Watching its current shows whether each
 * CT reads a current; the watch is the device's (app-api.html "Live current"): whoever started it,
 * it shows here and anyone may stop it. Leaving the page by any way (✕, Back, another page) stops a
 * watch this page started, never one that was already on. Done keeps the device (and stops the
 * watch); Take off removes it again.
 */
/**
 * The install page, afresh for each cable end or device in its address: "install next" opens the
 * next cable end without a device on a clean page.
 */
export default function InstallRoute() {
  // The list of the site's cable ends (F); a cable end's steps open over it (?end=, ?mac=).
  return <InstallList />;
}

/** The install steps of the cable end or device in the address (?end=, ?mac=), as a sheet over the page that opened it; none without either. */
export function InstallOverlay() {
  const [p] = useSearchParams();
  if (!p.get('end') && !p.get('mac')) return null;
  return <InstallSteps key={`${p.get('end') ?? ''}|${p.get('mac') ?? ''}`} />;
}

function InstallSteps() {
  const { user = '', site = '' } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const confirm = useConfirm();
  const d = useSite();
  const { devices: simDevices, me } = useSim();
  // The page under the sheet (the map or the install list): closing goes back to it as it was.
  const { pathname: back } = useLocation();
  const onList = back.endsWith('/install');

  const [siteRec, setSiteRec] = useState<Site | null>(null);
  const [cts, setCts] = useState<CtType[]>([]);
  // The devices list; null until read (no list, no picker: every device would look free).
  const [all, setAll] = useState<DeviceListItem[] | null>(null);
  const [endId, setEndId] = useState(params.get('end') ?? '');
  const [mac, setMac] = useState(params.get('mac') ?? '');
  const [ports, setPorts] = useState<boolean[]>([false, false, false]);
  const [ct, setCt] = useState('');
  const [assigned, setAssigned] = useState<Assignment | null>(null);
  /** Assigned during this visit, not one being checked. */
  const [fresh, setFresh] = useState(false);
  // A plain sentence, the code under Details (appErrorNode), or a sentence of the page's own.
  const [error, setError] = useState<ReactNode>(null);
  const [busy, setBusy] = useState(false);
  // Each tap saves at once: "Saved" says so until the next change.
  const [saved, setSaved] = useState(false);
  // What is saved on the server for this device (ports, CT, phases): the page's draft differs from it
  // until Save. Nothing is saved on a tap any more: a cable end is saved whole, a CT on each phase.
  const [savedAs, setSavedAs] = useState<InstallDraft | null>(null);
  // Phases chosen by the user when neither the site nor the server knows them.
  const [picked, setPicked] = useState<Phases | null>(null);
  // Which phase each port reads (simulator only): chosen here (null: in order), and as the sim
  // device keeps it for this cable end (null: in order). Read once from the device.
  const [pickedSlots, setPickedSlots] = useState<Slots | null>(null);
  const [savedWiring, setSavedWiring] = useState<Slots | null>(null);
  const [wiringRead, setWiringRead] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  // A CT model of a port's own (null: it follows step 1), the model step 1 is being changed to while
  // ports differ (the all / only-old question), the port whose chip list is open, and what is saved.
  const [own, setOwn] = useState<Own>(NO_OWN);
  const [ask, setAsk] = useState<string | null>(null);
  const [chipsFor, setChipsFor] = useState<number | null>(null);
  const [savedModels, setSavedModels] = useState<string[] | null>(null);

  useEffect(() => {
    // Again when the server answers again (it may have failed while it did not).
    if (d.blocked) return;
    sim.site(site).then(setSiteRec).catch((e) => setError(errorText(e)));
    d.api
      .ctTypes()
      .then((list) => {
        setCts(list);
        let last = '';
        try {
          last = localStorage.getItem(CT_KEY) ?? '';
        } catch {
          // none remembered
        }
        // The one used last, if it is still in use; else the user chooses.
        setCt((c) => c || (list.some((x) => x.model === last && x.state === 'active') ? last : ''));
      })
      .catch((e) => setError(appErrorNode(e)));
    const loadAll = () => d.api.devices().then(setAll).catch(() => undefined);
    void loadAll();
    const t = window.setInterval(loadAll, 5000);
    return () => window.clearInterval(t);
  }, [site, d.api, d.blocked]);

  // Checking a device already on: start from its assignment.
  useEffect(() => {
    const m = params.get('mac');
    if (!m) return;
    d.api
      .assignment(m)
      .then((res) => {
        const ce = res.assignment?.cable_ends[0];
        if (!ce) return;
        setEndId(ce.external_id);
        setPorts([1, 2, 3].map((n) => ce.channels.some((x) => x.channel === n)));
        // Step 1 the model most ports use (ch1's on a tie); a port on another has it as its own.
        const f = fromSaved(ce.channels);
        if (f.step1) setCt(f.step1);
        setOwn(f.own);
        setSavedModels([1, 2, 3].map((n) => ce.channels.find((x) => x.channel === n)?.ct ?? ''));
        setAssigned(res);
        setSavedAs({ name: ce.name, phases: isPhases(ce.phases) ? ce.phases : null, ports: ce.channels.map((x) => x.channel), ct: f.step1 });
      })
      .catch((e) => setError(appErrorNode(e)));
    // Once, for the device in the address.
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const term: Terminal | undefined = siteRec?.terminals.find((t) => t.id === endId);
  // The cable end's phases. The partner's record wins: the sim terminal's (its override, else the
  // phases of the source it is wired to) over the server's, which may be a backfill by channel count
  // (E2E-30 T-19: the server says 1, the line it is on is 3-phase, so 3, 1 of 3, Save grey). Neither
  // known: the user picks.
  const serverPhases = assigned?.assignment?.cable_ends.find((c) => c.external_id === term?.id)?.phases;
  const fromSite = isPhases(term?.phases);
  const phases: Phases | null = fromSite ? term!.phases! : isPhases(serverPhases) ? serverPhases : picked;
  // The ports whose CT is on this cable end: the first ones on, as many as it has phases.
  const used = ports.map((on, i) => on && ports.slice(0, i).filter(Boolean).length < (phases ?? 3));
  const draft: InstallDraft = { name: term?.name || term?.id || '', phases, ports: used.flatMap((on, i) => (on ? [i + 1] : [])), ct };
  const view = draftView(draft);
  const slots = effectiveSlots(used, phases ?? 3, pickedSlots);
  const inOrder = sameSlots(slots, defaultSlots(used, phases ?? 3));
  const wanted = inOrder ? null : slots;
  const wiringChanged = wanted === null ? savedWiring !== null : !savedWiring || !sameSlots(wanted, savedWiring);
  // Each port's model (its own, else step 1); the ports whose model is not step 1's.
  const models = portModels(used, ct, own);
  const odd = differing(used, ct, own);
  const modelsChanged = !!savedModels && savedModels.join('|') !== models.join('|');
  const dirty = !savedAs || !sameDraft(savedAs, draft) || wiringChanged || modelsChanged;
  // The site's other cable ends without a device: how many are left, and the next to install (one
  // on the same side first, in the board's order).
  const free = (siteRec?.terminals ?? [])
    .filter((t) => t.id !== endId && !d.state?.cable_ends.some((c) => c.external_id === t.id))
    .sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
  const nextEnd = free.find((t) => t.side === term?.side) ?? free[0];

  /**
   * Saves the device on its one cable end (PUT): a CT on each phase, and the phases (always sent, also
   * when saving again). Only when the draft can be saved; a refusal keeps the draft.
   */
  const save = async () => {
    if (!term || !phases || !view.canSave) return;
    const m = mac;
    const model = ct;
    // Each port its own CT model (step 1's unless it has another).
    // Each channel its CT model and its phase (L1…): the ports→L map the drawing shows (in order
    // unless dragged), so the server knows which phase each channel reads (cable-end-persist 2).
    const channels = draft.ports.map((n, i) => ({ channel: n, ct: models[n - 1] || model, phase: slots[n - 1] || i + 1 }));
    setBusy(true);
    setError(null);
    setSaved(false);
    // The wiring first (stored only), then the assignment, which applies it to the CTs.
    try {
      if (wanted) await sim.setWiring(m, { site, terminal: term.id, slots: wanted });
      else if (savedWiring) await sim.clearWiring(m);
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
      return;
    }
    try {
      const a = await d.api.assign(m, {
        domain: { external_id: site, name: siteRec?.name ?? site },
        side: term.side,
        cable_ends: [{ external_id: term.id, name: term.name || term.id, phases, channels }],
      });
      if (!assigned) setFresh(true);
      setAssigned(a);
      setSavedAs(draft);
      setSavedModels(models);
      setSavedWiring(wanted);
      setSaved(true);
      // The site as it is now: the device is on it (Step 3 sees it online, Map shows it).
      void d.reload();
      try {
        localStorage.setItem(CT_KEY, model);
      } catch {
        // remembered only now
      }
      // The first device makes the domain: connect now.
      if (d.conn.kind !== 'open') d.reconnect();
    } catch (e) {
      // Not saved: the draft stays; a wiring sent ahead waits for the next save to apply it.
      setError(
        wanted || savedWiring ? (
          <>
            {appErrorNode(e)}
            <div className="mt-1 text-xs">The wiring is not applied yet: it takes effect when the device is saved.</div>
          </>
        ) : (
          appErrorNode(e)
        ),
      );
    } finally {
      setBusy(false);
    }
  };
  /** A port onto another phase (simulator only): a port already on it swaps with it. */
  const pickPhase = (i: number, slot: number) => {
    const r = pickSlot(slots, i, slot);
    setPickedSlots(r.slots);
    setSaved(false);
    if (r.swapped !== null) {
      setToast(`Swapped: ch${r.swapped + 1} is on L${r.slots[r.swapped]} now`);
      window.setTimeout(() => setToast(null), 3000);
    }
  };

  /** The device chosen: a port ticked for each phase (ch1 on L1…), saved only with Save. */
  const pick = (m: string) => {
    setMac(m);
    setPorts([0, 1, 2].map((i) => i < (phases ?? 0)));
  };
  // A port on or off, in the draft. The CTs on go onto the phases in channel order (the first on
  // L1…), no more than it has; with one phase, another port moves the CT there.
  const toggle = (i: number) => {
    let next = tapPort(draft, i + 1);
    if (next === draft && phases === 1 && !draft.ports.includes(i + 1)) next = { ...draft, ports: [i + 1] };
    const on = [1, 2, 3].map((n) => next.ports.includes(n));
    // The wiring kept: a CT taken off frees its phase, one put on takes the first free phase.
    const s = slots.map((x, k) => (on[k] ? x : 0)) as Slots;
    for (let k = 0; k < 3; k++)
      if (on[k] && !s[k]) s[k] = [1, 2, 3].find((x) => x <= (phases ?? 3) && !s.includes(x)) ?? 0;
    setPickedSlots(s);
    // A CT taken off loses a model of its own: put on again, it follows step 1.
    setOwn(own.map((m, k) => (on[k] ? m : null)) as Own);
    setPorts(on);
    setSaved(false);
  };
  /** Takes the device off again (if it was assigned): its watch stops with it (`released`). */
  const takeOff = async (andThen: () => void) => {
    setBusy(true);
    try {
      if (assigned) {
        await d.api.unassign(mac);
        // Its watch stopped with it (released): nothing left to stop on leaving.
        startedHere.current = '';
        // Off the site: Map and the device list show it free again at once.
        void d.reload();
      }
      andThen();
    } catch (e) {
      // Another user's tail (an older page): the same sentence as the page says it.
      if (e instanceof AppError && e.body.code === 'not_device_owner' && notYours) setError(notYours);
      else setError(appErrorNode(e));
    } finally {
      setBusy(false);
    }
  };
  /**
   * Finished: the sheet closes, the cable end just installed ringed on the page under it for a
   * moment. On the install list the next cable end without a device opens at once.
   */
  const done = () => {
    if (watching) d.watch(mac, false);
    startedHere.current = '';
    const ring = term ? `installed=${encodeURIComponent(term.id)}` : '';
    if (onList && nextEnd) navigate(`${back}?end=${encodeURIComponent(nextEnd.id)}${ring ? `&${ring}` : ''}`, { replace: true });
    else navigate(ring ? `${back}?${ring}` : back);
  };

  // Its watch, whoever started it: on (also while a run pauses it) as the device says.
  const watching = !!d.state?.devices.find((x) => x.device_id === mac)?.watched;
  // The device whose watch this page started (none: not started here). Leaving the page, or going
  // to another device in it, stops that watch if it is still on; a watch already on when the page
  // opened (someone else's) is left on: a watch is the device's.
  const startedHere = useRef('');
  const stateRef = useRef(d.state);
  stateRef.current = d.state;
  const watchRef = useRef(d.watch);
  watchRef.current = d.watch;
  // A layout effect: leaving the site altogether, its cleanup runs before the site's socket closes,
  // so the message still goes. A closed tab sends nothing: the server's watch_max ends it.
  useLayoutEffect(() => {
    const m = mac;
    return () => {
      if (!m || startedHere.current !== m) return;
      startedHere.current = '';
      if (stateRef.current?.devices.find((x) => x.device_id === m)?.watched) watchRef.current(m, false);
    };
  }, [mac]);
  // A watch refused for a run says so only while a run is going.
  const watchState = ((s) => (s === 'refused' && !d.state?.active_run ? undefined : s))(d.watches.get(mac)?.state);
  const sets = d.live.get(mac) ?? [];
  const last = watching && sets.length ? sets[sets.length - 1].amps : null;
  const simDev = simDevices.get(mac);
  // Install again: from the wiring the sim device keeps for this cable end (else in order).
  useEffect(() => {
    if (wiringRead || !simDev || !term) return;
    const w = simDev.wiring;
    if (w && w.site === site && w.terminal === term.id) {
      setPickedSlots(w.slots);
      setSavedWiring(w.slots);
    }
    setWiringRead(true);
  }, [simDev, term, site, wiringRead]);
  const chosen = !!mac;
  // A device picked here (not one being checked) may still be changed.
  const changeable = fresh || !assigned;
  // Another user's tail: only its owner changes, takes off or watches it (the server refuses the
  // rest); its owner is named and nothing that cannot be done is offered.
  const placed = d.state?.cable_ends.find((c) => c.device_id === mac);
  const owner = placed?.side === 'tail' && placed.user && placed.user.id !== user ? (placed.user.name ?? placed.user.id) : null;
  const notYours = owner ? `This is ${owner}'s tail: only ${owner} can change or watch it.` : null;

  useTokenRenewed(d.reconnect);
  // The simulator's notes for these steps, in the SIMULATOR panel (a real app would not say them).
  useSimHint(
    'install-device',
    term && !chosen
      ? {
          text: 'Devices are made in the simulator and approved in the portal; the app only picks one.',
          links: [
            { label: 'Make one: Simulator → Devices → + New device ↗', href: '/devices' },
            ...(me?.portal_url ? [{ label: 'Approve one: Portal → Device approvals ↗', href: `${me.portal_url}/device-approvals` }] : []),
          ],
        }
      : null,
  );
  useSimHint(
    'install-wiring',
    chosen && phases && phases > 1 && used.some(Boolean)
      ? {
          text: 'Wiring (simulator only): dragging a line to another phase changes how this simulated device is actually wired. A real app has no such drag: it lists L1, L2, L3 in order.',
          links: [{ label: 'Clamps and wiring: Simulator → Devices ↗', href: '/devices' }],
        }
      : null,
  );
  return (
    <Sheet
      title={term ? `${fresh || !assigned ? 'Install on' : 'Device on'} ${term.name || term.id}` : 'Install a device'}
      extra={
        term && phases ? (
          <span className="flex items-center gap-1.5">
            <PhaseChip phases={phases} className="!text-xs" />
            {fromSite && (
              <span title="From the site's records: not changed here" className="shrink-0 text-[11px] text-gray-500 dark:text-gray-400">
                🔒 site
              </span>
            )}
          </span>
        ) : undefined
      }
      onClose={() => navigate(back)}
      full
    >
    <div className="space-y-3">
      <div className="flex items-center gap-2.5">
        <div>
          {term && (
            <div className="flex items-center gap-1.5 text-xs text-gray-500 dark:text-gray-400">
              <SideBadge side={term.side} />
              {term.side === 'head' ? 'switchboard end' : 'downstream end'}
              {owner && <OwnerTag end={placed} user={user} />}
            </div>
          )}
          {siteRec && (
            <div className="text-xs text-gray-500 dark:text-gray-400">
              {free.length ? `${free.length} more cable end${free.length === 1 ? '' : 's'} to install on this site` : 'Every other cable end on this site has a device'}
            </div>
          )}
        </div>
      </div>
      {/* Signed out or no server: the banner or the box says it, not a failed call's error. */}
      {error && !d.blocked && <ErrorBanner onClose={() => setError(null)}>{error}</ErrorBanner>}
      {chosen && <BlockedBanner user={user} />}

      {d.blocked && !chosen ? (
        // Signed out or no server: no list of cable ends or devices that would look free.
        <BlockedBox user={user} />
      ) : !term ? (
        <EndChooser
          site={siteRec}
          taken={new Set((d.state?.cable_ends ?? []).map((c) => c.external_id))}
          onPick={setEndId}
          keptPhases={new Map((d.state?.cable_ends_without_device ?? []).map((c) => [c.external_id, c.phases]))}
        />
      ) : !chosen && all === null ? (
        <BlockedBox user={user} loading />
      ) : !chosen ? (
        <DevicePicker
          site={site}
          term={term}
          sims={[...simDevices.values()]}
          list={all ?? []}
          cableEnds={(d.state?.cable_ends ?? []).map((c) => ({ device_id: c.device_id, name: c.name }))}
          busy={busy}
          onPick={pick}
        />
      ) : (
        <>
          <section className={`${BOX} p-3.5`}>
            <div className="flex items-center gap-3">
              {/* The device, small: as drawn below, its ports filled in the channel's colour when in use. */}
              <div className={`relative flex h-12 w-8 shrink-0 flex-col items-center justify-end gap-1 rounded-lg pb-1.5 ${DEVICE_BODY}`}>
                <span className={['absolute top-1 left-1 h-1 w-1 rounded-full', simDev?.state === 'online' ? 'bg-success-500 shadow-[0_0_4px] shadow-success-500' : 'bg-gray-400'].join(' ')} />
                {used.map((on, i) => (
                  // Each channel in its own colour: filled when on this cable end, a ring when not used (never grey).
                  <span key={i} className="h-2 w-2 rounded-full border-2 bg-white dark:bg-gray-900" style={{ borderColor: chColor(i + 1), ...(on ? { background: chColor(i + 1) } : {}) }} />
                ))}
              </div>
              <div className="min-w-0">
                {/* Name and whole MAC, never cut: the MAC goes under the name when there is no room. */}
                <div className="flex flex-wrap items-baseline gap-x-2">
                  <b className="text-base break-words">{all?.find((x) => x.device_id === mac)?.name ?? simDev?.name ?? mac}</b>
                  <span className="font-mono text-[11px] whitespace-nowrap text-gray-600 dark:text-gray-300">{mac}</span>
                </div>
                <div className="mt-1 flex flex-wrap gap-1.5">
                  <Badge tone={simDev?.state === 'online' ? 'success' : 'error'}>{simDev?.state ?? 'unknown'}</Badge>
                  {simDev && <Badge tone={simDev.battery < 20 ? 'warning' : 'gray'}>battery {Math.round(simDev.battery)}%</Badge>}
                  {watching && <WatchTag state={watchState === 'paused' ? 'paused' : 'watching'} />}
                </div>
              </div>
              {changeable && !owner && (
                <button type="button" className="ml-auto cursor-pointer self-start text-sm text-brand-600 hover:underline dark:text-brand-400" onClick={() => void takeOff(() => (setMac(''), setAssigned(null), setFresh(false)))}>
                  change
                </button>
              )}
            </div>
          </section>

          {notYours ? (
            // Not yours: what it is, nothing to change, take off or watch.
            <>
              <p className={`${BOX} p-3.5 text-sm text-gray-700 dark:text-gray-200`}>{notYours}</p>
              <div className="app-bar fixed inset-x-0 bottom-0 z-20 border-t border-gray-200 bg-white/95 px-4 py-2 backdrop-blur dark:border-gray-800 dark:bg-gray-900/95">
                <div className="mx-auto flex max-w-xl gap-2">
                  <Button className="flex-1 py-2.5 text-base" onClick={() => navigate(back)}>
                    Back
                  </Button>
                </div>
              </div>
            </>
          ) : (
            <>
              <Step n={1} title="CT model" hint={watching ? 'stop watching to change it' : 'for all ports'}>
                <div className="flex flex-wrap gap-1.5">
                  {cts
                    .filter((c) => c.state === 'active' || c.model === ct)
                    .map((c) => (
                      <button
                        key={c.model}
                        type="button"
                        disabled={busy || watching || c.state !== 'active'}
                        onClick={() => {
                          if (c.model === ct) return;
                          // Ports with a model of their own: all ports, or only those still on step 1?
                          if (odd.length) {
                            setAsk(c.model);
                            return;
                          }
                          setOwn(changeStep1(own, c.model, 'old'));
                          setCt(c.model);
                          setSaved(false);
                        }}
                        className={[
                          'cursor-pointer rounded-xl border-[1.5px] px-2.5 py-1.5 text-[13px] whitespace-nowrap disabled:cursor-default',
                          ct === c.model
                            ? 'border-brand-500 bg-brand-500 text-white shadow-md shadow-brand-500/30'
                            : 'border-gray-300 enabled:hover:border-brand-400 dark:border-gray-600',
                        ].join(' ')}
                      >
                        <b>
                          {ct === c.model && '✓ '}
                          {c.model}
                        </b>{' '}
                        <span className={ct === c.model ? 'text-white/85' : 'text-gray-500 dark:text-gray-400'}>{c.max_current} A</span>
                      </button>
                    ))}
                </div>
                {ask && (
                  <div className="mt-2 rounded-xl border border-gray-200 bg-white p-3 text-sm shadow-md dark:border-gray-700 dark:bg-gray-900">
                    <b>Change step 1 to {ask}?</b>
                    <div className="text-xs text-gray-600 dark:text-gray-300">
                      {odd.map((i) => `ch${i + 1}`).join(' and ')} {odd.length > 1 ? 'have their' : 'has its'} own CT ({[...new Set(odd.map((i) => models[i]))].join(', ')}).
                    </div>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      <Button size="sm" onClick={() => (setOwn(changeStep1(own, ask, 'all')), setCt(ask), setAsk(null), setSaved(false))}>
                        All ports
                      </Button>
                      <Button size="sm" variant="secondary" onClick={() => (setOwn(changeStep1(own, ask, 'old')), setCt(ask), setAsk(null), setSaved(false))}>
                        Only {[0, 1, 2].filter((i) => used[i] && !odd.includes(i)).map((i) => `ch${i + 1}`).join(' and ') || 'the others'} (still {ct})
                      </Button>
                      <Button size="sm" variant="secondary" onClick={() => setAsk(null)}>
                        Cancel
                      </Button>
                    </div>
                  </div>
                )}
              </Step>

              <Step n={2} title="Clamp a CT on each phase" status={saved && !busy && !dirty ? '✓ Saved' : undefined} hint={watching ? 'stop watching to change it' : ct ? 'tap a port to put its CT on the cable' : 'choose the CT model first'}>
                {siteRec && (
                  <CtBinding
                    term={term}
                    name={all?.find((x) => x.device_id === mac)?.name ?? simDev?.name ?? mac}
                    dev={simDev}
                    watch={watching ? <WatchTag state={watchState === 'paused' ? 'paused' : 'watching'} small /> : null}
                    ports={used}
                    amps={last}
                    phases={phases}
                    slots={slots}
                    onPick={pickPhase}
                    busy={busy || !ct || watching}
                    onToggle={toggle}
                  />
                )}
                {phases && phases > 1 && used.some(Boolean) && (
                  <p className={['mt-2 text-xs', inOrder ? 'text-gray-500 dark:text-gray-400' : 'font-semibold text-warning-700 dark:text-warning-400'].join(' ')}>
                    {inOrder ? 'Which phase each port is on: in order.' : `Wired out of order: ${wiringWords(slots)}`}
                  </p>
                )}
                {toast && <div className="mt-2 inline-block rounded-lg bg-gray-900 px-2.5 py-1 text-xs text-white dark:bg-gray-100 dark:text-gray-900">{toast}</div>}
                {/* Each port's CT model (2 or 3 phases): step 1's, or tap its chip for one of its own. */}
                {phases && phases > 1 && used.some(Boolean) && ct && (
                  <div className="mt-2 space-y-1.5">
                    {[0, 1, 2]
                      .filter((i) => used[i])
                      .map((i) => (
                        <div key={i} className="rounded-xl border border-gray-200 px-2.5 py-1.5 text-sm dark:border-gray-700">
                          <div className="flex items-center gap-2">
                            <b className="w-8" style={{ color: chColor(i + 1) }}>ch{i + 1}</b>
                            {/* Its wire in its colour (as the map's L tags), bold. */}
                            <span className="text-xs text-gray-500 dark:text-gray-400">→</span>
                            <b className="w-6" style={{ color: chColor(slots[i]) }}>
                              {wireName(slots[i], phases)}
                            </b>
                            <span className="ml-auto text-xs text-gray-600 dark:text-gray-300">CT</span>
                            {/* Looks like a select (opens the same CT chips as before). */}
                            <button
                              type="button"
                              disabled={busy || watching}
                              onClick={() => setChipsFor(chipsFor === i ? null : i)}
                              aria-expanded={chipsFor === i}
                              className={[
                                'flex w-28 cursor-pointer items-center justify-between rounded-lg border bg-white px-2 py-1 text-xs font-semibold disabled:cursor-default dark:bg-gray-900',
                                odd.includes(i)
                                  ? 'border-warning-500 text-warning-700 dark:text-warning-400'
                                  : 'border-gray-300 text-gray-800 dark:border-gray-600 dark:text-gray-100',
                              ].join(' ')}
                            >
                              {models[i]}
                              <span className="text-gray-500 dark:text-gray-400">▾</span>
                            </button>
                            {odd.includes(i) && <span className="text-xs font-semibold text-warning-700 dark:text-warning-400">≠ step 1</span>}
                          </div>
                          {chipsFor === i && (
                            <div className="mt-1.5">
                              <div className="text-xs text-gray-500 dark:text-gray-400">CT on ch{i + 1} only:</div>
                              <div className="mt-1 flex flex-wrap gap-1.5">
                                {cts
                                  .filter((c) => c.state === 'active' || c.model === models[i])
                                  .map((c) => (
                                    <button
                                      key={c.model}
                                      type="button"
                                      onClick={() => (setOwn(setPortModel(own, i, c.model, ct)), setChipsFor(null), setSaved(false))}
                                      className={[
                                        'cursor-pointer rounded-xl border-[1.5px] px-2 py-1 text-xs whitespace-nowrap',
                                        models[i] === c.model ? 'border-brand-500 bg-brand-500 text-white' : 'border-gray-300 hover:border-brand-400 dark:border-gray-600',
                                      ].join(' ')}
                                    >
                                      <b>
                                        {models[i] === c.model && '✓ '}
                                        {c.model}
                                      </b>{' '}
                                      {c.max_current} A
                                    </button>
                                  ))}
                              </div>
                            </div>
                          )}
                        </div>
                      ))}
                    {odd.length > 0 && (
                      <p className="text-xs font-semibold text-warning-700 dark:text-warning-400">
                        {odd.map((i) => `ch${i + 1}`).join(' and ')} {odd.length > 1 ? 'have their' : 'has its'} own CT ({[...new Set(odd.map((i) => models[i]))].join(', ')}): the others follow step 1.
                      </p>
                    )}
                  </div>
                )}
                {!phases && <PhasePicker name={term.name || term.id} onPick={(n) => (setPicked(n), setPorts([0, 1, 2].map((i) => i < n)))} />}
                {phases && view.words && ct && (
                  <div className="mt-2 rounded-xl bg-warning-50 px-3 py-2 text-sm font-medium text-warning-700 dark:bg-warning-500/10 dark:text-warning-400">{view.words}</div>
                )}
              </Step>

              <Step n={3} title="Check the current" hint={watching ? undefined : assigned ? 'no CT or no load reads 0 A' : 'Install first, then watch the current'}>
                <CurrentCheck
                  assigned={!!assigned}
                  online={!!d.state?.devices.find((x) => x.device_id === mac)?.online}
                  watching={watching}
                  state={watchState}
                  reason={d.watches.get(mac)?.reason}
                  ports={used}
                  amps={last}
                  models={models}
                  cts={cts}
                  onWatch={(on) => {
                    startedHere.current = on ? mac : '';
                    d.watch(mac, on);
                  }}
                />
              </Step>

              <div className="app-bar fixed inset-x-0 bottom-0 z-20 border-t border-gray-200 bg-white/95 px-4 py-2 backdrop-blur dark:border-gray-800 dark:bg-gray-900/95">
                {/* The main action on the right, as on every bar; closing is the sheet's ×. */}
                <div className="mx-auto flex max-w-xl flex-row-reverse gap-2">
                  {/* Not installed yet: Install; installed and changed since: Save changes (grey until a CT is on each phase); else Done. */}
                  {!assigned || dirty ? (
                    <Button className="min-h-11 flex-1 py-2 text-center text-base !whitespace-normal" disabled={busy || !view.canSave} loading={busy} onClick={() => void save()}>
                      {/* What it does: a new device is installed ("Install ChongD5 on T-03", wrapping, never cut);
                          one already on is saved with its changes. Grey, it says why: the phases, the CT model,
                          or how many CTs are on. */}
                      {view.canSave
                        ? assigned
                          ? 'Save changes'
                          : `Install ${all?.find((x) => x.device_id === mac)?.name ?? simDev?.name ?? mac} on ${term.name || term.id}`
                        : !phases
                          ? 'Choose the phases first'
                          : !ct
                            ? 'Choose the CT model first'
                            : `${assigned ? 'Save' : 'Install'} · ${draft.ports.length} of ${phases} phases`}
                    </Button>
                  ) : (
                    <Button className="flex-1 py-2.5 text-base" disabled={busy} onClick={done}>
                      {onList && nextEnd ? `Done, next: ${nextEnd.name || nextEnd.id} ›` : 'Done'}
                    </Button>
                  )}
                  {changeable && !assigned ? null : (
                    <Button
                      variant="secondary"
                      className="py-2.5"
                      loading={busy}
                      onClick={() =>
                        void confirm({
                          // The device by its name, as the page shows it (its MAC only when it has none).
                          title: `Take ${all?.find((x) => x.device_id === mac)?.name ?? simDev?.name ?? mac} off ${term.name || term.id}?`,
                          message: 'Its assignment is deleted; its results stay.',
                          confirm: 'Take off',
                          danger: true,
                        }).then((ok) => {
                          if (ok) void takeOff(() => navigate(back));
                        })
                      }
                    >
                      Take off
                    </Button>
                  )}
                </div>
                {nextEnd && changeable && assigned && (
                  // Not the default: the map shows the ends left (+ Install) and offers the next one too.
                  <div className="mx-auto mt-1 max-w-xl text-center">
                    <button
                      type="button"
                      disabled={busy}
                      className="text-sm text-brand-600 hover:underline disabled:text-gray-400 dark:text-brand-400"
                      onClick={() => {
                        if (watching) d.watch(mac, false);
                        startedHere.current = '';
                        navigate(`${back}?end=${encodeURIComponent(nextEnd.id)}`, { replace: true });
                      }}
                    >
                      or install next ({nextEnd.name || nextEnd.id}) ›
                    </button>
                  </div>
                )}
              </div>
            </>
          )}
        </>
      )}
    </div>
    </Sheet>
  );
}

/** Which cable end, when none was given: the site's terminals without a device. */
function EndChooser({
  site,
  taken,
  onPick,
  keptPhases,
}: {
  site: Site | null;
  taken: Set<string>;
  onPick: (id: string) => void;
  /** Phases of the ends kept with no device on them (by external id): before the terminal's own. */
  keptPhases?: Map<string, number | null | undefined>;
}) {
  const phasesOf = (t: { id: string; phases?: number | null }) => keptPhases?.get(t.id) ?? t.phases ?? null;
  const all = (site?.terminals ?? []).filter((t) => !taken.has(t.id)).sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
  // Found by name (contains, any case) and, when the site has more than one kind, by phases.
  const [f, setF] = useState<EndFilterValue>({ q: '', phases: null });
  const kinds = [...new Set(all.map(phasesOf).filter((n): n is number => !!n))].sort();
  const free = all.filter((t) => passesEndFilter(f, { name: t.name, id: t.id, phases: phasesOf(t) }));
  return (
    <Card header={<span className="font-medium">Which cable end?</span>}>
      {all.length === 0 ? (
        <p className="text-sm text-gray-500">Every cable end of this site has a device.</p>
      ) : (
        <>
        <EndFilter value={f} onChange={setF} kinds={kinds} shown={free.length} total={all.length} />
        {free.length === 0 ? (
          <p className="text-sm text-gray-500">No cable end matches.</p>
        ) : (
        <div className="grid grid-cols-2 gap-2">
          {free.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => onPick(t.id)}
              // Shaped as its card everywhere (head: blue bar on the left, tail: orange on the right, on a
              // fill of its colour); dashed: no device on it yet.
              className={`cursor-pointer px-3 py-2 text-left hover:shadow-md ${endBox(t.side)} ${notInstalledEdge(t.side)}`}
            >
              <span className="flex items-center gap-1.5">
                {t.side === 'head' ? <HeadIcon /> : <TailIcon />}
                <b className="min-w-0 text-sm break-words">{t.name || t.id}</b>
                <NoDeviceIcon title={noDeviceTip(false)} />
                <PhaseChip phases={phasesOf(t)} />
              </span>
              <div className="text-[11px] text-gray-500 dark:text-gray-400">
                {t.side} · {t.channels} ch
              </div>
            </button>
          ))}
        </div>
        )}
        </>
      )}
    </Card>
  );
}

type Avail = { sim: SimDevice; name: string; why: string | null; group: 'free' | 'waiting' | 'here' | 'other' | 'offline' };

/**
 * The simulator's devices as cards (the app would scan a QR code): free ones first; those on a cable
 * here or on another site, offline or not approved yet cannot be chosen and say why, in groups folded
 * up until a search. Three rings are its CT ports, filled in the channel's colour when in use.
 */
function DevicePicker({
  site,
  term,
  sims,
  list,
  cableEnds,
  busy,
  onPick,
}: {
  site: string;
  term: Terminal;
  sims: SimDevice[];
  list: DeviceListItem[];
  cableEnds: { device_id: string; name: string }[];
  busy: boolean;
  onPick: (mac: string) => void;
}) {
  const [q, setQ] = useState('');
  // Online: as mapper-server says (the device list), else the simulator's own state.
  const onlineOf = (c: Avail) => list.find((x) => x.device_id === c.sim.mac)?.online ?? (c.sim.power && c.sim.state === 'online');
  // Online devices only (the ones that can go on now), or all of them.
  const [show, setShow] = useState<'online' | 'all'>('online');
  const cards: Avail[] = useMemo(
    () =>
      sims
        .map((s): Avail => {
          const item = list.find((x) => x.device_id === s.mac);
          const name = item?.name ?? s.name ?? s.mac;
          if (s.state === 'rejected') return { sim: s, name, why: 'rejected in the portal', group: 'waiting' };
          if (s.state === 'refused') return { sim: s, name, why: 'refused: too many waiting', group: 'waiting' };
          if (!s.has_token || s.state === 'awaiting_approval' || s.state === 'joining') return { sim: s, name, why: 'waiting for approval', group: 'waiting' };
          if (item?.domain === site) return { sim: s, name, why: `on ${cableEnds.find((c) => c.device_id === s.mac)?.name ?? 'a cable'}`, group: 'here' };
          if (item?.domain) return { sim: s, name, why: `on site ${item.domain_name ?? item.domain}`, group: 'other' };
          if (!s.power || s.state !== 'online') return { sim: s, name, why: s.power ? s.state : 'powered off', group: 'offline' };
          return { sim: s, name, why: null, group: 'free' };
        })
        .filter((c) => deviceMatches(q, { name: c.name, mac: c.sim.mac }))
        // Online first, then by name (numbers as numbers).
        .sort((a, b) => Number(onlineOf(b)) - Number(onlineOf(a)) || a.name.localeCompare(b.name, undefined, { numeric: true })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sims, list, site, cableEnds, q],
  );
  const onlineCount = cards.filter((c) => onlineOf(c)).length;
  const group = (g: Avail['group']) => cards.filter((c) => c.group === g && (show === 'all' || onlineOf(c)));
  const card = (c: Avail) => {
    const off = c.group !== 'free' || busy;
    const on = onlineOf(c);
    const low = c.sim.battery < 20;
    // One compact row (as the Install list's cards): name and its whole MAC on the left (the MAC under the
    // name when the row is narrow, never cut); online and its channels on the right.
    return (
      <button
        key={c.sim.mac}
        type="button"
        disabled={off}
        onClick={() => onPick(c.sim.mac)}
        className={[
          'flex min-h-11 items-center gap-2 rounded-lg border-[1.5px] px-2.5 py-1.5 text-left',
          off
            ? 'cursor-not-allowed border-gray-200 bg-gray-50 dark:border-gray-700 dark:bg-gray-800/60'
            : 'cursor-pointer border-gray-300 bg-white hover:border-brand-500 hover:shadow dark:border-gray-600 dark:bg-gray-900',
        ].join(' ')}
      >
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-baseline gap-x-2">
            <b className="text-[13px] break-words text-gray-900 dark:text-gray-100">{c.name}</b>
            <span className="font-mono text-[10.5px] whitespace-nowrap text-gray-600 dark:text-gray-300">{c.sim.mac}</span>
          </span>
          {(c.why || low) && (
            <span className={['block text-[10.5px]', c.group === 'waiting' ? 'text-warning-700 dark:text-warning-400' : 'text-gray-600 dark:text-gray-300'].join(' ')}>
              {c.why}
              {low && <span className="text-warning-700 dark:text-warning-400">{c.why ? ' · ' : ''}battery {Math.round(c.sim.battery)}%</span>}
            </span>
          )}
        </span>
        <span className="flex shrink-0 items-center gap-2">
          <span className="flex items-center gap-1 text-[10.5px] text-gray-700 dark:text-gray-200">
            <span className={['h-1.5 w-1.5 shrink-0 rounded-full', on ? 'bg-success-500' : 'bg-gray-400'].join(' ')} />
            {on ? 'online' : 'offline'}
          </span>
          {/* Its channels in their colours: a ring when free, filled when already on a cable end; the number inside. */}
          <span className="flex items-center gap-1">
            {c.sim.assigned.map((a, k) => (
              <span
                key={k}
                title={`ch${k + 1}: ${a ? 'on a cable end already' : 'free'}`}
                className="grid h-4 w-4 place-items-center rounded-full border-2 font-mono text-[8.5px] leading-none font-bold"
                style={{ borderColor: chColor(k + 1), background: a ? chColor(k + 1) : 'transparent', color: a ? '#fff' : chColor(k + 1) }}
              >
                {k + 1}
              </span>
            ))}
          </span>
        </span>
      </button>
    );
  };
  const free = group('free');
  const waiting = group('waiting');
  const searching = !!q.trim();
  return (
    <Card header={<span className="font-medium">Choose the device</span>}>
      <p className="-mt-1 mb-2 text-xs text-gray-500 dark:text-gray-400">
        The one you are putting on {term.name || term.id}. Scan its QR code, or pick it from the list.
      </p>
      <input className={`${inputClass} mb-1 w-full`} placeholder="Search name or MAC" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="mb-1 flex gap-1.5 text-xs">
        {(
          [
            ['online', `Online · ${onlineCount}`],
            ['all', `All · ${cards.length}`],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            aria-pressed={show === k}
            onClick={() => setShow(k)}
            className={['cursor-pointer rounded-full border px-2.5 py-0.5', show === k ? 'border-brand-500 bg-brand-500 text-white' : 'border-gray-300 text-gray-700 dark:border-gray-600 dark:text-gray-200'].join(' ')}
          >
            {label}
          </button>
        ))}
      </div>
      <Group title={`Free · ${free.length}`}>{free.length ? (
          free.map(card)
        ) : (
          // Devices are made and approved elsewhere (the simulator panel says where): the app only picks one.
          <p className="col-span-full text-sm text-gray-500 dark:text-gray-400">
            No free device: every device here is on a cable end or waiting for approval. Ask your admin to add or approve one, then come back.
          </p>
        )}</Group>
      {waiting.length > 0 && (
        <Group title={`Waiting for approval · ${waiting.length}`}>
          {waiting.map(card)}
        </Group>
      )}
      {(
        [
          ['here', 'On this site'],
          ['other', 'On other sites'],
          ['offline', 'Offline'],
        ] as const
      ).map(([g, title]) => {
        const cs = group(g);
        return (
          cs.length > 0 && (
            <Group key={g} title={`${title} · ${cs.length}`} folded={!searching}>
              {cs.map(card)}
            </Group>
          )
        );
      })}
    </Card>
  );
}

/** A group of device cards; `folded`: closed until tapped (it opens by itself while searching). */
function Group({ title, extra, folded, children }: { title: string; extra?: React.ReactNode; folded?: boolean; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const shown = folded === undefined || !folded || open;
  const head = 'mt-3 mb-1.5 flex items-center gap-2 text-[11px] font-semibold tracking-wide text-gray-500 uppercase dark:text-gray-400';
  return (
    <>
      {folded === undefined ? (
        <div className={head}>
          {title}
          <span className="ml-auto">{extra}</span>
        </div>
      ) : (
        <button type="button" disabled={!folded} onClick={() => setOpen((o) => !o)} className={`${head} w-full cursor-pointer disabled:cursor-default`}>
          <span className={['inline-block w-2 transition-transform', shown ? 'rotate-90' : ''].join(' ')}>▸</span>
          {title}
        </button>
      )}
      {/* One column on a phone, two when the list is wide enough (the app's frame, not the screen). */}
      {shown && (
        <div className="@container">
          <div className="grid grid-cols-1 gap-1.5 @md:grid-cols-2">{children}</div>
        </div>
      )}
    </>
  );
}

/**
 * Watching the device's current: a button to start it, then, while its watch is on (whoever started
 * it), whether every CT reads a current (a CT on nothing reads none) and a button to stop it.
 */
function CurrentCheck({
  assigned,
  online,
  watching,
  state,
  reason,
  ports,
  amps,
  models,
  cts,
  onWatch,
}: {
  assigned: boolean;
  /** Offline: nothing to read until it connects again. */
  online: boolean;
  watching: boolean;
  state?: string;
  reason?: string | null;
  ports: boolean[];
  amps: number[] | null;
  /** Each port's CT model ('' none), and the models known. */
  models: string[];
  cts: CtType[];
  onWatch: (on: boolean) => void;
}) {
  if (!watching)
    return (
      <div className="space-y-2">
        {state === 'refused' && reason !== 'offline' && (
          <div className="rounded-xl bg-warning-50 px-3 py-2 text-sm text-warning-700 dark:bg-warning-500/10 dark:text-warning-400">
            {/* In words; the server's reason only on hover. */}
            <span title={reason ?? undefined}>
              {reason === 'in_run'
                ? 'A run is going here: the current cannot be watched now.'
                : reason === 'not_allowed'
                  ? 'This device is someone else’s tail: only its owner can watch it.'
                  : 'The current cannot be watched now: try again in a moment.'}
            </span>
          </div>
        )}
        {state === 'stopped' && reason === 'timeout' && (
          <p className="text-xs text-gray-500 dark:text-gray-400">Stopped after 10 minutes: watch again to see the current.</p>
        )}
        {state === 'stopped' && reason === 'offline' && online && (
          <p className="text-xs text-gray-500 dark:text-gray-400">It went offline while watched: it is back, watch again to see the current.</p>
        )}
        {online || !assigned ? (
          <Button variant="secondary" className="w-full py-2.5" disabled={!assigned} onClick={() => onWatch(true)}>
            ▶ Watch the current
          </Button>
        ) : (
          <p className="rounded-xl bg-gray-100 px-3 py-2 text-sm text-gray-600 dark:bg-gray-800 dark:text-gray-300">
            The device is offline: its current can be watched once it is back online.
          </p>
        )}
      </div>
    );
  return (
    <div className="flex items-start gap-2">
      <div className="min-w-0 flex-1">
        <CheckLine ports={ports} amps={amps} state={state} models={models} cts={cts} />
      </div>
      <Button variant="secondary" onClick={() => onWatch(false)} title="Stop watching the current">
        ■ Stop
      </Button>
    </div>
  );
}

/** When neither the site nor the server knows a cable end's phases: the user picks (1, split, 3). */
function PhasePicker({ name, onPick }: { name: string; onPick: (n: Phases) => void }) {
  return (
    <div className="mt-2 rounded-xl border border-gray-200 px-3 py-2 dark:border-gray-700">
      <div className="text-sm font-semibold">How many phases does {name} have?</div>
      <div className="text-xs text-gray-500 dark:text-gray-400">Check the cable or the panel label. The ports to clamp follow it.</div>
      <div className="mt-1.5 flex flex-wrap gap-1.5">
        {([1, 2, 3] as const).map((n) => (
          <button key={n} type="button" title={phasesWord(n) ?? undefined} onClick={() => onPick(n)} className="cursor-pointer rounded-xl border-[1.5px] border-gray-300 px-2.5 py-1.5 text-[13px] font-semibold hover:border-brand-400 dark:border-gray-600">
            {phasesShort(n)}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Whether every CT reads a current: a CT on nothing reads none. */
function CheckLine({ ports, amps, state, models, cts }: { ports: boolean[]; amps: number[] | null; state?: string; models: string[]; cts: CtType[] }) {
  if (state === 'paused') return <div className="rounded-xl bg-warning-50 px-3 py-2 text-sm text-warning-700 dark:bg-warning-500/10 dark:text-warning-400">A run is going here: the live current comes back when it ends.</div>;
  if (!amps) return <div className="rounded-xl bg-gray-100 px-3 py-2 text-sm text-gray-600 dark:bg-gray-800 dark:text-gray-300">Reading the current…</div>;
  // More than its own CT measures (each port its model): it reads wrong; a bigger one is needed.
  const over = overRange(
    models.map((m, i) => (ports[i] ? m : '')),
    amps,
    (m) => cts.find((c) => c.model === m)?.max_current,
  );
  if (over.length)
    return (
      <div className="rounded-xl bg-error-50 px-3 py-2 text-sm font-medium text-error-700 dark:bg-error-500/10 dark:text-error-400">
        {over.map((o) => (
          <div key={o.ch}>
            ✕ ch{o.ch}: {o.a.toFixed(1)} A, more than the {o.model}&apos;s {o.max} A. Stop, then choose a bigger CT for ch{o.ch}.
          </div>
        ))}
      </div>
    );
  // Mixed models: each reading says its CT.
  const mixed = new Set(models.filter((m, i) => ports[i] && m)).size > 1;
  const none = ports.flatMap((on, i) => (on && amps[i] < MIN_CURRENT_A ? [i + 1] : []));
  if (none.length)
    return (
      <div className="rounded-xl bg-warning-50 px-3 py-2 text-sm font-medium text-warning-700 dark:bg-warning-500/10 dark:text-warning-400">
        ⚠ ch{none.join(', ch')}: no current. Is the CT on the cable, and is the load on?
      </div>
    );
  return (
    <div className="rounded-xl bg-success-50 px-3 py-2 text-sm font-medium text-success-700 dark:bg-success-500/10 dark:text-success-400">
      ✓ {ports.flatMap((on, i) => (on ? [`ch${i + 1} ${amps[i].toFixed(1)} A${mixed ? ` (${models[i]})` : ''}`] : [])).join(' · ')}: the CTs are on live cables
    </div>
  );
}

/**
 * The device's CT ports on the left, the cable end on the right drawn as on the site's workspace,
 * a wire from each port with a CT on the cable to its conductor, in the channel's colour, and the
 * CT as a ring there. A port without a CT is just not used. Tap a port to put a CT on (onto the
 * next conductor) or take it off.
 */
function CtBinding({
  term,
  name,
  dev,
  watch,
  ports,
  amps,
  phases,
  slots,
  onPick,
  busy,
  onToggle,
}: {
  term: Terminal;
  /** The slot each port reads (1…, 0: not used): drawn so; on 2 or 3 phases a line is dragged to another. */
  slots: Slots;
  onPick: (i: number, slot: number) => void;
  /** The cable end's phases: one conductor row each (L1…); null: as the terminal has channels. */
  phases: Phases | null;
  name: string;
  dev?: SimDevice;
  /** Shown by the device's name while its current is watched. */
  watch?: React.ReactNode;
  /** The ports with a CT on this cable end (as the app assigned them). */
  ports: boolean[];
  amps: number[] | null;
  busy: boolean;
  onToggle: (i: number) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [geo, setGeo] = useState<{ ports: { x: number; y: number }[]; slots: DOMRect[] }>({ ports: [], slots: [] });
  const measure = useCallback(() => {
    const b = box.current;
    if (!b) return;
    const r0 = b.getBoundingClientRect();
    setGeo({
      // Each port's socket dot on the device's edge: its centre, as drawn (never a fixed offset).
      ports: [...b.querySelectorAll<HTMLElement>('[data-socket]')].map((el) => {
        const r = el.getBoundingClientRect();
        return { x: r.left + r.width / 2 - r0.left, y: r.top + r.height / 2 - r0.top };
      }),
      slots: [...b.querySelectorAll<HTMLElement>('[data-cslot]')].map((el) => {
        const r = el.getBoundingClientRect();
        return new DOMRect(r.left - r0.left, r.top - r0.top, r.width, r.height);
      }),
    });
  }, []);
  useLayoutEffect(measure, [measure, ports, dev]);
  useEffect(() => {
    const b = box.current;
    if (!b) return;
    // Again on any layout change: the drawing, both boxes, and once the fonts are in.
    const ro = new ResizeObserver(measure);
    ro.observe(b);
    b.querySelectorAll('[data-dev], [data-cable]').forEach((el) => ro.observe(el));
    void document.fonts?.ready.then(measure);
    return () => ro.disconnect();
  }, [measure]);

  /** The conductor port i's CT goes on: as wired here (in order unless picked, simulator only). */
  const at = (i: number): number | null => (ports[i] && slots[i] > 0 ? slots[i] - 1 : null);

  const n = phases ?? term.channels;
  const labels = phaseSlots(n);
  const last = ports.filter(Boolean).length === 1;
  const head = term.side === 'head';

  // Dragging a line (simulator only, 2 or 3 phases): from a port's socket or its line's end on a
  // phase, onto another phase; a phase taken swaps; anywhere else cancels. Pointer events: mouse
  // and touch alike, the page held still while dragging (touch-action none on what is grabbed).
  const [drag, setDrag] = useState<{ i: number; x: number; y: number; over: number | null } | null>(null);
  const canDrag = n > 1 && !busy;
  const slotUnder = (e: React.PointerEvent): number | null => {
    const el = (document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null)?.closest<HTMLElement>('[data-cslot]');
    return el?.dataset.k !== undefined ? Number(el.dataset.k) : null;
  };
  const at0 = (e: React.PointerEvent) => {
    const r = box.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const grab = (i: number) => (e: React.PointerEvent) => {
    if (!canDrag || !ports[i] || at(i) === null) return;
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrag({ i, ...at0(e), over: at(i) });
  };
  const dragHandlers = {
    onPointerMove: (e: React.PointerEvent) => drag && setDrag({ ...drag, ...at0(e), over: slotUnder(e) }),
    onPointerUp: (e: React.PointerEvent) => {
      if (!drag) return;
      const k = slotUnder(e);
      setDrag(null);
      if (k !== null && k !== at(drag.i)) onPick(drag.i, k + 1);
    },
    onPointerCancel: () => setDrag(null),
  };
  return (
    <div>
      <div ref={box} className="relative grid grid-cols-[minmax(0,116px)_minmax(56px,1fr)_minmax(0,176px)] items-start select-none">
        <div data-dev className={`rounded-2xl px-2 py-2.5 ${DEVICE_BODY}`}>
          <div className="mb-1 flex items-center gap-1.5 text-xs font-semibold">
            <span className={['h-2 w-2 shrink-0 rounded-full', dev?.state === 'online' ? 'bg-success-400 shadow-[0_0_6px] shadow-success-400' : 'bg-gray-500'].join(' ')} />
            <span className="min-w-0 break-words">{name}</span>
          </div>
          {watch && <div className="-mt-0.5 mb-1">{watch}</div>}
          {[0, 1, 2].map((i) => {
            const on = ports[i];
            const full = !on && ports.filter(Boolean).length >= n && n > 1;
            const a = amps?.[i];
            const col = chColor(i + 1);
            const grabbable = canDrag && on && at(i) !== null;
            return (
              <div key={i} className="relative">
                <button
                  type="button"
                  data-port
                  disabled={busy || full || (on && last)}
                  title={
                    full
                      ? `${term.name || term.id} is ${phasesWord(n)!.toLowerCase()}: take a CT off first`
                      : on && last
                        ? 'At least one CT'
                        : on
                          ? 'Take this CT off the cable'
                          : n === 1 && ports.some(Boolean)
                            ? 'Move the CT to this port'
                            : 'Put a CT on the cable'
                  }
                  onClick={() => onToggle(i)}
                  className={['relative flex h-12 w-full cursor-pointer items-center gap-2 rounded-xl px-1 text-left hover:bg-gray-100 disabled:cursor-default disabled:hover:bg-transparent dark:hover:bg-white/10', full ? 'bg-gray-100 dark:bg-gray-800' : ''].join(' ')}
                >
                  {/* Its own colour always: filled on this cable end, a ring when not used; the words say which. */}
                  <span className="h-6 w-6 shrink-0 rounded-full border-[4px] bg-white dark:bg-gray-900" style={{ borderColor: col, ...(on ? { background: col } : {}) }} />
                  <span className="min-w-0">
                    <span className={`block text-xs ${on ? 'font-semibold' : 'font-normal'}`} style={{ color: col }}>
                      ch{i + 1}
                    </span>
                    <span className="block font-mono text-[11px] text-gray-600 dark:text-gray-300">{on ? (a === undefined ? 'in use' : `${ampsText(a)} A`) : 'not used'}</span>
                  </span>
                </button>
                {/* The socket on the device's edge the CT's lead comes out of: on 2 or 3 phases its line
                    is dragged from here (a big hit area around the small circle). */}
                <span
                  {...(grabbable ? dragHandlers : {})}
                  onPointerDown={grabbable ? grab(i) : undefined}
                  title={grabbable ? 'Drag to another phase' : undefined}
                  className={['absolute top-1/2 -right-[25px] z-10 flex h-9 w-9 -translate-y-1/2 items-center justify-center', grabbable ? 'cursor-grab touch-none' : 'pointer-events-none'].join(' ')}
                >
                  <span data-socket className="h-3 w-3 rounded-full border-2 bg-white dark:bg-gray-900" style={{ borderColor: col }} />
                </span>
              </div>
            );
          })}
        </div>
        <div />
        {/* The cable end, as the site's workspace draws its terminal. */}
        <div data-cable className={`min-w-0 text-xs ${endBox(term.side)}`}>
          {/* Its name whole; its side and phases wrap under it on a narrow card. */}
          <div className="flex min-h-8 flex-wrap items-center gap-x-1.5 px-2 py-1">
            {head ? <HeadIcon /> : <TailIcon />}
            <b className="text-[13px] break-words">{term.id}</b>
            <span className="ml-auto text-[11px] text-gray-600 dark:text-gray-300">
              {term.side} · {phasesShort(n)}
            </span>
          </div>
          <div className="flex flex-col gap-1.5 p-1.5">
            {labels.map((label, k) => {
              // A phase without a CT on it: dashed, saying so.
              const owner = [0, 1, 2].find((i) => ports[i] && at(i) === k);
              const bare = owner === undefined;
              const grabbable = canDrag && !bare;
              return (
                <div
                  key={k}
                  data-cslot
                  data-k={k}
                  {...(grabbable ? dragHandlers : {})}
                  onPointerDown={grabbable ? grab(owner!) : undefined}
                  title={grabbable ? 'Drag to another phase' : undefined}
                  className={[
                    'flex h-9 items-center gap-1.5 border pr-1.5 pl-7',
                    head ? 'rounded-md' : 'rounded-xl',
                    grabbable ? 'cursor-grab touch-none' : '',
                    drag && drag.over === k ? 'ring-2 ring-brand-500' : '',
                    bare
                      ? 'border-dashed border-warning-400 bg-warning-50 dark:border-warning-500/60 dark:bg-warning-500/10'
                      : 'border-gray-300 dark:border-gray-600',
                  ].join(' ')}
                >
                  {/* The wire, bold in its colour (as the rows below and the map L tags). */}
                  <b className="w-5 font-mono" style={{ color: chColor(k + 1) }}>
                    {label}
                  </b>
                  <span className="truncate">
                    {/* The app knows the phase and the port on it, not the simulator's line names. */}
                    {bare ? <span className="text-warning-700 dark:text-warning-400">needs a CT</span> : <span style={{ color: chColor(owner + 1) }}>ch{owner + 1}</span>}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
        <svg className="pointer-events-none absolute inset-0 h-full w-full overflow-visible">
          {[0, 1, 2].map((i) => {
            const p = geo.ports[i];
            const k = at(i);
            if (!p || k === null) return null;
            const s = k !== null ? geo.slots[k] : null;
            // The CT: a ring on the conductor, at the slot's start.
            if (!s) return null;
            const col = chColor(i + 1);
            if (drag?.i === i)
              return (
                <g key={i}>
                  <path d={wire(p.x, p.y, drag.x, drag.y)} fill="none" stroke={col} strokeWidth={3.5} strokeLinecap="round" strokeDasharray="7 5" />
                  <circle cx={drag.x} cy={drag.y} r={9} fill="none" stroke={col} strokeWidth={4.5} />
                </g>
              );
            const end = { x: s.left + 13, y: s.top + s.height / 2 };
            return (
              <g key={i}>
                <path d={wire(p.x, p.y, end.x - 9, end.y)} fill="none" stroke={col} strokeWidth={3.5} strokeLinecap="round" />
                <circle cx={end.x} cy={end.y} r={9} fill="none" stroke={col} strokeWidth={4.5} />
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}
