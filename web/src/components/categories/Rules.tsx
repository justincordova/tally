import { useEffect, useState, type FormEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ArrowDown, ArrowUp, X } from '@phosphor-icons/react'
import { request } from '@/api/client'
import { useDeleteRule, useOrderRules, useSaveRule } from '@/api/queries'
import type { Category, Rule } from '@/api/types'
import { CategoryIcon } from '@/components/CategoryIcon'
import { CategoryPicker } from '@/components/CategoryPicker'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Field, FormError } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { describePattern, RULE_FIELDS, RULE_MATCHES } from '@/lib/rules'

interface RuleListProps {
  rules: Rule[]
  categories: Category[]
  onEdit: (rule: Rule) => void
}

export function RuleList({ rules, categories, onEdit }: RuleListProps) {
  const order = useOrderRules()
  const [deleting, setDeleting] = useState<Rule | null>(null)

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
            <li key={rule.id} className="flex items-center gap-1 bg-canvas py-1.5 pr-2 pl-2">
              <button
                type="button"
                onClick={() => onEdit(rule)}
                className="flex min-w-0 flex-1 flex-wrap items-center gap-x-6 gap-y-1 rounded-md px-2 py-2 text-left transition-colors duration-100 hover:bg-raised"
              >
                <span className="min-w-0 flex-1 basis-56 break-words">{text}</span>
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
              <Button
                variant="ghost"
                size="icon"
                className="size-9"
                aria-label={`Delete rule: ${text}`}
                onClick={() => setDeleting(rule)}
              >
                <X />
              </Button>
            </li>
          )
        })}
      </ol>
      {deleting && <DeleteRule rule={deleting} onClose={() => setDeleting(null)} />}
    </>
  )
}

function DeleteRule({ rule, onClose }: { rule: Rule; onClose: () => void }) {
  const remove = useDeleteRule()
  return (
    <Dialog
      open
      onClose={onClose}
      title="Delete this rule?"
      description={`${describePattern(rule)}. Transactions it categorized go back to their original category.`}
    >
      <Button
        variant="danger"
        disabled={remove.isPending}
        onClick={() => remove.mutate(rule.id, { onSuccess: onClose })}
      >
        Delete rule
      </Button>
    </Dialog>
  )
}

export function EditRule({ rule, onClose }: { rule: Rule | null; onClose: () => void }) {
  const save = useSaveRule()
  const [field, setField] = useState<Rule['field']>(rule?.field ?? 'merchant')
  const [match, setMatch] = useState<Rule['match']>(rule?.match ?? 'contains')
  const [value, setValue] = useState(rule?.value ?? '')
  const [categoryId, setCategoryId] = useState<number | null>(rule?.category_id ?? null)
  const pattern = { field, match, value: value.trim() }

  function submit(event: FormEvent) {
    event.preventDefault()
    if (categoryId === null) return
    save.mutate({ id: rule?.id, ...pattern, category_id: categoryId }, { onSuccess: onClose })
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
                label,
              }))}
            />
          </Field>
          <Field label="Match">
            <Select
              value={match}
              onChange={setMatch}
              options={Object.entries(RULE_MATCHES).map(([value, label]) => ({
                value: value as Rule['match'],
                label,
              }))}
            />
          </Field>
        </div>
        <Field label="Text">
          <Input
            required
            maxLength={100}
            value={value}
            onChange={(event) => setValue(event.target.value)}
          />
        </Field>
        <div className="space-y-1.5 text-sm">
          <p className="font-medium">Use the category</p>
          <CategoryPicker label="Rule category" value={categoryId} onChange={setCategoryId} />
        </div>
        <MatchCount {...pattern} />
        <FormError error={save.error} />
        <Button type="submit" disabled={!pattern.value || categoryId === null || save.isPending}>
          Save rule
        </Button>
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
