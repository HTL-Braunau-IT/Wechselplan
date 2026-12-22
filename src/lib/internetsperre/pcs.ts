import { prisma } from '@/lib/prisma'
import { BaramundiError, fetchBaramundiPcs } from './baramundi'
import { InternetsperreError } from './errors'
import { isTeacherPc, roomIdFromPcName } from './pc-names'
import { getTeacherPcSuffix, loadBaramundiConfig, loadSwitchConfig, recordPcSync } from './settings'
import type { SwitchConfig } from './settings'
import { shared } from './shared-state'
import { runExclusive, withSwitchSession, type Neighbor, type SwitchSession } from './switch-client'
import type { RoomPc } from './types'

/**
 * The PC list and the addresses that stay online during a block.
 *
 *   names + MACs   ← baramundi, every 3 minutes
 *   MAC → address  ← the switch's ARP table (DHCP addresses move)
 *   exempt PCs     → the switch's address object group, which the ACL permits
 *
 * Exemptions belong to one block (`InternetBlock.exemptPcIds`) and end with it,
 * so a PC a teacher left online never stays online in the next exam.
 */

/** Seen in ARP this recently counts as switched on. */
const ONLINE_MS = 10 * 60 * 1000
/** A quiet PC drops out of ARP; its last address stays valid this long. */
const ADDRESS_MAX_AGE_MS = 12 * 60 * 60 * 1000
/** Do not rewrite an unchanged row's `ipSeenAt` more often than this. */
const SEEN_WRITE_MS = 2 * 60 * 1000
/**
 * Keeps the object group from ever being empty. 192.0.2.0/24 is reserved for
 * documentation (RFC 5737), so this matches no real PC.
 */
export const PLACEHOLDER_IP = '192.0.2.1'

const EXEMPT_ERROR = 'Ausnahmen nicht gesetzt'
export function exemptionError(error: unknown): string {
  return `${EXEMPT_ERROR}: ${error instanceof Error ? error.message : String(error)}`
}

/** Fetches the PC list from baramundi into NetworkPc. Null when not set up. */
export async function syncPcs(): Promise<{ total: number; withMac: number } | null> {
  const cfg = await loadBaramundiConfig()
  if (!cfg) return null
  try {
    const pcs = await fetchBaramundiPcs(cfg)
    // An empty answer is far likelier a permission problem than an empty school.
    if (pcs.length === 0) throw new BaramundiError('Baramundi liefert keine PCs — Rechte prüfen')

    const [rooms, existing] = await Promise.all([
      prisma.room.findMany({ select: { id: true, name: true } }),
      prisma.networkPc.findMany({
        select: { id: true, guid: true, name: true, macs: true, roomId: true },
      }),
    ])
    const known = new Map(existing.map(pc => [pc.guid, pc]))
    for (const pc of pcs) {
      const data = { name: pc.name, macs: pc.macs, roomId: roomIdFromPcName(pc.name, rooms) }
      const row = known.get(pc.guid)
      if (!row) {
        await prisma.networkPc.upsert({
          where: { guid: pc.guid },
          create: { guid: pc.guid, ...data },
          update: data,
        })
      } else if (
        row.name !== data.name ||
        row.roomId !== data.roomId ||
        row.macs.join() !== data.macs.join()
      ) {
        await prisma.networkPc.update({ where: { id: row.id }, data })
      }
    }
    await prisma.networkPc.deleteMany({ where: { guid: { notIn: pcs.map(pc => pc.guid) } } })
    await recordPcSync(null)
    return { total: pcs.length, withMac: pcs.filter(pc => pc.macs.length > 0).length }
  } catch (error) {
    await recordPcSync(error instanceof Error ? error.message : String(error))
    throw error
  }
}

/** Writes the current address of every known PC the switch sees in a room VLAN. */
export async function applyNeighbors(neighbors: Neighbor[], now = new Date()): Promise<void> {
  const [rooms, pcs] = await Promise.all([
    prisma.room.findMany({ where: { vlanId: { not: null } }, select: { vlanId: true } }),
    prisma.networkPc.findMany({
      select: { id: true, macs: true, ip: true, vlanId: true, ipSeenAt: true },
    }),
  ])
  const roomVlans = new Set(rooms.map(r => r.vlanId))
  const inRooms = neighbors.filter(n => roomVlans.has(n.vlanId))
  const byMac = new Map(inRooms.map(n => [n.mac, n]))
  const macByIp = new Map(inRooms.map(n => [n.ip, n.mac]))

  for (const pc of pcs) {
    const seen = pc.macs.map(mac => byMac.get(mac)).find(Boolean)
    if (seen) {
      const fresh = pc.ipSeenAt && now.getTime() - pc.ipSeenAt.getTime() < SEEN_WRITE_MS
      if (fresh && pc.ip === seen.ip && pc.vlanId === seen.vlanId) continue
      await prisma.networkPc.updateMany({
        where: { id: pc.id },
        data: { ip: seen.ip, vlanId: seen.vlanId, ipSeenAt: now },
      })
    } else if (pc.ip && macByIp.has(pc.ip)) {
      // DHCP gave the address to another machine: it must not stay exempt.
      await prisma.networkPc.updateMany({ where: { id: pc.id }, data: { ip: null } })
    }
  }
}

/** Addresses of all exempt PCs that are inside the room they are exempt in. */
export async function exemptAddresses(now = new Date()): Promise<string[]> {
  const blocks = await prisma.internetBlock.findMany({
    where: { endedAt: null },
    select: { vlanId: true, exemptPcIds: true },
  })
  const ids = blocks.flatMap(b => b.exemptPcIds)
  if (ids.length === 0) return []
  const pcs = await prisma.networkPc.findMany({
    where: {
      id: { in: ids },
      ip: { not: null },
      ipSeenAt: { gt: new Date(now.getTime() - ADDRESS_MAX_AGE_MS) },
    },
    select: { id: true, ip: true, vlanId: true },
  })
  const addresses = pcs
    .filter(pc => blocks.some(b => b.vlanId === pc.vlanId && b.exemptPcIds.includes(pc.id)))
    .map(pc => pc.ip!)
  return [...new Set(addresses)].sort()
}

/**
 * Brings the object group in line with the open blocks, using the addresses
 * from the last ARP read. Call inside `runExclusive`.
 */
export async function applyExemptions(cfg: SwitchConfig, session: SwitchSession): Promise<void> {
  if (!cfg.exemptGroup) return
  const addresses = await exemptAddresses()
  shared.groupMayHoldAddresses = true
  await session.setGroupAddresses(cfg.exemptGroup, addresses.length ? addresses : [PLACEHOLDER_IP])
  shared.groupMayHoldAddresses = addresses.length > 0
}

/**
 * Updates the PCs' addresses from the switch. Not queued: it only reads, and
 * takes many seconds during which a teacher's click must not have to wait.
 */
async function refreshAddresses(cfg: SwitchConfig): Promise<void> {
  await applyNeighbors(await withSwitchSession(cfg, s => s.listNeighbors()))
}

/**
 * Worker: keeps exempt PCs online while a room is blocked (new DHCP address, PC
 * started late), and empties the group after the last block, retrying until done.
 */
export async function refreshExemptions(): Promise<void> {
  const anyOpen = await prisma.internetBlock.findFirst({
    where: { endedAt: null },
    select: { id: true },
  })
  if (!anyOpen && !shared.groupMayHoldAddresses) return
  const cfg = await loadSwitchConfig()
  if (!cfg?.exemptGroup) return
  const open = { endedAt: null }

  // Without a fresh ARP table the group is still rewritten from the last known
  // addresses: leftovers of an earlier block must not survive a read error.
  const arpError = anyOpen
    ? await refreshAddresses(cfg).then(
        () => null,
        (error: unknown) => (error instanceof Error ? error : new Error(String(error))),
      )
    : null
  try {
    await runExclusive(() => withSwitchSession(cfg, s => applyExemptions(cfg, s)))
  } catch (error) {
    await prisma.internetBlock.updateMany({
      where: { ...open, status: 'active', lastError: null },
      data: { lastError: exemptionError(error) },
    })
    throw error
  }
  await prisma.internetBlock.updateMany({
    where: { ...open, lastError: { startsWith: EXEMPT_ERROR } },
    data: { lastError: null },
  })
  if (arpError) throw arpError
}

/** Worker: PC list from baramundi, then current addresses from the switch. */
export async function refreshPcs(): Promise<void> {
  try {
    if (!(await syncPcs())) return
  } catch (error) {
    // Recorded for the admin page; the stored list stays in use.
    if (!(error instanceof BaramundiError)) throw error
  }
  const cfg = await loadSwitchConfig()
  if (!cfg) return
  await refreshAddresses(cfg)
}

/** PCs of a room: where the switch last saw them, else where their name says. */
async function findRoomPcs(room: { id: number; vlanId: number }) {
  return prisma.networkPc.findMany({
    where: { OR: [{ vlanId: room.vlanId }, { vlanId: null, roomId: room.id }] },
    orderBy: { name: 'asc' },
  })
}

/**
 * The PCs to keep online for a new block: the teacher's selection, limited to
 * PCs of this room, or every teacher PC when nothing was selected explicitly.
 */
export async function resolveExemptPcIds(
  room: { id: number; vlanId: number },
  selected: number[] | undefined,
): Promise<{ ids: number[]; names: string[] }> {
  const [pcs, suffix] = await Promise.all([findRoomPcs(room), getTeacherPcSuffix()])
  const chosen = pcs.filter(pc =>
    selected ? selected.includes(pc.id) : isTeacherPc(pc.name, suffix),
  )
  return { ids: chosen.map(pc => pc.id), names: chosen.map(pc => pc.name) }
}

export async function listRoomPcs(roomId: number, now = new Date()): Promise<RoomPc[]> {
  const room = await prisma.room.findUnique({
    where: { id: roomId },
    select: {
      id: true,
      vlanId: true,
      internetBlocks: { where: { endedAt: null }, take: 1, select: { exemptPcIds: true } },
    },
  })
  if (!room?.vlanId) throw new InternetsperreError('Raum hat kein VLAN zugeordnet', 404)
  const [pcs, suffix] = await Promise.all([
    findRoomPcs({ id: room.id, vlanId: room.vlanId }),
    getTeacherPcSuffix(),
  ])
  const block = room.internetBlocks[0]
  return pcs.map(pc => {
    const isTeacher = isTeacherPc(pc.name, suffix)
    return {
      id: pc.id,
      name: pc.name,
      ip: pc.ip,
      online: pc.ipSeenAt != null && now.getTime() - pc.ipSeenAt.getTime() < ONLINE_MS,
      isTeacher,
      exempt: block ? block.exemptPcIds.includes(pc.id) : isTeacher,
    }
  })
}
