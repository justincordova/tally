import type { ComponentType, SVGProps } from 'react'

export type PageIcon = ComponentType<SVGProps<SVGSVGElement>>

/** The menu's own icons, drawn with the same round stroke as the logo. */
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

export const OverviewIcon = drawn('M3.5 16.5V11M8 16.5V6M12.5 16.5V9M17 16.5V3.5')
export const AssistantIcon = drawn(
  'M3 3.5H17V13.5H9.5L6 17V13.5H3ZM7 6.8V10.2M10 6.8V10.2M13 6.8V10.2',
)
export const ReviewIcon = drawn(
  'M3 11.5V16.5H17V11.5M3 11.5H7L8.2 13.5H11.8L13 11.5H17M10 3V9.5M6.5 6.8L13.5 5.2',
)
export const ActivityIcon = drawn(
  'M3.5 4.3V7M3.5 8.9V11.6M3.5 13.5V16.2M7.5 5.7H17M7.5 10.2H14M7.5 14.8H17',
)
export const BudgetsIcon = drawn('M2.5 5.5H17.5V14.5H2.5ZM6 5.5V10M9 5.5V8.5M12 5.5V10M15 5.5V8.5')
export const RecurringIcon = drawn(
  'M16.5 8A6.8 6.8 0 0 0 4 7M3.5 12A6.8 6.8 0 0 0 16 13M4 3.5V7H7.5M16 16.5V13H12.5M10 8V12',
)
export const AccountsIcon = drawn(
  'M2.5 7L10 3L17.5 7ZM4.5 9.8V14.2M8.2 9.8V14.2M11.8 9.8V14.2M15.5 9.8V14.2M2.5 17H17.5',
)
export const CategoriesIcon = drawn('M3 3.5H10L17 10.5L10.5 17L3 9.5ZM6.5 6V8.5')
export const SettingsIcon = drawn(
  'M5 3V17M10 3V17M15 3V17M2.8 12.5L7.2 11.5M7.8 7L12.2 6M12.8 13.5L17.2 12.5',
)
