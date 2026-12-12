import { Lock } from "lucide-react"
import { useTranslation } from "react-i18next"

/** Shown on another doctor's visit in the patient's history: everyone reads it, only they change it. */
export function ViewOnlyNote({ doctor }: { doctor: string }) {
  const { t } = useTranslation()
  return (
    <p className="flex items-start gap-2 rounded-sm border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
      <Lock className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
      <span>{t("patientHistory.viewOnly", { doctor })}</span>
    </p>
  )
}
