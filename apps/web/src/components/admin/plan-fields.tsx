import type { ReactNode } from 'react';

export const inputClass =
  'block h-11 w-full min-w-0 rounded-md border border-input bg-background px-3 text-base shadow-sm placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none sm:text-sm';
export const cardClass = 'min-w-0 space-y-4 rounded-lg border bg-card p-4 sm:p-6';
export const gridClass = 'grid items-end gap-4 sm:grid-cols-2 xl:grid-cols-4';

export function Labelled({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <label className="grid min-w-0 gap-1.5 text-sm font-medium">
      {label}
      {children}
    </label>
  );
}

export function Choice({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (v: string) => void;
}) {
  return (
    <Labelled label={label}>
      <select className={inputClass} value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </Labelled>
  );
}

export function NumberInput({
  label,
  value,
  min,
  max,
  placeholder,
  strong,
  onChange,
}: {
  label: string;
  value: string;
  min: number;
  max: number;
  placeholder?: string;
  strong?: boolean;
  onChange: (v: string) => void;
}) {
  return (
    <Labelled label={label}>
      <input
        type="number"
        inputMode="numeric"
        className={`${inputClass} ${strong ? 'border-2 border-primary font-bold' : ''}`}
        value={value}
        min={min}
        max={max}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
      />
    </Labelled>
  );
}
