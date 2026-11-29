import { useTranslation } from "react-i18next"

import { Badge } from "@/components/ui/badge"

export function PrescriptionStatusBadge({ status }: { status: "draft" | "approved" | null | undefined }) {
  const { t } = useTranslation()
  const style = status === "approved" ? "border-success/40 text-success" : status ? "border-caution/40 bg-caution-soft text-caution" : "text-muted-foreground"
  return (
    <Badge variant="outline" className={style}>
      {t(`prescription.status.${status ?? "none"}`)}
    </Badge>
  )
}
