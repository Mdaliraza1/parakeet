import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { ACTIONS, type Action, type Bounds, type Settings } from "../shared/types";

export const MIN_OPACITY = 0.3; // any lower and the window is hard to find again

export const DEFAULTS: Settings = {
  serverUrl: "http://127.0.0.1:8000",
  opacity: 0.95,
  bounds: null,
  audioAllowed: false,
  privacyMode: true,
  shortcuts: {
    toggle: "Ctrl+Alt+H",
    answer: "Ctrl+Alt+Enter",
    listen: "Ctrl+Alt+L",
    opacityUp: "Ctrl+Alt+PageUp",
    opacityDown: "Ctrl+Alt+PageDown",
    nextMonitor: "Ctrl+Alt+N",
    privacy: "Ctrl+Alt+P",
  },
};

/** Check a server address and reduce it to its origin. */
export function parseServerUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw new Error("Enter a full address, such as https://interview.example.com");
  }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && local))
    throw new Error("Use https:// for a server that is not on this computer.");
  return url.origin;
}

export function clampOpacity(value: number): number {
  return Math.round(Math.min(1, Math.max(MIN_OPACITY, value)) * 100) / 100;
}

function isBounds(value: any): value is Bounds {
  return !!value && ["x", "y", "width", "height"].every((k) => Number.isFinite(value[k]));
}

/** Build valid settings from anything, falling back to the default for each bad value. */
export function readSettings(raw: any): Settings {
  const s = structuredClone(DEFAULTS);
  if (!raw || typeof raw !== "object") return s;
  if (typeof raw.serverUrl === "string") {
    try {
      s.serverUrl = parseServerUrl(raw.serverUrl);
    } catch {
      // keep the default
    }
  }
  if (Number.isFinite(raw.opacity)) s.opacity = clampOpacity(raw.opacity);
  if (isBounds(raw.bounds)) s.bounds = raw.bounds;
  if (typeof raw.audioAllowed === "boolean") s.audioAllowed = raw.audioAllowed;
  if (typeof raw.privacyMode === "boolean") s.privacyMode = raw.privacyMode;
  for (const action of Object.keys(ACTIONS) as Action[])
    if (typeof raw.shortcuts?.[action] === "string") s.shortcuts[action] = raw.shortcuts[action];
  return s;
}

/** Replace a file in one step, so a crash cannot leave half of it. */
export function writeFileSafely(path: string, data: string | Buffer) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.tmp`, data);
  renameSync(`${path}.tmp`, path);
}

export function loadSettings(path: string): Settings {
  try {
    return readSettings(JSON.parse(readFileSync(path, "utf8")));
  } catch {
    return readSettings(null);
  }
}
