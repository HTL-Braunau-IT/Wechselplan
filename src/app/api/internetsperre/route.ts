export const runtime = 'nodejs'

import { NextResponse } from 'next/server'
import { requireAccess } from '@/lib/api-guard'
import { prisma } from '@/lib/prisma'
import { internetsperreDisabled, isInternetsperreEnabled } from '@/lib/internetsperre/config'
import { listBlockableRooms } from '@/lib/internetsperre/blocks'
import { getInternetsperreSettings } from '@/lib/internetsperre/settings'
import { internetsperreErrorResponse, resolveActor } from '@/lib/internetsperre/http'

/**
 * GET /api/internetsperre — rooms with a VLAN and their open block, plus the
 * school's block end times so the client can offer "until HH:MM" presets.
 */
export async function GET() {
  const gate = await requireAccess('staff')
  if (!gate.ok) return gate.response
  if (!isInternetsperreEnabled()) return internetsperreDisabled()

  try {
    const [rooms, settings, times, actor] = await Promise.all([
      listBlockableRooms(),
      getInternetsperreSettings(),
      prisma.scheduleTime.findMany({ select: { endTime: true } }),
      resolveActor(gate.session),
    ])
    const lessonEnds = [...new Set(times.map(t => t.endTime))]
      .filter(t => /^\d{2}:\d{2}$/.test(t))
      .sort()
    return NextResponse.json({
      configured: settings.configured,
      rooms,
      lessonEnds,
      me: { teacherId: actor.id, isAdmin: gate.session.user?.role === 'admin' },
    })
  } catch (error) {
    return internetsperreErrorResponse(error, 'api/internetsperre')
  }
}
