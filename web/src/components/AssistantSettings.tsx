import type { FormEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { assistantSettingsQuery, useEditAssistant, useEditAssistantAccount } from '@/api/assistant'
import type {
  AssistantAccount,
  AssistantAccountEdit,
  AssistantProvider,
  AssistantSettings as Settings,
} from '@/api/types'
import { ModelPicker } from '@/components/ModelPicker'
import { QueryState } from '@/components/QueryState'
import { Section } from '@/components/Section'
import { SettingRow } from '@/components/SettingRow'
import { Button } from '@/components/ui/button'
import { Field, FormError } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { Segmented } from '@/components/ui/segmented'
import { Switch } from '@/components/ui/switch'
import { showNotice } from '@/lib/notice'
import { PROVIDERS, providerInfo } from '@/lib/providers'

const CLAUDE_MODELS = [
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
  const { provider, accounts } = settings
  const { company } = providerInfo(provider)
  const account = accounts.find((row) => row.provider === provider)
  return (
    <>
      <Section title="Provider">
        <SettingRow
          label="Who answers"
          hint="Each one keeps its own key and model, so you can switch back anytime."
        >
          <Select
            aria-label="Provider"
            className="w-full sm:w-72"
            value={provider}
            disabled={edit.isPending}
            onChange={(event) => edit.mutate({ provider: event.target.value as AssistantProvider })}
          >
            {PROVIDERS.map(({ value, label }) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </Select>
        </SettingRow>
        <FormError error={edit.error} />
      </Section>
      {account && (
        <Account key={provider} account={account} temporary={settings.key_is_temporary} />
      )}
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
        <p className="mt-3 text-sm text-muted">
          When you ask something, the parts it needs go to {company}
          {provider === 'openrouter' && ' and the company behind the model'} to write the answer. It
          always sees your category names. It can't change anything itself or move money.
        </p>
      </Section>
    </>
  )
}

function Account({ account, temporary }: { account: AssistantAccount; temporary: boolean }) {
  const { provider, connected, model } = account
  const edit = useEditAssistantAccount(provider)
  return (
    <>
      <Connection account={account} temporary={temporary} />
      {connected && (
        <Section title="Model">
          <SettingRow
            label={provider === 'anthropic' ? 'Which Claude to use' : 'Which model to use'}
            hint={
              provider === 'anthropic'
                ? 'Haiku costs the least, and Opus is the most capable and costs the most.'
                : provider === 'custom'
                  ? "It has to support tools, or it can't look up your numbers."
                  : 'Prices differ a lot between models, so check them first.'
            }
          >
            {provider === 'anthropic' ? (
              <Segmented
                label="Model"
                value={model ?? ''}
                options={CLAUDE_MODELS}
                onChange={(next) => edit.mutate({ model: next })}
              />
            ) : (
              <ModelPicker
                provider={provider}
                value={model}
                onChange={(next) => edit.mutate({ model: next })}
              />
            )}
          </SettingRow>
          <FormError error={edit.error} />
        </Section>
      )}
    </>
  )
}

/** The key for one provider, and the address too if it's the user's own server. */
function Connection({ account, temporary }: { account: AssistantAccount; temporary: boolean }) {
  const { provider, connected, has_key, base_url } = account
  const edit = useEditAssistantAccount(provider)
  const { company, keyHint, keyPage } = providerInfo(provider)
  const custom = provider === 'custom'

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const data = new FormData(form)
    const api_key = String(data.get('key')).trim()
    const body: AssistantAccountEdit = {
      ...(api_key && { api_key }),
      ...(custom && { base_url: String(data.get('address')) }),
    }
    edit.mutate(body, {
      onSuccess: (saved) => {
        const key = form.elements.namedItem('key')
        if (key instanceof HTMLInputElement) key.value = ''
        showNotice({
          message: `${custom ? 'Server' : 'Key'} saved. ${saved.ready ? 'Ask Tally is ready.' : 'Now choose a model.'}`,
          tone: 'info',
        })
      },
    })
  }

  return (
    <Section title={custom ? 'Your server' : `${company} API key`}>
      {connected && (
        <SettingRow
          label={custom ? 'Connected' : 'A key is saved'}
          hint={
            !has_key
              ? "No key saved. Most local servers don't need one."
              : temporary
                ? 'Tally forgets the key when it restarts, because .env has no TOKEN_ENCRYPTION_KEY.'
                : 'The key is stored encrypted. Tally never shows it again.'
          }
        >
          <Button
            variant="outline"
            disabled={edit.isPending}
            onClick={() => edit.mutate(custom ? { base_url: null } : { api_key: null })}
          >
            {custom ? 'Disconnect' : 'Remove key'}
          </Button>
        </SettingRow>
      )}
      <form onSubmit={submit} className="space-y-4 pt-1">
        {custom && (
          <Field
            label="Address"
            hint="For Ollama on this computer, use http://host.docker.internal:11434/v1."
          >
            <Input
              key={base_url}
              name="address"
              inputMode="url"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              required
              maxLength={300}
              defaultValue={base_url ?? ''}
              placeholder="http://host.docker.internal:11434/v1"
            />
          </Field>
        )}
        <Field label={has_key ? 'Replace the key' : custom ? 'Key, if it needs one' : 'Your key'}>
          <Input
            name="key"
            type="password"
            autoComplete="off"
            required={!custom}
            maxLength={300}
            placeholder={keyHint}
          />
        </Field>
        {keyPage && (
          <p className="text-sm text-muted">
            Create one in the{' '}
            <a
              href={keyPage.url}
              target="_blank"
              rel="noreferrer"
              className="font-medium text-accent underline underline-offset-2"
            >
              {keyPage.name}
            </a>
            . {company} bills you for what you use.
          </p>
        )}
        <FormError error={edit.error} />
        <Button type="submit" disabled={edit.isPending}>
          {edit.isPending ? 'Checking' : custom ? 'Save server' : 'Save key'}
        </Button>
      </form>
    </Section>
  )
}
