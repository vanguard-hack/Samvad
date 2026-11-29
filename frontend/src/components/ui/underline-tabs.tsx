// Underline tabs after BoardUI's Tabs (boardui.com/components/tabs): the strip sits on a 1px
// baseline; the selected tab's label turns primary blue and a 2px underline slides under it. Each
// tab takes an optional leading icon (16px) and a trailing count badge. Samvad change: built on
// Base UI Tabs (its Indicator slides the underline) instead of react-aria-components.
import { Tabs as TabsPrimitive } from "@base-ui/react/tabs"
import type { LucideIcon } from "lucide-react"
import type { ReactNode } from "react"

import { cn } from "@/lib/utils"

function Tabs({ className, ...props }: TabsPrimitive.Root.Props) {
  return <TabsPrimitive.Root className={cn("flex w-full flex-col gap-4", className)} {...props} />
}

function TabList({ className, children, ...props }: TabsPrimitive.List.Props) {
  return (
    <TabsPrimitive.List className={cn("relative flex w-full items-center gap-1 border-b", className)} {...props}>
      {children}
      <TabsPrimitive.Indicator
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-px left-(--active-tab-left) h-0.5 w-(--active-tab-width) bg-primary transition-[left,width] duration-200 ease-out"
      />
    </TabsPrimitive.List>
  )
}

function Tab({
  className,
  children,
  icon: Icon,
  count,
  ...props
}: TabsPrimitive.Tab.Props & { children?: ReactNode; icon?: LucideIcon; count?: ReactNode }) {
  return (
    <TabsPrimitive.Tab
      className={cn(
        "group/tab relative inline-flex cursor-pointer items-center gap-2.5 px-2.5 py-2 whitespace-nowrap outline-none transition-colors duration-150",
        "focus-visible:rounded-sm focus-visible:ring-2 focus-visible:ring-ring",
        "data-disabled:cursor-not-allowed data-disabled:opacity-50",
        className,
      )}
      {...props}
    >
      <span className="inline-flex items-center gap-1.5 text-sm text-foreground group-data-active/tab:font-medium group-data-active/tab:text-primary">
        {Icon && <Icon className="size-4 shrink-0" aria-hidden="true" />}
        {children}
      </span>
      {count != null && (
        <span className="inline-flex items-center justify-center rounded-sm bg-foreground/10 px-1 py-px text-xs font-medium whitespace-nowrap text-foreground opacity-50 group-data-active/tab:bg-primary/10 group-data-active/tab:text-primary group-data-active/tab:opacity-100">
          {count}
        </span>
      )}
    </TabsPrimitive.Tab>
  )
}

function TabPanel({ className, ...props }: TabsPrimitive.Panel.Props) {
  return <TabsPrimitive.Panel className={cn("outline-none focus-visible:rounded-sm focus-visible:ring-2 focus-visible:ring-ring", className)} {...props} />
}

export { Tabs, TabList, Tab, TabPanel }
