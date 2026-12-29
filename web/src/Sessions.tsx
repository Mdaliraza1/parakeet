import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api, type Document, type Providers, type Session } from "./api";
import { KIND_NAMES } from "./Documents";

export function Sessions() {
  const navigate = useNavigate();
  const [sessions, setSessions] = useState<Session[]>();
  const [providers, setProviders] = useState<Providers>();
  const [documents, setDocuments] = useState<Document[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    Promise.all([api.sessions(), api.providers(), api.documents()]).then(
      ([s, p, d]) => {
        setDocuments(d);
        setSessions(s);
        setProviders(p);
      },
      (e) => setError(e.message),
    );
  }, []);

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const document_ids = form.getAll("document_ids").map(String);
    setBusy(true);
    setError("");
    try {
      navigate(`/sessions/${(await api.createSession({ ...Object.fromEntries(form), document_ids })).id}`);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  async function remove(session: Session) {
    if (!confirm(`Delete "${session.title}" with its transcript and answers?`)) return;
    try {
      await api.deleteSession(session.id);
      setSessions((all) => all?.filter((s) => s.id !== session.id));
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <main className="page columns">
      <section>
        <h1>Your sessions</h1>
        {error && <p className="error" role="alert">{error}</p>}
        {sessions?.length === 0 && <p className="muted">No sessions yet. Start one with the form.</p>}
        <ul className="list">
          {sessions?.map((s) => (
            <li key={s.id} className="card row">
              <div>
                <Link to={`/sessions/${s.id}`}>{s.title}</Link>
                <div className="muted">
                  {[s.role, s.company].filter(Boolean).join(" at ")}{" "}
                  {new Date(s.created_at).toLocaleString()} · {s.ended_at ? "ended" : "active"}
                </div>
              </div>
              <button className="quiet" onClick={() => remove(s)} aria-label={`Delete ${s.title}`}>
                Delete
              </button>
            </li>
          ))}
        </ul>
      </section>
      <section>
        <h2>New session</h2>
        <form onSubmit={create} className="card">
          <label>
            Title
            <input name="title" required maxLength={200} placeholder="Backend lead, round 2" />
          </label>
          <label>
            Role
            <input name="role" maxLength={200} />
          </label>
          <label>
            Company
            <input name="company" maxLength={200} />
          </label>
          <label>
            Notes
            <textarea name="notes" rows={4} maxLength={20000} />
          </label>
          <fieldset>
            <legend>Documents to use</legend>
            {documents.map((d) => (
              <label key={d.id} className="check">
                <input type="checkbox" name="document_ids" value={d.id} />
                {d.name} <span className="muted">{KIND_NAMES[d.kind]}</span>
              </label>
            ))}
            <Link to="/documents">Add a resume or job description</Link>
          </fieldset>
          {providers && providers.chat.length > 0 && (
            <label>
              AI provider
              <select name="provider" defaultValue={providers.default ?? undefined}>
                {providers.chat.map((p) => (
                  <option key={p.name} value={p.name}>
                    {p.name === p.model ? p.name : `${p.name} (${p.model})`}
                  </option>
                ))}
              </select>
            </label>
          )}
          {providers?.chat.length === 0 && (
            <p className="error">No AI provider is configured. Add an API key to .env.</p>
          )}
          <button disabled={busy || !providers?.chat.length}>Start session</button>
        </form>
      </section>
    </main>
  );
}
