// Something on paper: only this is printed, not the page it was asked for on. The browser's
// print window opens by itself, and `onDone` is called once it has closed.

import { useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";

export function Print({ title, about, onDone, children }: { title: string; about?: ReactNode; onDone: () => void; children: ReactNode }) {
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    const before = document.title;
    document.title = title; // what the browser suggests as the file's name
    const finish = () => done.current();
    window.addEventListener("afterprint", finish);
    const timer = setTimeout(() => window.print(), 50);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("afterprint", finish);
      document.title = before;
    };
  }, [title]);
  return createPortal(
    <div className="on-paper">
      <h1>{title}</h1>
      {about && <p>{about}</p>}
      {children}
    </div>,
    document.body,
  );
}
