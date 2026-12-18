import { prisma } from '@/lib/prisma'
import { decryptSecret, encryptSecret } from '@/lib/crypto'
import { formatFingerprint, normalizeFingerprint } from './pinned-https'

const SETTINGS_ID = 1

/** What the admin page sees: never the password, only whether one is stored. */
export interface InternetsperreSettingsView {
  switchHost: string | null
  apiVersion: string
  username: string | null
  hasPassword: boolean
  tlsFingerprint: string | null
  aclName: string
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
}

export interface InternetsperreSettingsInput {
  switchHost?: string
  apiVersion?: string
  username?: string
  /** Blank or absent leaves the stored password untouched. */
  password?: string
  tlsFingerprint?: string
  aclName?: string
}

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
  }
  return {
    ...view,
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
  }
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
    const fp = normalizeFingerprint(input.tlsFingerprint)
    if (fp && fp.length !== 64) {
      throw new InternetsperreSettingsError(
        'Fingerprint muss ein SHA-256-Wert sein (64 Hex-Zeichen)',
      )
    }
    data.tlsFingerprint = fp ? formatFingerprint(fp) : null
  }
  if (input.aclName !== undefined) {
    const name = input.aclName.trim()
    if (!ACL_NAME_RE.test(name)) throw new InternetsperreSettingsError('Ungültiger ACL-Name')
    data.aclName = name
  }

  // The stored password may only ever go to the switch it was entered for: a
  // new address or certificate without a new password drops the old one.
  const current = await readRow()
  const retargeted =
    (data.switchHost !== undefined && data.switchHost !== (current?.switchHost ?? null)) ||
    (data.tlsFingerprint !== undefined && data.tlsFingerprint !== (current?.tlsFingerprint ?? null))
  if (retargeted && !input.password && current?.passwordEnc) data.passwordEnc = null

  await prisma.internetsperreSettings.upsert({
    where: { id: SETTINGS_ID },
    create: { id: SETTINGS_ID, ...data },
    update: data,
  })
  return getInternetsperreSettings()
}
