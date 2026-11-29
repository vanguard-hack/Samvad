import { useMemo } from "react"
import { useTranslation } from "react-i18next"

import type { DataTableLabels } from "@/components/data-table/data-table"

/** The Spectrum data table's built-in text, in the interface language. */
export function useDataTableLabels(): DataTableLabels {
  const { t } = useTranslation()
  return useMemo(
    () => ({
      search: t("table.search"),
      clearSearch: t("table.clearSearch"),
      filterRows: t("table.filterRows"),
      all: t("table.all"),
      actions: t("table.actions"),
      copy: t("table.copy"),
      copied: t("table.copied"),
      clearSelection: t("table.clearSelection"),
      pagination: t("table.pagination"),
      previousPage: t("table.previousPage"),
      nextPage: t("table.nextPage"),
      loadingRows: t("table.loadingRows"),
      noMatches: t("table.noMatches"),
      noMatchesHint: t("table.noMatchesHint"),
      empty: t("table.empty"),
      emptyHint: t("table.emptyHint"),
      clearFilters: t("table.clearFilters"),
      range: (start, end, total) => t("table.range", { start, end, total }),
      rows: (count) => t("table.rows", { count }),
      selected: (count) => t("table.selected", { count }),
    }),
    [t],
  )
}
