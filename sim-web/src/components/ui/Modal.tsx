// Copied from feed-mapper-portal (src/components/ui/Modal.tsx) 2026-11-25. Local change: in dark
// mode the dialog is a shade lighter than the cards, with a clear edge and a deeper shadow, so it
// stands out from them (the portal's, the same colour as the cards, is hard to see on dark pages);
// the backdrop dims the page without hiding it.
import { useEffect, type ReactNode } from 'react';

interface ModalProps {
  open: boolean;
  title: string;
  /** Escape and a click outside call it. */
  onClose: () => void;
  children: ReactNode;
  /** A wider dialog, for a form of two columns. */
  wide?: boolean;
}

export function Modal({ open, title, onClose, children, wide = false }: ModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`w-full ${wide ? 'max-w-lg' : 'max-w-md'} rounded-2xl border border-gray-200 bg-white p-5 shadow-2xl dark:border-gray-600 dark:bg-gray-800`}
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="mb-4 text-base font-semibold text-gray-900 dark:text-white/90">{title}</h2>
        {children}
      </div>
    </div>
  );
}
