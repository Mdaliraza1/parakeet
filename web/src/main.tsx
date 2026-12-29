import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Link, Route, Routes } from "react-router-dom";
import { api, ApiError, type User } from "./api";
import { Documents } from "./Documents";
import { Login } from "./Login";
import { SessionPage } from "./SessionPage";
import { Sessions } from "./Sessions";
import "./styles.css";

function App() {
  const [user, setUser] = useState<User | null>();
  const [error, setError] = useState("");

  useEffect(() => {
    api.me().then(setUser, (e) => {
      if (e instanceof ApiError && e.status === 401) setUser(null);
      else setError("Cannot reach the server. Check that the API is running, then reload.");
    });
  }, []);

  if (error) return <p className="error page">{error}</p>;
  if (user === undefined) return null;
  if (user === null) return <Login onLogin={setUser} />;
  return (
    <BrowserRouter>
      <header>
        <Link to="/" className="brand">
          InterviewPilot
        </Link>
        <Link to="/documents">Documents</Link>
        <span className="muted">{user.email}</span>
        <button className="quiet" onClick={() => api.logout().then(() => setUser(null))}>
          Sign out
        </button>
      </header>
      <Routes>
        <Route path="/" element={<Sessions />} />
        <Route path="/documents" element={<Documents />} />
        <Route path="/sessions/:id" element={<SessionPage />} />
        <Route path="*" element={<p className="page">Page not found.</p>} />
      </Routes>
    </BrowserRouter>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
