export const runtime = 'nodejs'

import { NextResponse } from 'next/server'
import { requireAccess } from '@/lib/api-guard'
import { prisma } from '@/lib/prisma'
import { internetsperreDisabled, isInternetsperreEnabled } from '@/lib/internetsperre/config'
import { internetsperreErrorResponse } from '@/lib/internetsperre/http'

/** GET — every room with its VLAN (null = not blockable) and whether it is blocked now. */
export async function GET() {
  const gate = await requireAccess('admin')
  if (!gate.ok) return gate.response
  if (!isInternetsperreEnabled()) return internetsperreDisabled()
  try {
    const rooms = await prisma.room.findMany({
      orderBy: { name: 'asc' },
      select: {
        id: true,
        name: true,
        vlanId: true,
        _count: { select: { internetBlocks: { where: { endedAt: null } } } },
      },
    })
    return NextResponse.json({
      rooms: rooms.map(r => ({
        id: r.id,
        name: r.name,
        vlanId: r.vlanId,
        blocked: r._count.internetBlocks > 0,
      })),
    })
  } catch (error) {
    return internetsperreErrorResponse(error, 'api/admin/internetsperre/rooms')
  }
}
