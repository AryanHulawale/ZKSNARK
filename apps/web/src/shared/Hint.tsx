// An (i) beside a word, with the explanation behind it for whoever wants it.

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Icon } from "./Icon.tsx";

export function Hint({ about, children }: { about: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const place = useRef<HTMLSpanElement>(null);
  const text = useRef<HTMLSpanElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    // Slide it back onto the screen if it sticks out at the side.
    const box = text.current!.getBoundingClientRect();
    const over = Math.max(0, box.right - (document.documentElement.clientWidth - 12)) - Math.max(0, 12 - box.left);
    text.current!.style.marginLeft = `${-over}px`;
    const away = (event: Event) => {
      if (event instanceof KeyboardEvent ? event.key === "Escape" : !place.current!.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", away);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", away);
    };
  }, [open]);

  return (
    <span className="hint" ref={place}>
      <button type="button" aria-label={`About ${about}`} aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
        <Icon name="info" size={16} />
      </button>
      {open && (
        <span className="hint-text" id={id} ref={text} role="note">
          {children}
        </span>
      )}
    </span>
  );
}
