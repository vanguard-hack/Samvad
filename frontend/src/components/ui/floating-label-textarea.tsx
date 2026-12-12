// Textarea with a floating label, after shadcn.io's "Textarea with floating label" example
// (shadcn.io/examples/textarea-with-floating-label): the label sits inside the box at the top and
// shrinks upward once the box has focus or text; it has no fill, so it always matches the box.
// Don't pass `placeholder`: the empty placeholder is what tells the label the box is empty.
import * as React from "react"
import { cn } from "cn"

import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"

type Props = React.ComponentProps<typeof Textarea> & { label: React.ReactNode; containerClassName?: string }

function FloatingLabelTextarea({ id, label, className, containerClassName, ...props }: Props) {
  return (
    <div className={cn("relative w-full", containerClassName)}>
      <Textarea id={id} placeholder=" " className={cn("peer pt-[1.125rem]", className)} {...props} />
      <Label
        htmlFor={id}
        className="pointer-events-none absolute start-2.5 top-1 max-w-[calc(100%-1.25rem)] truncate font-normal text-muted-foreground text-xs transition-all peer-placeholder-shown:top-2 peer-placeholder-shown:text-sm peer-focus:top-1 peer-focus:text-xs"
      >
        {label}
      </Label>
    </div>
  )
}

export { FloatingLabelTextarea }
