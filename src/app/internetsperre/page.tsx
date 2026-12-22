'use client'

import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { AlertCircle, GlobeLock, Lock, LockOpen, Monitor, Plus, Search } from 'lucide-react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { EmptyState } from '@/components/ui/empty-state'
import { Input } from '@/components/ui/input'
import { PageContainer } from '@/components/ui/page-container'
import { PageHeader } from '@/components/ui/page-header'
import { Spinner } from '@/components/ui/spinner'
import { cn } from '@/lib/utils'
import type { InternetsperreOverview, RoomWithBlock } from '@/lib/internetsperre/types'
import { BlockLog } from './_components/block-log'
import { RoomPcs } from './_components/room-pcs'
import { blockPresets, formatClock, formatRemaining } from './_components/presets'

const OVERVIEW_KEY = ['internetsperre', 'overview'] as const

async function send(url: string, method: string, body?: unknown): Promise<void> {
  const res = await fetch(url, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string }
    throw new Error(data.error ?? `HTTP ${res.status}`)
  }
}

function useNow(intervalMs = 1000): Date {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), intervalMs)
    return () => clearInterval(id)
  }, [intervalMs])
  return now
}

/**
 * Internetsperre — a teacher blocks a room's internet for a set time. The block
 * is an ACL on the room's VLAN interface at the core switch; the server's worker
 * lifts it when the time is up.
 */
export default function InternetsperrePage() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const now = useNow()
  const [search, setSearch] = useState('')
  const [openRoomId, setOpenRoomId] = useState<number | null>(null)
  const [pcsRoomId, setPcsRoomId] = useState<number | null>(null)
  // Which PCs keep internet in the next block, per room; absent = teacher PCs.
  const [selections, setSelections] = useState<Record<number, number[]>>({})
  const [busyRoomId, setBusyRoomId] = useState<number | null>(null)

  const { data, isLoading, isError } = useQuery<InternetsperreOverview>({
    queryKey: OVERVIEW_KEY,
    queryFn: async () => {
      const res = await fetch('/api/internetsperre', { cache: 'no-store' })
      if (!res.ok) throw new Error('Failed to load Internetsperre')
      return res.json() as Promise<InternetsperreOverview>
    },
    refetchInterval: 15_000,
  })

  const rooms = useMemo(() => {
    const q = search.trim().toLowerCase()
    const list = (data?.rooms ?? []).filter(r => !q || r.name.toLowerCase().includes(q))
    // Blocked rooms first: the ones a teacher most likely came back for.
    return [...list].sort((a, b) => Number(Boolean(b.block)) - Number(Boolean(a.block)))
  }, [data?.rooms, search])

  const presets = useMemo(() => blockPresets(now, data?.lessonEnds ?? []), [now, data?.lessonEnds])

  const run = async (room: RoomWithBlock, action: () => Promise<void>, success: string) => {
    setBusyRoomId(room.id)
    try {
      await action()
      toast.success(success)
      setOpenRoomId(null)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err))
    } finally {
      setBusyRoomId(null)
      await queryClient.invalidateQueries({ queryKey: ['internetsperre'] })
    }
  }

  const block = (room: RoomWithBlock, until: Date) =>
    run(
      room,
      async () => {
        await send(`/api/internetsperre/rooms/${room.id}`, 'POST', {
          until: until.toISOString(),
          exemptPcIds: selections[room.id],
        })
        // The next block starts from the defaults again.
        setSelections(({ [room.id]: _used, ...rest }) => rest)
      },
      t('internetsperre.blockedToast', { room: room.name, time: formatClock(until) }),
    )
  const extend = (room: RoomWithBlock) =>
    run(
      room,
      () => send(`/api/internetsperre/rooms/${room.id}`, 'PATCH', { minutes: 10 }),
      t('internetsperre.extendedToast', { room: room.name }),
    )
  const release = (room: RoomWithBlock) =>
    run(
      room,
      () => send(`/api/internetsperre/rooms/${room.id}`, 'DELETE'),
      t('internetsperre.releasedToast', { room: room.name }),
    )

  return (
    <PageContainer size="wide" className="space-y-6">
      <PageHeader
        icon={GlobeLock}
        title={t('internetsperre.title')}
        description={t('internetsperre.description')}
        actions={
          <div className="relative w-full sm:w-64">
            <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2" />
            <Input
              id="internetsperre-search"
              type="search"
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder={t('internetsperre.search')}
              aria-label={t('internetsperre.search')}
              className="pl-9"
            />
          </div>
        }
      />

      {isLoading ? (
        <div className="text-muted-foreground flex items-center gap-2 py-8">
          <Spinner className="h-4 w-4" />
        </div>
      ) : isError || !data ? (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertDescription>{t('internetsperre.loadError')}</AlertDescription>
        </Alert>
      ) : (
        <>
          {!data.configured && (
            <Alert>
              <AlertCircle className="h-4 w-4" />
              <AlertDescription>{t('internetsperre.notConfigured')}</AlertDescription>
            </Alert>
          )}
          {data.rooms.length === 0 ? (
            <EmptyState icon={GlobeLock} title={t('internetsperre.noRooms')} />
          ) : rooms.length === 0 ? (
            <EmptyState icon={Search} title={t('internetsperre.noMatch')} />
          ) : (
            <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {rooms.map(room => {
                const b = room.block
                const busy = busyRoomId === room.id
                const pending = b?.status === 'pending'
                const endsAt = b ? new Date(b.endsAt) : null
                return (
                  <li key={room.id}>
                    <Card className={cn('h-full', b && 'border-destructive/50 bg-destructive/5')}>
                      <CardContent className="flex h-full flex-col gap-3 p-4">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <p className="truncate text-lg font-semibold">{room.name}</p>
                            <p className="text-muted-foreground text-sm">VLAN {room.vlanId}</p>
                          </div>
                          <Badge variant={b ? 'soft-destructive' : 'soft-success'}>
                            {pending
                              ? t('internetsperre.pending')
                              : b
                                ? t('internetsperre.blocked')
                                : t('internetsperre.open')}
                          </Badge>
                        </div>

                        {b && endsAt && (
                          <div className="space-y-1">
                            <p className="text-destructive text-2xl font-semibold tabular-nums">
                              {t('internetsperre.remaining', {
                                time: formatRemaining(endsAt.getTime() - now.getTime()),
                              })}
                            </p>
                            <p className="text-muted-foreground text-sm">
                              {t('internetsperre.blockedBy', {
                                name: b.startedByName,
                                time: formatClock(endsAt),
                              })}
                            </p>
                            {b.lastError && (
                              <p className="text-destructive text-sm">
                                {t('internetsperre.switchError', { error: b.lastError })}
                              </p>
                            )}
                          </div>
                        )}

                        {(pcsRoomId === room.id || openRoomId === room.id) && (
                          <RoomPcs
                            roomId={room.id}
                            blocked={Boolean(b)}
                            selected={selections[room.id]}
                            onSelect={ids => setSelections(s => ({ ...s, [room.id]: ids }))}
                          />
                        )}

                        <div className="mt-auto flex flex-wrap gap-2">
                          {b ? (
                            <>
                              <Button
                                variant="outline"
                                disabled={busy || pending}
                                onClick={() => void extend(room)}
                              >
                                <Plus className="mr-1 h-4 w-4" />
                                {t('internetsperre.extend')}
                              </Button>
                              <Button disabled={busy || pending} onClick={() => void release(room)}>
                                {busy ? (
                                  <Spinner className="mr-1 h-4 w-4" />
                                ) : (
                                  <LockOpen className="mr-1 h-4 w-4" />
                                )}
                                {t('internetsperre.release')}
                              </Button>
                            </>
                          ) : openRoomId === room.id ? (
                            <>
                              {presets.map(p => (
                                <Button
                                  key={p.key}
                                  variant="outline"
                                  disabled={busy}
                                  onClick={() => void block(room, p.until)}
                                >
                                  {p.kind === 'minutes'
                                    ? t('internetsperre.minutes', { count: p.minutes })
                                    : t('internetsperre.untilEnd', { time: p.label })}
                                </Button>
                              ))}
                              <Button
                                variant="ghost"
                                disabled={busy}
                                onClick={() => setOpenRoomId(null)}
                              >
                                {busy ? (
                                  <Spinner className="h-4 w-4" />
                                ) : (
                                  t('internetsperre.cancel')
                                )}
                              </Button>
                            </>
                          ) : (
                            <Button
                              variant="destructive"
                              disabled={!data.configured}
                              onClick={() => setOpenRoomId(room.id)}
                            >
                              <Lock className="mr-1 h-4 w-4" />
                              {t('internetsperre.block')}
                            </Button>
                          )}
                          {openRoomId !== room.id && (
                            <Button
                              variant="ghost"
                              aria-expanded={pcsRoomId === room.id}
                              onClick={() => setPcsRoomId(id => (id === room.id ? null : room.id))}
                            >
                              <Monitor className="mr-1 h-4 w-4" />
                              {t('internetsperre.pcs.toggle')}
                            </Button>
                          )}
                        </div>
                      </CardContent>
                    </Card>
                  </li>
                )
              })}
            </ul>
          )}

          <Card>
            <CardHeader>
              <CardTitle>{t('internetsperre.log')}</CardTitle>
              <CardDescription>
                {data.me.isAdmin ? t('internetsperre.logAll') : t('internetsperre.logOwn')}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <BlockLog limit={50} />
            </CardContent>
          </Card>
        </>
      )}
    </PageContainer>
  )
}
