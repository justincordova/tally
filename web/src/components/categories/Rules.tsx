import { useEffect, useState, type FormEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ArrowDown, ArrowUp } from '@phosphor-icons/react'
import { request } from '@/api/client'
import { useDeleteRule, useOrderRules, useSaveRule } from '@/api/queries'
import { useRuleNotice } from '@/api/rule-notice'
import type { Category, Rule } from '@/api/types'
import { CategoryIcon } from '@/components/CategoryIcon'
import { CategoryPicker } from '@/components/CategoryPicker'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Field, FormError } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { describePattern, RULE_FIELDS, RULE_MATCHES, type RuleDraft } from '@/lib/rules'

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

interface RuleListProps {
  rules: Rule[]
  categories: Category[]
  onEdit: (rule: Rule) => void
}

export function RuleList({ rules, categories, onEdit }: RuleListProps) {
  const order = useOrderRules()

  // The buttons use aria-disabled, because a disabled button would lose keyboard focus.
  function move(index: number, step: number) {
    if (order.isPending || !rules[index + step]) return
    const ids = rules.map(({ id }) => id)
    const [moved] = ids.splice(index, 1)
    if (moved === undefined) return
    ids.splice(index + step, 0, moved)
    order.mutate(ids)
  }

  if (rules.length === 0) {
    return (
      <p className="text-muted">
        No rules yet. Add one here, or choose "Always use" when you change a transaction's category.
      </p>
    )
  }
  return (
    <>
      <ol className="rows text-sm">
        {rules.map((rule, index) => {
          const category = categories.find(({ id }) => id === rule.category_id)
          const text = describePattern(rule)
          return (
            <li key={rule.id} className="flex items-center gap-1 bg-canvas py-1.5 pr-2 pl-1">
              <button
                type="button"
                onClick={() => onEdit(rule)}
                className="flex min-w-0 flex-1 flex-wrap items-center gap-x-6 gap-y-1 rounded-md px-2 py-2 text-left transition-colors duration-100 hover:bg-raised active:bg-raised"
              >
                <span className="min-w-0 flex-1 basis-56 break-words first-letter:uppercase">
                  {text}
                </span>
                <span className="flex items-center gap-2">
                  <CategoryIcon icon={category?.icon ?? null} />
                  {category?.name}
                </span>
              </button>
              <Button
                variant="ghost"
                size="icon"
                className="size-9"
                aria-label={`Move up: ${text}`}
                aria-disabled={index === 0 || order.isPending}
                onClick={() => move(index, -1)}
              >
                <ArrowUp />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                className="size-9"
                aria-label={`Move down: ${text}`}
                aria-disabled={index === rules.length - 1 || order.isPending}
                onClick={() => move(index, 1)}
              >
                <ArrowDown />
              </Button>
            </li>
          )
        })}
      </ol>
    </>
  )
}

interface DeleteRuleProps {
  rule: Rule
  onBack: () => void
  onDeleted: () => void
}

/** What deleting the rule shown in the dialog does, and the button for it. */
function DeleteRule({ rule, onBack, onDeleted }: DeleteRuleProps) {
  const remove = useDeleteRule()
  return (
    <div className="space-y-4">
      <p className="text-sm">{capitalize(describePattern(rule))}.</p>
      <FormError error={remove.error} />
      <div className="flex flex-wrap gap-2">
        <Button
          variant="danger"
          autoFocus
          pending={remove.isPending}
          onClick={() => remove.mutate(rule.id, { onSuccess: onDeleted })}
        >
          Delete rule
        </Button>
        <Button variant="outline" onClick={onBack}>
          Back
        </Button>
      </div>
    </div>
  )
}

interface EditRuleProps {
  rule: Rule | null
  /** Fills in a new rule. It goes ahead of the others, so it applies right away. */
  draft?: RuleDraft
  onClose: () => void
}

export function EditRule({ rule, draft, onClose }: EditRuleProps) {
  const start = rule ?? draft
  const save = useSaveRule()
  const announce = useRuleNotice()
  const [field, setField] = useState<Rule['field']>(start?.field ?? 'merchant')
  const [match, setMatch] = useState<Rule['match']>(start?.match ?? 'contains')
  const [value, setValue] = useState(start?.value ?? '')
  const [categoryId, setCategoryId] = useState<number | null>(start?.category_id ?? null)
  const [deleting, setDeleting] = useState(false)
  const pattern = { field, match, value: value.trim() }

  function submit(event: FormEvent) {
    event.preventDefault()
    if (categoryId === null) return
    save.mutate(
      { id: rule?.id, ...pattern, category_id: categoryId, ...(draft && { first: true }) },
      {
        onSuccess: (saved) => {
          announce('Rule saved.', saved)
          onClose()
        },
      },
    )
  }

  if (rule && deleting) {
    return (
      <Dialog
        open
        onClose={onClose}
        title="Delete this rule?"
        description="Transactions it categorized go back to their original category."
      >
        <DeleteRule rule={rule} onBack={() => setDeleting(false)} onDeleted={onClose} />
      </Dialog>
    )
  }

  return (
    <Dialog open onClose={onClose} title={rule ? 'Edit rule' : 'Add a rule'}>
      <form onSubmit={submit} className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <Field label="When the">
            <Select
              value={field}
              onChange={setField}
              options={Object.entries(RULE_FIELDS).map(([value, label]) => ({
                value: value as Rule['field'],
                label: capitalize(label),
              }))}
            />
          </Field>
          <Field label="Match">
            <Select
              value={match}
              onChange={setMatch}
              options={Object.entries(RULE_MATCHES).map(([value, label]) => ({
                value: value as Rule['match'],
                label: capitalize(label),
              }))}
            />
          </Field>
        </div>
        <Field label="Text">
          <Input
            required
            autoFocus={!rule}
            maxLength={100}
            value={value}
            onChange={(event) => setValue(event.target.value)}
          />
        </Field>
        <div className="space-y-1.5 text-sm">
          <p className="font-medium">Use the category</p>
          <CategoryPicker label="Use the category" value={categoryId} onChange={setCategoryId} />
        </div>
        <MatchCount {...pattern} />
        <FormError error={save.error} />
        <div className="flex flex-wrap gap-2">
          <Button
            type="submit"
            disabled={!pattern.value || categoryId === null}
            pending={save.isPending}
          >
            Save rule
          </Button>
          {rule && (
            <Button variant="ghost" onClick={() => setDeleting(true)}>
              Delete rule
            </Button>
          )}
        </div>
      </form>
    </Dialog>
  )
}

/** Shows how many past transactions a rule would match before it is saved. */
function MatchCount({ field, match, value }: Pick<Rule, 'field' | 'match' | 'value'>) {
  const [settledValue, setSettledValue] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setSettledValue(value), 300)
    return () => clearTimeout(timer)
  }, [value])

  const body = { field, match, value }
  const { data } = useQuery({
    queryKey: ['rule-preview', body],
    queryFn: () => request<{ matches: number }>('POST', '/rules/preview', { body }),
    enabled: value !== '' && value === settledValue,
  })
  return (
    <p role="status" className="min-h-5 text-sm text-muted">
      {data &&
        (data.matches === 1
          ? 'Matches 1 transaction so far.'
          : `Matches ${data.matches} transactions so far.`)}
    </p>
  )
}
