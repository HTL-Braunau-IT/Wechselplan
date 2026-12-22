'use client'

import { useTranslation } from 'react-i18next'
import { useQuery } from '@tanstack/react-query'
import { Spinner } from '@/components/ui/spinner'
import type { BlockEventView } from '@/lib/internetsperre/types'

const FAILURES = new Set(['apply_failed', 'release_failed'])

function formatStamp(iso: string): string {
  return new Date(iso).toLocaleString('de-AT', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function detailText(event: BlockEventView): string | null {
  const d = event.detail as Record<string, unknown> | null
  if (!d) return null
  if (typeof d.error === 'string') return d.error
  const exempt = Array.isArray(d.exempt) ? `Online: ${d.exempt.join(', ') || '–'}` : null
  if (typeof d.minutes === 'number')
    return [`${d.minutes} min`, exempt, d.exemptError].filter(Boolean).join(' · ')
  if (exempt) return exempt
  if (typeof d.startedBy === 'string') return `Sperre von ${d.startedBy}`
  return null
}

/**
 * The Internetsperre audit log. The route decides the scope: an admin gets
 * every event, a teacher only their own.
 */
export function BlockLog({ limit = 100 }: { limit?: number }) {
  const { t } = useTranslation()
  const { data, isLoading } = useQuery<{ events: BlockEventView[] }>({
    queryKey: ['internetsperre', 'log', limit],
    queryFn: async () => {
      const res = await fetch(`/api/internetsperre/log?limit=${limit}`, { cache: 'no-store' })
      if (!res.ok) throw new Error('Failed to load log')
      return res.json() as Promise<{ events: BlockEventView[] }>
    },
    refetchInterval: 30_000,
  })

  if (isLoading) return <Spinner className="h-4 w-4" />
  const events = data?.events ?? []
  if (events.length === 0) {
    return <p className="text-muted-foreground text-sm">{t('internetsperre.logEmpty')}</p>
  }

  return (
    <ul className="divide-border max-h-96 divide-y overflow-y-auto text-sm">
      {events.map(event => {
        const detail = detailText(event)
        return (
          <li key={event.id} className="flex flex-wrap gap-x-3 gap-y-0.5 py-2">
            <time className="text-muted-foreground tabular-nums" dateTime={event.at}>
              {formatStamp(event.at)}
            </time>
            <span className="font-medium">{event.roomName}</span>
            <span className={FAILURES.has(event.action) ? 'text-destructive' : undefined}>
              {t(`internetsperre.actions.${event.action}`, { defaultValue: event.action })}
            </span>
            <span className="text-muted-foreground">{event.actorName ?? 'System'}</span>
            {detail && <span className="text-muted-foreground w-full sm:w-auto">{detail}</span>}
          </li>
        )
      })}
    </ul>
  )
}
