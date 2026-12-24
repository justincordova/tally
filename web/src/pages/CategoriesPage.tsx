import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { categoriesQuery, rulesQuery } from '@/api/queries'
import type { Category, Rule } from '@/api/types'
import { EditCategory } from '@/components/categories/EditCategory'
import { EditRule, RuleList } from '@/components/categories/Rules'
import { CategoryIcon } from '@/components/CategoryIcon'
import { PageHeader } from '@/components/PageHeader'
import { QueryState } from '@/components/QueryState'
import { Button } from '@/components/ui/button'

export function CategoriesPage() {
  const categories = useQuery(categoriesQuery)
  const rules = useQuery(rulesQuery)
  const [editing, setEditing] = useState<Category | 'new' | null>(null)
  const [editingRule, setEditingRule] = useState<Rule | 'new' | null>(null)

  return (
    <>
      <PageHeader title="Categories">
        <Button variant="outline" onClick={() => setEditing('new')}>
          Add a category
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
                  Add a rule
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
                    className="-mx-2 flex h-10 w-[calc(100%+1rem)] items-center gap-3 rounded-md px-2 pointer-coarse:h-11 text-left text-sm transition-colors duration-100 hover:bg-raised active:bg-raised"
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
