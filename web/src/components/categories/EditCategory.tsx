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
  /** The name to start a new category with. */
  initialName?: string
  onSaved?: (category: Category) => void
  onCloseFocus?: () => void
}

export function EditCategory(props: EditCategoryProps) {
  const { category, categories, onClose, initialName = '', onSaved, onCloseFocus } = props
  const save = useSaveCategory()
  const [name, setName] = useState(category?.name ?? initialName)
  const [group, setGroup] = useState(category?.group ?? '')
  const [kind, setKind] = useState<CategoryKind>(category?.kind ?? 'expense')
  const [icon, setIcon] = useState(category?.icon ?? 'tag')
  const [deleting, setDeleting] = useState(false)

  function submit(event: FormEvent) {
    event.preventDefault()
    // This dialog can open from inside another form, which would otherwise be submitted too.
    event.stopPropagation()
    save.mutate(
      { id: category?.id, name, group, icon, kind },
      {
        onSuccess: (saved) => {
          onClose()
          onSaved?.(saved)
        },
      },
    )
  }

  if (category && deleting) {
    return (
      <Dialog
        open
        onClose={onClose}
        title={`Delete ${category.name}?`}
        description="Choose where its transactions and rules should go. Its budget is deleted. This can't be undone."
      >
        <DeleteCategory category={category} onBack={() => setDeleting(false)} onDeleted={onClose} />
      </Dialog>
    )
  }

  return (
    <Dialog
      open
      onClose={onClose}
      onCloseFocus={onCloseFocus}
      title={category ? `Edit ${category.name}` : 'Add a category'}
    >
      <form onSubmit={submit} className="space-y-4">
        <Field label="Name">
          <Input
            required
            autoFocus={!category}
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
                  'grid size-9 pointer-coarse:size-11 cursor-pointer place-items-center rounded-md border border-transparent transition-colors hover:bg-raised active:bg-raised has-focus-visible:outline-2 has-focus-visible:outline-accent',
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
          <Button type="submit" pending={save.isPending}>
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

interface DeleteCategoryProps {
  category: Category
  onBack: () => void
  onDeleted: () => void
}

function DeleteCategory({ category, onBack, onDeleted }: DeleteCategoryProps) {
  const remove = useDeleteCategory()
  const [replacement, setReplacement] = useState<number | null>(null)
  return (
    <div className="space-y-4">
      <div className="space-y-1.5 text-sm">
        <p className="font-medium">Move everything to</p>
        <CategoryPicker
          label="Move everything to"
          clearLabel="Nowhere, it isn't used"
          without={category.id}
          value={replacement}
          onChange={setReplacement}
        />
      </div>
      <FormError error={remove.error} />
      <div className="flex gap-2">
        <Button
          variant="danger"
          pending={remove.isPending}
          onClick={() =>
            remove.mutate(
              { id: category.id, replacement_id: replacement },
              { onSuccess: onDeleted },
            )
          }
        >
          Delete category
        </Button>
        <Button variant="outline" autoFocus onClick={onBack}>
          Back
        </Button>
      </div>
    </div>
  )
}
