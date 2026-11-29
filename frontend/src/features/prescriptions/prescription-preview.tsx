import { CheckCircle2, Download, ExternalLink } from "lucide-react"
import { useEffect, useState } from "react"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import { LIMITS, prescriptionPdf, type Prescription } from "@/features/prescriptions/prescriptions-api"
import { errorText } from "@/features/reports/reports-api"
import { SkeletonText } from "@/components/loading-skeletons"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/lib/toast"
import { FloatingLabelInput } from "@/components/ui/floating-label-input"

type Props = {
  appointmentId: string
  prescription: Prescription
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Approves with the doctor's initials; rejects with the server's message. */
  onApprove: (initials: string) => Promise<void>
}

/** The printable prescription as it will be handed over, with approval under it. */
export function PrescriptionPreview({ appointmentId, prescription, open, onOpenChange, onApprove }: Props) {
  const { t } = useTranslation()
  const [url, setUrl] = useState<string | null>(null)
  const [pdfFailed, setPdfFailed] = useState(false)
  const [initials, setInitials] = useState("")
  const [reviewed, setReviewed] = useState(false)
  const [busy, setBusy] = useState(false)
  const approved = prescription.status === "approved"

  // The file of this exact version; a new version or status loads it again.
  useEffect(() => {
    if (!open) return
    let current: string | null = null
    let cancelled = false
    prescriptionPdf(appointmentId)
      .then((blob) => {
        if (cancelled) return
        current = URL.createObjectURL(blob)
        setUrl(current)
      })
      .catch((err) => {
        if (cancelled) return
        setPdfFailed(true) // no endless skeleton: the toast says why
        toast.error(errorText(err))
      })
    return () => {
      cancelled = true
      setUrl(null)
      setPdfFailed(false)
      if (current) URL.revokeObjectURL(current)
    }
  }, [open, appointmentId, prescription.version, prescription.status])

  const change = (next: boolean) => {
    if (busy) return
    if (!next) {
      setReviewed(false)
    }
    onOpenChange(next)
  }
  const approve = async () => {
    setBusy(true)
    try {
      await onApprove(initials.trim())
      setReviewed(false)
    } catch (err) {
      toast.error(errorText(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={change}>
      <DialogContent className="flex max-h-[94vh] flex-col gap-3 sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>{t("prescription.preview.title")}</DialogTitle>
          <DialogDescription>{t(approved ? "prescription.preview.approvedHint" : "prescription.preview.hint")}</DialogDescription>
        </DialogHeader>
        <div className="min-h-72 flex-1 overflow-hidden rounded-md border bg-muted/40">
          {url ? (
            <iframe src={url} title={t("prescription.preview.title")} className="h-[60vh] w-full" />
          ) : (
            !pdfFailed && <SkeletonText lines={10} className="h-72 gap-3 p-6" />
          )}
        </div>
        {!approved && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-md border p-3">
            <Label className="flex min-w-60 flex-1 items-start gap-2 font-normal">
              <Checkbox checked={reviewed} disabled={busy || !url} onCheckedChange={(on) => setReviewed(!!on)} />
              <span>{t("prescription.preview.reviewed")}</span>
            </Label>
            <div className="flex items-center gap-2">
              <FloatingLabelInput label={t("prescription.preview.initials")} id="rx-initials" className="w-24" maxLength={LIMITS.initials} value={initials} disabled={busy} onChange={(e) => setInitials(e.target.value)} />
            </div>
          </div>
        )}
        <DialogFooter className="flex-wrap">
          {url && (
            <>
              <Button variant="ghost" size="sm" nativeButton={false} render={<a href={url} target="_blank" rel="noreferrer" />}>
                <ExternalLink />
                {t("prescription.preview.newTab")}
              </Button>
              <Button variant="outline" size="sm" nativeButton={false} render={<a href={url} download={`${appointmentId}-prescription.pdf`} />}>
                <Download />
                {t(approved ? "prescription.download" : "prescription.downloadDraft")}
              </Button>
            </>
          )}
          {!approved && (
            <Button size="sm" disabled={busy || !url || !reviewed || !initials.trim()} onClick={() => void approve()}>
              {busy ? <Spinner size={null} className="text-current" /> : <CheckCircle2 />}
              {t("prescription.approve")}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
