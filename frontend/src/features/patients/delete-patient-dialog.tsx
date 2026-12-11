import { Trash2 } from "lucide-react"
import { useState } from "react"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Spinner } from "@/components/ui/spinner"
import { api } from "@/lib/api"
import { toast } from "@/lib/toast"
import { cn } from "@/lib/utils"

import { isSessionPatient, removeSessionPatient } from "./session-patients"

interface Deleted {
  appointments: number
  calls: number
  filesRemoved: number
  filesLeft: number
  eventsRemoved: number
  eventsLeft: number
}

/**
 * Deletes the patient and everything about them: visits (prescriptions, reports), calls, intake
 * recordings and calendar events. Any clinic staff member may. A patient who declined consent
 * lives only in this tab, so they are simply dropped from it.
 */
async function deletePatient(id: string): Promise<Deleted | null> {
  if (isSessionPatient(id)) {
    removeSessionPatient(id)
    return null
  }
  return (await api(`/patients/${id}`, { method: "DELETE" })).json()
}

export function DeletePatientButton({ patientId, patientName, onDeleted, className }: {
  patientId: string
  patientName: string
  onDeleted: () => void
  className?: string
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [deleting, setDeleting] = useState(false)

  const confirm = async () => {
    setDeleting(true)
    try {
      const gone = await deletePatient(patientId)
      toast.success(t("deletePatient.done", { name: patientName }))
      if (gone && (gone.filesLeft || gone.eventsLeft)) {
        toast.error(t("deletePatient.leftovers", { files: gone.filesLeft, events: gone.eventsLeft }))
      }
      setOpen(false)
      onDeleted()
    } catch (err) {
      toast.error(t("deletePatient.error", { message: (err as Error).message }))
      setDeleting(false)
    }
  }

  return (
    <>
      <Button size="sm" variant="outline" className={cn("text-destructive", className)} onClick={() => setOpen(true)}>
        <Trash2 />
        {t("deletePatient.button")}
      </Button>
      <Dialog open={open} onOpenChange={(next) => !deleting && setOpen(next)}>
        <DialogContent className="gap-4 sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("deletePatient.title", { name: patientName })}</DialogTitle>
            <DialogDescription>{t("deletePatient.what")}</DialogDescription>
          </DialogHeader>
          <p className="text-sm font-medium text-destructive">{t("deletePatient.undo")}</p>
          <DialogFooter>
            <Button variant="outline" size="sm" disabled={deleting} onClick={() => setOpen(false)}>
              {t("common.cancel")}
            </Button>
            <Button variant="destructive" size="sm" disabled={deleting} onClick={() => void confirm()}>
              {deleting ? <Spinner size={null} className="text-current" /> : <Trash2 />}
              {t("deletePatient.confirm", { name: patientName })}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
