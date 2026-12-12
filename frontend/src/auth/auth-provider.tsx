import type { Session, User } from "@supabase/supabase-js"
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react"

import { applyPreferredLanguageOnSignIn } from "@/features/settings/app-language"
import i18n from "@/i18n"
import { listItems, wipe } from "@/lib/offline/outbox"
import { storedSession, supabase } from "@/lib/supabase"
import { toast } from "@/lib/toast"

interface AuthState {
  session: Session | null
  user: User | null
  /** False until the stored session has been read on startup. */
  isLoaded: boolean
  /** False (and nothing happens) while offline changes are still waiting to sync. */
  signOut: () => Promise<boolean>
}

const AuthContext = createContext<AuthState | null>(null)

/** Doctor accounts only — patients never sign in. */
export function AuthProvider({ children }: { children: ReactNode }) {
  // The sign-in saved on this device opens the app at once (offline with an expired token, supabase-js's
  // getSession first retries refreshing it for 30 s); getSession below confirms or clears it.
  const [session, setSession] = useState<Session | null>(() => storedSession())
  const [isLoaded, setIsLoaded] = useState(() => storedSession() !== null)

  useEffect(() => {
    if (!supabase) return
    let cancelled = false
    // Offline with an expired token supabase-js reports no session; the one stored here still counts.
    void supabase.auth.getSession().then(({ data }) => {
      if (cancelled) return
      const current = data.session ?? storedSession()
      setSession(current)
      setIsLoaded(true)
      applyPreferredLanguageOnSignIn(current?.user ?? null)
    })
    const { data } = supabase.auth.onAuthStateChange((event, next) => {
      setSession(next ?? (event === "SIGNED_OUT" ? null : storedSession()))
      setIsLoaded(true)
      // Each sign-in opens the app in the doctor's preferred language (Settings).
      applyPreferredLanguageOnSignIn(next?.user ?? null)
    })
    return () => {
      cancelled = true
      data.subscription.unsubscribe()
    }
  }, [])

  const value = useMemo<AuthState>(
    () => ({
      session,
      user: session?.user ?? null,
      isLoaded,
      signOut: async () => {
        const userId = session?.user.id
        // Signing out wipes this device's offline changes, so it waits until they have synced.
        const waiting = userId ? (await listItems().catch(() => [])).length : 0
        if (waiting) {
          toast.error(i18n.t("sync.signOutBlocked", { count: waiting }), { description: i18n.t("sync.signOutBlockedHint") })
          return false
        }
        await supabase?.auth.signOut()
        if (userId) void wipe(userId)
        return true
      },
    }),
    [session, isLoaded],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error("useAuth must be used inside <AuthProvider>")
  return ctx
}
