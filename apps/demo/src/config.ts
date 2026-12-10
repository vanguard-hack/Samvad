/**
 * Runtime configuration (Vite env). Without VITE_API_BASE the app runs fully in the browser.
 * The single-file offline build (tools/build-offline.py) injects everything via window.__ISL_OFFLINE__.
 */
interface OfflineBundle { models: Record<string, string>; lexicon: Record<string, string>; }
export const OFFLINE: OfflineBundle | undefined = (globalThis as { __ISL_OFFLINE__?: OfflineBundle }).__ISL_OFFLINE__;

export const API_BASE: string | undefined = OFFLINE ? undefined : import.meta.env.VITE_API_BASE || undefined;
export const LEXICON_URL: string = import.meta.env.VITE_LEXICON_URL || "/lexicon";
const MODEL_BASE: string = import.meta.env.VITE_MODEL_BASE || "/models";

export interface AvatarChoice { id: "robot" | "doctor" | "youngDoctor"; label: string; url: string; description: string; }
export const AVATARS: AvatarChoice[] = [
  { id: "robot", label: "Robot", url: OFFLINE?.models.robot ?? `${MODEL_BASE}/ybot.glb`, description: "Neutral mannequin" },
  { id: "doctor", label: "Doctor", url: OFFLINE?.models.doctor ?? `${MODEL_BASE}/doctor.glb`, description: "Senior doctor in a white coat, with facial expressions" },
  { id: "youngDoctor", label: "Young doctor", url: OFFLINE?.models.youngDoctor ?? `${MODEL_BASE}/doctor-young.glb`, description: "Young doctor in a white coat, with facial expressions" },
];
export const DEFAULT_AVATAR: AvatarChoice["id"] = "robot";
