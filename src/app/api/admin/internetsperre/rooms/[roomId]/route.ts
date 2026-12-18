export const runtime = 'nodejs'

import { NextResponse } from 'next/server'
import { Prisma } from '@prisma/client'
import { requireAccess } from '@/lib/api-guard'
import { prisma } from '@/lib/prisma'
import { internetsperreDisabled, isInternetsperreEnabled } from '@/lib/internetsperre/config'
import { internetsperreErrorResponse, parseRoomId } from '@/lib/internetsperre/http'

type Params = { params: Promise<{ roomId: string }> }

/**
 * PUT { vlanId: number | null } — assign a room's VLAN, or clear it. Refused
 * while the room is blocked: the open block's VLAN would no longer match.
 */
export async function PUT(request: Request, { params }: Params) {
  const gate = await requireAccess('admin')
  if (!gate.ok) return gate.response
  if (!isInternetsperreEnabled()) return internetsperreDisabled()
  try {
    const roomId = parseRoomId((await params).roomId)
    if (roomId == null) return NextResponse.json({ error: 'Ungültiger Raum' }, { status: 400 })
    const body = (await request.json().catch(() => null)) as { vlanId?: unknown } | null
    const vlanId = body?.vlanId ?? null
    if (
      vlanId !== null &&
      (!Number.isInteger(vlanId) || (vlanId as number) < 1 || (vlanId as number) > 4094)
    ) {
      return NextResponse.json({ error: 'VLAN muss zwischen 1 und 4094 liegen' }, { status: 400 })
    }
    const open = await prisma.internetBlock.count({ where: { roomId, endedAt: null } })
    if (open > 0) {
      return NextResponse.json(
        { error: 'Raum ist gerade gesperrt — erst freigeben, dann VLAN ändern' },
        { status: 409 },
      )
    }
    const room = await prisma.room.update({
      where: { id: roomId },
      data: { vlanId: vlanId as number | null },
      select: { id: true, name: true, vlanId: true },
    })
    return NextResponse.json(room)
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === 'P2002') {
        return NextResponse.json(
          { error: 'Dieses VLAN ist bereits einem anderen Raum zugeordnet' },
          { status: 409 },
        )
      }
      if (error.code === 'P2025') {
        return NextResponse.json({ error: 'Raum nicht gefunden' }, { status: 404 })
      }
    }
    return internetsperreErrorResponse(error, 'api/admin/internetsperre/rooms/[roomId]')
  }
}
