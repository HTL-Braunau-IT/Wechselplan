import { pinnedRequest, SwitchConnectionError, type PinnedResponse } from './pinned-https'
import { normalizeMac } from './pc-names'
import type { BaramundiConfig } from './settings'

/**
 * Reads the PC list from the baramundi Management Suite (bConnect REST API, spec
 * at https://<server>/bconnect/docs/). Signs in with a user (Basic) or, when no
 * username is set, an API key. Read-only: the app never writes to baramundi.
 *
 * The server is reached by address but must be *named* in the Host header:
 * bConnect answers 404 to requests addressed to its bare IP.
 */

const V2_PATH = '/bconnect/endpoints/v2.0/WindowsEndpoints'
const V1_PATH = '/bConnect/v1.1/Endpoints.json'
const PAGE_SIZE = 1000 // the API's maximum
const MAX_PAGES = 20
/** v1.1 returns the whole list in one response, which can take a while. */
const TIMEOUT_MS = 30_000

export class BaramundiError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'BaramundiError'
  }
}

export interface BaramundiPc {
  guid: string
  name: string
  macs: string[]
}

/**
 * v2 documents `id`, `displayName`, `primaryMAC`, `macList` in a paged `data`
 * array; v1.1 returns a bare array in PascalCase. Names are therefore matched
 * without regard to case, and any property naming a MAC is read.
 */
export function parseEndpoints(data: unknown): BaramundiPc[] {
  const list = Array.isArray(data)
    ? data
    : Object.values((data ?? {}) as Record<string, unknown>).find(Array.isArray)
  if (!list) throw new BaramundiError('Baramundi liefert keine Geräteliste')

  const out: BaramundiPc[] = []
  for (const item of list as unknown[]) {
    if (!item || typeof item !== 'object') continue
    const props = new Map(Object.entries(item).map(([k, v]) => [k.toLowerCase(), v as unknown]))
    const text = (key: string) => {
      const value = props.get(key)
      return typeof value === 'string' ? value.trim() : ''
    }
    const guid = text('id') || text('guid')
    const name = text('displayname') || text('hostname')
    if (!guid || !name) continue
    const macs = new Set<string>()
    for (const [key, value] of props) {
      if (!key.includes('mac') || key.includes('machine')) continue
      const values: unknown[] = Array.isArray(value)
        ? value
        : typeof value === 'string'
          ? value.split(/[;,|\s]+/)
          : []
      for (const raw of values) {
        const mac = normalizeMac(raw)
        if (mac) macs.add(mac)
      }
    }
    out.push({ guid, name, macs: [...macs].sort() })
  }
  return out
}

async function get(cfg: BaramundiConfig, path: string): Promise<PinnedResponse> {
  const auth: Record<string, string> = cfg.username
    ? {
        Authorization: `Basic ${Buffer.from(`${cfg.username}:${cfg.password}`, 'utf8').toString('base64')}`,
      }
    : { 'X-API-KEY': cfg.password }
  try {
    return await pinnedRequest({
      host: cfg.address,
      peer: 'Baramundi',
      fingerprint: cfg.fingerprint,
      method: 'GET',
      path,
      headers: { Host: cfg.host, Accept: 'application/json', ...auth },
      timeoutMs: TIMEOUT_MS,
    })
  } catch (error) {
    if (error instanceof SwitchConnectionError) throw new BaramundiError(error.message)
    throw error
  }
}

function readJson(res: PinnedResponse): unknown {
  if (res.status === 401 || res.status === 403) {
    throw new BaramundiError('Anmeldung an Baramundi abgelehnt — Zugangsdaten oder Rechte prüfen')
  }
  if (res.status === 404) {
    throw new BaramundiError('bConnect nicht gefunden (HTTP 404) — Servername prüfen')
  }
  if (res.status !== 200) throw new BaramundiError(`Baramundi antwortet mit HTTP ${res.status}`)
  try {
    // JSON.parse rejects a leading BOM, which some Windows services send.
    return JSON.parse(res.body.replace(/^\uFEFF/, ''))
  } catch {
    throw new BaramundiError('Baramundi-Antwort ist kein JSON')
  }
}

export async function fetchBaramundiPcs(cfg: BaramundiConfig): Promise<BaramundiPc[]> {
  const out: BaramundiPc[] = []
  for (let page = 0; page < MAX_PAGES; page++) {
    const res = await get(cfg, `${V2_PATH}?PageSize=${PAGE_SIZE}&Page=${page}&OrderBy=displayName`)
    // v2 may refuse a user login (it advertises Windows sign-in only); v1.1
    // takes Basic. API keys exist in v2 only, so there is nothing to fall back to.
    if (page === 0 && res.status === 401 && cfg.username) {
      return parseEndpoints(readJson(await get(cfg, V1_PATH)))
    }
    const data = readJson(res)
    out.push(...parseEndpoints(data))
    if ((data as { hasNextPage?: unknown } | null)?.hasNextPage !== true) return out
  }
  throw new BaramundiError('Baramundi-Geräteliste ist unerwartet lang')
}
