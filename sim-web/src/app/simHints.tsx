import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';

/**
 * A simulator note an app page asks the SIMULATOR panel to show (beside the app, never inside it):
 * what a real app would not say, e.g. where to make a device or lay out cable ends.
 */
export interface SimHint {
  text: string;
  links?: { label: string; href: string; external?: boolean }[];
}

type Set = (key: string, hint: SimHint | null) => void;
const Ctx = createContext<{ hints: Map<string, SimHint>; set: Set } | null>(null);

export function SimHintsProvider({ children }: { children: ReactNode }) {
  const [hints, setHints] = useState<Map<string, SimHint>>(new Map());
  const set: Set = (key, hint) =>
    setHints((cur) => {
      const next = new Map(cur);
      if (hint) next.set(key, hint);
      else next.delete(key);
      return next;
    });
  return <Ctx.Provider value={{ hints, set }}>{children}</Ctx.Provider>;
}

/** The panel's notes now, in the order they were set. */
export function useSimHints(): SimHint[] {
  return [...(useContext(Ctx)?.hints.values() ?? [])];
}

/** Shows `hint` in the SIMULATOR panel while the page is open (null: none). */
export function useSimHint(key: string, hint: SimHint | null) {
  const set = useContext(Ctx)?.set;
  const json = hint ? JSON.stringify(hint) : '';
  useEffect(() => {
    if (!set) return;
    set(key, json ? (JSON.parse(json) as SimHint) : null);
    return () => set(key, null);
    // `set` is a new function each render of the provider; the hint's text is what matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, json]);
}
