import type { ReactNode } from 'react';
import { appErrorDetails, appErrorText } from '../api/app';

/** A refused call: one plain sentence with what to do; the code and the server's words folded under Details. */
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
