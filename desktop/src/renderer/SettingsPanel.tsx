import { useState, type FormEvent } from "react";
import { ACTIONS, type Action, type DesktopState, type SettingsPatch } from "../shared/types";
import { accelerator } from "./accelerator";

export function SettingsPanel({ desktop, onClose }: { desktop: DesktopState; onClose: () => void }) {
  const { settings, unavailable } = desktop;
  const [server, setServer] = useState(settings.serverUrl);
  const [error, setError] = useState("");

  function change(patch: SettingsPatch) {
    setError("");
    window.desktop.update(patch).catch((e: Error) => setError(e.message));
  }

  function saveServer(event: FormEvent) {
    event.preventDefault();
    change({ serverUrl: server });
  }

  return (
    <main className="page">
      <div className="row">
        <h1>Settings</h1>
        <button className="quiet" onClick={onClose}>Done</button>
      </div>
      {error && <p className="error" role="alert">{error}</p>}

      <form onSubmit={saveServer} className="card">
        <label>
          InterviewPilot server
          <input value={server} onChange={(e) => setServer(e.target.value)} spellCheck={false} />
        </label>
        <button disabled={server.trim() === settings.serverUrl}>Save and reconnect</button>
      </form>

      <section className="card">
        <h2>Shortcuts</h2>
        <p className="muted">
          These work in any app. Click one and press new keys, or Backspace to turn it off.
        </p>
        {(Object.keys(ACTIONS) as Action[]).map((action) => (
          <label key={action} className="shortcut">
            {ACTIONS[action]}
            <input
              readOnly
              value={settings.shortcuts[action]}
              placeholder="Off"
              onKeyDown={(e) => {
                if (e.key === "Tab") return;
                e.preventDefault();
                const keys = e.key === "Backspace" ? "" : accelerator(e.nativeEvent);
                if (keys !== null) change({ shortcuts: { ...settings.shortcuts, [action]: keys } });
              }}
            />
            {unavailable.includes(action) && (
              <small className="error">Another app is using these keys. Choose different ones.</small>
            )}
          </label>
        ))}
      </section>

      <section className="card">
        <h2>Privacy Mode</h2>
        <label className="check">
          <input
            type="checkbox"
            checked={settings.privacyMode}
            onChange={(e) => change({ privacyMode: e.target.checked })}
          />
          Hide my private notes window from screen capture
        </label>
        <p className="muted">
          This never applies to the overlay or to AI answers. Anyone you share your whole screen with
          can see those.
        </p>
      </section>

      <section className="card">
        <h2>Computer sound</h2>
        <p className="muted">
          {settings.audioAllowed
            ? "InterviewPilot may listen without asking when you press Start listening."
            : "InterviewPilot asks each time you start listening."}
        </p>
        {settings.audioAllowed && (
          <button className="quiet" onClick={() => change({ audioAllowed: false })}>
            Ask me again
          </button>
        )}
      </section>
    </main>
  );
}
