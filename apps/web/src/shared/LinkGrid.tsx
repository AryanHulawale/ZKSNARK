// A few ways to go on, side by side: a picture, a name, and what is there.

import { Link } from "../router.tsx";
import { Icon, type IconName } from "./Icon.tsx";

export const LinkGrid = ({ links }: { links: readonly { to: string; icon: IconName; name: string; what: string }[] }) => (
  <ul className="link-grid">
    {links.map(({ to, icon, name, what }) => (
      <li key={to}>
        <Link to={to}>
          <Icon name={icon} />
          <span>
            <strong>{name}</strong>
            <span className="sub">{what}</span>
          </span>
        </Link>
      </li>
    ))}
  </ul>
);
