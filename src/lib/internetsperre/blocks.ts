import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { EVENT_RETENTION_DAYS, MAX_BLOCK_MINUTES, MIN_BLOCK_MINUTES } from './config'
import { InternetsperreError } from './errors'
import { applyExemptions, exemptionError, resolveExemptPcIds } from './pcs'
import { loadSwitchConfig, type SwitchConfig } from './settings'
import { runExclusive, SwitchError, withSwitchSession, type SwitchSession } from './switch-client'
import type { BlockEventView, RoomWithBlock } from './types'

export { InternetsperreError } from './errors'
export type { BlockEventView, RoomWithBlock } from './types'

/**
 * Internetsperre lifecycle. The database is the source of truth; the switch
 * follows it:
 *
 *   start   → row `pending` → attach ACL → `active`   (or `failed`, nothing blocked)
 *   extend  → move `endsAt`
 *   release → detach ACL → `ended`                     (on failure: endsAt = now, the
 *                                                       worker keeps retrying)
 *   worker  → detaches due blocks, re-attaches active ones the switch lost (reboot)
 *
 * Every step writes an InternetBlockEvent, so the log shows who did what and
 * what the switch answered.
 */

export interface Actor {
  /** Teacher id; null for an admin without a Teacher row. */
  id: number | null
  name: string
}

const SYSTEM = 'System'
const OPEN = { endedAt: null } as const

async function requireSwitch(): Promise<SwitchConfig> {
  const cfg = await loadSwitchConfig()
  if (!cfg) throw new InternetsperreError('Switch-Verbindung ist nicht eingerichtet', 503)
  return cfg
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function logEvent(data: {
  blockId: number | null
  roomName: string
  vlanId: number
  action: string
  actor: Actor | null
  detail?: Prisma.InputJsonValue
}) {
  return prisma.internetBlockEvent.create({
    data: {
      blockId: data.blockId,
      roomName: data.roomName,
      vlanId: data.vlanId,
      action: data.action,
      actorId: data.actor?.id ?? null,
      actorName: data.actor?.name ?? SYSTEM,
      detail: data.detail,
    },
  })
}

/** Rooms with a VLAN, each with its open block, if any. */
export async function listBlockableRooms(): Promise<RoomWithBlock[]> {
  const rooms = await prisma.room.findMany({
    where: { vlanId: { not: null } },
    orderBy: { name: 'asc' },
    select: {
      id: true,
      name: true,
      vlanId: true,
      internetBlocks: {
        where: OPEN,
        take: 1,
        select: {
          id: true,
          status: true,
          startedById: true,
          startedByName: true,
          startedAt: true,
          endsAt: true,
          lastError: true,
        },
      },
    },
  })
  return rooms.map(room => {
    const block = room.internetBlocks[0]
    return {
      id: room.id,
      name: room.name,
      vlanId: room.vlanId!,
      block: block
        ? {
            ...block,
            startedAt: block.startedAt.toISOString(),
            endsAt: block.endsAt.toISOString(),
          }
        : null,
    }
  })
}

function validateEnd(endsAt: Date, now: Date): void {
  const minutes = (endsAt.getTime() - now.getTime()) / 60000
  if (!Number.isFinite(minutes) || minutes < MIN_BLOCK_MINUTES - 0.5) {
    throw new InternetsperreError(`Eine Sperre dauert mindestens ${MIN_BLOCK_MINUTES} Minuten`, 400)
  }
  if (minutes > MAX_BLOCK_MINUTES) {
    throw new InternetsperreError(
      `Eine Sperre darf höchstens ${MAX_BLOCK_MINUTES / 60} Stunden dauern`,
      400,
    )
  }
}

async function findBlockableRoom(roomId: number) {
  const room = await prisma.room.findUnique({
    where: { id: roomId },
    select: { id: true, name: true, vlanId: true },
  })
  if (!room?.vlanId) throw new InternetsperreError('Raum hat kein VLAN zugeordnet', 404)
  return { ...room, vlanId: room.vlanId }
}

export async function startBlock(
  roomId: number,
  endsAt: Date,
  actor: Actor,
  now = new Date(),
  selectedPcIds?: number[],
): Promise<void> {
  validateEnd(endsAt, now)
  const cfg = await requireSwitch()
  const room = await findBlockableRoom(roomId)

  const exempt = cfg.exemptGroup
    ? await resolveExemptPcIds(room, selectedPcIds)
    : { ids: [], names: [] }

  let blockId: number
  try {
    const created = await prisma.internetBlock.create({
      data: {
        roomId: room.id,
        vlanId: room.vlanId,
        status: 'pending',
        startedById: actor.id,
        startedByName: actor.name,
        startedAt: now,
        endsAt,
        exemptPcIds: exempt.ids,
      },
      select: { id: true },
    })
    blockId = created.id
  } catch (error) {
    // The partial unique index allows one open block per room.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new InternetsperreError('Raum ist bereits gesperrt', 409)
    }
    throw error
  }

  let exemptError: string | null = null
  try {
    await runExclusive(() =>
      withSwitchSession(cfg, async s => {
        // Exemptions first, so a teacher's PC is not cut off for a moment.
        exemptError = await tryApplyExemptions(cfg, s)
        await s.attach(room.vlanId)
      }),
    )
  } catch (error) {
    const message = errorMessage(error)
    await prisma.internetBlock.update({
      where: { id: blockId },
      data: { status: 'failed', endedAt: new Date(), endReason: 'failed', lastError: message },
    })
    await logEvent({
      blockId,
      roomName: room.name,
      vlanId: room.vlanId,
      action: 'apply_failed',
      actor,
      detail: { error: message },
    })
    throw new InternetsperreError(`Sperre fehlgeschlagen: ${message}`, 502)
  }

  await prisma.internetBlock.update({
    where: { id: blockId },
    data: { status: 'active', lastError: exemptError },
  })
  await logEvent({
    blockId,
    roomName: room.name,
    vlanId: room.vlanId,
    action: 'block',
    actor,
    detail: {
      endsAt: endsAt.toISOString(),
      minutes: Math.round((endsAt.getTime() - now.getTime()) / 60000),
      ...(exempt.names.length ? { exempt: exempt.names } : {}),
      ...(exemptError ? { exemptError } : {}),
    },
  })
}

/**
 * Sets the exempt PCs, returning the error instead of throwing: a room must
 * still block (or open) when only the exemptions fail. The worker retries.
 */
async function tryApplyExemptions(
  cfg: SwitchConfig,
  session: SwitchSession,
): Promise<string | null> {
  try {
    await applyExemptions(cfg, session)
    return null
  } catch (error) {
    return exemptionError(error)
  }
}

/** Changes which PCs keep internet in a room that is blocked right now. */
export async function setExemptions(roomId: number, pcIds: number[], actor: Actor): Promise<void> {
  const cfg = await requireSwitch()
  if (!cfg.exemptGroup) throw new InternetsperreError('Ausnahmen sind nicht eingerichtet', 503)
  const block = await findOpenBlock(roomId)
  const exempt = await resolveExemptPcIds({ id: roomId, vlanId: block.vlanId }, pcIds)
  const { count } = await prisma.internetBlock.updateMany({
    where: { id: block.id, ...OPEN },
    data: { exemptPcIds: exempt.ids },
  })
  if (count === 0) throw new InternetsperreError('Raum ist nicht gesperrt', 404)
  await logEvent({
    blockId: block.id,
    roomName: block.room.name,
    vlanId: block.vlanId,
    action: 'exempt',
    actor,
    detail: { exempt: exempt.names },
  })
  const error = await runExclusive(() =>
    withSwitchSession(cfg, s => tryApplyExemptions(cfg, s)),
  ).catch(exemptionError)
  await prisma.internetBlock.updateMany({
    where: { id: block.id, ...OPEN },
    data: { lastError: error },
  })
  if (error) throw new InternetsperreError(error, 502)
}

async function findOpenBlock(roomId: number) {
  const block = await prisma.internetBlock.findFirst({
    where: { roomId, ...OPEN },
    include: { room: { select: { name: true } } },
  })
  if (!block) throw new InternetsperreError('Raum ist nicht gesperrt', 404)
  if (block.status === 'pending') {
    throw new InternetsperreError('Sperre wird gerade gesetzt — bitte kurz warten', 409)
  }
  return block
}

export async function extendBlock(
  roomId: number,
  minutes: number,
  actor: Actor,
  now = new Date(),
): Promise<void> {
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > MAX_BLOCK_MINUTES) {
    throw new InternetsperreError('Ungültige Verlängerung', 400)
  }
  const block = await findOpenBlock(roomId)
  const base = Math.max(block.endsAt.getTime(), now.getTime())
  const endsAt = new Date(base + minutes * 60000)
  if (endsAt.getTime() - now.getTime() > MAX_BLOCK_MINUTES * 60000) {
    throw new InternetsperreError(
      `Eine Sperre darf höchstens ${MAX_BLOCK_MINUTES / 60} Stunden dauern`,
      400,
    )
  }
  await prisma.internetBlock.update({ where: { id: block.id }, data: { endsAt } })
  await logEvent({
    blockId: block.id,
    roomName: block.room.name,
    vlanId: block.vlanId,
    action: 'extend',
    actor,
    detail: { minutes, endsAt: endsAt.toISOString() },
  })
}

export async function releaseBlock(roomId: number, actor: Actor): Promise<void> {
  const block = await findOpenBlock(roomId)
  const cfg = await requireSwitch()
  try {
    await runExclusive(() => withSwitchSession(cfg, s => s.detach(block.vlanId)))
  } catch (error) {
    const message = errorMessage(error)
    // Due now: the worker retries until the switch answers.
    await prisma.internetBlock.update({
      where: { id: block.id },
      data: { endsAt: new Date(), lastError: message },
    })
    await logEvent({
      blockId: block.id,
      roomName: block.room.name,
      vlanId: block.vlanId,
      action: 'release_failed',
      actor,
      detail: { error: message },
    })
    throw new InternetsperreError(
      `Freigabe am Switch fehlgeschlagen, wird automatisch wiederholt: ${message}`,
      502,
    )
  }
  await prisma.internetBlock.update({
    where: { id: block.id },
    data: {
      status: 'ended',
      endedAt: new Date(),
      endedByName: actor.name,
      endReason: 'manual',
      lastError: null,
    },
  })
  await logEvent({
    blockId: block.id,
    roomName: block.room.name,
    vlanId: block.vlanId,
    action: 'release',
    actor,
    detail: block.startedById !== actor.id ? { startedBy: block.startedByName } : undefined,
  })
}

/**
 * Detaches every block whose time is up, in one switch session. A failure only
 * records the error; the next tick tries again.
 *
 * The due list is read inside the switch queue, after any teacher's release
 * that was queued first, and the final write only lands on a block that is
 * still open — so a block released meanwhile is never re-labelled "expired".
 */
export async function expireDueBlocks(now = new Date()): Promise<number> {
  const anyDue = await prisma.internetBlock.findFirst({
    where: { status: 'active', ...OPEN, endsAt: { lte: now } },
    select: { id: true },
  })
  if (!anyDue) return 0
  const cfg = await loadSwitchConfig()
  if (!cfg) return 0

  let released = 0
  let dueIds: number[] = []
  await runExclusive(async () => {
    const due = await prisma.internetBlock.findMany({
      where: { status: 'active', ...OPEN, endsAt: { lte: new Date() } },
      include: { room: { select: { name: true } } },
    })
    dueIds = due.map(b => b.id)
    if (due.length === 0) return
    await withSwitchSession(cfg, async session => {
      for (const block of due) {
        try {
          await session.detach(block.vlanId)
        } catch (error) {
          const message = errorMessage(error)
          await prisma.internetBlock.updateMany({
            where: { id: block.id, ...OPEN },
            data: { lastError: message },
          })
          if (block.lastError == null) {
            await logEvent({
              blockId: block.id,
              roomName: block.room.name,
              vlanId: block.vlanId,
              action: 'release_failed',
              actor: null,
              detail: { error: message },
            })
          }
          continue
        }
        const { count } = await prisma.internetBlock.updateMany({
          where: { id: block.id, status: 'active', ...OPEN },
          data: { status: 'ended', endedAt: new Date(), endReason: 'expired', lastError: null },
        })
        if (count === 0) continue
        await logEvent({
          blockId: block.id,
          roomName: block.room.name,
          vlanId: block.vlanId,
          action: 'expire',
          actor: null,
        })
        released++
      }
    })
  }).catch(async error => {
    // Login or connection failed: record it on the blocks, retry next tick.
    const message = errorMessage(error)
    if (dueIds.length) {
      await prisma.internetBlock.updateMany({
        where: { id: { in: dueIds }, ...OPEN },
        data: { lastError: message },
      })
    }
    if (!(error instanceof SwitchError)) throw error
  })
  return released
}

/** Pending rows older than this were orphaned by a crash mid-start. */
const STALE_PENDING_MS = 2 * 60 * 1000

/**
 * Brings the switch back in line with the database: an active block whose ACL
 * is gone (the switch rebooted, someone removed it by hand) is attached again.
 * ACLs the app did not set are left alone — an admin may have set `matura` on
 * a room by hand for an exam.
 *
 * Blocks are read inside the switch queue and each one is re-read right before
 * it is re-attached, so a block released or expired in the meantime is never
 * put back on the switch.
 */
export async function reconcile(now = new Date()): Promise<void> {
  await prisma.internetBlockEvent.deleteMany({
    where: { at: { lt: new Date(now.getTime() - EVENT_RETENTION_DAYS * 86400000) } },
  })

  const anyOpen = await prisma.internetBlock.findFirst({ where: OPEN, select: { id: true } })
  if (!anyOpen) return
  const cfg = await loadSwitchConfig()
  if (!cfg) return

  await runExclusive(async () => {
    const at = new Date()
    const open = await prisma.internetBlock.findMany({
      where: { ...OPEN, status: { in: ['active', 'pending'] }, endsAt: { gt: at } },
      include: { room: { select: { name: true } } },
    })
    if (open.length === 0) return
    await withSwitchSession(cfg, async session => {
      const states = await session.listVlanAcls()
      for (const block of open) {
        const state = states.get(block.vlanId)
        const attached = state?.exists === true && state.acl === 'ours'
        if (block.status === 'pending') {
          if (at.getTime() - block.startedAt.getTime() < STALE_PENDING_MS) continue
          await prisma.internetBlock.updateMany({
            where: { id: block.id, status: 'pending', ...OPEN },
            data: attached
              ? { status: 'active' }
              : { status: 'failed', endedAt: at, endReason: 'failed', lastError: 'Abgebrochen' },
          })
          continue
        }
        if (attached) continue
        const fresh = await prisma.internetBlock.findUnique({
          where: { id: block.id },
          select: { status: true, endedAt: true, endsAt: true },
        })
        if (fresh?.status !== 'active' || fresh.endedAt || fresh.endsAt <= new Date()) continue
        try {
          await session.attach(block.vlanId)
          await prisma.internetBlock.updateMany({
            where: { id: block.id, ...OPEN },
            data: { lastError: null },
          })
          await logEvent({
            blockId: block.id,
            roomName: block.room.name,
            vlanId: block.vlanId,
            action: 'drift_fixed',
            actor: null,
          })
        } catch (error) {
          await prisma.internetBlock.updateMany({
            where: { id: block.id, ...OPEN },
            data: { lastError: errorMessage(error) },
          })
        }
      }
    })
  })
}

/** Newest first. `actorId` limits the log to one teacher's own actions. */
export async function listEvents(opts: {
  actorId?: number
  limit?: number
}): Promise<BlockEventView[]> {
  const rows = await prisma.internetBlockEvent.findMany({
    where: opts.actorId != null ? { actorId: opts.actorId } : undefined,
    orderBy: { at: 'desc' },
    take: Math.min(Math.max(opts.limit ?? 100, 1), 500),
  })
  return rows.map(row => ({
    id: row.id,
    at: row.at.toISOString(),
    action: row.action,
    roomName: row.roomName,
    vlanId: row.vlanId,
    actorName: row.actorName,
    detail: row.detail,
  }))
}
