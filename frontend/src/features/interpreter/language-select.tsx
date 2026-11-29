import { useTranslation } from "react-i18next"

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { getLanguage, LANGUAGES } from "@/i18n/languages"
import { cn } from "@/lib/utils"

/** Any language can be picked; those Samvad can speak come first, the rest are text only. */
const PICKABLE = [...LANGUAGES].sort((a, b) => Number(b.voice) - Number(a.voice))
const ITEMS = PICKABLE.map((l) => ({ value: l.code, label: l.englishName }))

/** A language in English and in its own script, e.g. "Hindi हिन्दी". */
function Name({ code }: { code: string }) {
  const lang = getLanguage(code)
  return (
    <>
      {lang.englishName}
      {lang.code !== "en" && (
        <span lang={lang.code} dir={lang.dir} className="text-muted-foreground">
          {lang.nativeName}
        </span>
      )}
    </>
  )
}

/** The interpreter's language dropdown (also used for the doctor's default in Settings). */
export function LanguageSelect({
  id,
  value,
  onChange,
  disabled,
  className,
}: {
  id: string
  value: string
  onChange: (code: string) => void
  disabled?: boolean
  className?: string
}) {
  const { t } = useTranslation()
  return (
    <Select value={value || null} onValueChange={(v) => onChange((v as string) ?? "")} items={ITEMS} disabled={disabled}>
      <SelectTrigger id={id} size="sm" className={cn("w-52 data-[size=sm]:rounded-[5px]", className)}>
        <SelectValue placeholder={t("interpreter.choose")}>
          {(code: string | null) => (code ? <Name code={code} /> : t("interpreter.choose"))}
        </SelectValue>
      </SelectTrigger>
      <SelectContent className="max-h-72">
        {PICKABLE.map((l) => (
          <SelectItem key={l.code} value={l.code}>
            <Name code={l.code} />
            {!l.voice && <span className="text-muted-foreground">· {t("interpreter.textOnly")}</span>}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
