import { useCallback, useEffect, useState, type ReactNode } from 'react';
import type { AppApi, CableEnd, ResultDetail, ResultRow, RunView } from '../api/app';
import { appErrorNode } from './ErrorText';
import { useTokenRenewed } from './UserBar';

/**
 * One tail as it stands (GET result), the run it is read with (`runId`, else its owner's latest
 * run), and the site's cable ends. `list`: also read the site's results for its row; without it the
 * row is the detail's own (a detail is a row and more).
 */
export function useTailResult(api: AppApi, site: string, tailId: string, runId: string | null | undefined, opts: { list?: boolean } = {}) {
  const list = !!opts.list;
  const [row, setRow] = useState<ResultRow | null>(null);
  const [d, setD] = useState<ResultDetail | null>(null);
  const [run, setRun] = useState<RunView | null>(null);
  const [cableEnds, setCableEnds] = useState<CableEnd[]>([]);
  // A plain sentence, the code under Details (appErrorNode), or a sentence of the page's own.
  const [error, setError] = useState<ReactNode>(null);

  const load = useCallback(async () => {
    try {
      const [rows, a, dom] = await Promise.all([list ? api.results(site) : Promise.resolve(null), api.result(site, tailId), api.domain(site)]);
      setRow(rows ? (rows.ends.find((r) => r.cable_end.id === tailId) ?? null) : a);
      setD(a);
      setCableEnds(dom.cable_ends);
      // The run the answer's evidence is from: a suggestion's own run, else the owner's latest, else
      // the run the status came from (an owner with no run of their own), else a settled result's.
      const suggests = a.status === 'suggested' || a.status === 'conflict' ? a.from_run_id : null;
      const rid = runId ?? suggests ?? a.run_id ?? a.from_run_id ?? a.confirmed?.from_run_id ?? null;
      setRun(rid ? await api.run(site, rid).catch(() => null) : null);
      setError(null);
    } catch (e) {
      setError(appErrorNode(e));
    }
  }, [api, site, tailId, runId, list]);
  // Another tail or run: nothing of the last one shows meanwhile.
  useEffect(() => {
    setRow(null);
    setD(null);
    setRun(null);
  }, [tailId, runId]);
  useEffect(() => {
    void load();
  }, [load]);
  useTokenRenewed(
    useCallback(() => {
      // What failed while signed out is not true any more.
      setError(null);
      void load();
    }, [load]),
  );
  return { row, d, run, cableEnds, error, setError, load };
}
