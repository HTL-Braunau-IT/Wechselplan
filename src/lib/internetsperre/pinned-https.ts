import http from 'node:http'
import { isIP } from 'node:net'
import tls from 'node:tls'

/**
 * HTTPS to a switch with a self-signed certificate, pinned by fingerprint.
 *
 * The switch's certificate is self-signed, so ordinary chain validation fails
 * and turning it off (`rejectUnauthorized: false`) alone would accept anyone on
 * the path. Instead the TLS connection is opened first, the peer certificate's
 * SHA-256 fingerprint is compared with the one the admin confirmed, and only a
 * matching socket is handed to the HTTP layer — no request byte (and so no
 * password or session cookie) is ever written to an unverified peer.
 */

export class SwitchConnectionError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SwitchConnectionError'
  }
}

const DEFAULT_TIMEOUT_MS = 8000

/** Upper-case hex without separators, so "ab:cd" and "ABCD" compare equal. */
export function normalizeFingerprint(fingerprint: string): string {
  return fingerprint.replace(/[^a-fA-F0-9]/g, '').toUpperCase()
}

/** "AB:CD:…" display form of a normalised fingerprint. */
export function formatFingerprint(fingerprint: string): string {
  return (normalizeFingerprint(fingerprint).match(/.{2}/g) ?? []).join(':')
}

function openTls(
  host: string,
  port: number,
  timeoutMs: number,
  peer = 'Switch',
): Promise<tls.TLSSocket> {
  return new Promise((resolve, reject) => {
    const socket = tls.connect({
      host,
      port,
      // SNI must not carry an IP address; the switch is usually addressed by IP.
      servername: isIP(host) ? undefined : host,
      rejectUnauthorized: false,
    })
    const timer = setTimeout(() => {
      socket.destroy()
      reject(new SwitchConnectionError(`${peer} ${host} antwortet nicht (Zeitüberschreitung)`))
    }, timeoutMs)
    socket.once('secureConnect', () => {
      clearTimeout(timer)
      resolve(socket)
    })
    socket.once('error', error => {
      clearTimeout(timer)
      reject(new SwitchConnectionError(`${peer} ${host} nicht erreichbar: ${error.message}`))
    })
  })
}

export interface PeerCertificateInfo {
  fingerprint: string
  subject: string | null
  validTo: string | null
}

/** Reads the switch's certificate fingerprint, for the admin to confirm once. */
export async function readPeerCertificate(
  host: string,
  port = 443,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<PeerCertificateInfo> {
  const socket = await openTls(host, port, timeoutMs)
  try {
    const cert = socket.getPeerCertificate()
    if (!cert?.fingerprint256)
      throw new SwitchConnectionError('Gegenstelle liefert kein Zertifikat')
    const cn = cert.subject?.CN
    return {
      fingerprint: formatFingerprint(cert.fingerprint256),
      subject: Array.isArray(cn) ? cn.join(', ') : (cn ?? null),
      validTo: cert.valid_to ?? null,
    }
  } finally {
    socket.destroy()
  }
}

export interface PinnedRequest {
  host: string
  /** What the peer is called in error messages; default "Switch". */
  peer?: string
  port?: number
  fingerprint: string
  method: string
  path: string
  headers?: Record<string, string>
  body?: string
  timeoutMs?: number
}

export interface PinnedResponse {
  status: number
  headers: http.IncomingHttpHeaders
  body: string
}

export async function pinnedRequest(req: PinnedRequest): Promise<PinnedResponse> {
  const port = req.port ?? 443
  const timeoutMs = req.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const peer = req.peer ?? 'Switch'
  const expected = normalizeFingerprint(req.fingerprint)
  if (!expected) throw new SwitchConnectionError('Kein Zertifikats-Fingerprint hinterlegt')

  const socket = await openTls(req.host, port, timeoutMs, peer)
  const actual = normalizeFingerprint(socket.getPeerCertificate()?.fingerprint256 ?? '')
  if (actual !== expected) {
    socket.destroy()
    throw new SwitchConnectionError(
      `Zertifikat passt nicht zum hinterlegten Fingerprint (${peer}) — Verbindung abgebrochen`,
    )
  }

  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = { ...req.headers }
    if (req.body != null) headers['Content-Length'] = String(Buffer.byteLength(req.body))
    // Plain `http` over the already-verified TLS socket: with `createConnection`
    // and no agent, Node uses exactly this socket for the request.
    const request = http.request(
      {
        host: req.host,
        port,
        method: req.method,
        path: req.path,
        headers,
        createConnection: () => socket,
      },
      response => {
        const chunks: Buffer[] = []
        response.on('data', (chunk: Buffer) => chunks.push(chunk))
        response.on('end', () => {
          socket.destroy()
          resolve({
            status: response.statusCode ?? 0,
            headers: response.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          })
        })
        response.on('error', error => {
          socket.destroy()
          reject(new SwitchConnectionError(error.message))
        })
      },
    )
    request.setTimeout(timeoutMs, () => {
      request.destroy(new SwitchConnectionError(`${peer} antwortet nicht (Zeitüberschreitung)`))
    })
    request.on('error', error => {
      socket.destroy()
      reject(
        error instanceof SwitchConnectionError ? error : new SwitchConnectionError(error.message),
      )
    })
    if (req.body != null) request.write(req.body)
    request.end()
  })
}
