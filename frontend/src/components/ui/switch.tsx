import { AnimatedSwitch, type AnimatedSwitchProps } from "@/components/spectrumui/animated-switch"

/**
 * Samvad's on/off switch: Spectrum UI's AnimatedSwitch (press to stretch the knob, drag or flick
 * it across). Name it with a <Label htmlFor={id}>, or `label` when there is no visible label.
 */
function Switch({ size = "md", ...props }: AnimatedSwitchProps) {
  return <AnimatedSwitch size={size} {...props} />
}

export { Switch }
