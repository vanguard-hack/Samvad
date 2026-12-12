import { createClient, type Session } from "@supabase/supabase-js"

/**
 * Browser Supabase client. Both values are public by design (they ship in the
 * bundle); data is protected by Supabase Auth + row-level security.
 * NEVER put the secret / service_role key in a VITE_* variable.
 */
const url = import.meta.env.VITE_SUPABASE_URL
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY

export const SUPABASE_CONFIGURED = Boolean(url && key)

/** Where supabase-js keeps the sign-in: its own default name, set explicitly so Samvad can read it offline. */
const AUTH_STORAGE_KEY = url ? `sb-${new URL(url).hostname.split(".")[0]}-auth-token` : undefined

export const supabase = SUPABASE_CONFIGURED
  ? createClient(url!, key!, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
        flowType: "pkce",
        storageKey: AUTH_STORAGE_KEY,
      },
    })
  : null

/**
 * The sign-in kept on this device. Offline, once its hour-long token expires and can't be refreshed,
 * supabase-js reports no session although the doctor is still signed in here; Samvad then uses this
 * one, so it keeps working offline. supabase-js refreshes it when the internet returns (and drops it
 * if the sign-in was revoked); the database checks every real request either way.
 */
export function storedSession(): Session | null {
  try {
    const saved = AUTH_STORAGE_KEY ? JSON.parse(localStorage.getItem(AUTH_STORAGE_KEY) ?? "null") : null
    return saved?.user?.id && saved.access_token ? (saved as Session) : null
  } catch {
    return null
  }
}
