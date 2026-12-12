// The keyboard shortcut that opens the voice assistant (and, where a page claims it, starts the
// New patient voice questions or dictation). The doctor can change it in Settings; it is stored
// with the other speech settings as text such as "Ctrl+Space" or "Ctrl+Alt+KeyK".

export const DEFAULT_VOICE_SHORTCUT = "Ctrl+Space"

const MODIFIERS = ["Ctrl", "Alt", "Shift", "Meta"] as const
type Modifier = (typeof MODIFIERS)[number]

export interface Shortcut {
  ctrl: boolean
  alt: boolean
  shift: boolean
  meta: boolean
  /** KeyboardEvent.code of the main key, e.g. "Space", "KeyK", "F2" (layout independent). */
  code: string
}

/** Keys that are never the main key: modifiers themselves, and keys Samvad or the browser need. */
const NOT_A_KEY = /^(Control|Alt|Shift|Meta|OS|CapsLock|NumLock|ScrollLock|Fn|FnLock|Escape|Tab|Enter|NumpadEnter|Backspace|ContextMenu)/
const FUNCTION_KEY = /^F([1-9]|1[0-9]|2[0-4])$/
const CODE = /^[A-Za-z0-9]{1,20}$/

/** "Ctrl+Alt+KeyK" -> the parts; null when it isn't a valid shortcut text. */
export function parseShortcut(text: unknown): Shortcut | null {
  if (typeof text !== "string" || text.length > 60) return null
  const parts = text.split("+")
  const code = parts.pop() ?? ""
  if (!CODE.test(code) || NOT_A_KEY.test(code)) return null
  const mods = new Set(parts)
  if (parts.some((p) => !MODIFIERS.includes(p as Modifier)) || mods.size !== parts.length) return null
  return { ctrl: mods.has("Ctrl"), alt: mods.has("Alt"), shift: mods.has("Shift"), meta: mods.has("Meta"), code }
}

export function formatShortcut(s: Shortcut): string {
  const mods = MODIFIERS.filter((m) => s[m.toLowerCase() as "ctrl" | "alt" | "shift" | "meta"])
  return [...mods, s.code].join("+")
}

/** The shortcut a key press makes, or null while only modifiers (or a reserved key) are down. */
export function shortcutFromEvent(e: KeyboardEvent): Shortcut | null {
  if (!e.code || NOT_A_KEY.test(e.code) || !CODE.test(e.code)) return null
  return { ctrl: e.ctrlKey, alt: e.altKey, shift: e.shiftKey, meta: e.metaKey, code: e.code }
}

export function matchesShortcut(e: KeyboardEvent, text: string): boolean {
  const s = parseShortcut(text) ?? parseShortcut(DEFAULT_VOICE_SHORTCUT)!
  return e.code === s.code && e.ctrlKey === s.ctrl && e.altKey === s.alt && e.shiftKey === s.shift && e.metaKey === s.meta
}

/**
 * Why a shortcut can't be used (an i18n key under settings.shortcutErrors), or null if it can.
 * It needs Ctrl, Alt or Cmd (a plain letter would fire while typing) unless it is a function key,
 * and it must not be one the browser keeps for itself or Samvad already uses.
 */
export function shortcutProblem(s: Shortcut): "needsModifier" | "reserved" | null {
  const command = s.ctrl || s.meta
  if (!command && !s.alt && !FUNCTION_KEY.test(s.code)) return "needsModifier"
  // New tab / window / close / quit / reopen: the browser never passes these to the page.
  if (command && ["KeyT", "KeyW", "KeyN", "KeyQ"].includes(s.code)) return "reserved"
  // Copy, paste, cut, undo, select all, find, reload, print, save, address bar, sidebar toggle.
  if (command && !s.alt && ["KeyC", "KeyV", "KeyX", "KeyZ", "KeyY", "KeyA", "KeyF", "KeyR", "KeyP", "KeyS", "KeyL", "KeyB"].includes(s.code)) {
    return "reserved"
  }
  // Alt+D, Alt+E and Alt+F reach the browser's address bar and menu on Windows.
  if (s.alt && !command && ["KeyD", "KeyE", "KeyF"].includes(s.code)) return "reserved"
  // Spotlight on a Mac; F5 reloads; F11 is full screen; F12 opens developer tools.
  if (s.meta && s.code === "Space" && !s.ctrl && !s.alt) return "reserved"
  if (!command && !s.alt && ["F5", "F11", "F12"].includes(s.code)) return "reserved"
  return null
}

/** A stored shortcut if it is still valid, else the default. */
export function validShortcut(text: unknown): string {
  const s = parseShortcut(text)
  return s && !shortcutProblem(s) ? formatShortcut(s) : DEFAULT_VOICE_SHORTCUT
}

export const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)

/**
 * macOS keeps Control+Space (and Control+Option+Space) for switching keyboard input sources, and
 * when that system shortcut is on, the browser never sees the keys. True when this shortcut is one
 * of those on a Mac, so Settings can say how to free it.
 */
export function clashesWithMacInputSources(text: string): boolean {
  const s = parseShortcut(text)
  return isMac && !!s && s.code === "Space" && s.ctrl && !s.meta && !s.shift
}

const KEY_NAMES: Record<string, string> = {
  Space: "Space", Period: ".", Comma: ",", Slash: "/", Backslash: "\\", Semicolon: ";", Quote: "'",
  BracketLeft: "[", BracketRight: "]", Backquote: "`", Minus: "-", Equal: "=", ArrowUp: "↑",
  ArrowDown: "↓", ArrowLeft: "←", ArrowRight: "→", PageUp: "Page Up", PageDown: "Page Down",
  Home: "Home", End: "End", Insert: "Insert", Delete: "Delete",
}

function keyName(code: string): string {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3)
  if (/^Digit[0-9]$/.test(code)) return code.slice(5)
  if (/^Numpad[0-9]$/.test(code)) return `Num ${code.slice(6)}`
  return KEY_NAMES[code] ?? code
}

/** How the shortcut is shown to the doctor: "Ctrl+Space", "Ctrl+Alt+K"; on a Mac, as its keys are
 * labelled: "Control+Space", "Cmd+Shift+K". */
export function shortcutLabel(text: string): string {
  const s = parseShortcut(text) ?? parseShortcut(DEFAULT_VOICE_SHORTCUT)!
  const names = [
    s.ctrl && (isMac ? "Control" : "Ctrl"),
    s.alt && (isMac ? "Option" : "Alt"),
    s.shift && "Shift",
    s.meta && (isMac ? "Cmd" : "Win"),
  ].filter(Boolean)
  return [...names, keyName(s.code)].join("+")
}

// While Settings is recording a new shortcut, the current one must not open the assistant.
let recording = false
export const isRecordingShortcut = () => recording
export function setRecordingShortcut(on: boolean) {
  recording = on
}
