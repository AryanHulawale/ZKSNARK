// A number typed freely, and taken when the person leaves the field or presses Enter.
// `onTake` returns the number actually used, which may be rounded or moved into range.

import { useEffect, useState } from "react";

export function NumberField(props: { id?: string; value: number; step?: number; min?: number; max?: number; onTake: (value: number) => number }) {
  const { id, value, step, min, max, onTake } = props;
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);

  function take() {
    const typed = Number(text);
    setText(String(text.trim() !== "" && Number.isFinite(typed) && typed !== value ? onTake(typed) : value));
  }

  return (
    <input
      id={id}
      type="number"
      className="numbers"
      value={text}
      step={step}
      min={min}
      max={max}
      onChange={(e) => setText(e.target.value)}
      onBlur={take}
      onKeyDown={(e) => e.key === "Enter" && take()}
    />
  );
}
