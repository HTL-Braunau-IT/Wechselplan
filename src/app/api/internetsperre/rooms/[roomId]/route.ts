export const runtime = 'nodejs'

import { NextResponse } from 'next/server'
import { requireAccess } from '@/lib/api-guard'
import { internetsperreDisabled, isInternetsperreEnabled } from '@/lib/internetsperre/config'
import { extendBlock, releaseBlock, startBlock } from '@/lib/internetsperre/blocks'
import {
  internetsperreErrorResponse,
  parsePcIds,
  parseRoomId,
  resolveActor,
} from '@/lib/internetsperre/http'

type Params = { params: Promise<{ roomId: string }> }

const LOCATION = 'api/internetsperre/rooms/[roomId]'

/**
 * POST — block the room until `until` (ISO timestamp). `exemptPcIds` keep
 * internet; left out, the teacher PCs do.
 */
export async function POST(request: Request, { params }: Params) {
  const gate = await requireAccess('staff')
  if (!gate.ok) return gate.response
  if (!isInternetsperreEnabled()) return internetsperreDisabled()

  try {
    const roomId = parseRoomId((await params).roomId)
    if (roomId == null) return NextResponse.json({ error: 'Ungültiger Raum' }, { status: 400 })
    const body = (await request.json().catch(() => null)) as {
      until?: unknown
      exemptPcIds?: unknown
    } | null
    const until = typeof body?.until === 'string' ? new Date(body.until) : null
    if (!until || Number.isNaN(until.getTime())) {
      return NextResponse.json({ error: 'Endzeit fehlt' }, { status: 400 })
    }
    let exemptPcIds: number[] | undefined
    if (body?.exemptPcIds !== undefined) {
      const ids = parsePcIds(body.exemptPcIds)
      if (!ids) return NextResponse.json({ error: 'Ungültige PC-Auswahl' }, { status: 400 })
      exemptPcIds = ids
    }
    await startBlock(roomId, until, await resolveActor(gate.session), new Date(), exemptPcIds)
    return NextResponse.json({ ok: true })
  } catch (error) {
    return internetsperreErrorResponse(error, LOCATION)
  }
}

/** PATCH — extend the open block by `minutes`. */
export async function PATCH(request: Request, { params }: Params) {
  const gate = await requireAccess('staff')
  if (!gate.ok) return gate.response
  if (!isInternetsperreEnabled()) return internetsperreDisabled()

  try {
    const roomId = parseRoomId((await params).roomId)
    if (roomId == null) return NextResponse.json({ error: 'Ungültiger Raum' }, { status: 400 })
    const body = (await request.json().catch(() => null)) as { minutes?: unknown } | null
    const minutes = typeof body?.minutes === 'number' ? body.minutes : NaN
    await extendBlock(roomId, minutes, await resolveActor(gate.session))
    return NextResponse.json({ ok: true })
  } catch (error) {
    return internetsperreErrorResponse(error, LOCATION)
  }
}

/** DELETE — release the room now. Any staff member may release any block. */
export async function DELETE(_request: Request, { params }: Params) {
  const gate = await requireAccess('staff')
  if (!gate.ok) return gate.response
  if (!isInternetsperreEnabled()) return internetsperreDisabled()

  try {
    const roomId = parseRoomId((await params).roomId)
    if (roomId == null) return NextResponse.json({ error: 'Ungültiger Raum' }, { status: 400 })
    await releaseBlock(roomId, await resolveActor(gate.session))
    return NextResponse.json({ ok: true })
  } catch (error) {
    return internetsperreErrorResponse(error, LOCATION)
  }
}
