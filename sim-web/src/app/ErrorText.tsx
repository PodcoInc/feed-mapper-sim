import type { ReactNode } from 'react';
import { appErrorDetails, appErrorText } from '../api/app';

/**
 * A refused call as the app shows it: one plain sentence with what to do, and the code and the
 * server's own words folded under Details (for a tester or a report, not for the field).
 */
export function appErrorNode(e: unknown): ReactNode {
  return (
    <>
      {appErrorText(e)}
      <details className="mt-1 text-xs">
        <summary className="cursor-pointer select-none">Details</summary>
        <pre className="mt-1 font-mono text-[11px] break-words whitespace-pre-wrap">{appErrorDetails(e)}</pre>
      </details>
    </>
  );
}
