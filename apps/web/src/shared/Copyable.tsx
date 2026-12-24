// A key, a token or an address, with a button that copies it.

import { Icon } from "./Icon.tsx";
import { copy } from "./toast.tsx";

export function Copyable({ value, what }: { value: string; what: string }) {
  return (
    <div className="copyable">
      <code>{value}</code>
      <button type="button" className="button secondary compact square" aria-label="Copy" title="Copy" onClick={() => void copy(value, what)}>
        <Icon name="copy" size={16} />
      </button>
    </div>
  );
}
