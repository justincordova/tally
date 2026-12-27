import { useState, type FormEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { assistantSettingsQuery, useEditAssistant, useEditAssistantAccount } from '@/api/assistant'
import type {
  AssistantAccount,
  AssistantAccountEdit,
  AssistantSettings as Settings,
} from '@/api/types'
import { ModelPicker } from '@/components/assistant/ModelPicker'
import { QueryState } from '@/components/QueryState'
import { Section } from '@/components/Section'
import { SettingRow } from '@/components/SettingRow'
import { Button } from '@/components/ui/button'
import { ConfirmButton } from '@/components/ui/confirm-button'
import { Field, FormError } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Segmented } from '@/components/ui/segmented'
import { Select } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { showNotice } from '@/lib/notice'
import { PROVIDERS, providerInfo } from '@/lib/providers'

const CLAUDE_MODELS = [
  { value: 'claude-haiku-5-5', label: 'Haiku' },
  { value: 'claude-sonnet-5-6', label: 'Sonnet' },
  { value: 'claude-opus-5-6', label: 'Opus' },
]

/** Keeps a model saved by another version of Tally visible as the current choice. */
const claudeModels = (saved: string | null) =>
  !saved || CLAUDE_MODELS.some(({ value }) => value === saved)
    ? CLAUDE_MODELS
    : [...CLAUDE_MODELS, { value: saved, label: saved }]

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
            options={PROVIDERS}
            onChange={(next) => !edit.isPending && edit.mutate({ provider: next })}
          />
        </SettingRow>
        <FormError error={edit.error} />
      </Section>
      {account && (
        <Account
          key={provider}
          account={account}
          temporary={settings.key_is_temporary}
          servers={settings.custom_servers}
        />
      )}
      <Section title="What it can see">
        <div className="divide-y divide-line">
          {ACCESS.map(([field, label, hint]) => (
            <Access key={field} field={field} label={label} hint={hint} settings={settings} />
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

interface AccessProps {
  field: (typeof ACCESS)[number][0]
  label: string
  hint: string
  settings: Settings
}

function Access({ field, label, hint, settings }: AccessProps) {
  const edit = useEditAssistant()
  return (
    <div>
      <SettingRow label={label} hint={hint}>
        <Switch
          aria-label={label}
          checked={(edit.isPending ? edit.variables[field] : null) ?? settings[field]}
          onCheckedChange={(allowed) => edit.mutate({ [field]: allowed })}
        />
      </SettingRow>
      <FormError error={edit.error} />
    </div>
  )
}

interface ConnectionProps {
  account: AssistantAccount
  temporary: boolean
  /** The addresses .env allows for the user's own server. */
  servers: string[]
}

function Account(props: ConnectionProps) {
  const { account } = props
  const { provider, connected, model } = account
  const edit = useEditAssistantAccount(provider)
  return (
    <>
      <Connection {...props} />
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
                options={claudeModels(model)}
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
function Connection({ account, temporary, servers }: ConnectionProps) {
  const { provider, connected, has_key, base_url } = account
  const edit = useEditAssistantAccount(provider)
  const { company, keyHint, keyPage } = providerInfo(provider)
  const custom = provider === 'custom'
  const [address, setAddress] = useState(
    servers.find((server) => server === base_url) ?? servers[0] ?? '',
  )

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const data = new FormData(form)
    const api_key = String(data.get('key')).trim()
    const body: AssistantAccountEdit = {
      ...(api_key && { api_key }),
      ...(custom && { base_url: address }),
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

  if (custom && servers.length === 0) {
    return (
      <Section title="Your server">
        <p className="text-sm text-muted">
          First add its address to <code>ASSISTANT_SERVERS</code> in <code>.env</code> and restart
          Tally. For Ollama on this computer, that's{' '}
          <code className="break-all">http://host.docker.internal:11434/v1</code>.
        </p>
      </Section>
    )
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
          <ConfirmButton
            label={custom ? 'Disconnect' : 'Remove key'}
            keepLabel={custom ? 'Stay connected' : 'Keep it'}
            pending={edit.isPending}
            onConfirm={() => edit.mutate(custom ? { base_url: null } : { api_key: null })}
          />
        </SettingRow>
      )}
      <form onSubmit={submit} className="space-y-4 pt-1">
        {custom && (
          <Field label="Address" hint="Add others to ASSISTANT_SERVERS in .env.">
            <Select
              value={address}
              onChange={setAddress}
              options={servers.map((server) => ({ value: server, label: server }))}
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
            <a href={keyPage.url} target="_blank" rel="noreferrer" className="text-link">
              {keyPage.name}
            </a>
            . {company} bills you for what you use.
          </p>
        )}
        <FormError error={edit.error} />
        <Button type="submit" pending={edit.isPending}>
          {edit.isPending ? 'Checking' : custom ? 'Save server' : 'Save key'}
        </Button>
      </form>
    </Section>
  )
}
