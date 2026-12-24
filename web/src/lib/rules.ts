import type { RulePattern, Transaction } from '@/api/types'

export const RULE_FIELDS: Record<RulePattern['field'], string> = {
  merchant: 'merchant',
  description: 'bank description',
}
export const RULE_MATCHES: Record<RulePattern['match'], string> = {
  contains: 'contains',
  equals: 'is exactly',
  starts_with: 'starts with',
}

/** Reads as part of a sentence, such as: merchant contains "Blue Door". */
export const describePattern = ({ field, match, value }: RulePattern) =>
  `${RULE_FIELDS[field]} ${RULE_MATCHES[match]} "${value}"`

/** A rule that isn't saved yet. */
export type RuleDraft = RulePattern & { category_id: number }

/** The same check the server makes. A row without a merchant is matched by its description. */
export function matchesPattern(
  { field, match, value }: RulePattern,
  { merchant, description }: Transaction,
): boolean {
  const text = ((field === 'merchant' && merchant) || description).toLowerCase()
  const wanted = value.toLowerCase()
  if (match === 'equals') return text === wanted
  return match === 'starts_with' ? text.startsWith(wanted) : text.includes(wanted)
}

/**
 * The start of a bank description, up to a store number or date that changes every time. It also
 * stops at a double space or line break, because searches and rules look for the exact text.
 */
export function steadyPart(description: string): string {
  const [start = ''] = /^\S+(?: \S+)*/.exec(description.trim()) ?? []
  const words = start.split(' ')
  const changing = words.findIndex((word) => /\d/.test(word))
  return (changing > 0 ? words.slice(0, changing) : words).join(' ').slice(0, 100).trim()
}
