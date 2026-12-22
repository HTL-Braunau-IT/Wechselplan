/** Pure helpers for PC names and addresses (no server imports). */

/** "aa-bb-cc-dd-ee-ff", "aabb.ccdd.eeff" … → "AABBCCDDEEFF"; null if not a usable MAC. */
export function normalizeMac(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const mac = raw.replace(/[^a-fA-F0-9]/g, '').toUpperCase()
  if (mac.length !== 12 || /^(0+|F+)$/.test(mac)) return null
  return mac
}

const squash = (name: string) => name.toUpperCase().replace(/[^A-Z0-9]/g, '')

/**
 * The room a PC name points at, taken from its second part. The school writes
 * the same room several ways: "HTLPC-RE146-TE" and "HTLPC-R146-11" are room
 * "146", "HTLPC-E86-04" is "E86", "HTLPC-EDV2-11" is "EDV 2". Only a fallback —
 * where the switch sees the PC wins.
 */
export function roomIdFromPcName(
  pcName: string,
  rooms: Array<{ id: number; name: string }>,
): number | null {
  const part = pcName.split('-')
  if (part.length < 3) return null
  const key = squash(part[1]!)
  const withoutR = key.replace(/^R(?=E?\d)/, '')
  const byName = new Map(rooms.map(r => [squash(r.name), r.id]))
  for (const candidate of [key, withoutR, withoutR.replace(/^E(?=\d)/, '')]) {
    const id = byName.get(candidate)
    if (id != null) return id
  }
  return null
}

/**
 * Whether the name contains the teacher marker, whatever follows it: "-TE"
 * matches "…-TE", "…-TE1" and "…-TE-S".
 */
export function isTeacherPc(pcName: string, marker: string): boolean {
  return marker !== '' && pcName.toUpperCase().includes(marker.toUpperCase())
}
