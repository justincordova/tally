import { useState, type FormEvent, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { getRouteApi, Link } from '@tanstack/react-router'
import {
  CaretRight,
  Database,
  Keyboard,
  Monitor,
  Moon,
  Palette,
  Sun,
  User,
  type Icon as PhosphorIcon,
} from '@phosphor-icons/react'
import { syncRunsQuery } from '@/api/queries'
import { useEditProfile, useLogoutOthers, useSession } from '@/api/session'
import { Avatar } from '@/components/Avatar'
import { Section } from '@/components/Section'
import { PageHeader } from '@/components/PageHeader'
import { Button } from '@/components/ui/button'
import { Field, FormError } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Kbd } from '@/components/ui/kbd'
import { Segmented } from '@/components/ui/segmented'
import { Switch } from '@/components/ui/switch'
import { cn } from '@/lib/cn'
import { formatTime } from '@/lib/dates'
import { showNotice } from '@/lib/notice'
import {
  setSidebarFolded,
  setTheme,
  useSidebarFolded,
  useTheme,
  type Theme,
} from '@/lib/preferences'
import { SETTINGS_SECTIONS, type SettingsSection } from '@/lib/settings'

const route = getRouteApi('/settings')

interface Section {
  label: string
  icon: PhosphorIcon
  Content: () => ReactNode
}

const SECTIONS: Record<SettingsSection, Section> = {
  profile: { label: 'Profile', icon: User, Content: Profile },
  appearance: { label: 'Appearance', icon: Palette, Content: Appearance },
  data: { label: 'Your data', icon: Database, Content: YourData },
  shortcuts: { label: 'Shortcuts', icon: Keyboard, Content: Shortcuts },
}

export function SettingsPage() {
  const { section = SETTINGS_SECTIONS[0] ?? 'appearance' } = route.useSearch()
  const { Content } = SECTIONS[section]
  return (
    <>
      <PageHeader title="Settings" />
      <div className="grid items-start gap-4 md:grid-cols-[12rem_minmax(0,1fr)] md:gap-8">
        <nav
          aria-label="Settings"
          className="-mx-1 flex gap-1 overflow-x-auto p-1 md:sticky md:top-8 md:flex-col"
        >
          {SETTINGS_SECTIONS.map((name) => {
            const { label, icon: Icon } = SECTIONS[name]
            return (
              <Link
                key={name}
                to="/settings"
                search={{ section: name }}
                aria-current={name === section ? 'page' : undefined}
                className={cn(
                  'flex h-9 shrink-0 items-center gap-2.5 rounded-md px-3 text-sm font-medium transition-colors duration-150 pointer-coarse:h-11',
                  name === section
                    ? 'bg-raised font-semibold text-ink [&_svg]:text-accent'
                    : 'text-muted hover:bg-raised hover:text-ink',
                )}
              >
                <Icon className="size-4" aria-hidden />
                {label}
              </Link>
            )
          })}
        </nav>
        <div key={section} className="max-w-2xl min-w-0 animate-page space-y-8">
          <Content />
        </div>
      </div>
    </>
  )
}

function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 py-3">
      <div className="min-w-0 flex-1 basis-56 text-sm">
        <p className="font-medium">{label}</p>
        {hint && <p className="mt-0.5 text-muted">{hint}</p>}
      </div>
      {children}
    </div>
  )
}

const confirm = (message: string) => showNotice({ message, tone: 'info' })

function Profile() {
  const session = useSession()
  const edit = useEditProfile()
  const logoutOthers = useLogoutOthers()
  const [name, setName] = useState(session.name)

  function submit(event: FormEvent) {
    event.preventDefault()
    edit.mutate({ name }, { onSuccess: () => confirm('Name saved.') })
  }

  return (
    <>
      <Section title="Profile">
        <form onSubmit={submit} className="space-y-4 pt-1">
          <div className="flex items-end gap-4">
            <Avatar name={name} className="size-14 text-lg" />
            <Field label="Your name" className="flex-1">
              <Input
                autoComplete="name"
                maxLength={60}
                placeholder="What Tally should call you"
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </Field>
          </div>
          <FormError error={edit.error} />
          <Button type="submit" disabled={edit.isPending || name.trim() === session.name}>
            Save name
          </Button>
        </form>
      </Section>
      <EmailForm />
      <PasswordForm />
      <Section title="Other devices">
        <Row
          label="Log out everywhere else"
          hint="Ends every session except this one. Changing your password does this too."
        >
          <Button
            variant="outline"
            disabled={logoutOthers.isPending}
            onClick={() =>
              logoutOthers.mutate(undefined, {
                onSuccess: () => confirm('Other devices are logged out.'),
              })
            }
          >
            Log out others
          </Button>
        </Row>
      </Section>
    </>
  )
}

function EmailForm() {
  const session = useSession()
  const edit = useEditProfile()
  const [email, setEmail] = useState(session.email)
  const [password, setPassword] = useState('')
  const changed = email.trim().toLowerCase() !== session.email

  function submit(event: FormEvent) {
    event.preventDefault()
    edit.mutate(
      { email, current_password: password },
      {
        onSuccess: () => {
          setPassword('')
          confirm('Email saved. Use it the next time you log in.')
        },
      },
    )
  }

  return (
    <Section title="Email">
      <form onSubmit={submit} className="space-y-4 pt-1">
        <Field label="Login email">
          <Input
            type="email"
            autoComplete="email"
            required
            maxLength={254}
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
        </Field>
        {changed && (
          <Field label="Your password, to confirm">
            <Input
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </Field>
        )}
        <FormError error={edit.error} />
        <Button type="submit" disabled={!changed || edit.isPending}>
          Save email
        </Button>
      </form>
    </Section>
  )
}

function PasswordForm() {
  const { email } = useSession()
  const edit = useEditProfile()

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const values = new FormData(form)
    edit.mutate(
      {
        current_password: String(values.get('current')),
        new_password: String(values.get('new')),
      },
      {
        onSuccess: () => {
          form.reset()
          confirm('Password changed. Other devices are logged out.')
        },
      },
    )
  }

  return (
    <Section title="Password">
      <form onSubmit={submit} className="space-y-4 pt-1">
        {/* Tells password managers which login this is. */}
        <input type="hidden" name="username" autoComplete="username" value={email} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Current password">
            <Input name="current" type="password" autoComplete="current-password" required />
          </Field>
          <Field label="New password" hint="At least 12 characters.">
            <Input name="new" type="password" autoComplete="new-password" required minLength={12} />
          </Field>
        </div>
        <FormError error={edit.error} />
        <Button type="submit" disabled={edit.isPending}>
          Change password
        </Button>
      </form>
    </Section>
  )
}

const themeOption = (value: Theme, Icon: PhosphorIcon, text: string) => ({
  value,
  label: (
    <>
      <Icon aria-hidden />
      {text}
    </>
  ),
})
const THEMES = [
  themeOption('system', Monitor, 'Device'),
  themeOption('light', Sun, 'Light'),
  themeOption('dark', Moon, 'Dark'),
]

function Appearance() {
  const theme = useTheme()
  const folded = useSidebarFolded()
  return (
    <Section title="Appearance">
      <Row label="Theme" hint="Device follows your computer or phone. Saved in this browser.">
        <Segmented label="Theme" value={theme} options={THEMES} onChange={setTheme} />
      </Row>
      <div className="border-t border-line max-lg:hidden">
        <Row label="Fold the sidebar" hint="Shows only icons, which leaves more room for the page.">
          <Switch
            aria-label="Fold the sidebar"
            checked={folded}
            onCheckedChange={setSidebarFolded}
          />
        </Row>
      </div>
    </Section>
  )
}

interface DataLinkProps {
  to: '/accounts' | '/categories'
  label: string
  hint: string
}

function DataLink({ to, label, hint }: DataLinkProps) {
  return (
    <Link
      to={to}
      className="group flex items-center justify-between gap-4 px-3 py-4 text-sm -outline-offset-2 transition-colors duration-100 hover:bg-raised/60"
    >
      <span>
        <span className="block font-medium">{label}</span>
        <span className="mt-0.5 block text-muted">{hint}</span>
      </span>
      <CaretRight
        className="size-4 shrink-0 text-muted transition-transform duration-150 group-hover:translate-x-0.5"
        aria-hidden
      />
    </Link>
  )
}

function YourData() {
  return (
    <>
      <div className="rows">
        <DataLink
          to="/accounts"
          label="Accounts and banks"
          hint="Connect a bank, import CSV files, or hide an account."
        />
        <DataLink
          to="/categories"
          label="Categories and rules"
          hint="Rename categories and decide how new transactions are sorted."
        />
      </div>
      <Section title="Backups">
        <BackupStatus />
      </Section>
    </>
  )
}

function BackupStatus() {
  const { mode } = useSession()
  const { data: runs, error } = useQuery(syncRunsQuery)
  const backup = runs?.find(({ kind }) => kind === 'backup')
  const failed = backup?.status === 'failed'

  function describe(): string {
    if (mode === 'demo') return 'Off in demo mode, because this data is generated.'
    if (error) return error.message
    if (!runs) return 'Checking'
    if (!backup) return 'No recent backup. Tally makes one a day once .env has a backup key.'
    if (failed) return `The last one failed. ${backup.error ?? ''}`
    return `Last saved ${formatTime(backup.started_at)}.`
  }
  return <p className={cn('text-sm', failed ? 'text-over' : 'text-muted')}>{describe()}</p>
}

const SHORTCUTS: { title: string; keys: [string[], string][] }[] = [
  {
    title: 'Anywhere',
    keys: [
      [['⌘ or Ctrl', 'K'], 'Search or go to a page'],
      [['['], 'Fold or unfold the sidebar'],
    ],
  },
  {
    title: 'In Review',
    keys: [
      [['J'], 'Next transaction'],
      [['K'], 'Previous transaction'],
      [['Enter'], 'Mark reviewed'],
      [['C'], 'Change category'],
      [['X'], 'Exclude from totals'],
      [['O'], 'Open details'],
      [['U'], 'Undo the last review'],
    ],
  },
]

function Shortcuts() {
  return SHORTCUTS.map(({ title, keys }) => (
    <Section key={title} title={title}>
      <dl className="divide-y divide-line text-sm">
        {keys.map(([combination, action]) => (
          <div key={action} className="flex items-center justify-between gap-4 py-2.5 last:pb-0">
            <dt>{action}</dt>
            <dd className="flex gap-1">
              {combination.map((key) => (
                <Kbd key={key}>{key}</Kbd>
              ))}
            </dd>
          </div>
        ))}
      </dl>
    </Section>
  ))
}
