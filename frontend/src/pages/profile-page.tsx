import { useState, type FormEvent } from "react"
import { useTranslation } from "react-i18next"

import { errorKey } from "@/auth/auth-errors"
import { useAuth } from "@/auth/auth-provider"
import { Button } from "@/components/ui/button"
import { supabase } from "@/lib/supabase"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/lib/toast"
import { FloatingLabelInput } from "@/components/ui/floating-label-input"

/** The stored full name, or first + last (Google sometimes only sends those). */
function initialName(meta: Record<string, unknown>) {
  const str = (v: unknown) => (typeof v === "string" ? v.trim() : "")
  return (
    str(meta.full_name) ||
    [str(meta.first_name) || str(meta.given_name), str(meta.last_name) || str(meta.family_name)].filter(Boolean).join(" ") ||
    str(meta.name)
  )
}

/** The doctor's first and last name, shown in the account menu. */
export function ProfilePage() {
  const { t } = useTranslation()
  const { user } = useAuth()
  const start = initialName((user?.user_metadata ?? {}) as Record<string, unknown>)
  const [name, setName] = useState(start)
  const [busy, setBusy] = useState(false)

  const clean = name.trim().replace(/\s+/g, " ")
  const changed = clean !== start
  const valid = clean !== ""

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (!supabase) return
    setBusy(true)
    // First/last are derived from the one box (split on the first space).
    const [first = "", ...rest] = clean.split(" ")
    // USER_UPDATED refreshes the session, so the account menu picks the new name up at once.
    const { error } = await supabase.auth.updateUser({ data: { full_name: clean, first_name: first, last_name: rest.join(" ") } })
    setBusy(false)
    if (error) return void toast.error(t(errorKey(error)))
    toast.success(t("profile.saved"))
  }

  return (
    <section className="mx-auto flex w-full max-w-md flex-col gap-6 px-4 py-8">
      <div className="flex flex-col gap-1">
        <h1 className="text-lg font-semibold">{t("profile.title")}</h1>
        <p className="text-sm text-muted-foreground">{t("profile.hint")}</p>
      </div>

      <form onSubmit={(e) => void onSubmit(e)} className="flex flex-col gap-3 rounded-xl border bg-card p-5" noValidate>
        <FloatingLabelInput label={t("auth.fullName")}
          id="profile-name"
          autoComplete="name"
          required
          value={name}
          onChange={(e) => {
            setName(e.target.value)
          }}
        />

        <FloatingLabelInput label={t("auth.email")} id="profile-email" type="email" value={user?.email ?? ""} readOnly disabled />


        <div className="flex items-center gap-3">
          <Button type="submit" size="sm" disabled={busy || !valid || !changed}>
            {busy && <Spinner size={null} className="text-current" />}
            {t("profile.save")}
          </Button>
        </div>
      </form>
    </section>
  )
}
