interface Props<T extends string | number> {
  name: string;
  legend: string;
  hideLegend?: boolean;
  value: T;
  options: readonly (readonly [T, string])[];
  onChange: (value: T) => void;
}

/** A row of choices where exactly one is on. Native radio buttons underneath. */
export function Segments<T extends string | number>({ name, legend, hideLegend, value, options, onChange }: Props<T>) {
  return (
    <fieldset className="segments">
      <legend className={hideLegend ? 'sr-only' : undefined}>{legend}</legend>
      <div className="segments__row">
        {options.map(([option, label]) => (
          <label key={option}>
            <input type="radio" name={name} checked={option === value} onChange={() => onChange(option)} />
            <span>{label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
