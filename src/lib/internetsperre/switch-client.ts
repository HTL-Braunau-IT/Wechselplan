import { isIPv4 } from 'node:net'
import { normalizeMac } from './pc-names'
import { pinnedRequest, SwitchConnectionError, type PinnedResponse } from './pinned-https'
import type { SwitchConfig } from './settings'
import { shared } from './shared-state'

/**
 * Aruba AOS-CX REST client for what Internetsperre does: attach the
 * blocking ACL to a room's routed VLAN interface (`interface vlan N` →
 * `apply access-list ip <acl> routed-in`) and detach it again.
 *
 * The ACL itself is written by hand on the switch and never changed here; only
 * the address object group it permits (exempt PCs) is filled by the app. The
 * write follows pyaoscx: read the interface's writable config, set
 * `aclv4_routed_in_cfg` (plus a new `_version` so the switch re-applies), PUT it
 * back. Nothing is saved to the startup config, so a reboot opens every room;
 * the worker puts active blocks back on its next reconcile.
 *
 * Attribute names follow the AOS-CX REST schema; check them in the switch's own
 * explorer (https://<switch>/api/) when the firmware's API version changes.
 */

/** The core switch needs around 8 s to answer with its whole ARP table. */
const NEIGHBORS_TIMEOUT_MS = 40_000
const ACL_ATTR = 'aclv4_routed_in_cfg'
const ACL_VERSION_ATTR = 'aclv4_routed_in_cfg_version'

export class SwitchError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SwitchError'
  }
}

/** What is attached to a VLAN interface's routed-in IPv4 slot. */
export type VlanAclState =
  | { vlanId: number; exists: false }
  | { vlanId: number; exists: true; acl: 'none' | 'ours' }
  | { vlanId: number; exists: true; acl: 'other'; otherAcl: string }

export interface SwitchSystemInfo {
  hostname: string | null
  platform: string | null
  firmware: string | null
  aclFound: boolean
  /** Null when no exempt group is configured. */
  groupFound: boolean | null
  /** Whether the ACL refers to the group; null when unknown. */
  aclUsesGroup: boolean | null
}

/** One ARP entry on a VLAN interface. */
export interface Neighbor {
  mac: string
  ip: string
  vlanId: number
}

export interface SwitchSession {
  getVlanAcl(vlanId: number): Promise<VlanAclState>
  /** All VLAN interfaces' routed-in ACL state, in one request. */
  listVlanAcls(): Promise<Map<number, VlanAclState>>
  /** Idempotent. Refuses when a different ACL already occupies the slot. */
  attach(vlanId: number): Promise<void>
  /** Idempotent. Leaves a different ACL alone (someone set it by hand). */
  detach(vlanId: number): Promise<void>
  /** IPv4 ARP entries on VLAN interfaces. */
  listNeighbors(): Promise<Neighbor[]>
  /** Idempotent. Replaces the group's addresses; the group must already exist. */
  setGroupAddresses(group: string, addresses: string[]): Promise<void>
  systemInfo(): Promise<SwitchSystemInfo>
}

/** Pulls the ACL name out of an AOS-CX reference (URI string or `{key: uri}`). */
export function aclNameFromReference(value: unknown): string | null {
  if (value == null) return null
  let ref: string | null = null
  if (typeof value === 'string') ref = value
  else if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
    if (entries.length === 0) return null
    const [key, uri] = entries[0]!
    ref = typeof uri === 'string' ? uri : key
  }
  if (!ref) return null
  const last = decodeURIComponent(ref.split('/').pop() ?? '')
  // ACL keys are "<name>,<type>", e.g. "matura,ipv4".
  const name = last.split(',')[0]
  if (!name) return null
  return name
}

export function classifyAcl(vlanId: number, value: unknown, aclName: string): VlanAclState {
  const name = aclNameFromReference(value)
  if (!name) return { vlanId, exists: true, acl: 'none' }
  if (name === aclName) return { vlanId, exists: true, acl: 'ours' }
  return { vlanId, exists: true, acl: 'other', otherAcl: name }
}

/** Rows of a `depth=2` collection, which is a list or an object keyed by index. */
function collectionRows(data: unknown): Array<{ key: string; row: Record<string, unknown> }> {
  if (Array.isArray(data)) {
    return (data as Array<Record<string, unknown>>).map(row => ({ key: '', row }))
  }
  return Object.entries((data ?? {}) as Record<string, Record<string, unknown>>).map(
    ([key, row]) => ({ key, row: row ?? {} }),
  )
}

/**
 * ARP entries from `/system/vrfs/<vrf>/neighbors`. The interface is taken from
 * the `port` reference or, failing that, the "<ip>,<port>" key.
 */
export function parseNeighbors(data: unknown): Neighbor[] {
  const out: Neighbor[] = []
  for (const { key, row } of collectionRows(data)) {
    const mac = normalizeMac(row.mac)
    const ip = typeof row.ip_address === 'string' ? row.ip_address : (key.split(',')[0] ?? '')
    const port = `${JSON.stringify(row.port ?? '')} ${decodeURIComponent(key)}`
    const vlan = /\bvlan(\d+)\b/.exec(port)?.[1]
    if (mac && vlan && isIPv4(ip)) out.push({ mac, ip, vlanId: Number(vlan) })
  }
  return out
}

/** Addresses in an object group's `cfg_addresses`, without the host mask. */
export function groupAddresses(cfg: unknown): string[] {
  return Object.values((cfg ?? {}) as Record<string, unknown>)
    .filter((v): v is string => typeof v === 'string')
    .map(v => v.replace(/\/(255\.255\.255\.255|32)$/, ''))
    .sort()
}

function parseJson(res: PinnedResponse): unknown {
  try {
    return res.body ? JSON.parse(res.body) : null
  } catch {
    throw new SwitchError(`Switch-Antwort ist kein JSON (HTTP ${res.status})`)
  }
}

function describeFailure(res: PinnedResponse, action: string): SwitchError {
  const detail = res.body.trim().slice(0, 200)
  return new SwitchError(
    `${action} fehlgeschlagen (HTTP ${res.status})${detail ? `: ${detail}` : ''}`,
  )
}

class AosCxSession implements SwitchSession {
  constructor(
    private readonly cfg: SwitchConfig,
    private readonly headers: Record<string, string>,
  ) {}

  private get base() {
    return `/rest/${this.cfg.apiVersion}`
  }

  request(method: string, path: string, body?: unknown, timeoutMs?: number) {
    return pinnedRequest({
      host: this.cfg.host,
      fingerprint: this.cfg.tlsFingerprint,
      method,
      path: `${this.base}${path}`,
      headers: {
        Accept: 'application/json',
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...this.headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      timeoutMs,
    })
  }

  private ifacePath(vlanId: number) {
    return `/system/interfaces/vlan${vlanId}`
  }

  private aclReference() {
    return `${this.base}/system/acls/${encodeURIComponent(this.cfg.aclName)},ipv4`
  }

  async getVlanAcl(vlanId: number): Promise<VlanAclState> {
    const res = await this.request('GET', `${this.ifacePath(vlanId)}?attributes=${ACL_ATTR}`)
    if (res.status === 404) return { vlanId, exists: false }
    if (res.status !== 200) throw describeFailure(res, `VLAN ${vlanId} lesen`)
    const data = parseJson(res) as Record<string, unknown> | null
    return classifyAcl(vlanId, data?.[ACL_ATTR], this.cfg.aclName)
  }

  async listVlanAcls(): Promise<Map<number, VlanAclState>> {
    const res = await this.request('GET', `/system/interfaces?attributes=name,${ACL_ATTR}&depth=2`)
    if (res.status !== 200) throw describeFailure(res, 'Interfaces lesen')
    const data = parseJson(res)
    const rows: Array<Record<string, unknown>> = Array.isArray(data)
      ? (data as Array<Record<string, unknown>>)
      : Object.entries((data ?? {}) as Record<string, Record<string, unknown>>).map(
          ([name, attrs]) => ({ name, ...attrs }),
        )
    const out = new Map<number, VlanAclState>()
    for (const row of rows) {
      const m = /^vlan(\d+)$/.exec(typeof row.name === 'string' ? row.name : '')
      if (!m) continue
      const vlanId = Number(m[1])
      out.set(vlanId, classifyAcl(vlanId, row[ACL_ATTR], this.cfg.aclName))
    }
    return out
  }

  private async writeAcl(vlanId: number, value: string | null) {
    const read = await this.request('GET', `${this.ifacePath(vlanId)}?selector=writable`)
    if (read.status === 404)
      throw new SwitchError(`VLAN-Interface ${vlanId} existiert am Switch nicht`)
    if (read.status !== 200) throw describeFailure(read, `VLAN ${vlanId} lesen`)
    const writable = (parseJson(read) ?? {}) as Record<string, unknown>
    writable[ACL_ATTR] = value
    writable[ACL_VERSION_ATTR] = Date.now()
    const write = await this.request('PUT', this.ifacePath(vlanId), writable)
    if (write.status !== 200 && write.status !== 204) {
      throw describeFailure(write, `ACL an VLAN ${vlanId} setzen`)
    }
  }

  async attach(vlanId: number) {
    const state = await this.getVlanAcl(vlanId)
    if (!state.exists) throw new SwitchError(`VLAN-Interface ${vlanId} existiert am Switch nicht`)
    if (state.acl === 'ours') return
    if (state.acl === 'other') {
      throw new SwitchError(`An VLAN ${vlanId} hängt bereits die ACL „${state.otherAcl}“`)
    }
    await this.writeAcl(vlanId, this.aclReference())
    const after = await this.getVlanAcl(vlanId)
    if (!after.exists || after.acl !== 'ours') {
      throw new SwitchError(`Switch bestätigt die Sperre von VLAN ${vlanId} nicht`)
    }
  }

  async detach(vlanId: number) {
    const state = await this.getVlanAcl(vlanId)
    if (!state.exists || state.acl !== 'ours') return
    await this.writeAcl(vlanId, null)
    const after = await this.getVlanAcl(vlanId)
    if (after.exists && after.acl === 'ours') {
      throw new SwitchError(`Switch bestätigt die Freigabe von VLAN ${vlanId} nicht`)
    }
  }

  async listNeighbors(): Promise<Neighbor[]> {
    const res = await this.request(
      'GET',
      '/system/vrfs/default/neighbors?attributes=mac,ip_address,port&depth=2',
      undefined,
      NEIGHBORS_TIMEOUT_MS,
    )
    if (res.status !== 200) throw describeFailure(res, 'ARP-Tabelle lesen')
    return parseNeighbors(parseJson(res))
  }

  private groupPath(group: string) {
    return `/system/acl_object_groups/${encodeURIComponent(group)},ipv4`
  }

  private async readGroup(group: string): Promise<string[] | null> {
    const res = await this.request('GET', `${this.groupPath(group)}?attributes=cfg_addresses`)
    if (res.status === 404) return null
    if (res.status !== 200) throw describeFailure(res, `Objektgruppe „${group}“ lesen`)
    return groupAddresses((parseJson(res) as Record<string, unknown> | null)?.cfg_addresses)
  }

  async setGroupAddresses(group: string, addresses: string[]) {
    const wanted = [...addresses].sort()
    const current = await this.readGroup(group)
    if (!current) throw new SwitchError(`Objektgruppe „${group}“ fehlt am Switch`)
    if (current.join() === wanted.join()) return
    const write = await this.request('PUT', this.groupPath(group), {
      cfg_addresses: Object.fromEntries(
        wanted.map((ip, i) => [String((i + 1) * 10), `${ip}/255.255.255.255`]),
      ),
      cfg_version: Date.now(),
    })
    if (write.status !== 200 && write.status !== 204) {
      throw describeFailure(write, `Objektgruppe „${group}“ setzen`)
    }
    const after = await this.readGroup(group)
    if (after?.join() !== wanted.join()) {
      throw new SwitchError(`Switch bestätigt die Ausnahmen in „${group}“ nicht`)
    }
  }

  async systemInfo(): Promise<SwitchSystemInfo> {
    const sys = await this.request(
      'GET',
      '/system?attributes=hostname,platform_name,software_version',
    )
    if (sys.status !== 200) throw describeFailure(sys, 'Systeminfo lesen')
    const info = (parseJson(sys) ?? {}) as Record<string, unknown>
    const acl = await this.request(
      'GET',
      `/system/acls/${encodeURIComponent(this.cfg.aclName)},ipv4?attributes=name`,
    )
    const group = this.cfg.exemptGroup
    let groupFound: boolean | null = null
    let aclUsesGroup: boolean | null = null
    if (group) {
      groupFound = (await this.readGroup(group)) !== null
      const aces = await this.request(
        'GET',
        `/system/acls/${encodeURIComponent(this.cfg.aclName)},ipv4/cfg_aces?depth=2`,
      )
      if (aces.status === 200) {
        const text = decodeURIComponent(aces.body.replace(/%(?![0-9a-fA-F]{2})/g, '%25'))
        aclUsesGroup = text.includes(`/${group},ipv4"`)
      }
    }
    return {
      hostname: typeof info.hostname === 'string' ? info.hostname : null,
      platform: typeof info.platform_name === 'string' ? info.platform_name : null,
      firmware: typeof info.software_version === 'string' ? info.software_version : null,
      aclFound: acl.status === 200,
      groupFound,
      aclUsesGroup,
    }
  }
}

function cookieHeader(res: PinnedResponse): string | null {
  const raw = res.headers['set-cookie']
  const list = Array.isArray(raw) ? raw : raw ? [raw] : []
  const pairs = list.map(c => c.split(';')[0]!.trim()).filter(Boolean)
  return pairs.length ? pairs.join('; ') : null
}

/**
 * Logs in, runs `fn`, and always logs out: AOS-CX allows only a few concurrent
 * REST sessions per user, and a leaked one blocks the next login.
 */
export async function withSwitchSession<T>(
  cfg: SwitchConfig,
  fn: (session: SwitchSession) => Promise<T>,
): Promise<T> {
  const base = `/rest/${cfg.apiVersion}`
  let login: PinnedResponse
  try {
    login = await pinnedRequest({
      host: cfg.host,
      fingerprint: cfg.tlsFingerprint,
      method: 'POST',
      path: `${base}/login`,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ username: cfg.username, password: cfg.password }).toString(),
    })
  } catch (error) {
    if (error instanceof SwitchConnectionError) throw new SwitchError(error.message)
    throw error
  }
  if (login.status === 401 || login.status === 403) {
    throw new SwitchError('Anmeldung am Switch abgelehnt — Benutzer oder Passwort falsch')
  }
  if (login.status !== 200) throw describeFailure(login, 'Anmeldung am Switch')
  const cookie = cookieHeader(login)
  if (!cookie) throw new SwitchError('Switch hat keine Sitzung geliefert')

  const headers: Record<string, string> = { Cookie: cookie }
  // Newer firmware hands out a CSRF token that every write must echo.
  const csrf = login.headers['x-csrf-token']
  if (typeof csrf === 'string' && csrf) headers['X-Csrf-Token'] = csrf

  const session = new AosCxSession(cfg, headers)
  try {
    return await fn(session)
  } catch (error) {
    if (error instanceof SwitchConnectionError) throw new SwitchError(error.message)
    throw error
  } finally {
    await session.request('POST', '/logout').catch(() => undefined)
  }
}

/**
 * Switch operations run one at a time per process: the worker and teachers'
 * clicks would otherwise race for the few REST sessions and could interleave a
 * read-modify-write of the same interface.
 */
export function runExclusive<T>(fn: () => Promise<T>): Promise<T> {
  const next = shared.queue.then(fn, fn)
  shared.queue = next.catch(() => undefined)
  return next
}
