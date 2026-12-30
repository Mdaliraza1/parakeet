import { dialog, type BrowserWindow } from "electron";
import { ORIGIN } from "./protocol";

type Consent = { allowed: () => boolean; remember: () => void };

/**
 * Give the overlay the sound this computer plays, once the user agrees. This covers Zoom, Teams,
 * Meet and anything else, because Windows mixes it all together.
 */
export function allowSystemAudio(overlay: BrowserWindow, consent: Consent) {
  const { session } = overlay.webContents;

  session.setDisplayMediaRequestHandler(async (request, callback) => {
    if (request.frame !== overlay.webContents.mainFrame) return callback({});
    if (!consent.allowed()) {
      const { response, checkboxChecked } = await dialog.showMessageBox(overlay, {
        type: "question",
        title: "Listen to this computer's sound?",
        message: "Let InterviewPilot listen to the sound this computer plays?",
        detail:
          "It hears every app, not only the call, until you stop listening. Speech is sent to your " +
          "InterviewPilot server and on to its speech-to-text provider. Make sure everyone on the " +
          "call has agreed. Your screen is not captured.",
        buttons: ["Allow", "Cancel"],
        defaultId: 0,
        cancelId: 1,
        checkboxLabel: "Don't ask again",
      });
      if (response !== 0) return callback({});
      if (checkboxChecked) consent.remember();
    }
    // A video source is compulsory. Using this window's own page means the screen is never read.
    callback({ video: request.frame, audio: "loopback" });
  });

  // Only the overlay may use the microphone. Windows shows its own microphone indicator.
  const permitted = (permission: string, origin: string) =>
    origin.startsWith(ORIGIN) && ["media", "display-capture"].includes(permission);
  session.setPermissionRequestHandler((contents, permission, callback, details) =>
    callback(contents === overlay.webContents && permitted(permission, details.requestingUrl)),
  );
  session.setPermissionCheckHandler((_contents, permission, origin) => permitted(permission, origin));
}
