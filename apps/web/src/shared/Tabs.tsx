// The parts of a screen, one at a time.

export function Tabs<T extends string>(props: { label: string; value: T; tabs: readonly (readonly [T, string])[]; onChange: (tab: T) => void }) {
  return (
    <nav className="tabs" aria-label={props.label}>
      {props.tabs.map(([tab, text]) => (
        <button key={tab} aria-current={props.value === tab ? "page" : undefined} onClick={() => props.onChange(tab)}>
          {text}
        </button>
      ))}
    </nav>
  );
}
