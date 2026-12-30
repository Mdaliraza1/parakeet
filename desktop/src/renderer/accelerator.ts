type Press = Pick<KeyboardEvent, "code" | "ctrlKey" | "altKey" | "shiftKey">;

const NAMED: Record<string, string> = {
  ArrowUp: "Up",
  ArrowDown: "Down",
  ArrowLeft: "Left",
  ArrowRight: "Right",
};
const PLAIN = /^(F([1-9]|1[0-2])|Enter|Space|PageUp|PageDown|Home|End|Insert|Delete)$/;

/** Name a key press the way Electron does. Null while it is not yet a usable global shortcut. */
export function accelerator({ code, ctrlKey, altKey, shiftKey }: Press): string | null {
  const key =
    code.match(/^(?:Key|Digit)(.)$/)?.[1] ?? NAMED[code] ?? (PLAIN.test(code) ? code : null);
  // Without Ctrl or Alt a shortcut would swallow ordinary typing in every app.
  if (!key || !(ctrlKey || altKey)) return null;
  return [ctrlKey && "Ctrl", altKey && "Alt", shiftKey && "Shift", key].filter(Boolean).join("+");
}
