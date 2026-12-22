export const runtime = 'nodejs'

import { NextResponse } from 'next/server'
import { requireAccess } from '@/lib/api-guard'
import { internetsperreDisabled, isInternetsperreEnabled } from '@/lib/internetsperre/config'
import {
  getInternetsperreSettings,
  updateInternetsperreSettings,
  type InternetsperreSettingsInput,
} from '@/lib/internetsperre/settings'
import { internetsperreErrorResponse } from '@/lib/internetsperre/http'

const LOCATION = 'api/admin/internetsperre/settings'
const FIELDS = [
  'switchHost',
  'apiVersion',
  'username',
  'password',
  'tlsFingerprint',
  'aclName',
  'exemptGroup',
  'teacherPcSuffix',
  'baramundiAddress',
  'baramundiHost',
  'baramundiUsername',
  'baramundiPassword',
  'baramundiFingerprint',
]

/** GET — the switch and baramundi connections, without the passwords. */
export async function GET() {
  const gate = await requireAccess('admin')
  if (!gate.ok) return gate.response
  if (!isInternetsperreEnabled()) return internetsperreDisabled()
  try {
    return NextResponse.json(await getInternetsperreSettings())
  } catch (error) {
    return internetsperreErrorResponse(error, LOCATION)
  }
}

/** PUT — update any subset of the fields; a blank password keeps the stored one. */
export async function PUT(request: Request) {
  const gate = await requireAccess('admin')
  if (!gate.ok) return gate.response
  if (!isInternetsperreEnabled()) return internetsperreDisabled()
  try {
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const input: Record<string, string> = {}
    for (const field of FIELDS) {
      const value = body[field]
      if (value === undefined) continue
      if (typeof value !== 'string') {
        return NextResponse.json({ error: `${field} muss Text sein` }, { status: 400 })
      }
      input[field] = value
    }
    return NextResponse.json(
      await updateInternetsperreSettings(input as InternetsperreSettingsInput),
    )
  } catch (error) {
    return internetsperreErrorResponse(error, LOCATION)
  }
}
