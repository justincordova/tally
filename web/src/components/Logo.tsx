/** Four strokes and the one that closes the bundle. */
export function Logo({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 28 28"
      fill="none"
      stroke="currentColor"
      strokeWidth="3"
      strokeLinecap="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M6 5.5V22.5" />
      <path d="M11.3 4.5V23.5" />
      <path d="M16.7 5V23" />
      <path d="M22 4.5V22.5" />
      <path d="M2.5 19.5L25.5 8.5" />
    </svg>
  )
}
