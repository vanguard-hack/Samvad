import { Tabs as TabsPrimitive } from "@base-ui/react/tabs"
import { cn } from "cn"

const Tabs = TabsPrimitive.Root

function TabsList({ className, ...props }: TabsPrimitive.List.Props) {
  return <TabsPrimitive.List data-slot="tabs-list" className={cn("flex w-fit max-w-full gap-1 overflow-x-auto rounded-lg bg-muted p-1", className)} {...props} />
}

function TabsTab({ className, ...props }: TabsPrimitive.Tab.Props) {
  return (
    <TabsPrimitive.Tab
      data-slot="tabs-tab"
      className={cn(
        "rounded-md px-3 py-1 text-sm whitespace-nowrap text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 data-active:bg-background data-active:font-medium data-active:text-foreground data-active:shadow-xs",
        className,
      )}
      {...props}
    />
  )
}

/** Kept mounted while hidden, so unsaved typing survives switching tabs. */
function TabsPanel({ className, ...props }: TabsPrimitive.Panel.Props) {
  return <TabsPrimitive.Panel keepMounted data-slot="tabs-panel" className={cn("min-w-0 outline-none data-hidden:hidden", className)} {...props} />
}

export { Tabs, TabsList, TabsPanel, TabsTab }
