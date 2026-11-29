// Choosing where Samvad listens, as in Google Meet's microphone menu: the system default, each
// microphone by name, or this device's own audio (a tab or the screen, shared with its sound).
// Two forms of the same choice: a dropdown beside the interpreter's mic button, and a dialog
// opened from the user menu.
import { Check, Mic, MonitorSpeaker } from "lucide-react"
import { useTranslation } from "react-i18next"

import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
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

/** The same choice as a dialog, for the user menu. */
export function AudioInputDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t } = useTranslation()
  const { options, value, choose, reveal } = useOptions()
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next)
        if (next) void reveal()
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("audioInput.title")}</DialogTitle>
          <DialogDescription>{t("audioInput.dialogHint")}</DialogDescription>
        </DialogHeader>
        <div role="radiogroup" aria-label={t("audioInput.title")} className="flex flex-col gap-1">
          {options.map((o) => {
            const chosen = o.value === value
            const Icon = o.device ? MonitorSpeaker : Mic
            return (
              <button
                key={o.value || "default"}
                type="button"
                role="radio"
                aria-checked={chosen}
                onClick={() => choose(o.value)}
                className={cn(
                  "flex items-start gap-3 rounded-md border px-3 py-2 text-start text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring",
                  chosen && "border-primary/50 bg-primary/5",
                )}
              >
                <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="truncate">{o.label}</span>
                  {o.hint && <span className="text-xs text-muted-foreground">{o.hint}</span>}
                </span>
                <Check className={cn("mt-0.5 size-4 shrink-0 text-primary", !chosen && "invisible")} aria-hidden="true" />
              </button>
            )
          })}
        </div>
        <p className="text-xs text-muted-foreground">{t("audioInput.interpreterOnly")}</p>
      </DialogContent>
    </Dialog>
  )
}
