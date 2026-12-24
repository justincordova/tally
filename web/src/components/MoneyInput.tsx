import { useId, useState, type ComponentProps } from 'react'
import { Input } from '@/components/ui/input'
import { isNegative, parseAmount } from '@/lib/money'

interface MoneyInputProps extends Omit<ComponentProps<typeof Input>, 'onChange' | 'value'> {
  value: string
  onChange: (value: string) => void
  allowNegative?: boolean
}

/** A text box for an amount. Once you leave it or press Enter, it says so if the amount can't be read. */
export function MoneyInput({
  value,
  onChange,
  onBlur,
  onKeyDown,
  allowNegative,
  ...props
}: MoneyInputProps) {
  const errorId = useId()
  const [finished, setFinished] = useState(false)
  const parsed = parseAmount(value)
  const invalid =
    finished && value !== '' && (parsed === null || (!allowNegative && isNegative(parsed)))
  return (
    <>
      <Input
        inputMode="decimal"
        {...props}
        value={value}
        aria-invalid={invalid}
        aria-describedby={invalid ? errorId : undefined}
        onChange={(event) => {
          setFinished(false)
          onChange(event.target.value)
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') setFinished(true)
          onKeyDown?.(event)
        }}
        onBlur={(event) => {
          setFinished(true)
          onBlur?.(event)
        }}
      />
      {invalid && (
        <span id={errorId} className="block text-over">
          Enter an amount like 1,200.50.
        </span>
      )}
    </>
  )
}
