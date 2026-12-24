import type { ComponentProps } from 'react'
import { cva, type VariantProps } from 'class-variance-authority'
import { cn } from '@/lib/cn'

const buttonStyles = cva(
  'relative inline-flex shrink-0 items-center justify-center gap-2 rounded-md font-medium whitespace-nowrap transition-[background-color,border-color,color,scale] duration-150 active:scale-[0.97] disabled:pointer-events-none disabled:opacity-50 aria-disabled:opacity-50 pointer-coarse:after:absolute pointer-coarse:after:-inset-1.5 [&_svg]:size-4 [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        primary: 'bg-accent text-on-accent hover:bg-accent/90',
        outline: 'border border-control bg-surface hover:bg-raised active:bg-raised',
        ghost: 'text-muted hover:bg-raised active:bg-raised hover:text-ink',
        danger: 'border border-over/40 bg-surface text-over hover:bg-over/10',
      },
      size: {
        sm: 'h-8 px-3 text-sm',
        md: 'h-9.5 px-4 text-sm',
        icon: 'size-9',
      },
    },
    defaultVariants: { variant: 'primary', size: 'md' },
  },
)

interface ButtonProps extends ComponentProps<'button'>, VariantProps<typeof buttonStyles> {
  /** Ignores presses while something is being saved. Unlike `disabled`, it keeps keyboard focus. */
  pending?: boolean
}

export function Button({
  variant,
  size,
  className,
  type = 'button',
  pending = false,
  onClick,
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      aria-disabled={pending || undefined}
      className={cn(buttonStyles({ variant, size }), className)}
      onClick={(event) => {
        // This also stops a submit button from sending its form again.
        if (pending) event.preventDefault()
        else onClick?.(event)
      }}
      {...props}
    />
  )
}
