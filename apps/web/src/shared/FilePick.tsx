// Choosing a file: a button that opens the browser's file window, or a box that also takes
// a file dropped on it. The text is read here; nothing is sent anywhere.

import { useState, type DragEvent, type ReactNode } from "react";
import { Icon, type IconName } from "./Icon.tsx";

export type Opened = { name: string; text: string };

export async function openFile(file: File): Promise<Opened> {
  try {
    return { name: file.name, text: await file.text() };
  } catch {
    throw new Error(`${file.name} can't be read. It may have been moved or deleted.`);
  }
}

export function Pick(props: { className: string; accept: string; onTake: (file: File) => void; children: ReactNode }) {
  const { className, accept, onTake, children } = props;
  return (
    <label className={`pick ${className}`}>
      <input
        className="visually-hidden"
        type="file"
        accept={accept}
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) onTake(file);
          e.target.value = ""; // the same file can be picked again
        }}
      />
      {children}
    </label>
  );
}

// `over` is for a page that takes a file dropped anywhere on it.
export function FileBox(props: { icon: IconName; title: string; accept: string; busy?: boolean; over?: boolean; onTake: (file: File) => void; children: ReactNode }) {
  const { icon, title, accept, busy, over, onTake, children } = props;
  const drop = useDrop(onTake);
  return (
    <div {...drop.on}>
      <Pick className={over || drop.over ? "file-box over" : "file-box"} accept={accept} onTake={onTake}>
        <span className="empty-mark">{busy ? <span className="spinner" /> : <Icon name={icon} size={22} />}</span>
        <strong>{title}</strong>
        <span className="button">Choose a file</span>
        <span className="quiet small">
          <span className="with-mouse">Or drop it here. </span>
          {children}
        </span>
      </Pick>
    </div>
  );
}

// What makes an element take a dropped file.
export function useDrop(onTake: (file: File) => void) {
  const [over, setOver] = useState(false);
  return {
    over,
    on: {
      onDragOver: (event: DragEvent) => {
        event.preventDefault();
        event.stopPropagation();
        setOver(true);
      },
      onDragLeave: () => setOver(false),
      onDrop: (event: DragEvent) => {
        event.preventDefault();
        event.stopPropagation();
        setOver(false);
        const file = event.dataTransfer.files[0];
        if (file) onTake(file);
      },
    },
  };
}
