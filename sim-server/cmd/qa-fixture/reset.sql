-- Deletes one QA fixture domain and every row under it, in one transaction.
-- psql -v site=QA-FIXTURE -v finish=ROLLBACK|COMMIT (ROLLBACK: a dry run that only counts).
-- mapper-server has no API to delete a domain and its foreign keys do not cascade.
\set ON_ERROR_STOP on
\pset footer off
BEGIN;

CREATE TEMP TABLE fx_dom ON COMMIT DROP AS
  SELECT id, external_id FROM domains WHERE external_id = :'site';

-- Guard 1: only domains whose external id starts with QA-FIXTURE.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM fx_dom WHERE external_id NOT LIKE 'QA-FIXTURE%') THEN
    RAISE EXCEPTION 'not a QA fixture domain';
  END IF;
END $$;

-- Guard 2: the tables below are every table whose foreign keys lead to domains, read from the
-- live schema (pg_constraint). A table added later stops the reset until it is listed here.
DO $$
DECLARE live text[]; mine text[] := ARRAY[
  'cable_ends','channel_bindings','device_assignments','domain_config_changes','end_results',
  'manual_results','pair_scores','rejected_suggestions','run_channels','run_devices','run_events','runs'];
BEGIN
  WITH RECURSIVE fk AS (
    SELECT conrelid::regclass::text AS child, confrelid::regclass::text AS parent
    FROM pg_constraint WHERE contype = 'f'
  ), down(t) AS (
    SELECT child FROM fk WHERE parent = 'domains'
    UNION
    SELECT fk.child FROM fk JOIN down ON fk.parent = down.t
  )
  SELECT array_agg(DISTINCT t ORDER BY t) INTO live FROM down WHERE t <> 'domains';
  IF live IS DISTINCT FROM (SELECT array_agg(x ORDER BY x) FROM unnest(mine) x) THEN
    RAISE EXCEPTION 'tables under domains changed: live % , listed %', live, mine;
  END IF;
END $$;

CREATE TEMP TABLE fx_end ON COMMIT DROP AS
  SELECT id FROM cable_ends WHERE domain_id IN (SELECT id FROM fx_dom);
CREATE TEMP TABLE fx_run ON COMMIT DROP AS
  SELECT id FROM runs WHERE domain_id IN (SELECT id FROM fx_dom);

-- Guard 3: no run of the domain is still going (its actor would be holding it).
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM runs WHERE id IN (SELECT id FROM fx_run)
             AND state NOT IN ('done','failed','cancelled')) THEN
    RAISE EXCEPTION 'a run of the fixture is still going';
  END IF;
END $$;

-- Guard 4: every row to delete belongs to the fixture domain alone: no row ties a fixture end or
-- run to another domain's end or run.
DO $$
DECLARE n bigint;
BEGIN
  SELECT
    (SELECT count(*) FROM rejected_suggestions WHERE
       (run_id IN (SELECT id FROM fx_run) OR head_end_id IN (SELECT id FROM fx_end) OR tail_end_id IN (SELECT id FROM fx_end))
       AND NOT (run_id IN (SELECT id FROM fx_run) AND head_end_id IN (SELECT id FROM fx_end) AND tail_end_id IN (SELECT id FROM fx_end)))
  + (SELECT count(*) FROM pair_scores WHERE
       (run_id IN (SELECT id FROM fx_run) OR head_end_id IN (SELECT id FROM fx_end) OR tail_end_id IN (SELECT id FROM fx_end))
       AND NOT (run_id IN (SELECT id FROM fx_run) AND head_end_id IN (SELECT id FROM fx_end) AND tail_end_id IN (SELECT id FROM fx_end)))
  + (SELECT count(*) FROM end_results WHERE
       (run_id IN (SELECT id FROM fx_run) OR cable_end_id IN (SELECT id FROM fx_end) OR matched_end_id IN (SELECT id FROM fx_end))
       AND NOT (run_id IN (SELECT id FROM fx_run) AND cable_end_id IN (SELECT id FROM fx_end)
                AND (matched_end_id IS NULL OR matched_end_id IN (SELECT id FROM fx_end))))
  + (SELECT count(*) FROM manual_results WHERE
       (cable_end_id IN (SELECT id FROM fx_end) OR matched_end_id IN (SELECT id FROM fx_end) OR from_run_id IN (SELECT id FROM fx_run))
       AND NOT (cable_end_id IN (SELECT id FROM fx_end)
                AND (matched_end_id IS NULL OR matched_end_id IN (SELECT id FROM fx_end))
                AND (from_run_id IS NULL OR from_run_id IN (SELECT id FROM fx_run))))
  + (SELECT count(*) FROM run_channels WHERE
       (run_id IN (SELECT id FROM fx_run) OR cable_end_id IN (SELECT id FROM fx_end))
       AND NOT (run_id IN (SELECT id FROM fx_run) AND cable_end_id IN (SELECT id FROM fx_end)))
  + (SELECT count(*) FROM channel_bindings WHERE
       (domain_id IN (SELECT id FROM fx_dom) OR cable_end_id IN (SELECT id FROM fx_end))
       AND NOT (domain_id IN (SELECT id FROM fx_dom) AND cable_end_id IN (SELECT id FROM fx_end)))
  + (SELECT count(*) FROM device_assignments WHERE domain_id IN (SELECT id FROM fx_dom)
       AND device_id NOT LIKE '02-46-58-%')
  INTO n;
  IF n > 0 THEN
    RAISE EXCEPTION '% rows tie the fixture to another domain or device', n;
  END IF;
END $$;

-- Children first. Each line prints the table and how many rows it lost.
WITH d AS (DELETE FROM rejected_suggestions WHERE run_id IN (SELECT id FROM fx_run) RETURNING 1)
  SELECT 'rejected_suggestions' AS t, count(*) FROM d;
WITH d AS (DELETE FROM pair_scores WHERE run_id IN (SELECT id FROM fx_run) RETURNING 1)
  SELECT 'pair_scores', count(*) FROM d;
WITH d AS (DELETE FROM end_results WHERE run_id IN (SELECT id FROM fx_run) RETURNING 1)
  SELECT 'end_results', count(*) FROM d;
WITH d AS (DELETE FROM manual_results WHERE cable_end_id IN (SELECT id FROM fx_end) RETURNING 1)
  SELECT 'manual_results', count(*) FROM d;
WITH d AS (DELETE FROM run_events WHERE run_id IN (SELECT id FROM fx_run) RETURNING 1)
  SELECT 'run_events', count(*) FROM d;
WITH d AS (DELETE FROM run_channels WHERE run_id IN (SELECT id FROM fx_run) RETURNING 1)
  SELECT 'run_channels', count(*) FROM d;
WITH d AS (DELETE FROM run_devices WHERE run_id IN (SELECT id FROM fx_run) RETURNING 1)
  SELECT 'run_devices', count(*) FROM d;
WITH d AS (DELETE FROM runs WHERE id IN (SELECT id FROM fx_run) RETURNING 1)
  SELECT 'runs', count(*) FROM d;
WITH d AS (DELETE FROM channel_bindings WHERE domain_id IN (SELECT id FROM fx_dom) RETURNING 1)
  SELECT 'channel_bindings', count(*) FROM d;
WITH d AS (DELETE FROM cable_ends WHERE id IN (SELECT id FROM fx_end) RETURNING 1)
  SELECT 'cable_ends', count(*) FROM d;
WITH d AS (DELETE FROM device_assignments WHERE domain_id IN (SELECT id FROM fx_dom) RETURNING 1)
  SELECT 'device_assignments', count(*) FROM d;
WITH d AS (DELETE FROM domain_config_changes WHERE domain_id IN (SELECT id FROM fx_dom) RETURNING 1)
  SELECT 'domain_config_changes', count(*) FROM d;
WITH d AS (DELETE FROM domains WHERE id IN (SELECT id FROM fx_dom) RETURNING 1)
  SELECT 'domains', count(*) FROM d;

:finish;
