// The doctor's preferred app language: saved on their account (Supabase user_metadata), so it
// follows them to any device, and switched to each time they sign in. The top bar's language
// button still changes the language for the moment; the next sign-in goes back to this one.
import type { User } from "@supabase/supabase-js"

import i18n from "@/i18n"
import { LANGUAGES } from "@/i18n/languages"
import { supabase } from "@/lib/supabase"

/** Languages the interface is translated into (the rest would show English). */
export const APP_LANGUAGES = LANGUAGES.filter((l) => l.ui !== "none")

const METADATA_KEY = "ui_language"
/** The sign-in the preference was last applied for, so a reload or token refresh doesn't re-apply it. */
const APPLIED_KEY = "samvad.uiLanguageAppliedFor"

/** The saved preference, or "" when the doctor hasn't chosen one. */
export function preferredLanguage(user: User | null): string {
  const value = user?.user_metadata?.[METADATA_KEY]
  return typeof value === "string" && APP_LANGUAGES.some((l) => l.code === value) ? value : ""
}

/**
 * Switches to the preferred language once per sign-in. `last_sign_in_at` changes only when the
 * doctor actually signs in (password, code or Google), not on reloads or token refreshes.
 */
export function applyPreferredLanguageOnSignIn(user: User | null) {
  if (!user) return
  const stamp = `${user.id}:${user.last_sign_in_at ?? ""}`
  try {
    if (localStorage.getItem(APPLIED_KEY) === stamp) return
    localStorage.setItem(APPLIED_KEY, stamp)
  } catch {
    return // storage blocked: leave the language alone rather than reset it on every load
  }
  const code = preferredLanguage(user)
  if (code && code !== i18n.resolvedLanguage) void i18n.changeLanguage(code)
}

/** Saves the preference ("" clears it) and switches to it now. */
export async function savePreferredLanguage(code: string) {
  if (!supabase) throw new Error("Supabase is not configured")
  const { error } = await supabase.auth.updateUser({ data: { [METADATA_KEY]: code || null } })
  if (error) throw error
  if (code && code !== i18n.resolvedLanguage) await i18n.changeLanguage(code)
}
