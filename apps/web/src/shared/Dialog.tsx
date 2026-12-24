// A window over the page that has to be answered first. Escape, the cross and a click
// beside it close it without doing anything.

import { useEffect, useId, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Icon } from "./Icon.tsx";

export function Dialog({ title, onClose, foot, children }: { title: string; onClose: () => void; foot?: ReactNode; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const element = dialog.current!;
    if (!element.open) element.showModal();
    return () => element.close();
  }, []);
  // Outside the panel that opened it, whose styles are for its own content.
  return createPortal(
    <dialog
      ref={dialog}
      className="dialog"
      aria-labelledby={id}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onMouseDown={(event) => event.target === dialog.current && onClose()}
    >
      <div>
        <div className="dialog-head">
          <h2 id={id}>{title}</h2>
          <button className="button quiet square compact" aria-label="Close" onClick={onClose}>
            <Icon name="close" />
          </button>
        </div>
        <div className="dialog-body">{children}</div>
        {foot && <div className="dialog-foot">{foot}</div>}
      </div>
    </dialog>,
    document.body,
  );
}

// A yes or a no, before something that can't be undone.
export function Confirm(props: { title: string; yes: string; danger?: boolean; busy?: boolean; onYes: () => void; onNo: () => void; children: ReactNode }) {
  const { title, yes, danger, busy, onYes, onNo, children } = props;
  return (
    <Dialog
      title={title}
      onClose={onNo}
      foot={
        <>
          <button className="button secondary" onClick={onNo} disabled={busy}>
            Cancel
          </button>
          <button className={danger ? "button danger" : "button"} onClick={onYes} disabled={busy}>
            {busy && <span className="spinner" />}
            {yes}
          </button>
        </>
      }
    >
      {children}
    </Dialog>
  );
}
