/** Modal inspector on a native <dialog>: Escape and the backdrop close it, focus is trapped by the browser. */
import { useEffect, useRef, type ReactNode } from "react";
import { Icon } from "./Icon.tsx";

export function Lightbox({
  open,
  title,
  onClose,
  onKey,
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  /** Extra keyboard shortcuts while open; return true when handled. */
  onKey?: (e: KeyboardEvent) => boolean;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open && !el.open) el.showModal();
    if (!open && el.open) el.close();
  }, [open]);

  useEffect(() => {
    if (!open || !onKey) return;
    const handler = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA")) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (onKey(e)) e.preventDefault();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [open, onKey]);

  return (
    <dialog
      ref={ref}
      className="lightbox"
      aria-label={title}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      {open ? (
        <div className="lightbox-inner">
          <header className="lightbox-head">
            <h2>{title}</h2>
            <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
              <Icon name="close" />
            </button>
          </header>
          {children}
        </div>
      ) : null}
    </dialog>
  );
}
