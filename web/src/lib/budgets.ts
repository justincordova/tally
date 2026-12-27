import { isNegative, isZero } from '@/lib/money'

/** Whether an average says anything about a usual month. */
export const isUsual = (average: string | null): average is string =>
  average !== null && !isZero(average) && !isNegative(average)
