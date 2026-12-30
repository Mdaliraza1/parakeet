import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { Link, MemoryRouter, Route, Routes } from "react-router-dom";
import { api, ApiError, type User } from "@web/api";
import { Documents } from "@web/Documents";
import { Login } from "@web/Login";
import { Sessions } from "@web/Sessions";
import "@web/styles.css";
import type { DesktopState } from "../shared/types";
import { LiveSession } from "./LiveSession";
import { SettingsPanel } from "./SettingsPanel";
import { TitleBar } from "./TitleBar";
import { useCommand } from "./useCommand";
import "./desktop.css";

function App() {
  const [desktop, setDesktop] = useState<DesktopState>();
  const [showSettings, setShowSettings] = useState(false);

  useEffect(() => {
    void window.desktop.state().then(setDesktop);
    return window.desktop.onState(setDesktop);
  }, []);

  if (!desktop) return null;
  return (
    <>
      <TitleBar
        settings={desktop.settings}
        settingsOpen={showSettings}
        onSettings={() => setShowSettings(!showSettings)}
      />
      {showSettings && (
        <div className="body">
          <SettingsPanel desktop={desktop} onClose={() => setShowSettings(false)} />
        </div>
      )}
      {/* Hidden rather than removed, so opening settings does not stop a live session. */}
      <div className="body" hidden={showSettings}>
        <Account shortcuts={desktop.settings.shortcuts} />
      </div>
    </>
  );
}

function Account({ shortcuts }: { shortcuts: DesktopState["settings"]["shortcuts"] }) {
  const [user, setUser] = useState<User | null>();
  const [error, setError] = useState("");

  function check() {
    setError("");
    api.me().then(setUser, (e) => {
      if (e instanceof ApiError && e.status === 401) setUser(null);
      else setError((e as Error).message);
    });
  }
  useEffect(check, []);
  useCommand("signed-out", () => setUser(null));

  if (error)
    return (
      <main className="page">
        <p className="error" role="alert">{error}</p>
        <p className="muted">The server address is in Settings.</p>
        <button onClick={check}>Try again</button>
      </main>
    );
  if (user === undefined) return <p className="page muted">Connecting…</p>;
  if (user === null) return <Login onLogin={setUser} />;
  return (
    <>
      <nav>
        <Link to="/">Sessions</Link>
        <Link to="/documents">Documents</Link>
        <span className="muted">{user.email}</span>
        <button
          className="quiet"
          onClick={() => api.logout().then(() => setUser(null), (e) => setError(e.message))}
        >
          Sign out
        </button>
      </nav>
      <Routes>
        <Route path="/" element={<Sessions />} />
        <Route path="/documents" element={<Documents />} />
        <Route path="/sessions/:id" element={<LiveSession shortcuts={shortcuts} />} />
      </Routes>
    </>
  );
}

createRoot(document.getElementById("root")!).render(
  <MemoryRouter>
    <App />
  </MemoryRouter>,
);
