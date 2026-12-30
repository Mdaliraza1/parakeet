import { app, ipcMain, Menu, session, type BrowserWindow } from "electron";
import { join } from "node:path";
import {
  ACTIONS,
  COMMAND_EVENT,
  type Action,
  type Command,
  type DesktopState,
  type Settings,
  type SettingsPatch,
  type WindowAction,
} from "../shared/types";
import { allowSystemAudio } from "./audio";
import { createOverlay, moveToNextMonitor, toggleOverlay } from "./overlay";
import { PrivateNotes } from "./privateNotes";
import { registerScheme, serveApp } from "./protocol";
import { clampOpacity, loadSettings, parseServerUrl, writeFileSafely } from "./settings";
import { registerShortcuts } from "./shortcuts";
import { createTray } from "./tray";

registerScheme();
if (!app.requestSingleInstanceLock()) app.quit();
else void app.whenReady().then(start);

function start() {
  Menu.setApplicationMenu(null);
  const settingsFile = join(app.getPath("userData"), "settings.json");
  const renderer = join(__dirname, "renderer");
  const settings = loadSettings(settingsFile);
  let unavailable: Action[] = [];
  let listening = false;

  const state = (): DesktopState => ({ settings, unavailable });
  const save = () => writeFileSafely(settingsFile, JSON.stringify(settings, null, 2));

  serveApp(session.defaultSession, renderer, {
    url: () => settings.serverUrl,
    onSignedOut: () => send("signed-out"),
  });
  const overlay: BrowserWindow = createOverlay({
    bounds: settings.bounds,
    opacity: settings.opacity,
    onMoved: (bounds) => {
      settings.bounds = bounds;
      save();
    },
  });
  const notes = new PrivateNotes(renderer, {
    get: () => settings.privacyMode,
    set: (privacyMode) => update({ privacyMode }),
  });
  const updateTray = createTray(join(__dirname, "../../assets/icon.png"), {
    toggle: () => run("toggle"),
    notes: () => notes.open(),
    privacy: () => run("privacy"),
    quit: () => app.quit(),
  });
  const refreshTray = () => updateTray({ listening, privacyMode: settings.privacyMode });

  /** Tell the overlay's page to do something, as if the user had clicked in it. */
  function send(command: Command) {
    const event = `new CustomEvent(${JSON.stringify(COMMAND_EVENT)}, { detail: "${command}" })`;
    // The second argument marks this as a user gesture, which audio capture requires.
    void overlay.webContents.executeJavaScript(`void window.dispatchEvent(${event})`, true);
  }

  function run(action: Action) {
    if (action === "toggle") toggleOverlay(overlay);
    else if (action === "nextMonitor") moveToNextMonitor(overlay);
    else if (action === "privacy") update({ privacyMode: !settings.privacyMode });
    else if (action === "opacityUp") update({ opacity: settings.opacity + 0.1 });
    else if (action === "opacityDown") update({ opacity: settings.opacity - 0.1 });
    else send(action);
  }

  function update(patch: SettingsPatch): DesktopState {
    const next: Partial<Settings> = {};
    if (patch.serverUrl !== undefined) next.serverUrl = parseServerUrl(String(patch.serverUrl));
    if (patch.opacity !== undefined) next.opacity = clampOpacity(Number(patch.opacity) || 1);
    if (patch.privacyMode !== undefined) next.privacyMode = patch.privacyMode === true;
    if (patch.audioAllowed !== undefined) next.audioAllowed = patch.audioAllowed === true;
    if (patch.shortcuts) {
      const keys = (Object.keys(ACTIONS) as Action[]).map(
        (action) => [action, String(patch.shortcuts![action] ?? "")] as const,
      );
      const used = keys.map(([, key]) => key).filter(Boolean);
      if (new Set(used).size < used.length)
        throw new Error("That shortcut is already used for something else here.");
      next.shortcuts = Object.fromEntries(keys) as Settings["shortcuts"];
    }
    const moved = next.serverUrl !== undefined && next.serverUrl !== settings.serverUrl;
    Object.assign(settings, next);
    save();

    if (next.opacity !== undefined) overlay.setOpacity(settings.opacity);
    if (next.shortcuts) unavailable = registerShortcuts(settings.shortcuts, run);
    if (next.privacyMode !== undefined) {
      notes.applyPrivacyMode();
      refreshTray();
    }
    if (moved) overlay.webContents.reload(); // the other server has other accounts and sessions
    else overlay.webContents.send("desktop:state", state());
    return state();
  }

  const isOverlay = (event: { sender: unknown }) => event.sender === overlay.webContents;
  ipcMain.handle("desktop:state", (event) => (isOverlay(event) ? state() : undefined));
  ipcMain.handle("desktop:update", (event, patch: SettingsPatch) => {
    if (!isOverlay(event)) return;
    try {
      // Only the consent dialog may grant access to system audio. The page can just withdraw it.
      return { state: update({ ...patch, ...(patch.audioAllowed && { audioAllowed: undefined }) }) };
    } catch (e) {
      return { error: (e as Error).message };
    }
  });
  ipcMain.on("desktop:window", (event, action: WindowAction) => {
    if (!isOverlay(event)) return;
    if (action === "minimize") overlay.minimize();
    else if (action === "hide") overlay.hide();
    else if (action === "close") app.quit();
    else if (action === "notes") notes.open();
    else if (action === "nextMonitor") moveToNextMonitor(overlay);
  });
  ipcMain.on("desktop:listening", (event, on: unknown) => {
    if (!isOverlay(event)) return;
    listening = on === true;
    refreshTray();
  });

  allowSystemAudio(overlay, {
    allowed: () => settings.audioAllowed,
    remember: () => update({ audioAllowed: true }),
  });
  unavailable = registerShortcuts(settings.shortcuts, run);
  refreshTray();

  overlay.on("closed", () => app.quit());
  app.on("second-instance", () => {
    if (overlay.isMinimized()) overlay.restore();
    overlay.show();
  });
}
