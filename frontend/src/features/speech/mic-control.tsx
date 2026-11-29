// The interpreter's mic button, Google Meet style: hovering it (or focusing it with the keyboard)
// grows a grey pill out to its left with an up arrow inside, which opens the microphone menu. The
// mic button itself stays put. On touch screens, which can't hover, the pill is always open.
import { ChevronUp, Mic, MonitorSpeaker, Square } from "lucide-react"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import { AudioInputMenu } from "@/features/speech/audio-input-menu"

type Props = {
  active: boolean
  deviceAudio: boolean
  startDisabled: boolean
  onStart: () => void
  onEnd: () => void
}

export function MicControl({ active, deviceAudio, startDisabled, onStart, onEnd }: Props) {
  const { t } = useTranslation()
  return (
    <div className="group relative flex items-center">
      <span
        aria-hidden="true"
        className="absolute end-[-4px] top-1/2 h-[56px] w-[56px] -translate-y-1/2 rounded-full bg-muted opacity-0 transition-[width,opacity] duration-200 ease-out group-focus-within:w-[92px] group-focus-within:opacity-100 group-hover:w-[92px] group-hover:opacity-100 group-has-data-popup-open:w-[92px] group-has-data-popup-open:opacity-100 [@media(hover:none)]:w-[92px] [@media(hover:none)]:opacity-100"
      />
      <AudioInputMenu
        disabled={active}
        trigger={
          <Button
            variant="ghost"
            size="icon"
            className="absolute end-[52px] top-1/2 z-10 size-[32px] -translate-y-1/2 rounded-full text-muted-foreground opacity-0 transition-opacity duration-200 group-focus-within:opacity-100 group-hover:opacity-100 hover:bg-foreground/10 data-popup-open:opacity-100 [@media(hover:none)]:opacity-100"
            aria-label={t("audioInput.choose")}
            title={active ? t("audioInput.lockedHint") : t("audioInput.choose")}
          >
            <ChevronUp />
          </Button>
        }
      />
      {active ? (
        <Button
          variant="destructive"
          size="icon"
          className="relative z-10 size-[48px] rounded-full [&_svg:not([class*='size-'])]:size-5"
          onClick={onEnd}
          aria-label={t("interpreter.end")}
          title={t("interpreter.end")}
        >
          <Square />
        </Button>
      ) : (
        <Button
          size="icon"
          className="relative z-10 size-[48px] rounded-full [&_svg:not([class*='size-'])]:size-5"
          onClick={onStart}
          disabled={startDisabled}
          aria-label={t("interpreter.start")}
          title={t("interpreter.start")}
        >
          {deviceAudio ? <MonitorSpeaker /> : <Mic />}
        </Button>
      )}
    </div>
  )
}
