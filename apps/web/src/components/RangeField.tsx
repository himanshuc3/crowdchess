import { useId } from 'react'

/** A number chosen on a slider: its name, the value in large type, what it means, and the two ends. */
export function RangeField({
  label,
  help,
  value,
  min,
  max,
  unit = '',
  onChange,
}: {
  label: string
  help?: string
  value: number
  min: number
  max: number
  unit?: string
  onChange: (value: number) => void
}) {
  const id = useId()
  return (
    <div className="grid gap-3">
      <div className="flex items-baseline justify-between gap-4">
        <label htmlFor={id} className="font-display text-lg font-bold">
          {label}
        </label>
        <output htmlFor={id} className="font-display text-2xl font-bold text-main tabular-nums">
          {value}
          {unit}
        </output>
      </div>
      {help && <p className="-mt-2 text-sm text-muted-foreground">{help}</p>}
      <input id={id} type="range" min={min} max={max} step={1} value={value} onChange={(e) => onChange(Number(e.target.value))} className="nb-range" />
      <div className="flex justify-between text-xs text-muted-foreground tabular-nums">
        <span>
          {min}
          {unit}
        </span>
        <span>
          {max}
          {unit}
        </span>
      </div>
    </div>
  )
}
