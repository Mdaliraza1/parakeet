import { expect, test } from "vitest";
import { DEFAULTS, parseServerUrl, readSettings } from "../src/main/settings";

test("bad saved values fall back to defaults one by one", () => {
  expect(readSettings("junk")).toEqual(DEFAULTS);
  const s = readSettings({
    opacity: 0,
    bounds: { x: 1 },
    serverUrl: "http://evil.example",
    shortcuts: { toggle: "Alt+Z", answer: 5, extra: "X" },
  });
  expect(s.opacity).toBe(0.3); // never invisible
  expect(s.bounds).toBeNull();
  expect(s.serverUrl).toBe(DEFAULTS.serverUrl);
  expect(s.shortcuts).toEqual({ ...DEFAULTS.shortcuts, toggle: "Alt+Z" });
});

test("privacy mode starts on, and turning it off is remembered", () => {
  expect(readSettings({}).privacyMode).toBe(true);
  expect(readSettings({ privacyMode: false }).privacyMode).toBe(false);
});

test("server addresses", () => {
  expect(parseServerUrl(" https://pilot.example.com/path ")).toBe("https://pilot.example.com");
  expect(parseServerUrl("http://localhost:8000")).toBe("http://localhost:8000");
  // Passwords must not cross a network unencrypted.
  expect(() => parseServerUrl("http://192.168.1.5:8000")).toThrow("https");
  expect(() => parseServerUrl("file:///c:/x")).toThrow();
  expect(() => parseServerUrl("nonsense")).toThrow("full address");
});
