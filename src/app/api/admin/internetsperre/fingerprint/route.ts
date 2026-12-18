export const runtime = 'nodejs'

import { NextResponse } from 'next/server'
import { requireAccess } from '@/lib/api-guard'
import { internetsperreDisabled, isInternetsperreEnabled } from '@/lib/internetsperre/config'
import { readPeerCertificate } from '@/lib/internetsperre/pinned-https'
import { internetsperreErrorResponse } from '@/lib/internetsperre/http'

const HOST_RE = /^[a-zA-Z0-9.-]{1,253}$/

/**
 * POST { host } — read the switch's certificate fingerprint so the admin can
 * compare it with `show crypto pki certificate` on the switch and store it.
 * Nothing is sent to the switch beyond the TLS handshake.
 */
export async function POST(request: Request) {
  const gate = await requireAccess('admin')
  if (!gate.ok) return gate.response
  if (!isInternetsperreEnabled()) return internetsperreDisabled()
  try {
    const body = (await request.json().catch(() => ({}))) as { host?: unknown }
    const host = typeof body.host === 'string' ? body.host.trim() : ''
    if (!HOST_RE.test(host)) {
      return NextResponse.json({ error: 'Ungültige Switch-Adresse' }, { status: 400 })
    }
    return NextResponse.json(await readPeerCertificate(host))
  } catch (error) {
    if (error instanceof Error && error.name === 'SwitchConnectionError') {
      return NextResponse.json({ error: error.message }, { status: 502 })
    }
    return internetsperreErrorResponse(error, 'api/admin/internetsperre/fingerprint')
  }
}
