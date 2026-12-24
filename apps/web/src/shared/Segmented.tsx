// A choice between a few options, drawn as one bar.

export function Segmented<T extends string>(props: {
  label: string;
  name: string;
  value: T;
  options: readonly (readonly [T, string])[];
  full?: boolean; // as wide as what it stands in
  onChange: (value: T) => void;
}) {
  return (
    <div className={props.full ? "segmented full" : "segmented"} role="radiogroup" aria-label={props.label}>
      {props.options.map(([value, text]) => (
        <label key={value} className={props.value === value ? "chosen" : undefined}>
          <input type="radio" name={props.name} checked={props.value === value} onChange={() => props.onChange(value)} />
          {text}
        </label>
      ))}
    </div>
  );
}
