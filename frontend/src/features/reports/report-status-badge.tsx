import { useTranslation } from "react-i18next"

import { Badge } from "@/components/ui/badge"
import type { ReportStatus } from "@/features/reports/reports-api"

const STYLE: Record<ReportStatus, string> = {
  draft: "border-caution/40 bg-caution-soft text-caution",
  approved: "border-primary/40 text-primary",
  frozen: "border-success/40 text-success",
}

export function ReportStatusBadge({ status }: { status: ReportStatus }) {
  const { t } = useTranslation()
  return (
    <Badge variant="outline" className={STYLE[status]}>
      {t(`report.status.${status}`)}
    </Badge>
  )
}
