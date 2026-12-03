import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import { AppError, type EndResult, type ResultDetail, type RunView } from '../../api/app';
import { SiteHeader } from '../../app/SiteHeader';
import { confirmsAtOnce, saidByCard, TailCard } from '../../app/TailCard';
import TailPage from './TailPage';
import { STATUS, type Status } from '../../app/StatusChip';
import { appBase, runShort, when, who } from '../../app/results';
import { RunRing } from '../../app/RunRing';
import { LegendLink } from '../../app/lineStates';
import { deviceWords, Explain } from '../../app/ExplainBox';
import { explainFailure } from '../../app/explain';
import { useSite } from '../../app/SiteLayout';
import { appErrorNode } from '../../app/ErrorText';
import { useTokenRenewed } from '../../app/UserBar';
import { Button, ErrorBanner, Spinner } from '../../components/ui';

/**
 * One run in the app (design §8). While it goes: a ring counting down the capture, the phases and
 * each device. When done, a card per tail to settle: a match drawn head ━ tail to confirm; heads
 * it cannot tell apart as buttons, to pick the one seen on site; no head, to confirm not
 * connected. Settled cards fade and go below. Only the run's owner can settle them.
 */
export default function RunPage() {
  const { user = '', site = '', runId = '' } = useParams();
  const d = useSite();
  const [view, setView] = useState<RunView | null>(null);
  const [details, setDetails] = useState<Record<string, ResultDetail>>({});
  // A plain sentence, the code under Details (appErrorNode), or a sentence of the page's own.
  const [error, setError] = useState<ReactNode>(null);
  const [busy, setBusy] = useState<string | null>(null);
  // What Confirm all did, e.g. "Confirmed 2 · 1 needs a review".
  const [allDone, setAllDone] = useState<string | null>(null);
  const live = d.run && d.run.run.id === runId ? d.run : null;
  const state = live?.run.state ?? view?.state;
  const base = appBase(user, site);

  const load = useCallback(async () => {
    try {
      const r = await d.api.run(site, runId);
      setView(r);
      const tails = (r.result?.ends ?? []).filter((e) => e.cable_end.side === 'tail');
      const got = await Promise.all(tails.map((e) => d.api.result(site, e.cable_end.id).catch(() => null)));
      const m: Record<string, ResultDetail> = {};
      got.forEach((x, i) => {
        if (x) m[tails[i].cable_end.id] = x;
      });
      setDetails(m);
    } catch (e) {
      setError(appErrorNode(e));
    }
  }, [d.api, site, runId]);
  useEffect(() => {
    void load();
  }, [load, live?.run.state]);

  const owner = view ? view.user.id === user : false;
  const tails = (view?.result?.ends ?? []).filter((e) => e.cable_end.side === 'tail');
  const open = tails.filter((e) => e.standing === 'waiting');
  const settled = tails.filter((e) => e.standing !== 'waiting');
  // The run's matches that one tap confirms; the others need a look first (Review).
  const matchedOpen = open.filter((e) => confirmsAtOnce(e, details[e.cable_end.id], runId));
  const n = (o: EndResult['outcome'], phases?: boolean) =>
    tails.filter((e) => e.outcome === o && (phases === undefined || (e.reason === 'channel_ambiguous') === phases)).length;

  /** Runs a settling action; a confirm that would clear someone's earlier result asks to replace it. */
  const act = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key);
    setError(null);
    try {
      await fn();
      await load();
    } catch (e) {
      if (!saidByCard(e)) setError(appErrorNode(e));
      throw e;
    } finally {
      setBusy(null);
    }
  };
  /** Confirms each of them in turn; one that something got in the way of meanwhile is left for a review. */
  const confirmAll = async () => {
    setBusy('all');
    setError(null);
    setAllDone(null);
    let done = 0;
    let review = 0;
    for (const e of matchedOpen) {
      try {
        await d.api.confirm(site, e.cable_end.id, { run_id: runId });
        done += 1;
      } catch (err) {
        if (err instanceof AppError && err.status === 409) {
          review += 1;
        } else {
          setError(appErrorNode(err));
          break;
        }
      }
    }
    await load();
    setBusy(null);
    const parts = [done > 0 ? `Confirmed ${done}` : null, review > 0 ? `${review} ${review === 1 ? 'needs' : 'need'} a review` : null];
    setAllDone(parts.filter(Boolean).join(' · ') || null);
  };
  const going = state && !['done', 'failed', 'cancelled'].includes(state);
  // A new token: read the run again (the site's socket connects again by itself).
  useTokenRenewed(
    useCallback(() => {
      // What failed while signed out is not true any more.
      setError(null);
      void load();
    }, [load]),
  );
  return (
    <div className="mx-auto max-w-xl space-y-4 pb-40">
      <div>
        <SiteHeader user={user} site={site} tab="runs" refresh={view} />
        {/* Which run, under the site's tabs: back to the list, and who ran it when. */}
        {/* On a phone the run's id goes under the rest rather than cutting who ran it. */}
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
          <Link to={`${base}/runs`} className="shrink-0 whitespace-nowrap text-brand-600 hover:underline dark:text-brand-400">
            ‹ All runs
          </Link>
          <span className="text-gray-500 dark:text-gray-400">
            {view ? `${when(view.queued_at)} · ${who(view.user)}` : ''}
          </span>
          <span className="ml-auto font-mono text-xs text-gray-400">{runShort(runId)}</span>
        </div>
      </div>
      {/* Signed out or no server: the banner says it once, not each failed call again. */}
      {error && !d.blocked && <ErrorBanner onClose={() => setError(null)}>{error}</ErrorBanner>}
      {!view && !error && <Spinner />}

      {going && (live || view) && (
        <>
          <RunRing run={live?.run ?? view!} progress={live?.progress ?? null} />
          {!live && <p className="text-center text-xs text-gray-500">Step by step progress goes only to the user who started the run.</p>}
          <p className="text-center text-xs text-gray-500">You can leave this page: the site shows when it is done.</p>
          {/* Still in the queue: its owner may take it out before it starts. */}
          {state === 'queued' && owner && (
            <div className="flex justify-center">
              <Button
                variant="secondary"
                loading={busy === 'cancel'}
                disabled={!!d.blocked}
                onClick={() =>
                  void act('cancel', async () => {
                    await d.api.cancelQueued(site, runId);
                  })
                }
              >
                Cancel this run
              </Button>
            </div>
          )}
        </>
      )}

      {view?.state === 'cancelled' && (
        <div className="rounded-2xl border border-gray-300 bg-gray-50 p-4 text-sm dark:border-gray-700 dark:bg-gray-800/60">
          <p className="font-medium text-gray-800 dark:text-gray-100">Cancelled: this run did not start.</p>
          <Link to={base} className="mt-1 inline-block text-brand-600 hover:underline dark:text-brand-400">
            ‹ Back to the site
          </Link>
        </div>
      )}

      {view?.state === 'failed' && (
        <div className="rounded-2xl border border-error-300 bg-error-50 p-4 text-sm dark:border-error-500/40 dark:bg-error-500/10">
          <Explain x={explainFailure(view.failure_reason, view.failure_detail as Record<string, unknown> | null, deviceWords(d.state))} code={view.failure_reason} detail={view.failure_detail} />
        </div>
      )}

      {/* A run of one tail: that tail's page right here (what it found, settling it, its history). */}
      {view?.result && tails.length === 1 && (
        // Signed out or no server: shown, but nothing to tap that could only fail.
        <fieldset disabled={!!d.blocked} className="m-0 min-w-0 border-0 p-0">
          <TailPage embedded={{ tailId: tails[0].cable_end.id, runId, onChanged: () => void load() }} />
        </fieldset>
      )}

      {view?.result && tails.length !== 1 && (
        <>
          {/* What this run found, as the portal's run page says it. */}
          <Summary
            total={tails.length}
            parts={[
              { status: 'to_confirm', label: 'found a head', n: n('matched') },
              { status: 'cannot_tell', label: 'cannot tell', n: n('inconclusive', false) },
              { status: 'phases_unclear', label: 'phases unclear', n: n('inconclusive', true) },
              { status: 'no_head', label: 'no head', n: n('no_match') },
            ]}
          />
          <div className="-mt-2 flex justify-end">
            <LegendLink />
          </div>
          {!owner && <p className="text-center text-xs text-gray-500">Only {who(view.user)}, who ran it, can settle these.</p>}
          {allDone && (
            <div className="rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm text-gray-700 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-200">{allDone}</div>
          )}
          {tails.length > 0 && tails.every((e) => e.standing === 'confirmed' || e.standing === 'decided') && (
            <div className="rounded-xl bg-success-50 px-3 py-2 text-sm font-medium text-success-700 dark:bg-success-500/10 dark:text-success-400">
              ✓ All settled: the site shows the cables.
            </div>
          )}
          {/* Signed out or no server: the cards stay, their buttons cannot be tapped (the banner says why). */}
          <fieldset disabled={!!d.blocked} className="m-0 min-w-0 space-y-4 border-0 p-0">
          {[...open, ...settled].map((e) => (
            <TailCard
              key={e.cable_end.id}
              e={e}
              detail={details[e.cable_end.id]}
              owner={owner}
              site={site}
              runId={runId}
              cableEnds={d.state?.cable_ends ?? []}
              busy={busy}
              act={act}
              api={d.api}
              base={base}
            />
          ))}
          </fieldset>
          {tails.length === 0 && <p className="text-sm text-gray-500">This run has no tails.</p>}
        </>
      )}

      {/* Every tail the run found a head for, at once: only when there are two or more. */}
      {view?.state === 'done' && owner && matchedOpen.length >= 2 && (
        <div className="app-bar fixed inset-x-0 bottom-0 z-20 border-t border-gray-200 bg-white/95 px-4 py-2.5 backdrop-blur dark:border-gray-800 dark:bg-gray-900/95">
          <div className="mx-auto max-w-xl">
            <Button className="w-full" loading={busy === 'all'} disabled={!!d.blocked} onClick={() => void confirmAll()}>
              ✓ Confirm {matchedOpen.length} found heads
            </Button>
            {d.blocked && (
              <p className="mt-1 text-center text-xs text-gray-500 dark:text-gray-400">
                {d.blocked === 'signed_out' ? 'Signed out: get a new token to settle.' : 'No server: settling waits until it answers.'}
              </p>
            )}
          </div>
        </div>
      )}

    </div>
  );
}

/** What the run found, as one bar in the status colours and a line of counts. */
function Summary({ total, parts }: { total: number; parts: { status: Status; label: string; n: number }[] }) {
  const shown = parts.filter((p) => p.n > 0);
  return (
    <div>
      <div className="flex h-1.5 gap-0.5 overflow-hidden rounded-full">
        {shown.map((p) => (
          <span key={p.status} style={{ flex: p.n, background: STATUS[p.status].color }} />
        ))}
      </div>
      <div className="mt-1.5 flex flex-wrap gap-x-3 text-xs text-gray-500 dark:text-gray-400">
        <span>
          {total} tail{total === 1 ? '' : 's'}:
        </span>
        {shown.map((p) => (
          <span key={p.status} className="flex items-center gap-1">
            <span className="h-2 w-2 rounded-full" style={{ background: STATUS[p.status].color }} />
            {p.n} {p.label}
          </span>
        ))}
      </div>
    </div>
  );
}
