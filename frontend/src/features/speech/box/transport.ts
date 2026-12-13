// How the page reaches the clinic box. Two ways, picked once per page load:
//
// - Relay: the app is served by its own Vite server on the clinic machine (`npm run dev` or
//   `npm run preview`, box-relay.ts). Calls go to /box/<kind>/<path> on the same origin, and the
//   relay forwards them to the address in Settings, so the box needs no CORS and no HTTPS.
// - Direct: the app is the deployed site (https://…railway.app) or any server without the relay.
//   The browser calls http://<ip>:<port>/<path> itself. That needs, on the box: CORS headers
//   (the gateway sends `*`) and, in the browser: Chrome's Local Network Access permission (the
//   "connect to any device on your local network" prompt). An HTTPS page may then call plain
//   http:// on a local IP only with `targetAddressSpace: "local"` on fetch() and an IP address
//   (a host name that resolves to a local address is still blocked as mixed content). Requests
//   carry no credentials and no custom headers, and are made from the page, never the service
//   worker (a worker can't show the prompt). Firefox and Safari don't support this: the box
//   would need HTTPS there.
import { getOfflineSettings } from "@/features/settings/offline-settings"
import { ApiError } from "@/lib/api"

export type BoxKind = "stt" | "tts" | "interp"

const UNREACHABLE = "The speech box can't be reached. Check that it is on and connected to this network."
const PERMISSION =
  " If Chrome asked to connect to devices on your local network, choose Allow (padlock icon → Local network to change it)."

let relay: Promise<boolean> | null = null

/** Whether this page's own server relays /box (box-relay.ts marks its answers). Checked once. */
export function relayAvailable(): Promise<boolean> {
  relay ??= fetch("/box/interp/health", { cache: "no-store", signal: AbortSignal.timeout(4000) })
    .then((res) => res.headers.get("X-Samvad-Box-Relay") === "1")
    .catch(() => false)
  return relay
}

const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/

function isLoopback(host: string): boolean {
  return host === "localhost" || host === "::1" || host.startsWith("127.")
}

/** The box's address for a direct call, or an error to show. */
function directBase(): string {
  const { host, interpreterPort } = getOfflineSettings()
  if (!host) throw new ApiError(400, "No speech box address: set it in Settings → Offline mode")
  const ipv6 = host.includes(":")
  if (location.protocol === "https:" && !IPV4.test(host) && !ipv6 && !isLoopback(host)) {
    // Chrome exempts only IP addresses from mixed-content blocking.
    throw new ApiError(400, "From the online site, the speech box must be set by its IP address (e.g. 10.82.153.101), not a name")
  }
  return `http://${ipv6 ? `[${host}]` : host}:${interpreterPort}`
}

/** How long a busy box (503 with Retry-After) is waited for, once, before giving up. */
const MAX_RETRY_WAIT_S = 10

/**
 * One request to the box: `kind` picks the relay route (all three are the same gateway server),
 * `path` its route (/interpreter, /health…). Network failures become ApiError 503.
 */
export async function boxFetch(kind: BoxKind, path: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const timeout = AbortSignal.timeout(timeoutMs)
  const signal = init.signal ? AbortSignal.any([init.signal, timeout]) : timeout
  const viaRelay = await relayAvailable()
  const extra = (init.headers ?? {}) as Record<string, string>
  let url: string
  let options: RequestInit & { targetAddressSpace?: "local" | "loopback" }
  if (viaRelay) {
    const { host, interpreterPort } = getOfflineSettings()
    url = `/box/${kind}${path}`
    options = { ...init, headers: host ? { ...extra, "X-Box-Host": host, "X-Box-Port": String(interpreterPort) } : extra }
  } else {
    const base = directBase()
    url = base + path
    // No credentials and only Content-Type: the gateway allows any origin, which forbids cookies.
    options = {
      ...init,
      headers: extra,
      credentials: "omit",
      mode: "cors",
      targetAddressSpace: isLoopback(getOfflineSettings().host) ? "loopback" : "local",
    }
  }
  const send = async () => {
    try {
      return await fetch(url, { ...options, signal, cache: "no-store" })
    } catch (err) {
      if (init.signal?.aborted) throw err
      throw new ApiError(503, viaRelay ? UNREACHABLE : UNREACHABLE + PERMISSION)
    }
  }
  let res = await send()
  // Busy (the box handles a few requests at a time): wait as it asks, once.
  const wait = Number(res.headers.get("Retry-After"))
  if (res.status === 503 && Number.isFinite(wait) && wait > 0 && wait <= MAX_RETRY_WAIT_S && !signal.aborted) {
    await new Promise((resolve) => window.setTimeout(resolve, wait * 1000))
    if (!signal.aborted) res = await send()
  }
  return res
}
