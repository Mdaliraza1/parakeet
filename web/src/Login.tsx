import { useState, type FormEvent } from "react";
import { api, type User } from "./api";

export function Login({ onLogin }: { onLogin: (user: User) => void }) {
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const call = creating ? api.register : api.login;
    setBusy(true);
    setError("");
    try {
      onLogin(await call(String(form.get("email")), String(form.get("password"))));
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <main className="page narrow">
      <h1>InterviewPilot</h1>
      <form onSubmit={submit} className="card">
        <label>
          Email
          <input name="email" type="email" autoComplete="email" required autoFocus />
        </label>
        <label>
          Password
          <input
            name="password"
            type="password"
            minLength={10}
            autoComplete={creating ? "new-password" : "current-password"}
            required
          />
          {creating && <small className="muted">At least 10 characters</small>}
        </label>
        {error && <p className="error" role="alert">{error}</p>}
        <button disabled={busy}>{creating ? "Create account" : "Sign in"}</button>
        <button type="button" className="quiet" onClick={() => setCreating(!creating)}>
          {creating ? "I already have an account" : "Create an account"}
        </button>
      </form>
    </main>
  );
}
