'use client'

import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Fingerprint, PlugZap, Save } from 'lucide-react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Spinner } from '@/components/ui/spinner'

interface BaramundiView {
  baramundiAddress: string | null
  baramundiHost: string | null
  baramundiUsername: string | null
  hasBaramundiPassword: boolean
  baramundiFingerprint: string | null
  baramundiConfigured: boolean
  teacherPcSuffix: string
  pcSyncAt: string | null
  pcSyncError: string | null
}

interface TestResult {
  total: number
  withMac: number
  withRoom: number
  teacherPcs: string[]
}

async function request<T>(url: string, init: RequestInit, fallback: string): Promise<T> {
  const res = await fetch(url, init)
  const body = (await res.json().catch(() => ({}))) as { error?: string }
  if (!res.ok) throw new Error(body.error ?? `${fallback} (${res.status})`)
  return body as T
}

const json = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})

const SETTINGS_URL = '/api/admin/internetsperre/settings'

/** Baramundi connection: where the PC names and MAC addresses come from. */
export function BaramundiCard() {
  const [form, setForm] = useState({
    baramundiAddress: '',
    baramundiHost: '',
    baramundiUsername: '',
    baramundiPassword: '',
    baramundiFingerprint: '',
    teacherPcSuffix: '-TE',
  })
  const [view, setView] = useState<BaramundiView | null>(null)
  const [busy, setBusy] = useState<'save' | 'fingerprint' | 'test' | null>(null)
  const [certInfo, setCertInfo] = useState<string | null>(null)
  const [test, setTest] = useState<TestResult | null>(null)

  const apply = (data: BaramundiView) => {
    setView(data)
    setForm({
      baramundiAddress: data.baramundiAddress ?? '',
      baramundiHost: data.baramundiHost ?? '',
      baramundiUsername: data.baramundiUsername ?? '',
      baramundiPassword: '',
      baramundiFingerprint: data.baramundiFingerprint ?? '',
      teacherPcSuffix: data.teacherPcSuffix,
    })
  }

  useEffect(() => {
    request<BaramundiView>(SETTINGS_URL, { cache: 'no-store' }, 'Laden fehlgeschlagen')
      .then(apply)
      .catch((err: Error) => toast.error(err.message))
  }, [])

  const run = async (kind: NonNullable<typeof busy>, action: () => Promise<void>) => {
    setBusy(kind)
    try {
      await action()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(null)
    }
  }

  const save = () =>
    run('save', async () => {
      const { baramundiPassword, ...rest } = form
      const payload = baramundiPassword ? form : rest
      apply(
        await request<BaramundiView>(
          SETTINGS_URL,
          json('PUT', payload),
          'Speichern fehlgeschlagen',
        ),
      )
      setTest(null)
      toast.success('Baramundi-Verbindung gespeichert')
    })

  const readFingerprint = () =>
    run('fingerprint', async () => {
      const cert = await request<{
        fingerprint: string
        subject: string | null
        validTo: string | null
      }>(
        '/api/admin/internetsperre/fingerprint',
        json('POST', { host: form.baramundiAddress.trim() }),
        'Zertifikat nicht lesbar',
      )
      setForm(f => ({ ...f, baramundiFingerprint: cert.fingerprint }))
      setCertInfo(
        [cert.subject && `CN ${cert.subject}`, cert.validTo && `gültig bis ${cert.validTo}`]
          .filter(Boolean)
          .join(' · ') || null,
      )
    })

  const runTest = () =>
    run('test', async () => {
      setTest(null)
      setTest(
        await request<TestResult>(
          '/api/admin/internetsperre/baramundi-test',
          { method: 'POST' },
          'Abruf fehlgeschlagen',
        ),
      )
    })

  const field = (key: keyof typeof form, label: string, props: React.ComponentProps<'input'>) => (
    <div className="space-y-2">
      <Label htmlFor={`is-${key}`}>{label}</Label>
      <Input
        id={`is-${key}`}
        value={form[key]}
        onChange={e => setForm(f => ({ ...f, [key]: e.target.value }))}
        autoComplete="off"
        {...props}
      />
    </div>
  )

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          Baramundi
          <Badge variant={view?.baramundiConfigured ? 'soft-success' : 'soft-muted'}>
            {view?.baramundiConfigured ? 'eingerichtet' : 'unvollständig'}
          </Badge>
        </CardTitle>
        <CardDescription>
          Liefert alle 3 Minuten die Namen und MAC-Adressen der PCs (bConnect, nur lesend). Die
          aktuelle IP-Adresse kommt vom Switch.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {!view ? (
          <Spinner className="h-4 w-4" />
        ) : (
          <>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {field('baramundiAddress', 'Adresse', { placeholder: 'z. B. 10.10.10.32' })}
              {field('baramundiHost', 'Servername', {
                placeholder: 'z. B. htlsrv-bara-02.ad.example.at',
              })}
              {field('teacherPcSuffix', 'Lehrer-PCs enthalten im Namen', {})}
              {field('baramundiUsername', 'Benutzername', { placeholder: 'leer bei API-Key' })}
              {field('baramundiPassword', 'Passwort oder API-Key', {
                type: 'password',
                autoComplete: 'new-password',
                placeholder: view.hasBaramundiPassword ? '•••• (gespeichert)' : '',
              })}
            </div>
            <div className="space-y-2">
              <Label htmlFor="is-bara-fp">Zertifikats-Fingerprint (SHA-256)</Label>
              <div className="flex flex-col gap-2 sm:flex-row">
                <Input
                  id="is-bara-fp"
                  value={form.baramundiFingerprint}
                  onChange={e => setForm(f => ({ ...f, baramundiFingerprint: e.target.value }))}
                  placeholder="AB:CD:…"
                  className="font-mono text-xs"
                  autoComplete="off"
                />
                <Button
                  variant="outline"
                  onClick={() => void readFingerprint()}
                  disabled={busy !== null || !form.baramundiAddress.trim()}
                >
                  {busy === 'fingerprint' ? (
                    <Spinner className="mr-2 h-4 w-4" />
                  ) : (
                    <Fingerprint className="mr-2 h-4 w-4" />
                  )}
                  Vom Server lesen
                </Button>
              </div>
              <p className="text-muted-foreground text-sm">
                Nach einer Erneuerung des Zertifikats hier neu einlesen und das Passwort erneut
                eingeben.
                {certInfo && <span className="block">{certInfo}</span>}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => void save()} disabled={busy !== null}>
                {busy === 'save' ? (
                  <Spinner className="mr-2 h-4 w-4" />
                ) : (
                  <Save className="mr-2 h-4 w-4" />
                )}
                Speichern
              </Button>
              <Button
                variant="outline"
                onClick={() => void runTest()}
                disabled={busy !== null || !view.baramundiConfigured}
              >
                {busy === 'test' ? (
                  <Spinner className="mr-2 h-4 w-4" />
                ) : (
                  <PlugZap className="mr-2 h-4 w-4" />
                )}
                PCs jetzt abrufen
              </Button>
            </div>
            {test ? (
              <Alert>
                <PlugZap className="h-4 w-4" />
                <AlertTitle>
                  {test.total} PCs · {test.withMac} mit MAC-Adresse · {test.withRoom} einem Raum
                  zugeordnet
                </AlertTitle>
                <AlertDescription>
                  Lehrer-PCs ({test.teacherPcs.length}): {test.teacherPcs.join(', ') || 'keine'}
                </AlertDescription>
              </Alert>
            ) : view.pcSyncError ? (
              <p className="text-destructive text-sm">Letzter Abruf: {view.pcSyncError}</p>
            ) : (
              view.pcSyncAt && (
                <p className="text-muted-foreground text-sm">
                  Letzter Abruf: {new Date(view.pcSyncAt).toLocaleString('de-AT')}
                </p>
              )
            )}
          </>
        )}
      </CardContent>
    </Card>
  )
}
