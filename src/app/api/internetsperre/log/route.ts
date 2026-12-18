export const runtime = 'nodejs'

import { NextResponse } from 'next/server'
import { requireAccess } from '@/lib/api-guard'
import { internetsperreDisabled, isInternetsperreEnabled } from '@/lib/internetsperre/config'
import { listEvents } from '@/lib/internetsperre/blocks'
import { internetsperreErrorResponse, resolveActor } from '@/lib/internetsperre/http'

/**
 * GET /api/internetsperre/log?limit=100 — the audit log, newest first. Admins
 * see every event; a teacher sees only their own actions.
 */
export async function GET(request: Request) {
  const gate = await requireAccess('staff')
  if (!gate.ok) return gate.response
  if (!isInternetsperreEnabled()) return internetsperreDisabled()

  try {
    const limit = Number(new URL(request.url).searchParams.get('limit') ?? 100)
    const isAdmin = gate.session.user?.role === 'admin'
    if (isAdmin) return NextResponse.json({ events: await listEvents({ limit }) })
    const actor = await resolveActor(gate.session)
    if (actor.id == null) return NextResponse.json({ events: [] })
    return NextResponse.json({ events: await listEvents({ actorId: actor.id, limit }) })
  } catch (error) {
    return internetsperreErrorResponse(error, 'api/internetsperre/log')
  }
}
