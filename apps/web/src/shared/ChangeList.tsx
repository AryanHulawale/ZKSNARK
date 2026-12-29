import type { Listed } from "./changes.ts";
import { Icon } from "./Icon.tsx";

// What the next edition of the rules would change.
export const ChangeList = ({ changes }: { changes: readonly Listed[] }) => (
  <ul className="change-list">
    {changes.map(({ icon, text }) => (
      <li key={text}>
        <Icon name={icon} size={16} />
        {text}
      </li>
    ))}
  </ul>
);
