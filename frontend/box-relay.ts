// Offline voice mode: relays the browser's calls to the clinic's speech box on the local network.
//
// The box (AI4Bharat IndicConformer STT and Indic-TTS) sends no CORS headers, so a web page can't
// call it directly. This plugin runs inside the frontend's own server (`npm run dev` or
// `npm run preview`) on the clinic machine, so it needs no internet and no Samvad backend:
//
//   /box/interp/<path> -> http://<host>:<port>/<path>  (POST /interpreter: speech -> text, translation, voice; GET /health)
//   /box/stt/<path>, /box/tts/<path>: the same server's /transcribe and /tts, for a step on its own.
//
// Where the box is: the X-Box-Host / X-Box-Port headers the page sends from Settings → Offline mode,
// else LOCAL_INTERPRETER_URL (or LOCAL_STT_URL / LOCAL_TTS_URL) from the environment (or frontend/.env.local). A typed address
// must be on the local network (private, loopback or link-local), so this can't be used to fetch
// arbitrary sites. Audio and text pass straight through and are never stored or logged.
import { lookup } from 'node:dns/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { isIP } from 'node:net'
import type { Plugin } from 'vite'

const MAX_BODY = 12 * 1024 * 1024
const TIMEOUT_MS = 60_000
/** The box's language model (and translating a whole draft) can take a few minutes on a cold start. */
const SLOW_TIMEOUT_MS = 180_000
const DEFAULT_PORTS = { stt: 8010, tts: 8010, interp: 8010 } as const
type Kind = keyof typeof DEFAULT_PORTS

function isLocalAddress(ip: string): boolean {
  if (ip.startsWith('::ffff:')) ip = ip.slice(7)
  if (isIP(ip) === 4) {
    const [a, b] = ip.split('.').map(Number)
    return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254)
  }
  const v6 = ip.toLowerCase()
  return v6 === '::1' || v6.startsWith('fc') || v6.startsWith('fd') || v6.startsWith('fe80')
}

async function hostIsLocal(host: string): Promise<boolean> {
  if (isIP(host)) return isLocalAddress(host)
  try {
    const all = await lookup(host, { all: true })
    return all.length > 0 && all.every((a) => isLocalAddress(a.address))
  } catch {
    return false
  }
}

function cleanHost(value: string): string | null {
  let host = value.trim().toLowerCase().replace(/^https?:\/\//, '').split('/')[0]
  if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1)
  else if (host.split(':').length === 2) host = host.split(':')[0]
  return host && host.length <= 253 && !/[\s@?#\\]/.test(host) ? host : null
}

/** The box's base URL for this request, or an error message. */
async function target(kind: Kind, req: IncomingMessage, env: Record<string, string | undefined>): Promise<string | { error: string }> {
  const typed = req.headers['x-box-host']
  if (typeof typed === 'string' && typed.trim()) {
    const host = cleanHost(typed)
    if (!host) return { error: 'The speech box address is not valid' }
    if (!(await hostIsLocal(host))) return { error: "The speech box address must be on this clinic's local network" }
    const port = Number(req.headers['x-box-port'])
    const shown = host.includes(':') ? `[${host}]` : host
    return `http://${shown}:${Number.isInteger(port) && port > 0 && port < 65536 ? port : DEFAULT_PORTS[kind]}`
  }
  const fromEnv = (env.LOCAL_INTERPRETER_URL || (kind === 'stt' ? env.LOCAL_STT_URL : kind === 'tts' ? env.LOCAL_TTS_URL : ''))?.trim().replace(/\/+$/, '')
  return fromEnv || { error: 'No speech box address: set it in Settings → Offline mode' }
}

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (c: Buffer) => {
      size += c.length
      if (size > MAX_BODY) {
        reject(new Error('too large'))
        req.destroy()
      } else chunks.push(c)
    })
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })
}

function send(res: ServerResponse, status: number, detail: string) {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json')
  res.setHeader('Cache-Control', 'no-store')
  res.end(JSON.stringify({ detail }))
}

function relay(env: Record<string, string | undefined>) {
  return async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const match = /^\/(stt|tts|interp)(\/[A-Za-z0-9_\-/]*)?(\?.*)?$/.exec(req.url ?? '')
    if (!match) return next()
    // Tells the page that this server relays /box (transport.ts), so it doesn't call the box itself.
    res.setHeader('X-Samvad-Box-Relay', '1')
    const kind = match[1] as Kind
    const path = match[2] || '/'
    if (req.method !== 'GET' && req.method !== 'POST') return send(res, 405, 'Method not allowed')
    const base = await target(kind, req, env)
    if (typeof base !== 'string') return send(res, 400, base.error)
    let body: Buffer | undefined
    try {
      body = req.method === 'POST' ? await readBody(req) : undefined
    } catch {
      return send(res, 413, 'Recording too large')
    }
    try {
      const upstream = await fetch(base + path, {
        method: req.method,
        headers: req.headers['content-type'] ? { 'Content-Type': String(req.headers['content-type']) } : {},
        body: body ? new Uint8Array(body) : undefined,
        signal: AbortSignal.timeout(path === '/health' ? 4000 : path === '/inference' || path === '/translate' ? SLOW_TIMEOUT_MS : TIMEOUT_MS),
      })
      res.statusCode = upstream.status
      res.setHeader('Content-Type', upstream.headers.get('content-type') ?? 'application/octet-stream')
      res.setHeader('Cache-Control', 'no-store')
      res.end(Buffer.from(await upstream.arrayBuffer()))
    } catch {
      send(res, 503, "The speech box can't be reached. Check that it is on and connected to this network.")
    }
  }
}

/** Serves /box/* in `vite` (dev) and `vite preview`. */
export function boxRelay(env: Record<string, string | undefined>): Plugin {
  return {
    name: 'samvad-box-relay',
    configureServer(server) {
      server.middlewares.use('/box', relay(env))
    },
    configurePreviewServer(server) {
      server.middlewares.use('/box', relay(env))
    },
  }
}
