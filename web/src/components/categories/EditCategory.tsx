import { useState, type FormEvent } from 'react'
import { useDeleteCategory, useSaveCategory } from '@/api/queries'
import type { Category, CategoryKind } from '@/api/types'
import { CategoryIcon } from '@/components/CategoryIcon'
import { CategoryPicker } from '@/components/CategoryPicker'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Field, FormError } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { cn } from '@/lib/cn'
import { ICONS } from '@/lib/icons'

const KINDS: Record<CategoryKind, string> = {
  expense: 'Spending',
  income: 'Income',
  transfer: 'Transfer (never counted)',
}

interface EditCategoryProps {
  category: Category | null
  categories: Category[]
  onClose: () => void
}

export function EditCategory({ category, categories, onClose }: EditCategoryProps) {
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
          <Select
            value={kind}
            onChange={setKind}
            options={Object.entries(KINDS).map(([value, label]) => ({
              value: value as CategoryKind,
              label,
            }))}
          />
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
