import { useEffect, useState, type FormEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ArrowDown, ArrowUp, X } from '@phosphor-icons/react'
import { request } from '@/api/client'
import {
  categoriesQuery,
  rulesQuery,
  useDeleteCategory,
  useDeleteRule,
  useOrderRules,
  useSaveCategory,
  useSaveRule,
} from '@/api/queries'
import type { Category, CategoryKind, Rule } from '@/api/types'
import { CategoryIcon } from '@/components/CategoryIcon'
import { CategoryPicker } from '@/components/CategoryPicker'
import { PageHeader } from '@/components/PageHeader'
import { QueryState } from '@/components/QueryState'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Field, FormError } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { cn } from '@/lib/cn'
import { ICONS } from '@/lib/icons'

const FIELDS: Record<Rule['field'], string> = {
  merchant: 'Merchant',
  description: 'Bank description',
}
const MATCHES: Record<Rule['match'], string> = {
  contains: 'contains',
  equals: 'is exactly',
  starts_with: 'starts with',
}
const KINDS: Record<CategoryKind, string> = {
  expense: 'Spending',
  income: 'Income',
  transfer: 'Transfer (never counted)',
}

export function CategoriesPage() {
  const categories = useQuery(categoriesQuery)
  const rules = useQuery(rulesQuery)
  const [editing, setEditing] = useState<Category | 'new' | null>(null)
  const [editingRule, setEditingRule] = useState<Rule | 'new' | null>(null)

  return (
    <>
      <PageHeader title="Categories">
        <Button variant="outline" onClick={() => setEditing('new')}>
          Add category
        </Button>
      </PageHeader>
      <QueryState query={categories}>
        {(rows) => (
          <div className="space-y-10">
            <CategoryGroups categories={rows} onEdit={setEditing} />
            <section>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-semibold tracking-tight">Rules</h2>
                  <p className="text-sm text-muted">
                    Rules set categories automatically. The first match wins, and your own choices
                    always stay.
                  </p>
                </div>
                <Button variant="outline" onClick={() => setEditingRule('new')}>
                  Add rule
                </Button>
              </div>
              <QueryState query={rules}>
                {(list) => <RuleList rules={list} categories={rows} onEdit={setEditingRule} />}
              </QueryState>
            </section>
            {editing && (
              <EditCategory
                category={editing === 'new' ? null : editing}
                categories={rows}
                onClose={() => setEditing(null)}
              />
            )}
          </div>
        )}
      </QueryState>
      {editingRule && (
        <EditRule
          rule={editingRule === 'new' ? null : editingRule}
          onClose={() => setEditingRule(null)}
        />
      )}
    </>
  )
}

function CategoryGroups({
  categories,
  onEdit,
}: {
  categories: Category[]
  onEdit: (category: Category) => void
}) {
  const groups = [...new Set(categories.map(({ group }) => group))]
  return (
    <div className="columns-1 gap-10 sm:columns-2 lg:columns-3">
      {groups.map((group) => (
        <section key={group} className="mb-8 break-inside-avoid">
          <h2 className="border-t border-line pt-3 pb-1 text-sm font-semibold">{group}</h2>
          <ul>
            {categories
              .filter((category) => category.group === group)
              .map((category) => (
                <li key={category.id}>
                  <button
                    type="button"
                    onClick={() => onEdit(category)}
                    className="-mx-2 flex h-10 w-[calc(100%+1rem)] items-center gap-3 rounded-md px-2 pointer-coarse:h-11 text-left text-sm transition-colors duration-100 hover:bg-raised"
                  >
                    <CategoryIcon icon={category.icon} className="size-[1.375rem]" />
                    <span className="truncate">{category.name}</span>
                  </button>
                </li>
              ))}
          </ul>
        </section>
      ))}
    </div>
  )
}

interface EditCategoryProps {
  category: Category | null
  categories: Category[]
  onClose: () => void
}

function EditCategory({ category, categories, onClose }: EditCategoryProps) {
  const save = useSaveCategory()
  const [name, setName] = useState(category?.name ?? '')
  const [group, setGroup] = useState(category?.group ?? '')
  const [kind, setKind] = useState<CategoryKind>(category?.kind ?? 'expense')
  const [icon, setIcon] = useState(category?.icon ?? 'tag')
  const [deleting, setDeleting] = useState(false)

  if (category && deleting) {
    return <DeleteCategory category={category} onClose={onClose} />
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    save.mutate({ id: category?.id, name, group, icon, kind }, { onSuccess: onClose })
  }

  return (
    <Dialog open onClose={onClose} title={category ? `Edit ${category.name}` : 'Add a category'}>
      <form onSubmit={submit} className="space-y-4">
        <Field label="Name">
          <Input
            required
            maxLength={100}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </Field>
        <Field label="Group" hint="Categories in the same group are listed together.">
          <Input
            required
            maxLength={100}
            list="category-groups"
            value={group}
            onChange={(event) => setGroup(event.target.value)}
          />
        </Field>
        <datalist id="category-groups">
          {[...new Set(categories.map((row) => row.group))].map((option) => (
            <option key={option} value={option} />
          ))}
        </datalist>
        <Field label="Counts as">
          <Select value={kind} onChange={(event) => setKind(event.target.value as CategoryKind)}>
            {Object.entries(KINDS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </Select>
        </Field>
        <fieldset>
          <legend className="mb-1.5 text-sm font-medium">Icon</legend>
          <div className="flex flex-wrap gap-1">
            {Object.keys(ICONS).map((option) => (
              <label
                key={option}
                className={cn(
                  'grid size-9 cursor-pointer place-items-center rounded-md border border-transparent transition-colors hover:bg-raised has-focus-visible:outline-2 has-focus-visible:outline-accent',
                  icon === option && 'border-accent bg-accent-soft',
                )}
              >
                <input
                  type="radio"
                  name="icon"
                  value={option}
                  checked={icon === option}
                  onChange={() => setIcon(option)}
                  aria-label={option.replaceAll('-', ' ')}
                  className="sr-only"
                />
                <CategoryIcon icon={option} />
              </label>
            ))}
          </div>
        </fieldset>
        <FormError error={save.error} />
        <div className="flex gap-2">
          <Button type="submit" disabled={save.isPending}>
            Save category
          </Button>
          {category && (
            <Button variant="ghost" className="text-over" onClick={() => setDeleting(true)}>
              Delete
            </Button>
          )}
        </div>
      </form>
    </Dialog>
  )
}

function DeleteCategory({ category, onClose }: { category: Category; onClose: () => void }) {
  const remove = useDeleteCategory()
  const [replacement, setReplacement] = useState<number | null>(null)
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Delete ${category.name}?`}
      description="Choose where its transactions and rules should go. Its budget is deleted. This can't be undone."
    >
      <div className="space-y-4">
        <CategoryPicker
          label="Move everything to"
          clearLabel="Nowhere, it isn't used"
          value={replacement}
          onChange={setReplacement}
        />
        {replacement === category.id && (
          <p className="text-sm text-over">Choose a different category.</p>
        )}
        <FormError error={remove.error} />
        <Button
          variant="danger"
          disabled={remove.isPending || replacement === category.id}
          onClick={() =>
            remove.mutate({ id: category.id, replacement_id: replacement }, { onSuccess: onClose })
          }
        >
          Delete category
        </Button>
      </div>
    </Dialog>
  )
}

interface RuleListProps {
  rules: Rule[]
  categories: Category[]
  onEdit: (rule: Rule) => void
}

function RuleList({ rules, categories, onEdit }: RuleListProps) {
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
          const text = describeRule(rule)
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

const describeRule = ({ field, match, value }: Rule) =>
  `${FIELDS[field]} ${MATCHES[match]} "${value}"`

function DeleteRule({ rule, onClose }: { rule: Rule; onClose: () => void }) {
  const remove = useDeleteRule()
  return (
    <Dialog
      open
      onClose={onClose}
      title="Delete this rule?"
      description={`${describeRule(rule)}. Transactions it categorized go back to their original category.`}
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

function EditRule({ rule, onClose }: { rule: Rule | null; onClose: () => void }) {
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
              onChange={(event) => setField(event.target.value as Rule['field'])}
            >
              {Object.entries(FIELDS).map(([option, label]) => (
                <option key={option} value={option}>
                  {label.toLowerCase()}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Match">
            <Select
              value={match}
              onChange={(event) => setMatch(event.target.value as Rule['match'])}
            >
              {Object.entries(MATCHES).map(([option, label]) => (
                <option key={option} value={option}>
                  {label}
                </option>
              ))}
            </Select>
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
