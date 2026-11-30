import { cn } from '@/lib/utils'

export interface Choice<T extends string> {
  value: T
  label: string
  /** A line under the label; makes the choice a card. */
  description?: string
}

/**
 * One choice out of a few, drawn as buttons or cards. They are real radio inputs underneath, so the keyboard,
 * screen readers and forms treat them as radios.
 */
export function ChoiceGroup<T extends string>({
  legend,
  name,
  value,
  onChange,
  choices,
  stacked = false,
  className,
}: {
  legend: string
  name: string
  value: T
  onChange: (value: T) => void
  choices: Choice<T>[]
  /** One per line (for choices with descriptions). */
  stacked?: boolean
  className?: string
}) {
  return (
    <fieldset className={cn('m-0 min-w-0 border-0 p-0', className)}>
      <legend className="sr-only">{legend}</legend>
      <div className={cn('flex gap-3', stacked ? 'flex-col' : 'flex-wrap')}>
        {choices.map((c) => (
          <label
            key={c.value}
            className={cn(
              'relative cursor-pointer rounded-base border-(length:--border-width) border-border/40 bg-background px-4 py-2.5 text-sm transition-colors',
              'hover:border-border has-checked:border-main has-checked:bg-main/10 has-checked:text-main has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring',
              c.description && 'px-5 py-3.5',
            )}
          >
            <input type="radio" name={name} value={c.value} checked={value === c.value} onChange={() => onChange(c.value)} className="absolute inset-0 size-full cursor-pointer opacity-0" />
            <span className="block font-semibold">{c.label}</span>
            {c.description && <span className="mt-0.5 block font-normal text-muted-foreground">{c.description}</span>}
          </label>
        ))}
      </div>
    </fieldset>
  )
}
