import type { FormEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { assistantSettingsQuery, useEditAssistant } from '@/api/assistant'
import type { AssistantModel, AssistantSettings as Settings } from '@/api/types'
import { QueryState } from '@/components/QueryState'
import { Section } from '@/components/Section'
import { SettingRow } from '@/components/SettingRow'
import { Button } from '@/components/ui/button'
import { Field, FormError } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Segmented } from '@/components/ui/segmented'
import { Switch } from '@/components/ui/switch'
import { showNotice } from '@/lib/notice'

const MODELS: { value: AssistantModel; label: string }[] = [
  { value: 'claude-haiku-5-5', label: 'Haiku' },
  { value: 'claude-sonnet-5-6', label: 'Sonnet' },
  { value: 'claude-opus-5-6', label: 'Opus' },
]

const ACCESS = [
  ['can_read_transactions', 'Transactions', 'Dates, amounts, merchants, and categories.'],
  ['can_read_budgets', 'Budgets', 'Each limit and how much of it is used.'],
  ['can_read_accounts', 'Accounts', 'Account names, balances, and net worth.'],
  ['can_read_bills', 'Bills', 'Recurring charges and when they are due.'],
] as const

export function AssistantSettings() {
  const query = useQuery(assistantSettingsQuery)
  return <QueryState query={query}>{(settings) => <Form settings={settings} />}</QueryState>
}

function Form({ settings }: { settings: Settings }) {
  const edit = useEditAssistant()
  return (
    <>
      <ApiKey settings={settings} />
      <Section title="Model">
        <SettingRow
          label="Which Claude to use"
          hint="Haiku costs the least, and Opus is the most capable and costs the most."
        >
          <Segmented
            label="Model"
            value={settings.model}
            options={MODELS}
            onChange={(model) => edit.mutate({ model })}
          />
        </SettingRow>
      </Section>
      <Section title="What it can see">
        <div className="divide-y divide-line">
          {ACCESS.map(([field, label, hint]) => (
            <SettingRow key={field} label={label} hint={hint}>
              <Switch
                aria-label={label}
                checked={settings[field]}
                disabled={edit.isPending}
                onCheckedChange={(allowed) => edit.mutate({ [field]: allowed })}
              />
            </SettingRow>
          ))}
        </div>
        <FormError error={edit.error} />
        <p className="mt-3 text-sm text-muted">
          When you ask something, the parts it needs go to Anthropic to write the answer. It always
          sees your category names. It can't change anything itself or move money.
        </p>
      </Section>
    </>
  )
}

function ApiKey({ settings }: { settings: Settings }) {
  const edit = useEditAssistant()
  const { has_key, key_is_temporary } = settings

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const api_key = String(new FormData(form).get('key')).trim()
    edit.mutate(
      { api_key },
      {
        onSuccess: () => {
          form.reset()
          showNotice({ message: 'Key saved. Ask Tally is ready.', tone: 'info' })
        },
      },
    )
  }

  return (
    <Section title="Anthropic API key">
      {has_key && (
        <SettingRow
          label="A key is saved"
          hint={
            key_is_temporary
              ? 'Tally forgets it when it restarts, because .env has no TOKEN_ENCRYPTION_KEY.'
              : 'Stored encrypted. Tally never shows it again.'
          }
        >
          <Button
            variant="outline"
            disabled={edit.isPending}
            onClick={() => edit.mutate({ api_key: null })}
          >
            Remove key
          </Button>
        </SettingRow>
      )}
      <form onSubmit={submit} className="space-y-4 pt-1">
        <Field label={has_key ? 'Replace the key' : 'Your key'}>
          <Input
            name="key"
            type="password"
            autoComplete="off"
            required
            maxLength={300}
            placeholder="sk-ant-"
          />
        </Field>
        <p className="text-sm text-muted">
          Create one in the{' '}
          <a
            href="https://platform.claude.com/settings/keys"
            target="_blank"
            rel="noreferrer"
            className="font-medium text-accent underline underline-offset-2"
          >
            Claude Console
          </a>
          . Anthropic bills you for what you use.
        </p>
        <FormError error={edit.error} />
        <Button type="submit" disabled={edit.isPending}>
          {edit.isPending ? 'Checking' : 'Save key'}
        </Button>
      </form>
    </Section>
  )
}
