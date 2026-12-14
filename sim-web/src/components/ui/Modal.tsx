// Copied from feed-mapper-portal (src/components/ui/Modal.tsx). Local change: in dark mode the dialog
// is lighter than the cards, with an edge and deeper shadow, so it stands out on dark pages.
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
