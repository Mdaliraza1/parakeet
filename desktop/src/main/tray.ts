import { Menu, nativeImage, Tray } from "electron";

export type TrayStatus = { listening: boolean; privacyMode: boolean };
type Actions = { toggle: () => void; notes: () => void; privacy: () => void; quit: () => void };

/** The tray icon stays while the overlay is hidden, and says whether the app is listening. */
export function createTray(icon: string, actions: Actions) {
  const tray = new Tray(nativeImage.createFromPath(icon).resize({ width: 32, height: 32 }));
  tray.on("click", actions.toggle);
  return ({ listening, privacyMode }: TrayStatus) => {
    tray.setToolTip(
      `InterviewPilot: ${listening ? "listening" : "not listening"}\n` +
        `Privacy Mode ${privacyMode ? "on" : "off"} (private notes)`,
    );
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: listening ? "Listening to this computer" : "Not listening", enabled: false },
        { type: "separator" },
        { label: "Show or hide the overlay", click: actions.toggle },
        { label: "Private notes", click: actions.notes },
        {
          label: "Privacy Mode (hides private notes only)",
          type: "checkbox",
          checked: privacyMode,
          click: actions.privacy,
        },
        { type: "separator" },
        { label: "Quit", click: actions.quit },
      ]),
    );
  };
}
