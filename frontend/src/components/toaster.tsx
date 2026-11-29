import { useEffect } from "react"
import { useTranslation } from "react-i18next"

import { AnimatedToastStack, useAnimatedToastStack } from "@/components/motion/animated-toast-stack"
import { registerToaster } from "@/lib/toast"

/** The one toast stack for the whole app (top-right, clear of the voice orbs at the bottom). */
export function Toaster() {
  const { t } = useTranslation()
  const { toasts, showToast, updateToast, dismissToast } = useAnimatedToastStack({ limit: 6 })

  useEffect(() => {
    registerToaster({ show: showToast, update: updateToast, dismiss: dismissToast })
    return () => registerToaster(null)
  }, [showToast, updateToast, dismissToast])

  return (
    <AnimatedToastStack
      toasts={toasts}
      onDismiss={dismissToast}
      position="top-right"
      placement="fixed"
      dismissLabel={t("common.dismiss")}
    />
  )
}
