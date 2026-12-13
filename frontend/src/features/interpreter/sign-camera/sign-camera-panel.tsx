import { CameraOff, Delete, Eraser, Space } from "lucide-react"
import { useEffect, useRef } from "react"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import { Tabs, TabsList, TabsTab } from "@/components/ui/tabs"
import { cn } from "@/lib/utils"

import { SIGN_MODES, type SignMode, type useSignRecognition } from "./use-sign-recognition"

/**
 * The deaf patient's camera: what it sees (mirrored, like a mirror, for the patient), what the
 * service is reading right now, and the controls for the sentence (Words / Letters / Numbers,
 * undo, space, clear). Frames go to the service unmirrored, from the hook.
 */
export function SignCameraPanel({ sign, className }: { sign: ReturnType<typeof useSignRecognition>; className?: string }) {
  const { t } = useTranslation()
  const video = useRef<HTMLVideoElement>(null)
  const { status, stream, reading, mode, setMode } = sign

  useEffect(() => {
    if (video.current) video.current.srcObject = stream
  }, [stream])

  const live = status === "live"
  // Nothing to show but a message: off, not set up, refused, or connecting.
  const message = status === "live" ? null : t(`interpreter.signCamera.status.${status}`)

  return (
    <div className={cn("flex min-h-0 flex-col gap-2 overflow-hidden rounded-xl border bg-card p-2", className)}>
      <div className="relative min-h-0 flex-1 overflow-hidden rounded-lg bg-muted">
        <video ref={video} autoPlay playsInline muted className={cn("size-full -scale-x-100 object-cover", !stream && "hidden")} />
        {message && (
          <div role="status" aria-live="polite" className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-4 text-center text-sm text-muted-foreground">
            {(status === "off" || status === "cameraDenied" || status === "unreachable" || status === "notConfigured") && <CameraOff className="size-6" aria-hidden="true" />}
            <p className={cn(stream && "rounded-md bg-background/80 px-2 py-1")}>{message}</p>
          </div>
        )}
        {live && (
          <p aria-live="polite" className="absolute inset-x-2 bottom-2 truncate rounded-md bg-background/80 px-2 py-1 text-center text-sm">
            {reading.recording ? t("interpreter.signCamera.recording") : reading.guess || (reading.hand ? "…" : t("interpreter.signCamera.noHand"))}
          </p>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Tabs value={mode} onValueChange={(value) => setMode(value as SignMode)}>
          <TabsList aria-label={t("interpreter.signCamera.mode")}>
            {SIGN_MODES.map((m) => (
              <TabsTab key={m} value={m}>
                {t(`interpreter.signCamera.modes.${m}`)}
              </TabsTab>
            ))}
          </TabsList>
        </Tabs>
        <div className="flex gap-1">
          <Button variant="ghost" size="icon-sm" disabled={!live} onClick={sign.backspace} aria-label={t("interpreter.signCamera.undo")} title={t("interpreter.signCamera.undo")}>
            <Delete />
          </Button>
          <Button variant="ghost" size="icon-sm" disabled={!live} onClick={sign.space} aria-label={t("interpreter.signCamera.space")} title={t("interpreter.signCamera.space")}>
            <Space />
          </Button>
          <Button variant="ghost" size="icon-sm" disabled={!live} onClick={sign.clear} aria-label={t("interpreter.signCamera.clear")} title={t("interpreter.signCamera.clear")}>
            <Eraser />
          </Button>
        </div>
      </div>
    </div>
  )
}
