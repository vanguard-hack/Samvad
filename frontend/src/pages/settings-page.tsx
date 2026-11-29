import { Loader2, RotateCcw, Volume2 } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import { Field, FieldContent, FieldDescription, FieldGroup, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { LanguageSelect } from "@/features/interpreter/language-select"
import {
  CUSTOM_PAUSE,
  DEFAULT_SPEECH_SETTINGS,
  NOISE,
  PAUSES,
  setSpeechSettings,
  SPEEDS,
  useSpeechSettings,
  validCustomPause,
  VOICES,
  VOLUMES,
  type SpeechSettings,
} from "@/features/settings/speech-settings"
import { getLanguage } from "@/i18n/languages"
import { speak } from "@/lib/api"

type Option = { value: string; label: string }

/** One setting: label and help text on the left, its control on the right. */
function Setting({ id, label, hint, children }: { id: string; label: string; hint: string; children: React.ReactNode }) {
  return (
    <Field orientation="responsive">
      <FieldContent>
        <FieldLabel htmlFor={id}>{label}</FieldLabel>
        <FieldDescription>{hint}</FieldDescription>
      </FieldContent>
      <div className="flex items-start gap-2">{children}</div>
    </Field>
  )
}

/** A setting chosen from a short list. */
function Choice({
  id,
  value,
  options,
  onChange,
}: {
  id: string
  value: string
  options: Option[]
  onChange: (value: string) => void
}) {
  return (
    <Select value={value} onValueChange={(v) => v && onChange(v as string)} items={options}>
      <SelectTrigger id={id} size="sm" className="w-52 data-[size=sm]:rounded-[5px]">
        <SelectValue />
      </SelectTrigger>
      <SelectContent className="max-h-72">
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

/** The pause typed in by hand, in seconds; saved as soon as it is a valid number. */
function CustomPause({ value, onChange }: { value: number; onChange: (seconds: number) => void }) {
  const { t } = useTranslation()
  const [text, setText] = useState(String(value))
  const valid = validCustomPause(text) !== null
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-1.5">
        <Input
          id="settings-custom-pause"
          type="number"
          inputMode="decimal"
          min={CUSTOM_PAUSE.min}
          max={CUSTOM_PAUSE.max}
          step={CUSTOM_PAUSE.step}
          value={text}
          onChange={(e) => {
            setText(e.target.value)
            const seconds = validCustomPause(e.target.value)
            if (seconds !== null) onChange(seconds)
          }}
          // Leaving the box with a bad value shows the last good one again.
          onBlur={() => setText(String(value))}
          aria-invalid={!valid}
          aria-label={t("settings.customPause")}
          aria-describedby={valid ? undefined : "settings-custom-pause-error"}
          className="h-7 w-16 rounded-[5px]"
        />
        <span className="text-xs text-muted-foreground">{t("settings.seconds")}</span>
      </div>
      {!valid && (
        <p id="settings-custom-pause-error" role="alert" className="text-xs text-destructive">
          {t("settings.customPauseError", { min: CUSTOM_PAUSE.min, max: CUSTOM_PAUSE.max })}
        </p>
      )}
    </div>
  )
}

/** A card of related settings. */
function Section({ legend, hint, children }: { legend: string; hint: string; children: React.ReactNode }) {
  return (
    <div className="rounded-xl border bg-card p-4">
      <FieldSet>
        <FieldLegend>{legend}</FieldLegend>
        <FieldDescription className="-mt-3">{hint}</FieldDescription>
        <FieldGroup className="gap-4">{children}</FieldGroup>
      </FieldSet>
    </div>
  )
}

const title = (name: string) => name.charAt(0).toUpperCase() + name.slice(1)

/**
 * The few settings a doctor needs to adjust (Sarvam has many more): the doctor's language for the
 * interpreter and how long it waits before speaking; Samvad's voice, speed and volume; and
 * noisy-room mode for the microphone. Saved on this device.
 */
export function SettingsPage() {
  const { t, i18n } = useTranslation()
  const settings = useSpeechSettings()
  const [sample, setSample] = useState<"idle" | "loading" | "playing" | "error">("idle")
  const audio = useRef<HTMLAudioElement | null>(null)

  const stopSample = () => {
    if (audio.current) {
      audio.current.pause()
      URL.revokeObjectURL(audio.current.src)
      audio.current = null
    }
  }
  useEffect(() => stopSample, [])

  const update = (patch: Partial<SpeechSettings>) => {
    stopSample()
    setSample("idle")
    setSpeechSettings(patch)
  }

  // A short sentence in the interface language, spoken with the current settings.
  const playSample = async () => {
    stopSample()
    setSample("loading")
    const base = i18n.language.split("-")[0]
    const language = getLanguage(base).voice ? base : "en"
    try {
      const blob = await speak(t("settings.sample"), language)
      const el = new Audio(URL.createObjectURL(blob))
      audio.current = el
      el.onended = () => setSample("idle")
      await el.play()
      setSample("playing")
    } catch {
      setSample("error")
    }
  }

  const keys = <T extends object>(o: T) => Object.keys(o) as (keyof T & string)[]
  const speeds = keys(SPEEDS).map((k) => ({ value: k, label: t(`settings.speeds.${k}`) }))
  const volumes = keys(VOLUMES).map((k) => ({ value: k, label: t(`settings.volumes.${k}`) }))
  const pauses = [...keys(PAUSES), "custom" as const].map((k) => ({ value: k, label: t(`settings.pauses.${k}`) }))
  const noises = keys(NOISE).map((k) => ({ value: k, label: t(`settings.noises.${k}`) }))
  const voices: Option[] = VOICES.map((v) => ({
    value: v,
    label: v === DEFAULT_SPEECH_SETTINGS.voice ? `${title(v)} (${t("settings.default")})` : title(v),
  }))
  const isDefault = (Object.keys(DEFAULT_SPEECH_SETTINGS) as (keyof SpeechSettings)[]).every(
    (k) => settings[k] === DEFAULT_SPEECH_SETTINGS[k],
  )
  // Until the doctor picks one, the interpreter starts in the interface language.
  const doctorLanguage = getLanguage(settings.doctorLanguage || i18n.language).code

  return (
    <section className="mx-auto flex w-full max-w-2xl flex-col gap-4 px-4 py-6">
      <div className="flex items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="text-lg font-semibold">{t("settings.title")}</h1>
          <p className="text-sm text-muted-foreground">{t("settings.hint")}</p>
        </div>
        <Button variant="ghost" size="xs" className="text-muted-foreground" disabled={isDefault} onClick={() => update(DEFAULT_SPEECH_SETTINGS)}>
          <RotateCcw />
          {t("settings.reset")}
        </Button>
      </div>

      <Section legend={t("settings.interpreterSection")} hint={t("settings.interpreterSectionHint")}>
        <Setting id="settings-doctor-language" label={t("settings.doctorLanguage")} hint={t("settings.doctorLanguageHint")}>
          <LanguageSelect id="settings-doctor-language" value={doctorLanguage} onChange={(code) => code && update({ doctorLanguage: code })} />
        </Setting>
        <Setting id="settings-pause" label={t("settings.pause")} hint={t("settings.pauseHint")}>
          <Choice id="settings-pause" value={settings.pause} options={pauses} onChange={(v) => update({ pause: v as SpeechSettings["pause"] })} />
          {settings.pause === "custom" && <CustomPause value={settings.customPause} onChange={(customPause) => update({ customPause })} />}
        </Setting>
      </Section>

      <Section legend={t("settings.voiceSection")} hint={t("settings.voiceSectionHint")}>
        <Setting id="settings-voice" label={t("settings.voice")} hint={t("settings.voiceHint")}>
          <Choice id="settings-voice" value={settings.voice} options={voices} onChange={(v) => update({ voice: v as SpeechSettings["voice"] })} />
          <Button
            variant="outline"
            size="icon-sm"
            onClick={() => void playSample()}
            disabled={sample === "loading"}
            aria-label={t("settings.playSample")}
            title={t("settings.playSample")}
          >
            {sample === "loading" ? <Loader2 className="animate-spin" /> : <Volume2 />}
          </Button>
        </Setting>
        {sample === "error" && (
          <p role="alert" className="-mt-2 text-xs text-destructive">
            {t("settings.sampleError")}
          </p>
        )}
        <Setting id="settings-speed" label={t("settings.speed")} hint={t("settings.speedHint")}>
          <Choice id="settings-speed" value={settings.speed} options={speeds} onChange={(v) => update({ speed: v as SpeechSettings["speed"] })} />
        </Setting>
        <Setting id="settings-volume" label={t("settings.volume")} hint={t("settings.volumeHint")}>
          <Choice id="settings-volume" value={settings.volume} options={volumes} onChange={(v) => update({ volume: v as SpeechSettings["volume"] })} />
        </Setting>
      </Section>

      <Section legend={t("settings.micSection")} hint={t("settings.micSectionHint")}>
        <Setting id="settings-noise" label={t("settings.noise")} hint={t("settings.noiseHint")}>
          <Choice id="settings-noise" value={settings.noise} options={noises} onChange={(v) => update({ noise: v as SpeechSettings["noise"] })} />
        </Setting>
      </Section>
    </section>
  )
}
