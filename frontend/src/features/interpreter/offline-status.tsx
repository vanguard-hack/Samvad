import { CloudOff, Router } from "lucide-react"
import { useTranslation } from "react-i18next"

import { Badge } from "@/components/ui/badge"
import { useOfflineSettings } from "@/features/settings/offline-settings"
import { useSpeechStatus, type SpeechStatus } from "@/features/speech/speech-status"
import { HEARD_AS } from "@/features/interpreter/speaker"
import { getLanguage } from "@/i18n/languages"
import { cn } from "@/lib/utils"

/** Samvad codes the speech box's recognition knows (Konkani and Bhojpuri through their aliases). */
const canHear = (status: SpeechStatus, code: string) => status.local.sttLanguages.includes(HEARD_AS[code] ?? code)

/**
 * The interpreter's offline badge and what offline means for this pair of languages. Shows nothing
 * while Samvad is online on the usual services. `languages`: the doctor's first.
 */
export function OfflineStatus({ languages, className }: { languages: string[]; className?: string }) {
  const { t } = useTranslation()
  const settings = useOfflineSettings()
  const status = useSpeechStatus(true, settings)
  if (!status || (status.speech === "cloud" && status.internet)) return null

  const kind = status.speech === "local" ? (status.internet ? "forced" : "local") : status.speech === "none" ? "none" : null
  // Offline, a session lives only in this page until End session stores it on the device.
  const warning = !status.internet && (
    <p role="alert" className="rounded-md border border-caution/40 bg-caution/10 px-3 py-2 text-sm font-medium text-caution">
      {t("offline.notes.dontRefresh")}
    </p>
  )
  if (!kind) return warning ? <div className={cn("flex w-full flex-col gap-1", className)}>{warning}</div> : null
  const name = (code: string) => getLanguage(code).englishName
  const notes: string[] = []
  if (!status.internet) notes.push(t("offline.notes.translation"))
  if (status.speech === "local") {
    const heard = languages.filter((code) => canHear(status, code))
    for (const code of languages) {
      if (status.local.stt && !canHear(status, code)) notes.push(t("offline.notes.cantHear", { language: name(code) }))
      if (status.local.tts && !status.local.ttsLanguages.includes(code)) notes.push(t("offline.notes.noVoice", { language: name(code) }))
    }
    if (status.local.stt && new Set(heard.map((c) => HEARD_AS[c] ?? c)).size > 1) notes.push(t("offline.notes.turns"))
  }

  return (
    <div className={cn("flex w-full flex-col gap-1", className)}>
      {warning}
      <Badge
        variant={kind === "none" ? "destructive" : "secondary"}
        className="h-6 gap-1.5 px-2.5"
        title={t(`offline.badgeHint.${kind}`)}
        aria-label={t(`offline.badgeHint.${kind}`)}
      >
        {kind === "none" ? <CloudOff /> : <Router />}
        {t(`offline.badge.${kind}`)}
      </Badge>
      {notes.length > 0 && (
        <ul role="note" className="space-y-0.5 text-xs text-caution">
          {notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      )}
    </div>
  )
}
