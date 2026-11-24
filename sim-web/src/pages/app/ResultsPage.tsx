import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { appApi, appErrorText, type EndStatus, type HistoryEntry, type ResultDetail, type ResultList, type ResultRow } from '../../api/app';
import { appBase, endLabel, pairsText, statusTone, when, who } from '../../app/results';
import { UserBar } from '../../app/UserBar';
import { Badge, Card, ErrorBanner, Spinner, Toggle } from '../../components/ui';

const ORDER: EndStatus[] = ['matched', 'suggested', 'conflict', 'inconclusive', 'no_match', 'untested'];

/**
 * GET /domains/{id}/results: every assigned cable end of the site and where it stands, then one
 * end's detail and history. Results are not pushed: read again on opening and with Reload.
 */
export default function ResultsPage() {
  const { user = '', site = '' } = useParams();
  const api = useMemo(() => appApi(user), [user]);
  const [mine, setMine] = useState(false);
  const [list, setList] = useState<ResultList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setList(await api.results(site, { user: mine ? user : undefined }));
      setError(null);
    } catch (e) {
      setError(appErrorText(e));
    }
  }, [api, site, user, mine]);

  useEffect(() => {
    void load();
  }, [load]);

  const base = appBase(user, site);
  const sides: ('head' | 'tail')[] = ['head', 'tail'];
  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <UserBar user={user} site={site} onRenewed={() => void load()} />
      <div className="flex flex-wrap items-center gap-3">
        <Link to={base} className="text-sm text-brand-600 hover:underline dark:text-brand-400">
          ← {site}
        </Link>
        <h1 className="text-xl font-semibold text-gray-900 dark:text-white">Results</h1>
        <span className="flex items-center gap-2 text-sm text-gray-600 dark:text-gray-300">
          <Toggle on={mine} onChange={setMine} label="Only my tails (and their heads)" />
          Only my tails (and their heads)
        </span>
        <button type="button" className="text-sm text-brand-600 hover:underline dark:text-brand-400" onClick={() => void load()}>
          Reload
        </button>
        <Link to={`${base}/runs`} className="ml-auto text-sm text-brand-600 hover:underline dark:text-brand-400">
          Runs
        </Link>
      </div>
      {error && <ErrorBanner onClose={() => setError(null)}>{error}</ErrorBanner>}
      {!list && !error && <Spinner />}
      {list && (
        <>
          <div className="flex flex-wrap gap-2">
            {ORDER.map((s) => (
              <Badge key={s} tone={statusTone(s)}>
                {s} {list.counts[s] ?? 0}
              </Badge>
            ))}
          </div>
          {sides.map((side) => {
            const rows = list.ends.filter((r) => r.cable_end.side === side);
            return (
              <Card key={side} header={<span className="font-medium">{side === 'head' ? 'Heads' : 'Tails'}</span>}>
                {rows.length === 0 ? (
                  <p className="text-sm text-gray-500">None.</p>
                ) : (
                  <div className="divide-y divide-gray-100 dark:divide-gray-800">
                    {rows.map((r) => (
                      <div key={r.cable_end.id}>
                        <Row r={r} base={base} open={open === r.cable_end.id} toggle={() => setOpen(open === r.cable_end.id ? null : r.cable_end.id)} />
                        {open === r.cable_end.id && <Detail api={api} site={site} id={r.cable_end.id} base={base} />}
                      </div>
                    ))}
                  </div>
                )}
              </Card>
            );
          })}
        </>
      )}
    </div>
  );
}

function Row({ r, base, open, toggle }: { r: ResultRow; base: string; open: boolean; toggle: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-2 py-2 text-sm">
      <button type="button" className="w-4 text-gray-400" onClick={toggle} aria-label="Details">
        {open ? '▾' : '▸'}
      </button>
      <b className="cursor-pointer" onClick={toggle}>
        {endLabel(r.cable_end)}
      </b>
      {r.cable_end.user && <span className="text-xs text-gray-500">{who(r.cable_end.user)}</span>}
      <Badge tone={statusTone(r.status)}>{r.status}</Badge>
      {r.matched_end && <span>↔ {endLabel(r.matched_end)}</span>}
      {r.channel_pairs && <span className="text-xs text-gray-500">ch {pairsText(r.channel_pairs)}</span>}
      {r.how && (
        <span className="text-xs text-gray-500">
          {r.how} by {who(r.decided_by)} {when(r.decided_at)}
        </span>
      )}
      {r.conflict && <Badge tone="error">conflict</Badge>}
      {r.disagrees && <Badge tone="warning">⚠ a later run disagrees</Badge>}
      {r.rejected && <Badge tone="gray">rejected</Badge>}
      {r.replaced && <Badge tone="error">replaced</Badge>}
      {r.run_id && (
        <Link to={`${base}/runs/${r.run_id}`} className="ml-auto font-mono text-xs text-brand-600 hover:underline dark:text-brand-400">
          run {r.run_id.slice(-8)} →
        </Link>
      )}
    </div>
  );
}

function Detail({ api, site, id, base }: { api: ReturnType<typeof appApi>; site: string; id: string; base: string }) {
  const [d, setD] = useState<ResultDetail | null>(null);
  const [h, setH] = useState<HistoryEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    Promise.all([api.result(site, id), api.history(site, id)])
      .then(([a, b]) => {
        setD(a);
        setH(b.entries);
      })
      .catch((e) => setError(appErrorText(e)));
  }, [api, site, id]);
  if (error) return <ErrorBanner>{error}</ErrorBanner>;
  if (!d) return <Spinner />;
  const run = (rid: string) => (
    <Link to={`${base}/runs/${rid}`} className="font-mono text-brand-600 hover:underline dark:text-brand-400">
      {rid.slice(-8)}
    </Link>
  );
  return (
    <div className="mb-3 ml-6 space-y-2 rounded-lg bg-gray-50 p-3 text-xs dark:bg-white/[0.04]">
      <div>
        Channels: {d.channels.map((c) => `ch${c.channel} ${c.ct}`).join(', ')}
        {d.config_changed && <span className="ml-2 text-warning-600">the assignment changed since the run</span>}
      </div>
      <div>
        <b>Confirmed:</b>{' '}
        {d.confirmed ? (
          <>
            {d.confirmed.matched_end ? `↔ ${endLabel(d.confirmed.matched_end)}` : 'not connected'} · {d.confirmed.how} by {who(d.confirmed.user)}{' '}
            {when(d.confirmed.decided_at)} · run {run(d.confirmed.from_run_id)}
            {d.confirmed.channel_map && ` · channels ${d.confirmed.channel_map.map((p) => `${p.head.channel}→${p.tail.channel}`).join(', ')}`}
            {d.confirmed.note && ` · “${d.confirmed.note}”`}
          </>
        ) : (
          'nothing'
        )}
      </div>
      {d.conflict_with.length > 0 && (
        <div className="text-error-600 dark:text-error-400">
          <b>Conflicts with:</b>{' '}
          {d.conflict_with.map((c) => (
            <span key={c.id}>
              {who(c.user)}'s {c.cable_end.name} ↔ {c.matched_end?.name ?? 'not connected'} (run {run(c.from_run_id)}){' '}
            </span>
          ))}
        </div>
      )}
      {d.disagreements.length > 0 && (
        <div className="text-warning-600">
          <b>Later runs disagree:</b>{' '}
          {d.disagreements.map((x) => (
            <span key={x.run.id}>
              {who(x.run.user)}'s run {run(x.run.id)} suggests {x.suggests.name}{' '}
            </span>
          ))}
        </div>
      )}
      {d.replaced_by && (
        <div className="text-error-600 dark:text-error-400">
          <b>Replaced</b> by {who(d.replaced_by.user)} {when(d.replaced_by.at)}: “{d.replaced_by.note}”
          {d.replaced_by.result ? ` → now ${d.replaced_by.result.cable_end.name} ↔ ${d.replaced_by.result.matched_end?.name ?? 'not connected'}` : ' (cleared by an administrator)'}
        </div>
      )}
      {h && h.length > 0 && (
        <div>
          <b>History</b>
          <table className="mt-1">
            <tbody>
              {h.map((x) => (
                <tr key={x.id} className={x.cleared_at ? 'text-gray-400 line-through' : ''}>
                  <td className="pr-3">{when(x.decided_at)}</td>
                  <td className="pr-3">{x.matched_end ? `↔ ${x.matched_end.name}` : 'not connected'}</td>
                  <td className="pr-3">
                    {x.how} by {who(x.user)}
                  </td>
                  <td className="pr-3">run {run(x.from_run_id)}</td>
                  <td className="pr-3">{x.note ?? ''}</td>
                  <td>{x.cleared_at ? `cleared by ${who(x.cleared_by)} ${when(x.cleared_at)}` : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
