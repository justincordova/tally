import type { RulePattern } from '@/api/types'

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
