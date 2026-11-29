// Voice picker after ElevenLabs UI's Voice Picker (ui.elevenlabs.io/docs/components/voice-picker,
// MIT): an outline combobox that opens a searchable list; each voice has an orb that previews it
// on hover/click, its name, a "gender • style" line and a tick when chosen. Samvad changes: Sarvam
// voices instead of the ElevenLabs SDK; previews are spoken live by Sarvam (no preview files); the
// orbs are CSS in Samvad's blues, because a WebGL orb per row would pass the browser's WebGL context
// limit (and CSS also draws where WebGL is unavailable).
import { ChevronsUpDown, Pause, Play } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Spinner } from "@/components/ui/spinner"
import { VOICES, type SpeechSettings } from "@/features/settings/speech-settings"
import { VOICE_INFO } from "@/features/settings/voices"
import { getLanguage } from "@/i18n/languages"
import { speak } from "@/lib/api"
import { toast } from "@/lib/toast"
import { cn } from "@/lib/utils"

type Voice = SpeechSettings["voice"]

const title = (name: string) => name.charAt(0).toUpperCase() + name.slice(1)

/** A soft blue orb drawn with CSS; it turns while its voice plays (and slowly on the picker button). */
function ListOrb({ playing, slow = false }: { playing: boolean; slow?: boolean }) {
  return (
    <span aria-hidden="true" className="absolute inset-0 overflow-hidden rounded-full">
      <span
        className={cn(
          "absolute -inset-1/4 bg-[conic-gradient(from_0deg,#cfe2ff,#3f7be0,#16336e,#7fa8ef,#cfe2ff)] blur-[3px]",
          playing && "animate-spin [animation-duration:2.4s]",
          slow && "animate-spin [animation-duration:9s]",
        )}
      />
      <span className="absolute inset-0 rounded-full bg-[radial-gradient(circle_at_30%_25%,rgba(255,255,255,0.7),transparent_55%)]" />
    </span>
  )
}

type Props = {
  id?: string
  value: Voice
  onValueChange: (voice: Voice) => void
  className?: string
}

export function VoicePicker({ id, value, onValueChange, className }: Props) {
  const { t, i18n } = useTranslation()
  const [open, setOpen] = useState(false)
  const [hovered, setHovered] = useState<Voice | null>(null)
  const [playing, setPlaying] = useState<Voice | null>(null)
  const [loading, setLoading] = useState<Voice | null>(null)
  const audio = useRef<HTMLAudioElement | null>(null)
  const request = useRef<AbortController | null>(null)

  const stop = () => {
    request.current?.abort()
    request.current = null
    if (audio.current) {
      audio.current.pause()
      URL.revokeObjectURL(audio.current.src)
      audio.current = null
    }
    setPlaying(null)
    setLoading(null)
  }
  useEffect(() => stop, [])

  // A short sentence in the interface language, in that voice (with the chosen speed and volume).
  const preview = async (voice: Voice) => {
    const wasPlaying = playing === voice
    stop()
    if (wasPlaying) return
    const base = i18n.language.split("-")[0]
    const language = getLanguage(base).voice ? base : "en"
    const controller = new AbortController()
    request.current = controller
    setLoading(voice)
    try {
      const blob = await speak(t("settings.sample"), language, { speaker: voice, signal: controller.signal })
      if (controller.signal.aborted) return
      const el = new Audio(URL.createObjectURL(blob))
      audio.current = el
      el.onended = () => stop()
      await el.play()
      setPlaying(voice)
    } catch {
      if (!controller.signal.aborted) toast.error(t("settings.sampleError"))
    } finally {
      if (request.current === controller) setLoading(null)
    }
  }

  const describe = (voice: Voice) => {
    const info = VOICE_INFO[voice]
    return `${t(`settings.gender.${info.gender}`)} • ${t(`settings.voiceStyle.${info.style}`)}`
  }

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) stop()
      }}
    >
      <PopoverTrigger
        render={
          <Button
            id={id}
            variant="outline"
            role="combobox"
            aria-expanded={open}
            className={cn("w-full justify-between", className)}
          />
        }
      >
        <span className="flex items-center gap-2 overflow-hidden">
          <span className="relative size-6 shrink-0 overflow-visible">
            <ListOrb playing={false} slow />
          </span>
          <span className="truncate">
            {title(value)}
            {value === "ishita" && <span className="text-muted-foreground"> · {t("settings.defaultVoice")}</span>}
          </span>
        </span>
        <ChevronsUpDown className="ms-2 size-4 shrink-0 opacity-50" />
      </PopoverTrigger>
      <PopoverContent className="w-(--anchor-width) min-w-72 p-0" align="start">
        <Command>
          <CommandInput placeholder={t("settings.searchVoices")} />
          <CommandList className="max-h-72">
            <CommandEmpty>{t("settings.noVoice")}</CommandEmpty>
            <CommandGroup>
              {VOICES.map((voice) => {
                const info = VOICE_INFO[voice]
                const isPlaying = playing === voice
                return (
                  <CommandItem
                    key={voice}
                    value={voice}
                    keywords={[title(voice), t(`settings.gender.${info.gender}`), t(`settings.voiceStyle.${info.style}`)]}
                    data-checked={value === voice}
                    onSelect={() => onValueChange(voice)}
                    className="flex items-center gap-3"
                  >
                    <span
                      role="button"
                      tabIndex={-1}
                      aria-label={t(isPlaying ? "settings.stopPreview" : "settings.playPreview", { name: title(voice) })}
                      className="relative z-10 size-8 shrink-0 cursor-pointer overflow-visible"
                      onMouseEnter={() => setHovered(voice)}
                      onMouseLeave={() => setHovered((h) => (h === voice ? null : h))}
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.preventDefault()
                        e.stopPropagation()
                        void preview(voice)
                      }}
                    >
                      <ListOrb playing={isPlaying} />
                      {(hovered === voice || isPlaying || loading === voice) && (
                        <span className="pointer-events-none absolute inset-0 flex size-8 items-center justify-center rounded-full bg-black/40 backdrop-blur-sm">
                          {loading === voice ? (
                            <Spinner size={null} className="size-3 text-white" />
                          ) : isPlaying ? (
                            <Pause className="size-3 text-white" />
                          ) : (
                            <Play className="size-3 text-white" />
                          )}
                        </span>
                      )}
                    </span>
                    <span className="flex flex-1 flex-col gap-0.5">
                      <span className="font-medium">
                        {title(voice)}
                        {voice === "ishita" && <span className="font-normal text-muted-foreground"> · {t("settings.default")}</span>}
                      </span>
                      <span className="text-xs text-muted-foreground">{describe(voice)}</span>
                    </span>
                  </CommandItem>
                )
              })}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
