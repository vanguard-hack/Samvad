// Spectrum UI Floating Label Input (ui.spectrumhq.in/docs/floating-label-input, Apache 2.0).
// Samvad changes: inside the box the label has no fill, so it blends with the input (ours are
// tinted in dark mode); floated onto the border it takes `--floating-label-bg` (default: the page
// background), which cards, dialogs and sheets set to their own colour (index.css), to hide the line.
// A label too long for its box is cut off with an ellipsis instead of wrapping out of it. Inside the
// box the label starts where typed text does (10px in), with no extra padding.
// Don't pass `placeholder`: the empty placeholder is what lets the label sit inside the box.
import * as React from "react"
import { cn } from "cn"

import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"

export type InputProps = React.ComponentProps<typeof Input>

function FloatingInput({ className, ...props }: InputProps) {
  return <Input placeholder=" " className={cn("peer", className)} {...props} />
}

function FloatingLabel({ className, ...props }: React.ComponentProps<typeof Label>) {
  return (
    <Label
      className={cn(
        "peer-focus:secondary peer-focus:dark:secondary absolute inset-s-1.5 top-2 z-10 max-w-[calc(100%-0.75rem)] truncate whitespace-nowrap origin-left -translate-y-4 scale-75 transform bg-(--floating-label-bg,var(--background)) px-1 text-sm text-gray-500 duration-300 peer-placeholder-shown:top-1/2 peer-placeholder-shown:-translate-y-1/2 peer-placeholder-shown:scale-100 peer-placeholder-shown:bg-transparent peer-focus:top-2 peer-focus:-translate-y-4 peer-focus:scale-75 peer-focus:px-1 peer-focus:bg-(--floating-label-bg,var(--background)) peer-focus:rtl:left-auto peer-focus:rtl:translate-x-1/4 cursor-text",
        className,
      )}
      {...props}
    />
  )
}

type FloatingLabelInputProps = InputProps & { label?: React.ReactNode; containerClassName?: string }

function FloatingLabelInput({ id, label, containerClassName, ...props }: FloatingLabelInputProps) {
  return (
    <div className={cn("relative", containerClassName)}>
      <FloatingInput id={id} {...props} />
      <FloatingLabel htmlFor={id}>{label}</FloatingLabel>
    </div>
  )
}

export { FloatingInput, FloatingLabel, FloatingLabelInput }
