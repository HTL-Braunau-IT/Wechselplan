export const runtime = 'nodejs'

import { NextResponse } from 'next/server'
import { requireAccess } from '@/lib/api-guard'
import { internetsperreDisabled, isInternetsperreEnabled } from '@/lib/internetsperre/config'
import { setExemptions } from '@/lib/internetsperre/blocks'
import { listRoomPcs } from '@/lib/internetsperre/pcs'
import { getInternetsperreSettings } from '@/lib/internetsperre/settings'
import {
  internetsperreErrorResponse,
  parsePcIds,
  parseRoomId,
  resolveActor,
} from '@/lib/internetsperre/http'

type Params = { params: Promise<{ roomId: string }> }

const LOCATION = 'api/internetsperre/rooms/[roomId]/pcs'

/** GET — the room's PCs, and which of them keep internet during a block. */
export async function GET(_request: Request, { params }: Params) {
  const gate = await requireAccess('staff')
  if (!gate.ok) return gate.response
  if (!isInternetsperreEnabled()) return internetsperreDisabled()

  try {
    const roomId = parseRoomId((await params).roomId)
    if (roomId == null) return NextResponse.json({ error: 'Ungültiger Raum' }, { status: 400 })
    const [pcs, settings] = await Promise.all([listRoomPcs(roomId), getInternetsperreSettings()])
    return NextResponse.json({
      configured: settings.baramundiConfigured,
      canExempt: Boolean(settings.exemptGroup),
      syncedAt: settings.pcSyncAt,
      syncError: settings.pcSyncError,
      pcs,
    })
  } catch (error) {
    return internetsperreErrorResponse(error, LOCATION)
  }
}

/** PUT { pcIds } — replace the exempt PCs of the room's running block. */
export async function PUT(request: Request, { params }: Params) {
  const gate = await requireAccess('staff')
  if (!gate.ok) return gate.response
  if (!isInternetsperreEnabled()) return internetsperreDisabled()

  try {
    const roomId = parseRoomId((await params).roomId)
    if (roomId == null) return NextResponse.json({ error: 'Ungültiger Raum' }, { status: 400 })
    const body = (await request.json().catch(() => null)) as { pcIds?: unknown } | null
    const pcIds = parsePcIds(body?.pcIds)
    if (!pcIds) return NextResponse.json({ error: 'Ungültige PC-Auswahl' }, { status: 400 })
    await setExemptions(roomId, pcIds, await resolveActor(gate.session))
    return NextResponse.json({ ok: true })
  } catch (error) {
    return internetsperreErrorResponse(error, LOCATION)
  }
}
