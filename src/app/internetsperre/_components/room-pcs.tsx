'use client'

import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Checkbox } from '@/components/ui/checkbox'
import { Spinner } from '@/components/ui/spinner'
import { cn } from '@/lib/utils'
import type { RoomPcsView } from '@/lib/internetsperre/types'
import { formatClock } from './presets'

/**
 * A room's PCs with a tick for each one that keeps internet. Before a block the
 * ticks are a selection handed to the page (teacher PCs by default); while the
 * room is blocked, each tick is applied at once.
 */
export function RoomPcs({
  roomId,
  blocked,
  selected,
  onSelect,
}: {
  roomId: number
  blocked: boolean
  /** Selection for the next block; undefined = defaults. */
  selected: number[] | undefined
  onSelect: (pcIds: number[]) => void
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [saving, setSaving] = useState(false)
  const { data, isLoading, isError } = useQuery<RoomPcsView>({
    queryKey: ['internetsperre', 'pcs', roomId],
    queryFn: async () => {
      const res = await fetch(`/api/internetsperre/rooms/${roomId}/pcs`, { cache: 'no-store' })
      if (!res.ok) throw new Error('Failed to load PCs')
      return res.json() as Promise<RoomPcsView>
    },
    refetchInterval: 30_000,
  })

  if (isLoading) return <Spinner className="h-4 w-4" />
  if (isError || !data) {
    return <p className="text-destructive text-sm">{t('internetsperre.pcs.loadError')}</p>
  }
  if (!data.configured) {
    return <p className="text-muted-foreground text-sm">{t('internetsperre.pcs.notConfigured')}</p>
  }

  const exempt = new Set(
    !blocked && selected ? selected : data.pcs.filter(pc => pc.exempt).map(pc => pc.id),
  )

  const toggle = async (pcId: number, checked: boolean) => {
    const next = data.pcs.map(pc => pc.id).filter(id => (id === pcId ? checked : exempt.has(id)))
    if (!blocked) {
      onSelect(next)
      return
    }
    setSaving(true)
    try {
      const res = await fetch(`/api/internetsperre/rooms/${roomId}/pcs`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pcIds: next }),
      })
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string }
        throw new Error(body.error ?? `HTTP ${res.status}`)
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err))
    } finally {
      await queryClient.invalidateQueries({ queryKey: ['internetsperre'] })
      setSaving(false)
    }
  }

  return (
    <div className="space-y-2">
      <p className="text-muted-foreground text-sm">
        {data.canExempt ? t('internetsperre.pcs.hint') : t('internetsperre.pcs.noExemptions')}
      </p>
      {data.pcs.length === 0 ? (
        <p className="text-muted-foreground text-sm">{t('internetsperre.pcs.empty')}</p>
      ) : (
        <ul className="max-h-64 space-y-1 overflow-y-auto">
          {data.pcs.map(pc => {
            const id = `pc-${roomId}-${pc.id}`
            return (
              <li key={pc.id} className="flex items-center gap-2 py-0.5 text-sm">
                <Checkbox
                  id={id}
                  checked={data.canExempt && exempt.has(pc.id)}
                  disabled={!data.canExempt || saving}
                  onCheckedChange={checked => void toggle(pc.id, checked === true)}
                />
                <label htmlFor={id} className="flex min-w-0 flex-1 items-center gap-2">
                  <span className={cn('truncate', !pc.online && 'text-muted-foreground')}>
                    {pc.name}
                  </span>
                  {pc.isTeacher && (
                    <Badge variant="soft-muted">{t('internetsperre.pcs.teacher')}</Badge>
                  )}
                </label>
                <span className="text-muted-foreground shrink-0 text-xs">
                  {pc.online ? t('internetsperre.pcs.online') : t('internetsperre.pcs.offline')}
                </span>
              </li>
            )
          })}
        </ul>
      )}
      {data.syncError ? (
        <p className="text-destructive text-xs">
          {t('internetsperre.pcs.syncError', { error: data.syncError })}
        </p>
      ) : (
        data.syncedAt && (
          <p className="text-muted-foreground text-xs">
            {t('internetsperre.pcs.syncedAt', { time: formatClock(new Date(data.syncedAt)) })}
          </p>
        )
      )}
    </div>
  )
}
