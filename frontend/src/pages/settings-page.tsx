import { RotateCcw } from "lucide-react"
import { useState } from "react"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Field, FieldContent, FieldDescription, FieldGroup, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field"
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
  VOLUMES,
  type SpeechSettings,
} from "@/features/settings/speech-settings"
import { getLanguage } from "@/i18n/languages"
import { FloatingLabelInput } from "@/components/ui/floating-label-input"
import { VoicePicker } from "@/features/settings/voice-picker"
import { ShortcutRecorder } from "@/features/settings/shortcut-recorder"
import { AudioInputSelect } from "@/features/speech/audio-input-menu"
import { useAuth } from "@/auth/auth-provider"
import { APP_LANGUAGES, preferredLanguage, savePreferredLanguage } from "@/features/settings/app-language"
import { useIsMobile } from "@/hooks/use-mobile"
import { toast } from "@/lib/toast"
import { cn } from "@/lib/utils"

type Option = { value: string; label: string }

/** Phones: every dropdown narrower, taller and in larger type, easy to read and tap. */
const PHONE_CONTROL =
  "max-md:w-48 max-md:h-11 max-md:data-[size=sm]:h-11 max-md:rounded-lg max-md:data-[size=sm]:rounded-lg max-md:text-base"

/** "" (no preference) can't be a Select value, so the list uses this key for it. */
const NO_PREFERENCE = "none"

/** The doctor's preferred app language, saved on their account and used at every sign-in. */
function AppLanguageChoice({ id }: { id: string }) {
  const { t } = useTranslation()
  const { user } = useAuth()
  const saved = preferredLanguage(user)
  // Shown at once; the account catches up when Supabase confirms.
  const [picked, setPicked] = useState<string | null>(null)
  const value = picked ?? saved
  const options = [
    { value: NO_PREFERENCE, label: t("settings.appLanguageNone") },
    ...APP_LANGUAGES.map((l) => ({ value: l.code, label: l.englishName })),
  ]
  const choose = (next: string) => {
    const code = next === NO_PREFERENCE ? "" : next
    setPicked(code)
    savePreferredLanguage(code)
      .catch(() => toast.error(t("settings.appLanguageError")))
      .finally(() => setPicked(null))
  }
  return <Choice id={id} value={value || NO_PREFERENCE} options={options} onChange={choose} />
}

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
      <SelectTrigger id={id} size="sm" className={cn("w-52 data-[size=sm]:rounded-[5px]", PHONE_CONTROL)}>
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
        <FloatingLabelInput
          id="settings-custom-pause"
          label={t("settings.customPause")}
          containerClassName="w-36"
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
          aria-describedby={valid ? undefined : "settings-custom-pause-error"}
        />
      </div>
      {!valid && (
        <p id="settings-custom-pause-error" role="alert" className="text-xs text-destructive">
          {t("settings.customPauseError", { min: CUSTOM_PAUSE.min, max: CUSTOM_PAUSE.max })}
        </p>
      )}
    </div>
  )
}

/** A card of related settings. Phones: no card, the section runs edge to edge with a full-width line under it. */
function Section({ legend, hint, children }: { legend: string; hint: string; children: React.ReactNode }) {
  return (
    <div className="rounded-xl border bg-card p-4 max-md:rounded-none max-md:border-0 max-md:border-b max-md:border-border max-md:bg-transparent max-md:px-4 max-md:py-6 max-md:last:border-b-0">
      <FieldSet>
        <FieldLegend>{legend}</FieldLegend>
        <FieldDescription className="-mt-3">{hint}</FieldDescription>
        <FieldGroup className="gap-4">{children}</FieldGroup>
      </FieldSet>
    </div>
  )
}


/**
 * The few settings a doctor needs to adjust (Sarvam has many more): the app language the doctor
 * signs in to (saved on their account); the doctor's language for the
 * interpreter and how long it waits before speaking; Samvad's voice, speed and volume;
 * where Samvad listens and noisy-room mode for the microphone; and the voice assistant's keyboard shortcut.
 * Everything but the app language is saved on this device.
 */
export function SettingsPage() {
  const { t, i18n } = useTranslation()
  const settings = useSpeechSettings()
  const update = (patch: Partial<SpeechSettings>) => setSpeechSettings(patch)
  const isMobile = useIsMobile()
  // Phones ask before putting every setting back to its default.
  const [confirmReset, setConfirmReset] = useState(false)
  const reset = () => update(DEFAULT_SPEECH_SETTINGS)

  const keys = <T extends object>(o: T) => Object.keys(o) as (keyof T & string)[]
  const speeds = keys(SPEEDS).map((k) => ({ value: k, label: t(`settings.speeds.${k}`) }))
  const volumes = keys(VOLUMES).map((k) => ({ value: k, label: t(`settings.volumes.${k}`) }))
  const pauses = [...keys(PAUSES), "custom" as const].map((k) => ({ value: k, label: t(`settings.pauses.${k}`) }))
  const noises = keys(NOISE).map((k) => ({ value: k, label: t(`settings.noises.${k}`) }))
  const isDefault = (Object.keys(DEFAULT_SPEECH_SETTINGS) as (keyof SpeechSettings)[]).every(
    (k) => settings[k] === DEFAULT_SPEECH_SETTINGS[k],
  )
  // Until the doctor picks one, the interpreter starts in the interface language.
  const doctorLanguage = getLanguage(settings.doctorLanguage || i18n.language).code

  return (
    // Phones: the whole page, no side margins; a big title and no subtitle, as on the other pages.
    <section className="mx-auto flex w-full max-w-2xl flex-col gap-4 px-4 py-6 max-md:gap-0 max-md:px-0 max-md:pt-4 max-md:pb-8">
      <div className="flex items-end justify-between gap-4 max-md:items-center max-md:border-b max-md:px-4 max-md:pb-4">
        <div className="flex flex-col gap-1">
          <h1 className="text-lg font-semibold max-md:text-[32px] max-md:leading-tight max-md:font-bold max-md:tracking-tight">{t("settings.title")}</h1>
          <p className="text-sm text-muted-foreground max-md:hidden">{t("settings.hint")}</p>
        </div>
        {/* Phones: just the icon (the label stays for screen readers and as a tooltip). */}
        <Button
          variant="ghost"
          size="xs"
          className="text-muted-foreground max-md:size-10 max-md:rounded-full max-md:px-0 max-md:[&_svg:not([class*='size-'])]:size-5"
          disabled={isDefault}
          onClick={() => (isMobile ? setConfirmReset(true) : reset())}
          title={t("settings.reset")}
        >
          <RotateCcw />
          <span className="max-md:sr-only">{t("settings.reset")}</span>
        </Button>
      </div>

      <Section legend={t("settings.appLanguageSection")} hint={t("settings.appLanguageSectionHint")}>
        <Setting id="settings-app-language" label={t("settings.appLanguage")} hint={t("settings.appLanguageHint")}>
          <AppLanguageChoice id="settings-app-language" />
        </Setting>
      </Section>

      <Section legend={t("settings.interpreterSection")} hint={t("settings.interpreterSectionHint")}>
        <Setting id="settings-doctor-language" label={t("settings.doctorLanguage")} hint={t("settings.doctorLanguageHint")}>
          <LanguageSelect
            id="settings-doctor-language"
            value={doctorLanguage}
            onChange={(code) => code && update({ doctorLanguage: code })}
            className={PHONE_CONTROL}
          />
        </Setting>
        <Setting id="settings-pause" label={t("settings.pause")} hint={t("settings.pauseHint")}>
          <Choice id="settings-pause" value={settings.pause} options={pauses} onChange={(v) => update({ pause: v as SpeechSettings["pause"] })} />
          {settings.pause === "custom" && <CustomPause value={settings.customPause} onChange={(customPause) => update({ customPause })} />}
        </Setting>
      </Section>

      <Section legend={t("settings.voiceSection")} hint={t("settings.voiceSectionHint")}>
        <Setting id="settings-voice" label={t("settings.voice")} hint={t("settings.voiceHint")}>
          {/* ElevenLabs-style picker: search, preview each voice from its orb, pick. */}
          <VoicePicker id="settings-voice" value={settings.voice} onValueChange={(voice) => update({ voice })} className={cn("w-60", PHONE_CONTROL)} />
        </Setting>
        <Setting id="settings-speed" label={t("settings.speed")} hint={t("settings.speedHint")}>
          <Choice id="settings-speed" value={settings.speed} options={speeds} onChange={(v) => update({ speed: v as SpeechSettings["speed"] })} />
        </Setting>
        <Setting id="settings-volume" label={t("settings.volume")} hint={t("settings.volumeHint")}>
          <Choice id="settings-volume" value={settings.volume} options={volumes} onChange={(v) => update({ volume: v as SpeechSettings["volume"] })} />
        </Setting>
      </Section>

      <Section legend={t("settings.micSection")} hint={t("settings.micSectionHint")}>
        <Setting id="settings-input" label={t("settings.input")} hint={t("audioInput.interpreterOnly")}>
          <AudioInputSelect id="settings-input" className={PHONE_CONTROL} />
        </Setting>
        <Setting id="settings-noise" label={t("settings.noise")} hint={t("settings.noiseHint")}>
          <Choice id="settings-noise" value={settings.noise} options={noises} onChange={(v) => update({ noise: v as SpeechSettings["noise"] })} />
        </Setting>
      </Section>

      {/* Phones have no keyboard, so no shortcut section. */}
      {!isMobile && (
        <Section legend={t("settings.shortcutSection")} hint={t("settings.shortcutSectionHint")}>
          <Setting id="settings-shortcut" label={t("settings.shortcut")} hint={t("settings.shortcutHint")}>
            <ShortcutRecorder id="settings-shortcut" value={settings.voiceShortcut} onChange={(voiceShortcut) => update({ voiceShortcut })} />
          </Setting>
        </Section>
      )}

      <Dialog open={confirmReset} onOpenChange={setConfirmReset}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{t("settings.resetConfirm.title")}</DialogTitle>
            <DialogDescription>{t("settings.resetConfirm.body")}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" className="h-11 text-base" onClick={() => setConfirmReset(false)}>
              {t("settings.resetConfirm.cancel")}
            </Button>
            <Button
              variant="destructive"
              className="h-11 text-base"
              onClick={() => {
                reset()
                setConfirmReset(false)
              }}
            >
              {t("settings.resetConfirm.confirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  )
}
