import type { AssistantProvider } from '@/api/types'

interface ProviderInfo {
  value: AssistantProvider
  /** Its name in a list of choices. */
  label: string
  /** Who receives the data and sends the bill. */
  company: string
  keyHint: string
  keyPage?: { name: string; url: string }
}

export const PROVIDERS: ProviderInfo[] = [
  {
    value: 'anthropic',
    label: 'Anthropic (Claude)',
    company: 'Anthropic',
    keyHint: 'sk-ant-',
    keyPage: { name: 'Claude Console', url: 'https://platform.claude.com/settings/keys' },
  },
  {
    value: 'openai',
    label: 'OpenAI (GPT)',
    company: 'OpenAI',
    keyHint: 'sk-',
    keyPage: { name: 'OpenAI dashboard', url: 'https://platform.openai.com/api-keys' },
  },
  {
    value: 'gemini',
    label: 'Google (Gemini)',
    company: 'Google',
    keyHint: '',
    keyPage: { name: 'Google AI Studio', url: 'https://aistudio.google.com/apikey' },
  },
  {
    value: 'openrouter',
    label: 'OpenRouter (many models)',
    company: 'OpenRouter',
    keyHint: 'sk-or-',
    keyPage: { name: 'OpenRouter settings', url: 'https://openrouter.ai/settings/keys' },
  },
  { value: 'custom', label: 'Your own server', company: 'your server', keyHint: '' },
]

export function providerInfo(provider: AssistantProvider): ProviderInfo {
  const info = PROVIDERS.find(({ value }) => value === provider)
  if (!info) throw new Error(`Unknown provider: ${provider}`)
  return info
}
