// Ctrl K: go to any screen, or any part of one, by typing a few letters of its name.

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { go } from "../router.tsx";
import { Icon, type IconName } from "../shared/Icon.tsx";
import { find, type Place } from "./find.ts";
import { offered } from "./screens.ts";

type Entry = Place & { icon: IconName };

const places = (): Entry[] => [
  { to: "/", name: "Start page", icon: "home", what: "What QueryGuard is, and how it works." },
  ...offered().flatMap((s): Entry[] => [
    { to: s.to, name: s.name, icon: s.icon, what: s.what },
    ...(s.parts ?? []).slice(1).map((p) => ({ to: p.to, name: p.name, icon: p.icon, within: s.name })),
  ]),
];

export function GoTo({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [typed, setTyped] = useState("");
  const [at, setAt] = useState(0);
  const id = useId();
  const found = find(places(), typed);

  useEffect(() => {
    const element = dialog.current!;
    if (!element.open) element.showModal();
    return () => element.close();
  }, []);
  useEffect(() => void list.current?.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest" }), [at, typed]);

  const open = (to: string) => {
    onClose();
    go(to);
  };

  function onKey(event: KeyboardEvent) {
    if (event.key === "ArrowDown") setAt(Math.min(found.length - 1, at + 1));
    else if (event.key === "ArrowUp") setAt(Math.max(0, at - 1));
    else if (event.key === "Enter" && found[at]) open(found[at].to);
    else return;
    event.preventDefault();
  }

  return (
    <dialog
      ref={dialog}
      className="dialog go-to"
      aria-label="Go to"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onMouseDown={(event) => event.target === dialog.current && onClose()}
    >
      <div className="go-to-field">
        <Icon name="search" />
        <input
          type="text"
          role="combobox"
          aria-expanded="true"
          aria-controls={id}
          aria-activedescendant={found[at] && `${id}-${at}`}
          aria-label="Where to"
          placeholder="Go to a screen…"
          autoFocus
          value={typed}
          onChange={(e) => {
            setTyped(e.target.value);
            setAt(0);
          }}
          onKeyDown={onKey}
        />
        <kbd>Esc</kbd>
      </div>
      <ul className="go-to-list" id={id} role="listbox" aria-label="Screens" ref={list}>
        {found.map((place, i) => (
          <li key={place.to} id={`${id}-${i}`} role="option" aria-selected={i === at} onMouseMove={() => i !== at && setAt(i)} onClick={() => open(place.to)}>
            <Icon name={place.icon} />
            <span>
              {place.within && <span className="quiet">{place.within} / </span>}
              {place.name}
              {place.what && <span className="sub">{place.what}</span>}
            </span>
          </li>
        ))}
        {found.length === 0 && <li className="quiet">Nothing is called that.</li>}
      </ul>
    </dialog>
  );
}
