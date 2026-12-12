import { useEffect, useState, type ReactNode } from "react"
import { useTranslation } from "react-i18next"
import { Navigate, useLocation, useNavigate } from "react-router"

import { RECOVERY_FLAG } from "@/auth/auth-errors"
import { useAuth } from "@/auth/auth-provider"
import { FullPageLoader } from "@/components/full-page-loader"
import { Button } from "@/components/ui/button"
import { supabase } from "@/lib/supabase"

/**
 * Whether the signed-in account is on the clinic staff list (public.is_clinic_staff()).
 * Anyone can create an account, so signing in alone doesn't open the app. This is only the
 * friendly screen: the database (RLS) and the API enforce it either way. If the check itself
 * fails (offline, or the database not migrated yet) the app opens and those layers decide.
 */
// The last answer for an account on this device, so the app opens at once (offline, the check can
// take 30 s or more to fail); it is checked again each time. Not patient data.
const STAFF_KEY = "samvad.isStaff."
function rememberedStaff(userId: string | undefined): { userId: string; staff: boolean } | null {
  try {
    const v = userId ? localStorage.getItem(STAFF_KEY + userId) : null
    return v === null || !userId ? null : { userId, staff: v === "1" }
  } catch {
    return null
  }
}

function useIsStaff(userId: string | undefined): boolean | null {
  const [result, setResult] = useState<{ userId: string; staff: boolean } | null>(() => rememberedStaff(userId))
  useEffect(() => {
    if (!userId || !supabase) return
    let cancelled = false
    void supabase.rpc("is_clinic_staff").then(({ data, error }) => {
      if (cancelled) return
      if (!error) {
        try {
          localStorage.setItem(STAFF_KEY + userId, data === true ? "1" : "0")
        } catch {
          /* private mode: asked again next time */
        }
      }
      setResult({ userId, staff: error ? (rememberedStaff(userId)?.staff ?? true) : data === true })
    })
    return () => {
      cancelled = true
    }
  }, [userId])
  if (!supabase) return true // no auth configured: nothing to check against
  const known = result && result.userId === userId ? result : rememberedStaff(userId)
  return known ? known.staff : null
}

function NotStaff({ email }: { email: string }) {
  const { t } = useTranslation()
  const { signOut } = useAuth()
  const navigate = useNavigate()
  return (
    <main className="flex h-svh items-center justify-center bg-sidebar p-4">
      <div className="flex max-w-md flex-col gap-3 rounded-xl border bg-surface p-6">
        <h1 className="text-lg font-semibold">{t("auth.notStaff.title")}</h1>
        <p className="text-sm text-muted-foreground">{t("auth.notStaff.body", { email })}</p>
        <Button className="self-start" onClick={() => void signOut().then((done) => done && navigate("/sign-in", { replace: true }))}>
          {t("auth.signOut")}
        </Button>
      </div>
    </main>
  )
}

/** Gate for every doctor-only route. Signed-out users go to /sign-in; non-staff see a waiting screen. */
export function RequireAuth({ children }: { children: ReactNode }) {
  const { isLoaded, user } = useAuth()
  const location = useLocation()
  const staff = useIsStaff(user?.id)

  if (!isLoaded) return <FullPageLoader />
  if (!user) return <Navigate to="/sign-in" replace state={{ from: location.pathname }} />
  if (staff === null) return <FullPageLoader />
  if (!staff) return <NotStaff email={user.email ?? ""} />
  return <>{children}</>
}

/** Inverse gate: a signed-in doctor visiting /sign-in goes straight home. */
export function RedirectIfSignedIn({ children }: { children: ReactNode }) {
  const { isLoaded, user } = useAuth()
  if (isLoaded && user) return <Navigate to={sessionStorage.getItem(RECOVERY_FLAG) ? "/reset-password" : "/"} replace />
  return <>{children}</>
}
