import { FileText } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/lib/toast"

import { previewReadbackCall, startReadbackCall, type ReadbackPlan, type ReadbackTarget } from "./voice-api"

/**
 * "Call with prescription": shows exactly what the call will read (the patient's current approved
 * prescription: drug, dose, timing, duration, in words) and the identity question, then places the
 * call. Anything the patient asks is not answered on the call; it comes back to the patient page.
 */
export function ReadbackCallButton({ target, size = "sm", variant = "outline" }: {
  target: ReadbackTarget
  size?: "xs" | "sm"
  variant?: "outline" | "default"
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button size={size} variant={variant} onClick={() => setOpen(true)}>
        <FileText />
        {t("voice.readback.button")}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] gap-4 overflow-y-auto sm:max-w-lg">
          {open && <ReadbackCallForm target={target} onDone={() => setOpen(false)} />}
        </DialogContent>
      </Dialog>
    </>
  )
}

export function ReadbackCallForm({ target, onDone, onPlaced }: { target: ReadbackTarget; onDone: () => void; onPlaced?: () => void }) {
  const { t, i18n } = useTranslation()
  const [plan, setPlan] = useState<ReadbackPlan | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const [calling, setCalling] = useState(false)
  const requestId = useRef(crypto.randomUUID())  // one id per dialog: a double click places one call

  const targetKey = JSON.stringify(target)
  useEffect(() => {
    const controller = new AbortController()
    previewReadbackCall(JSON.parse(targetKey) as ReadbackTarget, controller.signal)
      .then(setPlan)
      .catch((err) => !controller.signal.aborted && setFailed((err as Error).message))
    return () => controller.abort()
  }, [targetKey])

  const call = async () => {
    setCalling(true)
    try {
      const placed = await startReadbackCall({ ...target, requestId: requestId.current })
      if (placed.status === "blocked") toast.error(t("voice.readback.blocked", { reason: placed.blockedReason ?? "" }))
      else toast.success(t(placed.mode === "dry_run" ? "voice.readback.dryRun" : "voice.readback.placed"))
      onPlaced?.()
      onDone()
    } catch (err) {
      toast.error(t("voice.readback.error", { message: (err as Error).message }))
      setCalling(false)
    }
  }

  const approved = plan?.approvedOn
    ? new Date(`${plan.approvedOn}T00:00:00`).toLocaleDateString(i18n.language, { day: "numeric", month: "short", year: "numeric" })
    : null
  return (
    <>
      <DialogHeader>
        <DialogTitle>{t("voice.readback.title", { name: plan?.patientName ?? "" })}</DialogTitle>
        <DialogDescription>{t("voice.readback.hint")}</DialogDescription>
      </DialogHeader>

      {failed ? (
        <p role="alert" className="text-sm text-danger">{failed}</p>
      ) : !plan ? (
        <Skeleton className="h-28 w-full" />
      ) : (
        <div className="flex flex-col gap-3 text-sm">
          {plan.prescriptionId && approved && (
            <p className="text-muted-foreground">
              {t("voice.readback.which", { doctor: plan.doctorName ?? "—", date: approved, version: plan.prescriptionVersion, count: plan.medicineCount })}
            </p>
          )}
          {plan.message && (
            <div className="flex flex-col gap-1.5">
              <h3 className="text-xs text-muted-foreground">{t("voice.readback.whatItSays")}</h3>
              <p lang={plan.language} className="rounded-md border bg-muted/40 px-3 py-2">
                <span className="block text-muted-foreground">{plan.identityQuestion}</span>
                <span className="mt-1 block">{plan.message}</span>
                <span className="mt-1 block text-muted-foreground">{plan.question}</span>
              </p>
              <p className="text-xs text-muted-foreground">{t("voice.readback.questionsGo")}</p>
            </div>
          )}
          {plan.problem && <p className="rounded-md border border-caution/40 bg-caution-soft px-3 py-2 text-caution">{plan.problem}</p>}
        </div>
      )}

      <DialogFooter>
        <Button variant="outline" size="sm" onClick={onDone}>
          {t("voice.booking.cancel")}
        </Button>
        <Button size="sm" disabled={!plan || !!plan.problem || calling} onClick={() => void call()}>
          {calling ? <Spinner size={null} className="text-current" /> : <FileText />}
          {t("voice.readback.call")}
        </Button>
      </DialogFooter>
    </>
  )
}
