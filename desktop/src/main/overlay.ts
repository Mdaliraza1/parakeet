import { BrowserWindow, screen, shell } from "electron";
import { join } from "node:path";
import type { Bounds } from "../shared/types";
import { fitInside, MIN_SIZE, moveBetween, openingBounds } from "./placement";
import { ORIGIN } from "./protocol";

/** Keep a window on its own page. Links open in the normal browser. */
export function lockNavigation(window: BrowserWindow) {
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (event) => {
    event.preventDefault();
    if (event.url.startsWith("https://")) void shell.openExternal(event.url);
  });
}

/**
 * Set a window's bounds exactly. With display scaling such as 125%, Windows makes a frameless window
 * a few pixels larger than asked, which would add up every time the size is saved and restored.
 */
function place(window: BrowserWindow, bounds: Bounds) {
  window.setBounds(bounds);
  const actual = window.getBounds();
  const width = 2 * bounds.width - actual.width;
  const height = 2 * bounds.height - actual.height;
  if (width !== bounds.width || height !== bounds.height)
    window.setBounds({ ...bounds, width, height });
}

type Options = { bounds: Bounds | null; opacity: number; onMoved: (bounds: Bounds) => void };

/**
 * The floating window. It is deliberately an ordinary window for screen sharing: it is never given
 * content protection, so anyone who is shown the whole screen can see it.
 */
export function createOverlay({ bounds, opacity, onMoved }: Options): BrowserWindow {
  const primary = screen.getPrimaryDisplay();
  const others = screen.getAllDisplays().filter((d) => d.id !== primary.id);
  const opening = openingBounds(bounds, [primary, ...others].map((d) => d.workArea));
  const window = new BrowserWindow({
    ...opening,
    minWidth: MIN_SIZE.width,
    minHeight: MIN_SIZE.height,
    title: "InterviewPilot",
    // An opaque window faded as a whole. "transparent" windows flicker while resizing on Windows.
    frame: false,
    opacity,
    show: false,
    maximizable: false,
    fullscreenable: false,
    webPreferences: {
      preload: join(__dirname, "preload-overlay.cjs"),
      backgroundThrottling: false, // keep transcribing while hidden or minimised
      autoplayPolicy: "no-user-gesture-required", // lets a global shortcut start listening
    },
  });
  place(window, opening);
  window.setAlwaysOnTop(true, "screen-saver"); // above full-screen calls too
  window.once("ready-to-show", () => window.show());
  lockNavigation(window);

  let timer: NodeJS.Timeout | undefined;
  const changed = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (!window.isDestroyed()) onMoved(window.getNormalBounds());
    }, 300);
  };
  window.on("move", changed);
  window.on("resize", changed);

  // A monitor was unplugged, or its resolution changed.
  const rescue = () => {
    const now = window.getNormalBounds();
    place(window, fitInside(now, screen.getDisplayMatching(now).workArea));
  };
  screen.on("display-removed", rescue);
  screen.on("display-metrics-changed", rescue);
  window.on("closed", () => {
    screen.off("display-removed", rescue);
    screen.off("display-metrics-changed", rescue);
  });

  void window.loadURL(`${ORIGIN}/overlay.html`);
  return window;
}

export function toggleOverlay(window: BrowserWindow) {
  if (window.isVisible() && !window.isMinimized()) return window.hide();
  if (window.isMinimized()) window.restore();
  window.showInactive(); // do not take the keyboard away from the call
}

export function moveToNextMonitor(window: BrowserWindow) {
  const displays = screen.getAllDisplays();
  if (displays.length < 2) return;
  const bounds = window.getBounds();
  const from = screen.getDisplayMatching(bounds);
  const to = displays[(displays.findIndex((d) => d.id === from.id) + 1) % displays.length];
  const target = moveBetween(bounds, from.workArea, to.workArea);
  window.setBounds(target);
  place(window, target); // again, because the other monitor may use different scaling
}
