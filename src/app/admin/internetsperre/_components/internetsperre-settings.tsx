'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import {
  CheckCircle2,
  Fingerprint,
  GlobeLock,
  PlugZap,
  RefreshCw,
  Save,
  Search,
} from 'lucide-react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { PageContainer } from '@/components/ui/page-container'
import { PageHeader } from '@/components/ui/page-header'
import { Spinner } from '@/components/ui/spinner'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { BaramundiCard } from './baramundi-card'
import { BlockLog } from '@/app/internetsperre/_components/block-log'

interface SettingsView {
  switchHost: string | null
  apiVersion: string
  username: string | null
  hasPassword: boolean
  tlsFingerprint: string | null
  aclName: string
  exemptGroup: string | null
  configured: boolean
}

interface TestResult {
  ok: boolean
  hostname: string | null
  platform: string | null
  firmware: string | null
  aclFound: boolean
  aclName: string
  groupFound: boolean | null
  aclUsesGroup: boolean | null
}

interface AdminRoom {
  id: number
  name: string
  vlanId: number | null
  blocked: boolean
}

type VlanState =
  | { exists: false }
  | { exists: true; acl: 'none' | 'ours' }
  | { exists: true; acl: 'other'; otherAcl: string }

async function readError(res: Response, fallback: string): Promise<string> {
  const body = (await res.json().catch(() => ({}))) as { error?: string }
  return body.error ?? `${fallback} (${res.status})`
}

export function InternetsperreSettings() {
  return (
    <PageContainer size="wide" className="space-y-6">
      <PageHeader
        icon={GlobeLock}
        title="Internetsperre"
        description="Verbindung zum Core-Switch und die Zuordnung der Räume zu ihren VLANs."
      />
      <SwitchCard />
      <BaramundiCard />
      <RoomVlanCard />
      <Card>
        <CardHeader>
          <CardTitle>Protokoll</CardTitle>
          <CardDescription>
            Alle Sperren, Verlängerungen und Freigaben. Einträge werden nach etwa einem Schuljahr
            gelöscht.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <BlockLog limit={300} />
        </CardContent>
      </Card>
    </PageContainer>
  )
}

function SwitchCard() {
  const [form, setForm] = useState({
    switchHost: '',
    apiVersion: 'v10.09',
    username: '',
    password: '',
    tlsFingerprint: '',
    aclName: 'matura',
    exemptGroup: '',
  })
  const [hasPassword, setHasPassword] = useState(false)
  const [configured, setConfigured] = useState(false)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [fetchingFp, setFetchingFp] = useState(false)
  const [testing, setTesting] = useState(false)
  const [test, setTest] = useState<TestResult | null>(null)
  const [fpInfo, setFpInfo] = useState<string | null>(null)

  const apply = (data: SettingsView) => {
    setForm({
      switchHost: data.switchHost ?? '',
      apiVersion: data.apiVersion,
      username: data.username ?? '',
      password: '',
      tlsFingerprint: data.tlsFingerprint ?? '',
      aclName: data.aclName,
      exemptGroup: data.exemptGroup ?? '',
    })
    setHasPassword(data.hasPassword)
    setConfigured(data.configured)
  }

  useEffect(() => {
    void (async () => {
      try {
        const res = await fetch('/api/admin/internetsperre/settings', { cache: 'no-store' })
        if (!res.ok) throw new Error(await readError(res, 'Laden fehlgeschlagen'))
        apply((await res.json()) as SettingsView)
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Laden fehlgeschlagen')
      } finally {
        setLoading(false)
      }
    })()
  }, [])

  const set = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm(f => ({ ...f, [key]: e.target.value }))

  const save = async () => {
    setSaving(true)
    setTest(null)
    try {
      const payload: Record<string, string> = { ...form }
      if (!form.password) delete payload.password
      const res = await fetch('/api/admin/internetsperre/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      if (!res.ok) throw new Error(await readError(res, 'Speichern fehlgeschlagen'))
      apply((await res.json()) as SettingsView)
      toast.success('Switch-Verbindung gespeichert')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Speichern fehlgeschlagen')
    } finally {
      setSaving(false)
    }
  }

  const fetchFingerprint = async () => {
    setFetchingFp(true)
    setFpInfo(null)
    try {
      const res = await fetch('/api/admin/internetsperre/fingerprint', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ host: form.switchHost.trim() }),
      })
      if (!res.ok) throw new Error(await readError(res, 'Zertifikat nicht lesbar'))
      const data = (await res.json()) as {
        fingerprint: string
        subject: string | null
        validTo: string | null
      }
      setForm(f => ({ ...f, tlsFingerprint: data.fingerprint }))
      setFpInfo(
        [data.subject && `CN ${data.subject}`, data.validTo && `gültig bis ${data.validTo}`]
          .filter(Boolean)
          .join(' · ') || null,
      )
      toast.info('Fingerprint übernommen — mit dem Switch vergleichen, dann speichern')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Zertifikat nicht lesbar')
    } finally {
      setFetchingFp(false)
    }
  }

  const runTest = async () => {
    setTesting(true)
    setTest(null)
    try {
      const res = await fetch('/api/admin/internetsperre/test', { method: 'POST' })
      if (!res.ok) throw new Error(await readError(res, 'Verbindung fehlgeschlagen'))
      const data = (await res.json()) as TestResult
      setTest(data)
      if (data.aclFound) toast.success('Verbindung erfolgreich')
      else toast.warning(`Verbunden, aber ACL „${data.aclName}“ fehlt am Switch`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Verbindung fehlgeschlagen')
    } finally {
      setTesting(false)
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          Switch-Verbindung
          <Badge variant={configured ? 'soft-success' : 'soft-muted'}>
            {configured ? 'eingerichtet' : 'unvollständig'}
          </Badge>
        </CardTitle>
        <CardDescription>
          Aruba AOS-CX, REST über HTTPS. Die App hängt die ACL nur an das VLAN-Interface eines Raums
          (routed-in) und nimmt sie wieder ab — die ACL selbst wird am Switch gepflegt. Nur die
          Objektgruppe für Ausnahmen befüllt die App. Das Passwort wird verschlüsselt gespeichert
          und nie angezeigt.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {loading ? (
          <Spinner className="h-4 w-4" />
        ) : (
          <>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <div className="space-y-2">
                <Label htmlFor="is-host">Switch-Adresse</Label>
                <Input
                  id="is-host"
                  value={form.switchHost}
                  onChange={set('switchHost')}
                  placeholder="z. B. 10.10.199.1"
                  autoComplete="off"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="is-api">REST-API-Version</Label>
                <Input id="is-api" value={form.apiVersion} onChange={set('apiVersion')} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="is-acl">ACL-Name</Label>
                <Input id="is-acl" value={form.aclName} onChange={set('aclName')} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="is-group">Objektgruppe für Ausnahmen</Label>
                <Input
                  id="is-group"
                  value={form.exemptGroup}
                  onChange={set('exemptGroup')}
                  placeholder="leer = keine Ausnahmen"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="is-user">Benutzername</Label>
                <Input
                  id="is-user"
                  value={form.username}
                  onChange={set('username')}
                  autoComplete="off"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="is-pass">Passwort</Label>
                <Input
                  id="is-pass"
                  type="password"
                  value={form.password}
                  onChange={set('password')}
                  placeholder={hasPassword ? '•••• (gespeichert)' : 'Passwort'}
                  autoComplete="new-password"
                />
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="is-fp">Zertifikats-Fingerprint (SHA-256)</Label>
              <div className="flex flex-col gap-2 sm:flex-row">
                <Input
                  id="is-fp"
                  value={form.tlsFingerprint}
                  onChange={set('tlsFingerprint')}
                  placeholder="AB:CD:…"
                  className="font-mono text-xs"
                  autoComplete="off"
                />
                <Button
                  variant="outline"
                  onClick={() => void fetchFingerprint()}
                  disabled={fetchingFp || !form.switchHost.trim()}
                >
                  {fetchingFp ? (
                    <Spinner className="mr-2 h-4 w-4" />
                  ) : (
                    <Fingerprint className="mr-2 h-4 w-4" />
                  )}
                  Vom Switch lesen
                </Button>
              </div>
              <p className="text-muted-foreground text-sm">
                Der Switch hat ein selbstsigniertes Zertifikat. Die App spricht nur mit einem
                Switch, dessen Zertifikat genau diesen Fingerprint hat. Nach dem Lesen mit{' '}
                <code>show crypto pki certificate</code> am Switch vergleichen.
                {fpInfo && <span className="block">{fpInfo}</span>}
              </p>
            </div>

            <div className="flex flex-wrap gap-2">
              <Button onClick={() => void save()} disabled={saving}>
                {saving ? <Spinner className="mr-2 h-4 w-4" /> : <Save className="mr-2 h-4 w-4" />}
                Speichern
              </Button>
              <Button
                variant="outline"
                onClick={() => void runTest()}
                disabled={testing || !configured}
              >
                {testing ? (
                  <Spinner className="mr-2 h-4 w-4" />
                ) : (
                  <PlugZap className="mr-2 h-4 w-4" />
                )}
                Verbindung testen
              </Button>
            </div>

            {test && (
              <Alert variant={test.aclFound ? 'default' : 'destructive'}>
                <CheckCircle2 className="h-4 w-4" />
                <AlertTitle>
                  {test.hostname ?? 'Switch'} · {test.platform ?? '?'} · {test.firmware ?? '?'}
                </AlertTitle>
                <AlertDescription>
                  {test.aclFound
                    ? `ACL „${test.aclName}“ ist am Switch vorhanden.`
                    : `ACL „${test.aclName}“ wurde am Switch nicht gefunden.`}
                  {test.groupFound === false && (
                    <span className="block">
                      Die Objektgruppe für Ausnahmen fehlt am Switch — kein PC kann ausgenommen
                      werden.
                    </span>
                  )}
                  {test.groupFound && test.aclUsesGroup === false && (
                    <span className="block">
                      Die ACL verwendet die Objektgruppe nicht — Ausnahmen haben keine Wirkung.
                    </span>
                  )}
                  {test.groupFound && test.aclUsesGroup && (
                    <span className="block">Die Objektgruppe ist in der ACL eingetragen.</span>
                  )}
                </AlertDescription>
              </Alert>
            )}
          </>
        )}
      </CardContent>
    </Card>
  )
}

function RoomVlanCard() {
  const [rooms, setRooms] = useState<AdminRoom[]>([])
  const [drafts, setDrafts] = useState<Record<number, string>>({})
  const [loading, setLoading] = useState(true)
  const [savingId, setSavingId] = useState<number | null>(null)
  const [search, setSearch] = useState('')
  const [onlyMapped, setOnlyMapped] = useState(false)
  const [states, setStates] = useState<Record<string, VlanState> | null>(null)
  const [readingStates, setReadingStates] = useState(false)

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/admin/internetsperre/rooms', { cache: 'no-store' })
      if (!res.ok) throw new Error(await readError(res, 'Räume nicht ladbar'))
      const data = (await res.json()) as { rooms: AdminRoom[] }
      setRooms(data.rooms)
      setDrafts(Object.fromEntries(data.rooms.map(r => [r.id, r.vlanId?.toString() ?? ''])))
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Räume nicht ladbar')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase()
    return rooms.filter(
      r =>
        (!onlyMapped || r.vlanId != null) &&
        (!q || r.name.toLowerCase().includes(q) || String(r.vlanId ?? '').includes(q)),
    )
  }, [rooms, search, onlyMapped])

  const mappedCount = rooms.filter(r => r.vlanId != null).length

  const save = async (room: AdminRoom) => {
    const raw = (drafts[room.id] ?? '').trim()
    const vlanId = raw === '' ? null : Number(raw)
    if (vlanId !== null && (!Number.isInteger(vlanId) || vlanId < 1 || vlanId > 4094)) {
      toast.error('VLAN muss zwischen 1 und 4094 liegen')
      return
    }
    setSavingId(room.id)
    try {
      const res = await fetch(`/api/admin/internetsperre/rooms/${room.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ vlanId }),
      })
      if (!res.ok) throw new Error(await readError(res, 'Speichern fehlgeschlagen'))
      setRooms(list => list.map(r => (r.id === room.id ? { ...r, vlanId } : r)))
      toast.success(vlanId ? `${room.name} → VLAN ${vlanId}` : `${room.name}: VLAN entfernt`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Speichern fehlgeschlagen')
    } finally {
      setSavingId(null)
    }
  }

  const readStates = async () => {
    setReadingStates(true)
    try {
      const res = await fetch('/api/admin/internetsperre/vlan-status', { cache: 'no-store' })
      if (!res.ok) throw new Error(await readError(res, 'Switch-Status nicht lesbar'))
      setStates(((await res.json()) as { vlans: Record<string, VlanState> }).vlans)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Switch-Status nicht lesbar')
    } finally {
      setReadingStates(false)
    }
  }

  const stateBadge = (vlanId: number | null) => {
    if (vlanId == null || !states) return null
    const s = states[String(vlanId)]
    if (!s?.exists) return <Badge variant="soft-destructive">kein Interface</Badge>
    if (s.acl === 'ours') return <Badge variant="soft-warning">ACL aktiv</Badge>
    if (s.acl === 'other') return <Badge variant="soft-muted">ACL {s.otherAcl}</Badge>
    return <Badge variant="soft-success">offen</Badge>
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Räume und VLANs</CardTitle>
        <CardDescription>
          Nur Räume mit VLAN erscheinen im Internetsperre-Tab ({mappedCount} von {rooms.length}).
          Ein VLAN gehört genau einem Raum. Feld leeren und speichern entfernt die Zuordnung.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="relative sm:w-64">
            <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2" />
            <Input
              id="is-room-search"
              type="search"
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Raum oder VLAN suchen …"
              className="pl-9"
            />
          </div>
          <Button
            variant="outline"
            onClick={() => setOnlyMapped(v => !v)}
            aria-pressed={onlyMapped}
          >
            {onlyMapped ? 'Alle Räume zeigen' : 'Nur zugeordnete'}
          </Button>
          <Button variant="outline" onClick={() => void readStates()} disabled={readingStates}>
            {readingStates ? (
              <Spinner className="mr-2 h-4 w-4" />
            ) : (
              <RefreshCw className="mr-2 h-4 w-4" />
            )}
            Switch-Status lesen
          </Button>
        </div>

        {loading ? (
          <Spinner className="h-4 w-4" />
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Raum</TableHead>
                  <TableHead className="w-40">VLAN</TableHead>
                  <TableHead>Switch</TableHead>
                  <TableHead className="w-28" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {visible.map(room => {
                  const draft = drafts[room.id] ?? ''
                  const dirty = draft.trim() !== (room.vlanId?.toString() ?? '')
                  return (
                    <TableRow key={room.id}>
                      <TableCell className="font-medium">
                        {room.name}
                        {room.blocked && (
                          <Badge variant="soft-destructive" className="ml-2">
                            gesperrt
                          </Badge>
                        )}
                      </TableCell>
                      <TableCell>
                        <Input
                          id={`is-vlan-${room.id}`}
                          inputMode="numeric"
                          value={draft}
                          disabled={room.blocked}
                          onChange={e => setDrafts(d => ({ ...d, [room.id]: e.target.value }))}
                          onKeyDown={e => {
                            if (e.key === 'Enter' && dirty) void save(room)
                          }}
                          aria-label={`VLAN für ${room.name}`}
                          placeholder="—"
                        />
                      </TableCell>
                      <TableCell>{stateBadge(room.vlanId)}</TableCell>
                      <TableCell>
                        <Button
                          size="sm"
                          variant={dirty ? 'default' : 'ghost'}
                          disabled={!dirty || savingId === room.id || room.blocked}
                          onClick={() => void save(room)}
                        >
                          {savingId === room.id ? <Spinner className="h-4 w-4" /> : 'Speichern'}
                        </Button>
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
