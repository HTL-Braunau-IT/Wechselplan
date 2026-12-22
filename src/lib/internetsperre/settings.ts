import { prisma } from '@/lib/prisma'
import { decryptSecret, encryptSecret } from '@/lib/crypto'
import { formatFingerprint, normalizeFingerprint } from './pinned-https'
import { shared } from './shared-state'

const SETTINGS_ID = 1

/** What the admin page sees: never the password, only whether one is stored. */
export interface InternetsperreSettingsView {
  switchHost: string | null
  apiVersion: string
  username: string | null
  hasPassword: boolean
  tlsFingerprint: string | null
  aclName: string
  exemptGroup: string | null
  teacherPcSuffix: string
  baramundiAddress: string | null
  baramundiHost: string | null
  baramundiUsername: string | null
  hasBaramundiPassword: boolean
  baramundiFingerprint: string | null
  baramundiConfigured: boolean
  pcSyncAt: string | null
  pcSyncError: string | null
  configured: boolean
}

/** Everything the switch client needs, password decrypted. */
export interface SwitchConfig {
  host: string
  apiVersion: string
  username: string
  password: string
  tlsFingerprint: string
  aclName: string
  /** Address object group for exempt PCs; null = exemptions off. */
  exemptGroup: string | null
}

export interface BaramundiConfig {
  address: string
  /** Sent as the Host header. */
  host: string
  /** Null: `password` is an API key. */
  username: string | null
  password: string
  fingerprint: string
}

export interface InternetsperreSettingsInput {
  switchHost?: string
  apiVersion?: string
  username?: string
  /** Blank or absent leaves the stored password untouched. */
  password?: string
  tlsFingerprint?: string
  aclName?: string
  exemptGroup?: string
  teacherPcSuffix?: string
  baramundiAddress?: string
  baramundiHost?: string
  baramundiUsername?: string
  /** Blank or absent leaves the stored password untouched. */
  baramundiPassword?: string
  baramundiFingerprint?: string
}

const DEFAULT_TEACHER_SUFFIX = '-TE'
const PC_SUFFIX_RE = /^[A-Za-z0-9_-]{2,20}$/
type RetargetKey =
  | 'switchHost'
  | 'tlsFingerprint'
  | 'baramundiAddress'
  | 'baramundiHost'
  | 'baramundiFingerprint'

const HOST_RE = /^[a-zA-Z0-9.-]{1,253}$/
const API_VERSION_RE = /^v\d{1,2}\.\d{1,2}$/
// AOS-CX ACL names: letters, digits and a few separators; no path characters.
const ACL_NAME_RE = /^[A-Za-z0-9_.-]{1,64}$/

export class InternetsperreSettingsError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'InternetsperreSettingsError'
  }
}

async function readRow() {
  return prisma.internetsperreSettings.findUnique({ where: { id: SETTINGS_ID } })
}

export async function getInternetsperreSettings(): Promise<InternetsperreSettingsView> {
  const row = await readRow()
  const view = {
    switchHost: row?.switchHost ?? null,
    apiVersion: row?.apiVersion ?? 'v10.09',
    username: row?.username ?? null,
    hasPassword: Boolean(row?.passwordEnc),
    tlsFingerprint: row?.tlsFingerprint ?? null,
    aclName: row?.aclName ?? 'matura',
    exemptGroup: row?.exemptGroup ?? null,
    teacherPcSuffix: row?.teacherPcSuffix ?? DEFAULT_TEACHER_SUFFIX,
    baramundiAddress: row?.baramundiAddress ?? null,
    baramundiHost: row?.baramundiHost ?? null,
    baramundiUsername: row?.baramundiUsername ?? null,
    hasBaramundiPassword: Boolean(row?.baramundiPasswordEnc),
    baramundiFingerprint: row?.baramundiFingerprint ?? null,
    pcSyncAt: row?.pcSyncAt?.toISOString() ?? null,
    pcSyncError: row?.pcSyncError ?? null,
  }
  return {
    ...view,
    baramundiConfigured: Boolean(
      view.baramundiAddress &&
        view.baramundiHost &&
        view.hasBaramundiPassword &&
        view.baramundiFingerprint,
    ),
    configured: Boolean(
      view.switchHost && view.username && view.hasPassword && view.tlsFingerprint && view.aclName,
    ),
  }
}

/** The decrypted connection, or null while any part of it is missing. */
export async function loadSwitchConfig(): Promise<SwitchConfig | null> {
  const row = await readRow()
  if (!row?.switchHost || !row.username || !row.passwordEnc || !row.tlsFingerprint) return null
  return {
    host: row.switchHost,
    apiVersion: row.apiVersion,
    username: row.username,
    password: decryptSecret(row.passwordEnc),
    tlsFingerprint: row.tlsFingerprint,
    aclName: row.aclName,
    exemptGroup: row.exemptGroup,
  }
}

/** The decrypted baramundi connection, or null while any part of it is missing. */
export async function loadBaramundiConfig(): Promise<BaramundiConfig | null> {
  const row = await readRow()
  if (
    !row?.baramundiAddress ||
    !row.baramundiHost ||
    !row.baramundiPasswordEnc ||
    !row.baramundiFingerprint
  ) {
    return null
  }
  return {
    address: row.baramundiAddress,
    host: row.baramundiHost,
    username: row.baramundiUsername,
    password: decryptSecret(row.baramundiPasswordEnc),
    fingerprint: row.baramundiFingerprint,
  }
}

export async function getTeacherPcSuffix(): Promise<string> {
  return (await readRow())?.teacherPcSuffix ?? DEFAULT_TEACHER_SUFFIX
}

/** Notes the outcome of a PC list fetch; an error keeps the last success time. */
export async function recordPcSync(error: string | null): Promise<void> {
  await prisma.internetsperreSettings.updateMany({
    where: { id: SETTINGS_ID },
    data: error ? { pcSyncError: error } : { pcSyncAt: new Date(), pcSyncError: null },
  })
}

function parseFingerprint(raw: string): string | null {
  const fp = normalizeFingerprint(raw)
  if (fp && fp.length !== 64) {
    throw new InternetsperreSettingsError('Fingerprint muss ein SHA-256-Wert sein (64 Hex-Zeichen)')
  }
  return fp ? formatFingerprint(fp) : null
}

export async function updateInternetsperreSettings(
  input: InternetsperreSettingsInput,
): Promise<InternetsperreSettingsView> {
  const data: Record<string, string | null> = {}

  if (input.switchHost !== undefined) {
    const host = input.switchHost.trim()
    if (host && !HOST_RE.test(host))
      throw new InternetsperreSettingsError('Ungültige Switch-Adresse')
    data.switchHost = host || null
  }
  if (input.apiVersion !== undefined) {
    const version = input.apiVersion.trim()
    if (!API_VERSION_RE.test(version)) {
      throw new InternetsperreSettingsError('API-Version im Format v10.09 angeben')
    }
    data.apiVersion = version
  }
  if (input.username !== undefined) data.username = input.username.trim() || null
  if (input.password) data.passwordEnc = encryptSecret(input.password)
  if (input.tlsFingerprint !== undefined) {
    data.tlsFingerprint = parseFingerprint(input.tlsFingerprint)
  }
  if (input.aclName !== undefined) {
    const name = input.aclName.trim()
    if (!ACL_NAME_RE.test(name)) throw new InternetsperreSettingsError('Ungültiger ACL-Name')
    data.aclName = name
  }
  if (input.exemptGroup !== undefined) {
    const name = input.exemptGroup.trim()
    if (name && !ACL_NAME_RE.test(name)) {
      throw new InternetsperreSettingsError('Ungültiger Name der Objektgruppe')
    }
    data.exemptGroup = name || null
  }
  if (input.teacherPcSuffix !== undefined) {
    const suffix = input.teacherPcSuffix.trim()
    if (!PC_SUFFIX_RE.test(suffix)) {
      throw new InternetsperreSettingsError('Namensendung der Lehrer-PCs angeben, z. B. -TE')
    }
    data.teacherPcSuffix = suffix
  }
  if (input.baramundiAddress !== undefined) {
    const address = input.baramundiAddress.trim()
    if (address && !HOST_RE.test(address)) {
      throw new InternetsperreSettingsError('Ungültige Baramundi-Adresse')
    }
    data.baramundiAddress = address || null
  }
  if (input.baramundiHost !== undefined) {
    const host = input.baramundiHost.trim()
    if (host && !HOST_RE.test(host)) {
      throw new InternetsperreSettingsError('Ungültiger Baramundi-Servername')
    }
    data.baramundiHost = host || null
  }
  if (input.baramundiUsername !== undefined) {
    data.baramundiUsername = input.baramundiUsername.trim() || null
  }
  if (input.baramundiPassword) data.baramundiPasswordEnc = encryptSecret(input.baramundiPassword)
  if (input.baramundiFingerprint !== undefined) {
    data.baramundiFingerprint = parseFingerprint(input.baramundiFingerprint)
  }

  // A stored password may only ever go to the server it was entered for: a new
  // address or certificate without a new password drops the old one.
  const current = await readRow()
  if (data.exemptGroup !== undefined && data.exemptGroup !== (current?.exemptGroup ?? null)) {
    // The old group would keep its PCs, and nothing would empty it any more.
    const open = await prisma.internetBlock.count({ where: { endedAt: null } })
    if (open > 0) {
      throw new InternetsperreSettingsError('Objektgruppe erst ändern, wenn kein Raum gesperrt ist')
    }
    // Have the worker empty the newly named group as well.
    shared.groupMayHoldAddresses = true
  }
  const changed = (key: RetargetKey) =>
    data[key] !== undefined && data[key] !== (current?.[key] ?? null)
  if ((changed('switchHost') || changed('tlsFingerprint')) && !input.password) {
    if (current?.passwordEnc) data.passwordEnc = null
  }
  if (
    (changed('baramundiAddress') || changed('baramundiHost') || changed('baramundiFingerprint')) &&
    !input.baramundiPassword
  ) {
    if (current?.baramundiPasswordEnc) data.baramundiPasswordEnc = null
  }

  await prisma.internetsperreSettings.upsert({
    where: { id: SETTINGS_ID },
    create: { id: SETTINGS_ID, ...data },
    update: data,
  })
  return getInternetsperreSettings()
}
