import { globalShortcut } from "electron";
import type { Action, Settings } from "../shared/types";

/** Register every shortcut and return the ones that could not be registered. */
export function registerShortcuts(
  shortcuts: Settings["shortcuts"],
  run: (action: Action) => void,
): Action[] {
  globalShortcut.unregisterAll();
  return (Object.keys(shortcuts) as Action[]).filter((action) => {
    if (!shortcuts[action]) return false; // left empty on purpose
    try {
      return !globalShortcut.register(shortcuts[action], () => run(action));
    } catch {
      return true; // not a key combination Electron understands
    }
  });
}
