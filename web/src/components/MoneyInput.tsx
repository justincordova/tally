import { useId, type ComponentProps } from 'react'
import { Input } from '@/components/ui/input'
import { isNegative, parseAmount } from '@/lib/money'

interface MoneyInputProps extends Omit<ComponentProps<typeof Input>, 'onChange' | 'value'> {
  value: string
  onChange: (value: string) => void
  allowNegative?: boolean
}

/** A text box for an amount that says what's wrong when it can't be read. */
export function MoneyInput({ value, onChange, allowNegative, ...props }: MoneyInputProps) {
  const errorId = useId()
  const parsed = parseAmount(value)
  const invalid = value !== '' && (parsed === null || (!allowNegative && isNegative(parsed)))
  return (
    <>
      <Input
        inputMode="decimal"
        {...props}
        value={value}
        aria-invalid={invalid}
        aria-describedby={invalid ? errorId : undefined}
        onChange={(event) => onChange(event.target.value)}
      />
      {invalid && (
        <span id={errorId} className="block text-over">
          Enter an amount like 1,200.50.
        </span>
      )}
    </>
  )
}
