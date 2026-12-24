import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { getRouteApi, Link } from '@tanstack/react-router'
import {
  ChatCircleText,
  Database,
  Keyboard,
  Palette,
  User,
  type Icon as PhosphorIcon,
} from '@phosphor-icons/react'
import { lastBackupQuery } from '@/api/queries'
import { useEditProfile, useLogoutOthers, useSession } from '@/api/session'
import { AssistantSettings } from '@/components/assistant/AssistantSettings'
import { Avatar } from '@/components/Avatar'
import { PageHeader } from '@/components/PageHeader'
import { QueryState } from '@/components/QueryState'
import { Section } from '@/components/Section'
import { SettingRow as Row } from '@/components/SettingRow'
import { Button } from '@/components/ui/button'
import { Field, FormError } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Kbd } from '@/components/ui/kbd'
import { Segmented } from '@/components/ui/segmented'
import { backupProblem } from '@/lib/backups'
import { cn } from '@/lib/cn'
import { formatTime } from '@/lib/dates'
import { showNotice } from '@/lib/notice'
import { setTheme, useTheme } from '@/lib/preferences'
import { REVIEW_SHORTCUTS } from '@/lib/shortcuts'
import { readSection, SETTINGS_SECTIONS, type SettingsSection } from '@/lib/settings'
import { THEMES } from '@/lib/themes'

const route = getRouteApi('/settings')

interface SectionInfo {
  label: string
  icon: PhosphorIcon
  Content: () => ReactNode
}

const SECTIONS: Record<SettingsSection, SectionInfo> = {
  profile: { label: 'Profile', icon: User, Content: Profile },
  appearance: { label: 'Appearance', icon: Palette, Content: Appearance },
  assistant: { label: 'Assistant', icon: ChatCircleText, Content: AssistantSettings },
  data: { label: 'Backups', icon: Database, Content: Backups },
  shortcuts: { label: 'Shortcuts', icon: Keyboard, Content: Shortcuts },
}

export function SettingsPage() {
  const section = readSection(route.useSearch().section) ?? SETTINGS_SECTIONS[0] ?? 'appearance'
  const { Content } = SECTIONS[section]
  const nav = useRef<HTMLElement>(null)

  // On a phone the sections scroll sideways, and the open one may be out of view.
  useEffect(() => {
    const link = nav.current?.querySelector<HTMLElement>('[aria-current]')
    if (nav.current && link) nav.current.scrollLeft = link.offsetLeft - nav.current.offsetLeft - 16
  }, [section])

  return (
    <>
      <PageHeader title="Settings" />
      <div className="grid items-start gap-4 md:grid-cols-[12rem_minmax(0,1fr)] md:gap-8">
        <nav
          ref={nav}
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
                    : 'text-muted hover:bg-raised active:bg-raised hover:text-ink',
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
          <Button type="submit" disabled={name.trim() === session.name} pending={edit.isPending}>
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
            pending={logoutOthers.isPending}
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
        <Button type="submit" disabled={!changed} pending={edit.isPending}>
          Save email
        </Button>
      </form>
    </Section>
  )
}

function PasswordForm() {
  const { email } = useSession()
  const edit = useEditProfile()
  const [shown, setShown] = useState(false)
  const type = shown ? 'text' : 'password'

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
          setShown(false)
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
            <Input name="current" type={type} autoComplete="current-password" required />
          </Field>
          <Field label="New password" hint="At least 12 characters.">
            <Input name="new" type={type} autoComplete="new-password" required minLength={12} />
          </Field>
        </div>
        <FormError error={edit.error} />
        <div className="flex flex-wrap gap-2">
          <Button type="submit" pending={edit.isPending}>
            Change password
          </Button>
          <Button variant="ghost" onClick={() => setShown(!shown)}>
            {shown ? 'Hide passwords' : 'Show passwords'}
          </Button>
        </div>
      </form>
    </Section>
  )
}

const THEME_OPTIONS = THEMES.map(({ value, label, icon: Icon }) => ({
  value,
  label: (
    <>
      <Icon aria-hidden />
      {label}
    </>
  ),
}))

function Appearance() {
  const theme = useTheme()
  return (
    <Section title="Appearance">
      <Row label="Theme" hint="Device follows your computer or phone. Saved in this browser.">
        <Segmented label="Theme" value={theme} options={THEME_OPTIONS} onChange={setTheme} />
      </Row>
    </Section>
  )
}

function Backups() {
  return (
    <Section title="Backups">
      <BackupStatus />
    </Section>
  )
}

function BackupStatus() {
  const { mode } = useSession()
  const query = useQuery({ ...lastBackupQuery, enabled: mode !== 'demo' })
  if (mode === 'demo') {
    return <p className="text-sm text-muted">Off in demo mode, because this data is generated.</p>
  }
  return (
    <QueryState query={query}>
      {(backup) => {
        const problem = backupProblem(backup)
        return (
          <p className={cn('text-sm', problem ? 'text-over' : 'text-muted')}>
            {problem ??
              (!backup
                ? 'No backup yet. Tally makes one a day once .env has a backup key.'
                : backup.status === 'running'
                  ? 'Saving one now.'
                  : `Last saved ${formatTime(backup.started_at)}.`)}
          </p>
        )
      }}
    </QueryState>
  )
}

const SHORTCUTS: { title: string; keys: [string[], string][] }[] = [
  {
    title: 'Anywhere',
    keys: [
      [['⌘ or Ctrl', 'K'], 'Search or go to a page'],
      [['⌘ or Ctrl', 'Z'], 'Undo the change just announced'],
      [['['], 'Fold or unfold the sidebar'],
    ],
  },
  {
    title: 'In Review',
    keys: REVIEW_SHORTCUTS.map(({ key, action }) => [[key], action]),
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
