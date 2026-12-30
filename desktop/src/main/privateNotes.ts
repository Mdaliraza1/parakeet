import { app, BrowserWindow, dialog, ipcMain, safeStorage, session } from "electron";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { PrivateNote } from "../shared/types";
import { lockNavigation } from "./overlay";
import { ORIGIN, serveApp } from "./protocol";
import { writeFileSafely } from "./settings";

type Privacy = { get: () => boolean; set: (on: boolean) => void };

const file = () => join(app.getPath("userData"), "private-notes.bin");

function read(): PrivateNote[] {
  if (!existsSync(file())) return [];
  return JSON.parse(safeStorage.decryptString(readFileSync(file())));
}

/**
 * The private notes window. It is kept apart from everything to do with AI: it has its own browser
 * session without a backend, and its own small preload. Privacy Mode hides this window, and only
 * this window, from screen capture. It does not float above other windows.
 */
export class PrivateNotes {
  private window: BrowserWindow | null = null;

  constructor(
    private folder: string,
    private privacy: Privacy,
  ) {
    const isOurs = (event: { sender: unknown }) => event.sender === this.window?.webContents;
    ipcMain.handle("notes:load", (event) => {
      if (isOurs(event)) return { notes: read(), privacyMode: privacy.get() };
    });
    ipcMain.handle("notes:save", (event, notes: PrivateNote[]) => {
      if (isOurs(event)) writeFileSafely(file(), safeStorage.encryptString(JSON.stringify(notes)));
    });
    ipcMain.on("notes:privacy", (event, on: unknown) => {
      if (isOurs(event)) privacy.set(on === true);
    });
  }

  open() {
    if (this.window) {
      if (this.window.isMinimized()) this.window.restore();
      return this.window.focus();
    }
    if (!safeStorage.isEncryptionAvailable())
      return dialog.showErrorBox("Private notes", "Windows encryption is not available.");
    const own = session.fromPartition("private-notes"); // in memory, and without a backend
    if (!own.protocol.isProtocolHandled("app")) serveApp(own, this.folder);
    own.setPermissionRequestHandler((_contents, permission, callback) =>
      callback(permission === "clipboard-sanitized-write"),
    );
    const window = new BrowserWindow({
      width: 460,
      height: 560,
      minWidth: 340,
      minHeight: 300,
      title: "Private notes",
      show: false,
      autoHideMenuBar: true,
      webPreferences: { preload: join(__dirname, "preload-notes.cjs"), session: own },
    });
    this.window = window;
    window.setContentProtection(this.privacy.get()); // before it is first shown
    window.once("ready-to-show", () => window.show());
    window.on("closed", () => (this.window = null));
    lockNavigation(window);
    void window.loadURL(`${ORIGIN}/notes.html`);
  }

  applyPrivacyMode() {
    this.window?.setContentProtection(this.privacy.get());
    this.window?.webContents.send("notes:privacy", this.privacy.get());
  }
}
