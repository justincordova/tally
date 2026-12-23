export function Logo({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 32 32"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.8"
      strokeLinecap="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M7 7v18M13 7v18M19 7v18M25 7v18M3.5 22 28.5 10" />
    </svg>
  )
}
