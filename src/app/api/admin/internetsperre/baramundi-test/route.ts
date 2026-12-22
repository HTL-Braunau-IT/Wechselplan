export const runtime = 'nodejs'

import { NextResponse } from 'next/server'
import { requireAccess } from '@/lib/api-guard'
import { prisma } from '@/lib/prisma'
import { internetsperreDisabled, isInternetsperreEnabled } from '@/lib/internetsperre/config'
import { isTeacherPc } from '@/lib/internetsperre/pc-names'
import { syncPcs } from '@/lib/internetsperre/pcs'
import { getTeacherPcSuffix } from '@/lib/internetsperre/settings'
import { internetsperreErrorResponse } from '@/lib/internetsperre/http'

/**
 * POST — fetch the PC list now and report what came of it, including the names
 * matched as teacher PCs so the admin can spot a wrong one. Baramundi is only read.
 */
export async function POST() {
  const gate = await requireAccess('admin')
  if (!gate.ok) return gate.response
  if (!isInternetsperreEnabled()) return internetsperreDisabled()
  try {
    const result = await syncPcs()
    if (!result) {
      return NextResponse.json({ error: 'Baramundi-Verbindung ist unvollständig' }, { status: 400 })
    }
    const [pcs, suffix] = await Promise.all([
      prisma.networkPc.findMany({
        orderBy: { name: 'asc' },
        select: { name: true, roomId: true, vlanId: true },
      }),
      getTeacherPcSuffix(),
    ])
    return NextResponse.json({
      ...result,
      withRoom: pcs.filter(pc => pc.roomId != null || pc.vlanId != null).length,
      teacherPcs: pcs.filter(pc => isTeacherPc(pc.name, suffix)).map(pc => pc.name),
    })
  } catch (error) {
    return internetsperreErrorResponse(error, 'api/admin/internetsperre/baramundi-test')
  }
}
