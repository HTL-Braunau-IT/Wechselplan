import {
  Home,
  CalendarDays,
  CalendarPlus,
  Users,
  School,
  ClipboardList,
  ListChecks,
  ShieldCheck,
  GraduationCap,
  FileText,
  DoorOpen,
  ClipboardCheck,
  GlobeLock,
  type LucideIcon,
} from 'lucide-react'
import { useSession } from 'next-auth/react'
import { useAppConfig } from '@/contexts/app-config-context'
import { useTranslation } from 'react-i18next'

export interface NavItem {
  href: string
  label: string
  icon: LucideIcon
  /** Extra hrefs that should also mark this item active (section roots). */
  matchPrefixes?: string[]
  /** Shows a red "NEU" pill (a dot in the collapsed rail) to point teachers at a recent feature. */
  isNew?: boolean
}

/**
 * Single source of truth for primary navigation, gated by role and
 * deployment config. Consumed by both the desktop sidebar and the mobile sheet so
 * the two never drift apart.
 */
export function useNavItems(): NavItem[] {
  const { data: session } = useSession()
  const { notenmanagementEnabled, internetsperreEnabled } = useAppConfig()
  const { t } = useTranslation()
  const role = session?.user?.role

  const items: NavItem[] = [
    { href: '/', label: t('navigation.home'), icon: Home },
    {
      href: '/schedules',
      label: t('navigation.schedules'),
      icon: CalendarDays,
      matchPrefixes: ['/schedule/'],
    },
    {
      href: '/schedule/create',
      label: t('navigation.createSchedule'),
      icon: CalendarPlus,
    },
    { href: '/students', label: t('navigation.students'), icon: Users },
    { href: '/klassenlisten', label: t('navigation.klassenlisten'), icon: FileText },
  ]

  // Assigning a class's Klassenvorstand/Klassenleiter decides who may lock the
  // class's grades after the Sokrates transfer, so it is an admin task; the
  // matching API is admin-only too (see lib/api-access).
  if (role === 'admin') {
    items.push({
      href: '/class-settings',
      label: t('navigation.classSettings'),
      icon: School,
    })
    if (notenmanagementEnabled) {
      items.push({
        href: '/admin/notenmanagement',
        label: t('navigation.notenmanagement'),
        icon: GraduationCap,
      })
    }
  }

  items.push({ href: '/noten', label: t('navigation.notenliste'), icon: ListChecks })
  items.push({
    href: '/notensammler',
    label: t('navigation.notensammler'),
    icon: ClipboardList,
  })
  // Room-occupancy overview: returns full workshop rosters/room bindings, so it
  // is a staff view (teacher or admin), matching the /api/raumplan access tier.
  if (role === 'teacher' || role === 'admin') {
    items.push({ href: '/raumplan', label: t('navigation.raumplan'), icon: DoorOpen, isNew: true })
  }
  // Each teacher's own Beurteilungskriterien; students read them from their home
  // overview (they have no sidebar), so this entry is staff-only.
  if (role === 'teacher' || role === 'admin') {
    items.push({
      href: '/beurteilungskriterien',
      label: t('navigation.gradingCriteria'),
      icon: ClipboardCheck,
      isNew: true,
    })
  }
  // Block a room's internet for a lesson; staff tier, like /api/internetsperre.
  if (internetsperreEnabled && (role === 'teacher' || role === 'admin')) {
    items.push({
      href: '/internetsperre',
      label: t('navigation.internetsperre'),
      icon: GlobeLock,
      isNew: true,
    })
  }
  if (role === 'teacher' || role === 'admin') {
    items.push({
      href: '/admin/data/students',
      label: t('navigation.admin'),
      icon: ShieldCheck,
      matchPrefixes: ['/admin'],
    })
  }

  return items
}

/**
 * Resolves the single active nav item for a pathname. The most specific
 * (longest) matching href/prefix wins, so e.g. `/schedule/create/rotation`
 * activates "Create Schedule" rather than also lighting up "Schedules".
 */
export function resolveActiveHref(items: NavItem[], pathname: string): string | null {
  let best: { href: string; len: number } | null = null
  for (const item of items) {
    if (item.href === '/') {
      if (pathname === '/') return '/'
      continue
    }
    const candidates = [item.href, ...(item.matchPrefixes ?? [])]
    for (const candidate of candidates) {
      const boundary = candidate.endsWith('/') ? candidate : candidate + '/'
      if (pathname === candidate || pathname.startsWith(boundary)) {
        if (!best || candidate.length > best.len) best = { href: item.href, len: candidate.length }
      }
    }
  }
  return best?.href ?? null
}
