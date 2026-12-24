import type { ComponentType, SVGProps } from 'react'

export type PageIcon = ComponentType<SVGProps<SVGSVGElement>>

/** The menu's own icons, drawn with one round stroke. */
function drawn(path: string): PageIcon {
  return function DrawnIcon(props) {
    return (
      <svg
        viewBox="0 0 20 20"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
        {...props}
      >
        <path d={path} />
      </svg>
    )
  }
}

export const OverviewIcon = drawn('M3 3.5V16.5H17M6.5 12L9.5 8.5L12 11L16.5 5.5')
export const AssistantIcon = drawn('M3 3.5H17V13.5H9.5L6 17V13.5H3ZM6.8 7H13.2M6.8 10H11')
export const ReviewIcon = drawn(
  'M3 11.5V16.5H17V11.5M3 11.5H7L8.2 13.5H11.8L13 11.5H17M7 6L9.2 8.2L13.2 3.8',
)
export const ActivityIcon = drawn('M3.5 5H3.6M3.5 10H3.6M3.5 15H3.6M7.5 5H17M7.5 10H14M7.5 15H17')
export const BudgetsIcon = drawn('M3 14.5A7.5 7.5 0 1 1 17 14.5M10 11.5L13.2 7.5')
export const RecurringIcon = drawn(
  'M16.5 8A6.8 6.8 0 0 0 4 7M3.5 12A6.8 6.8 0 0 0 16 13M4 3.5V7H7.5M16 16.5V13H12.5M10 8V12',
)
export const AccountsIcon = drawn('M2.5 5H17.5V15H2.5ZM2.5 8.5H17.5M5.5 12H8.5')
export const CategoriesIcon = drawn('M3 3.5H10L17 10.5L10.5 17L3 9.5ZM6.5 6V8.5')
export const SettingsIcon = drawn(
  'M3 6.5H10M14 6.5H17M12 4.5a2 2 0 1 0 0 4a2 2 0 1 0 0-4M3 13.5H6M10 13.5H17M8 11.5a2 2 0 1 0 0 4a2 2 0 1 0 0-4',
)
