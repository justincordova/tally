import type { ReactNode } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { Keyboard, LogOut, Monitor, Moon, Settings, Sun, UserRound } from 'lucide-react'
import { useLogout, useSession } from '@/api/session'
import { Avatar } from '@/components/Avatar'
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from '@/components/ui/menu'
import { Segmented } from '@/components/ui/segmented'
import { IS_STATIC_DEMO } from '@/lib/demo'
import { setTheme, useTheme, type Theme } from '@/lib/preferences'
import type { SettingsSection } from '@/lib/settings'

const THEMES: { value: Theme; name: string; label: ReactNode }[] = [
  { value: 'light', name: 'Light theme', label: <Sun aria-hidden /> },
  { value: 'dark', name: 'Dark theme', label: <Moon aria-hidden /> },
  { value: 'system', name: "Use the device's theme", label: <Monitor aria-hidden /> },
]

interface ProfileMenuProps {
  /** The button that opens the menu. */
  children: ReactNode
  align?: 'start' | 'end'
}

export function ProfileMenu({ children, align = 'start' }: ProfileMenuProps) {
  const { name, email } = useSession()
  const navigate = useNavigate()
  const theme = useTheme()
  const logout = useLogout()
  const open = (section: SettingsSection) => () =>
    void navigate({ to: '/settings', search: { section } })

  return (
    <Menu>
      <MenuTrigger asChild>{children}</MenuTrigger>
      <MenuContent align={align}>
        <div className="flex items-center gap-3 px-2.5 py-2">
          <Avatar name={name} className="size-9" />
          <div className="min-w-0 text-sm">
            <p className="truncate font-semibold">{name || 'Your account'}</p>
            <p className="truncate text-muted">{email}</p>
          </div>
        </div>
        <MenuSeparator />
        {!IS_STATIC_DEMO && (
          <MenuItem onSelect={open('profile')}>
            <UserRound aria-hidden />
            Profile
          </MenuItem>
        )}
        <MenuItem onSelect={open('appearance')}>
          <Settings aria-hidden />
          Settings
        </MenuItem>
        <MenuItem onSelect={open('shortcuts')}>
          <Keyboard aria-hidden />
          Keyboard shortcuts
        </MenuItem>
        <MenuSeparator />
        <div className="flex items-center justify-between py-0.5 pr-1 pl-2.5 text-sm">
          Theme
          <Segmented label="Theme" value={theme} options={THEMES} onChange={setTheme} />
        </div>
        {!IS_STATIC_DEMO && (
          <>
            <MenuSeparator />
            <MenuItem onSelect={() => logout.mutate()}>
              <LogOut aria-hidden />
              Log out
            </MenuItem>
          </>
        )}
      </MenuContent>
    </Menu>
  )
}
