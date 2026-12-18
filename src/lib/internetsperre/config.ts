import { NextResponse } from 'next/server'
import { env } from '@/env'

/**
 * Whether this deployment runs the Internetsperre module at all.
 *
 * Off unless `INTERNETSPERRE_ENABLED=true`: one image serves every school, and
 * only a school with an Aruba AOS-CX core switch and a matching ACL can use it.
 * Off means no tab, no worker, and every Internetsperre route answers 503.
 */
export function isInternetsperreEnabled(): boolean {
  return env.INTERNETSPERRE_ENABLED?.trim().toLowerCase() === 'true'
}

/** The response every Internetsperre route returns while the module is off. */
export function internetsperreDisabled(): NextResponse {
  return NextResponse.json({ error: 'Internetsperre ist nicht aktiviert' }, { status: 503 })
}

/** Shortest block a teacher can start, in minutes. */
export const MIN_BLOCK_MINUTES = 5
/** Longest a block may run from now, in minutes: a school day, never overnight. */
export const MAX_BLOCK_MINUTES = 10 * 60
/** Audit events older than this are pruned (about one school year). */
export const EVENT_RETENTION_DAYS = 400
