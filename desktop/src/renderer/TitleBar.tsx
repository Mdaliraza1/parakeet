import type { Settings } from "../shared/types";

type Props = { settings: Settings; settingsOpen: boolean; onSettings: () => void };

export function TitleBar({ settings, settingsOpen, onSettings }: Props) {
  const { window: act, update } = window.desktop;
  return (
    <div className="titlebar">
      <div className="row">
        <strong>InterviewPilot</strong>
        <div className="controls">
          <input
            type="range"
            min={0.3}
            max={1}
            step={0.05}
            value={settings.opacity}
            aria-label="Opacity"
            title="Opacity"
            onChange={(e) => void update({ opacity: Number(e.target.value) })}
          />
          <button aria-pressed={settingsOpen} onClick={onSettings} title="Settings">⚙</button>
          <button onClick={() => act("minimize")} title="Minimise" aria-label="Minimise">–</button>
          <button
            onClick={() => act("hide")}
            title={`Hide to the tray (${settings.shortcuts.toggle || "use the tray icon"} brings it back)`}
          >
            Hide
          </button>
          <button onClick={() => act("close")} title="Quit" aria-label="Quit">✕</button>
        </div>
      </div>
      <div className="row status">
        <span title="This window is an ordinary window. It is never hidden from screen capture.">
          This overlay shows in screen shares
        </span>
        <button
          className={settings.privacyMode ? "badge on" : "badge"}
          onClick={() => act("notes")}
          title="Open private notes. Privacy Mode hides only that window from screen capture."
        >
          {settings.privacyMode ? "🔒 Privacy Mode on: notes only" : "🔓 Privacy Mode off"}
        </button>
      </div>
    </div>
  );
}
