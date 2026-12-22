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
 * The room a PC name points at: "HTLPC-RE146-TE" → "E146", which is room "146"
 * or "E146". Only a fallback — where the switch sees the PC wins.
 */
export function roomIdFromPcName(
  pcName: string,
  rooms: Array<{ id: number; name: string }>,
): number | null {
  const key = /^[^-]+-R([^-]+)-/i.exec(pcName)?.[1]
  if (!key) return null
  const wanted = squash(key)
  const byName = new Map(rooms.map(r => [squash(r.name), r.id]))
  return byName.get(wanted) ?? byName.get(wanted.replace(/^E(?=\d)/, '')) ?? null
}

export function isTeacherPc(pcName: string, suffix: string): boolean {
  return suffix !== '' && pcName.toUpperCase().endsWith(suffix.toUpperCase())
}
