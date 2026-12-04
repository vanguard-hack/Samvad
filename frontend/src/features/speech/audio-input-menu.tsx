// Choosing where Samvad listens, as in Google Meet's microphone menu: the system default, each
// microphone by name, or this device's own audio (a tab or the screen, shared with its sound).
// Two forms of the same choice: a dropdown beside the interpreter's mic button, and a select on
// the Settings page (Microphone section).
import { Mic, MonitorSpeaker } from "lucide-react"
import { useTranslation } from "react-i18next"

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { setSpeechSettings, useSpeechSettings } from "@/features/settings/speech-settings"
import { DEVICE_AUDIO, useAudioInputs } from "@/features/speech/audio-input"
import { cn } from "@/lib/utils"

type Option = { value: string; label: string; hint?: string; device?: boolean }

/** The choices in order: system default, each microphone, then this device's audio. */
function useOptions(): { options: Option[]; value: string; choose: (value: string) => void; reveal: () => Promise<void> } {
  const { t } = useTranslation()
  const { inputDevice } = useSpeechSettings()
  const { devices, reveal, canShareAudio } = useAudioInputs()
  const options: Option[] = [
    { value: "", label: t("audioInput.systemDefault") },
    ...devices.map((d, i) => ({ value: d.deviceId, label: d.label || t("audioInput.unnamed", { n: i + 1 }) })),
    ...(canShareAudio ? [{ value: DEVICE_AUDIO, label: t("audioInput.deviceAudio"), hint: t("audioInput.deviceAudioHint"), device: true }] : []),
  ]
  // A microphone that has gone (unplugged) shows as the default, which is what Samvad then uses.
  const value = options.some((o) => o.value === inputDevice) ? inputDevice : ""
  return { options, value, choose: (next) => setSpeechSettings({ inputDevice: next }), reveal }
}

/** Dropdown for the interpreter: `trigger` is the button beside the mic (Google Meet style). */
export function AudioInputMenu({ trigger, disabled }: { trigger: React.ReactElement; disabled?: boolean }) {
  const { t } = useTranslation()
  const { options, value, choose, reveal } = useOptions()
  const mics = options.filter((o) => !o.device)
  const other = options.filter((o) => o.device)
  return (
    <DropdownMenu onOpenChange={(open) => open && void reveal()}>
      <DropdownMenuTrigger render={trigger} disabled={disabled} />
      <DropdownMenuContent side="top" align="center" className="w-72">
        <DropdownMenuRadioGroup value={value} onValueChange={(v) => choose(v as string)}>
          <DropdownMenuGroup>
            <DropdownMenuLabel>{t("audioInput.microphones")}</DropdownMenuLabel>
            {mics.map((o) => (
              <DropdownMenuRadioItem key={o.value || "default"} value={o.value}>
                <span className="truncate">{o.label}</span>
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuGroup>
          {other.length > 0 && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuGroup>
                <DropdownMenuLabel>{t("audioInput.other")}</DropdownMenuLabel>
                {other.map((o) => (
                  <DropdownMenuRadioItem key={o.value} value={o.value} className="items-start">
                    <span className="flex flex-col gap-0.5">
                      <span>{o.label}</span>
                      <span className="text-xs text-muted-foreground">{o.hint}</span>
                    </span>
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuGroup>
            </>
          )}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** "" (system default) can't be a Select value, so the list uses this key for it. */
const DEFAULT_KEY = "default"

/** The same choice as a dropdown on the Settings page. */
export function AudioInputSelect({ id, className }: { id?: string; className?: string }) {
  const { options, value, choose, reveal } = useOptions()
  const items = options.map((o) => ({ ...o, value: o.value || DEFAULT_KEY }))
  return (
    <Select
      value={value || DEFAULT_KEY}
      onValueChange={(v) => v && choose(v === DEFAULT_KEY ? "" : (v as string))}
      // Device names appear once the browser has allowed the microphone.
      onOpenChange={(open) => open && void reveal()}
      items={items}
    >
      <SelectTrigger id={id} size="sm" className={cn("w-60", className)}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent className="max-h-72 w-72">
        {items.map((o) => {
          const Icon = o.device ? MonitorSpeaker : Mic
          return (
            <SelectItem key={o.value} value={o.value} className="items-start">
              <Icon className="mt-0.5 text-muted-foreground" aria-hidden="true" />
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="truncate">{o.label}</span>
                {o.hint && <span className="text-xs whitespace-normal text-muted-foreground">{o.hint}</span>}
              </span>
            </SelectItem>
          )
        })}
      </SelectContent>
    </Select>
  )
}
