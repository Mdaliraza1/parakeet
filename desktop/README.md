# InterviewPilot for Windows

A floating overlay for InterviewPilot. It uses the same server, account, sessions and documents as
the web app. Get everyone's agreement before listening to a call, and use it in a real interview only
where AI help is allowed.

## Install

Needs Windows 10 version 2004 or later, and a running InterviewPilot server
(see the [main README](../README.md)).

Run `InterviewPilot Setup <version>.exe`. The installer is not code-signed, so Windows SmartScreen
warns about it: choose **More info**, then **Run anyway**.

The app connects to `http://127.0.0.1:8000`. Change this in **Settings** (⚙). A server on another
computer must use `https://`, and should have `COOKIE_SECURE=true` in its `.env`.

## Build

Needs [Node.js 24](https://nodejs.org). Nothing has to be installed in `web/`.

    cd desktop
    npm install
    npm start          # build and run
    npm run dist       # make the installer in desktop/dist/installer
    npm test
    npm run typecheck

## Use

1. Sign in, add your resume and the job description under **Documents**, and start a session with both
   ticked.
2. Join the call in Zoom, Meet, Teams or anything else.
3. Press **Start listening** and allow access to this computer's sound. It hears every app, so close
   anything else that plays sound. Wear headphones if you also transcribe your microphone.

Your microphone is the default one in Windows sound settings. If it cannot be used, check
**Settings > Privacy & security > Microphone** in Windows.

A line appears shortly after the speaker pauses, not word by word: the server transcribes one
utterance at a time.

| Shortcut | Does |
| --- | --- |
| Ctrl+Alt+H | Show or hide the overlay |
| Ctrl+Alt+Enter | Suggest an answer now |
| Ctrl+Alt+L | Start or stop listening |
| Ctrl+Alt+PageUp / PageDown | More solid / more see-through |
| Ctrl+Alt+N | Move to the next monitor |
| Ctrl+Alt+P | Turn Privacy Mode on or off |

Change them in **Settings**, which also shows any that another app is using. While the overlay is
hidden, the tray icon says whether the app is listening.

## Privacy Mode

**Private notes** is a separate window for keys, passwords and personal notes. Privacy Mode, which
starts on, leaves that window out of screen shares and recordings. A banner shows whether it is on.

- It covers only that window. The overlay, and so every AI answer, always shows in a full-screen
  share, and says so in its title bar.
- Notes are encrypted for your Windows account, stay on this computer, and are never sent to the
  server or to AI. They cannot be recovered if the Windows account is lost.
- Copied text goes to the normal clipboard, including Windows clipboard history if you use it.

## How it works

- `src/main/` the Electron main process
  - `protocol.ts` serves the windows from `app://` and passes `/api` calls to the server. The login
    cookie stays here, out of reach of page scripts
  - `overlay.ts`, `placement.ts` the floating window, and where it goes on which monitor
  - `audio.ts` asks before giving the overlay the computer's sound. The screen is never captured
  - `privateNotes.ts` the notes window, in a browser session that has no server access
  - `settings.ts`, `shortcuts.ts`, `tray.ts`
- `src/preload/` the few calls each window may make to the main process
- `src/renderer/` the windows. Login, sessions, documents, the API client and speech detection are
  imported from `../web/src`, so a change there also changes this app: run `npm run typecheck` here
  after editing them

Settings and notes are in `%APPDATA%\InterviewPilot`. Uninstalling leaves them there.
