import { expect, test } from "vitest";
import { accelerator } from "../src/renderer/accelerator";

const press = (code: string, ...held: string[]) =>
  accelerator({
    code,
    ctrlKey: held.includes("ctrl"),
    altKey: held.includes("alt"),
    shiftKey: held.includes("shift"),
  });

test("names key presses the way Electron does", () => {
  expect(press("KeyH", "ctrl", "alt")).toBe("Ctrl+Alt+H");
  expect(press("ArrowUp", "ctrl", "shift")).toBe("Ctrl+Shift+Up");
  expect(press("Digit1", "alt")).toBe("Alt+1");
});

test("ignores presses that cannot be a global shortcut", () => {
  expect(press("ControlLeft", "ctrl")).toBeNull();
  expect(press("KeyA")).toBeNull();
  expect(press("KeyA", "shift")).toBeNull();
});
