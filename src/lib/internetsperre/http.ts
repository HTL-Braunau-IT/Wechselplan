import { NextResponse } from 'next/server'
import type { Session } from 'next-auth'
import { captureError } from '@/lib/sentry'
import { actorName, resolveCurrentTeacher } from '@/lib/current-teacher'
import { BaramundiError } from './baramundi'
import { InternetsperreError, type Actor } from './blocks'
import { InternetsperreSettingsError } from './settings'
import { SwitchError } from './switch-client'

/** Shared error mapping for the Internetsperre route handlers. */
export function internetsperreErrorResponse(error: unknown, location: string): NextResponse {
  if (error instanceof InternetsperreError) {
    return NextResponse.json({ error: error.message }, { status: error.status })
  }
  if (error instanceof InternetsperreSettingsError) {
    return NextResponse.json({ error: error.message }, { status: 400 })
  }
  if (error instanceof SwitchError || error instanceof BaramundiError) {
    return NextResponse.json({ error: error.message }, { status: 502 })
  }
  captureError(error, { location, type: 'internetsperre_error' })
  return NextResponse.json({ error: 'Interner Fehler' }, { status: 500 })
}

/** The signed-in staff member as recorded in blocks and the audit log. */
export async function resolveActor(session: Session): Promise<Actor> {
  const teacher = await resolveCurrentTeacher(session)
  return { id: teacher?.id ?? null, name: actorName(teacher, session) }
}

export function parseRoomId(raw: string): number | null {
  const id = Number(raw)
  return Number.isInteger(id) && id > 0 ? id : null
}

/** A list of NetworkPc ids from a request body, or null if it is not one. */
export function parsePcIds(raw: unknown): number[] | null {
  if (!Array.isArray(raw) || raw.length > 500) return null
  return raw.every((id): id is number => Number.isInteger(id) && id > 0) ? raw : null
}
