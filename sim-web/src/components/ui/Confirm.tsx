import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react';
import { Button } from '.';
import { Modal } from './Modal';

/** What to ask: a title, what happens, and the button that does it. */
export interface ConfirmAsk {
  title: string;
  message?: ReactNode;
  /** The confirming button's label (default OK). */
  confirm?: string;
  /** It deletes or removes something: the button is red. */
  danger?: boolean;
  /** Nothing to confirm (it cannot be done now): only Cancel. */
  cancelOnly?: boolean;
}

type Ask = (a: ConfirmAsk) => Promise<boolean>;

const Ctx = createContext<Ask>(() => Promise.resolve(false));

/**
 * The page's own confirmation dialog, in place of the browser's: `await confirm({title, …})` is true
 * when confirmed, false when cancelled (Cancel, Escape, a click outside).
 */
export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [ask, setAsk] = useState<ConfirmAsk | null>(null);
  const done = useRef<(ok: boolean) => void>(() => undefined);
  const confirm = useCallback<Ask>(
    (a) =>
      new Promise<boolean>((resolve) => {
        done.current = resolve;
        setAsk(a);
      }),
    [],
  );
  const close = (ok: boolean) => {
    setAsk(null);
    done.current(ok);
  };
  return (
    <Ctx.Provider value={confirm}>
      {children}
      <Modal open={ask !== null} title={ask?.title ?? ''} onClose={() => close(false)}>
        {ask?.message && <div className="mb-5 text-sm text-gray-600 dark:text-gray-300">{ask.message}</div>}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" size="sm" onClick={() => close(false)}>
            Cancel
          </Button>
          {!ask?.cancelOnly && (
            <Button size="sm" className={ask?.danger ? '!bg-error-500 hover:!bg-error-600' : ''} onClick={() => close(true)} autoFocus>
              {ask?.confirm ?? 'OK'}
            </Button>
          )}
        </div>
      </Modal>
    </Ctx.Provider>
  );
}

export const useConfirm = () => useContext(Ctx);
