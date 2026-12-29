import { useEffect, useState, type FormEvent } from "react";
import { api, type Document, type DocumentKind } from "./api";

export const KIND_NAMES: Record<DocumentKind, string> = {
  resume: "Resume",
  job: "Job description",
  other: "Other",
};

export function Documents() {
  const [documents, setDocuments] = useState<Document[]>();
  const [open, setOpen] = useState<{ id: string; text: string }>();
  const [source, setSource] = useState<"file" | "text">("file");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const fail = (e: unknown) => setError((e as Error).message);

  useEffect(() => {
    api.documents().then(setDocuments, fail);
  }, []);

  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    setBusy(true);
    setError("");
    try {
      const added = await api.addDocument(new FormData(form));
      setDocuments((all) => [added, ...(all ?? [])]);
      form.reset();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  async function toggle(id: string) {
    if (open?.id === id) return setOpen(undefined);
    try {
      setOpen({ id, text: (await api.document(id)).text });
    } catch (e) {
      fail(e);
    }
  }

  async function remove(document: Document) {
    if (!confirm(`Delete "${document.name}"? Sessions will stop using it.`)) return;
    try {
      await api.deleteDocument(document.id);
      setDocuments((all) => all?.filter((d) => d.id !== document.id));
    } catch (e) {
      fail(e);
    }
  }

  return (
    <main className="page columns">
      <section>
        <h1>Your documents</h1>
        {error && <p className="error" role="alert">{error}</p>}
        {documents?.length === 0 && <p className="muted">No documents yet. Add your resume first.</p>}
        <ul className="list">
          {documents?.map((d) => (
            <li key={d.id} className="card">
              <div className="row">
                <div>
                  <strong>{d.name}</strong>
                  <div className="muted">
                    {KIND_NAMES[d.kind]} · {new Date(d.created_at).toLocaleDateString()}
                  </div>
                </div>
                <div className="buttons">
                  <button className="quiet" onClick={() => toggle(d.id)} aria-expanded={open?.id === d.id}>
                    {open?.id === d.id ? "Hide text" : "View text"}
                  </button>
                  <button className="quiet" onClick={() => remove(d)} aria-label={`Delete ${d.name}`}>
                    Delete
                  </button>
                </div>
              </div>
              {open?.id === d.id && <pre className="extracted">{open.text}</pre>}
            </li>
          ))}
        </ul>
      </section>
      <section>
        <h2>Add a document</h2>
        <form onSubmit={add} className="card">
          <label>
            Type
            <select name="kind">
              {Object.entries(KIND_NAMES).map(([value, name]) => (
                <option key={value} value={value}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Add from
            <select value={source} onChange={(e) => setSource(e.target.value as "file" | "text")}>
              <option value="file">A file</option>
              <option value="text">Pasted text</option>
            </select>
          </label>
          {source === "file" ? (
            <label>
              File
              <input name="file" type="file" accept=".pdf,.docx,.txt,.md" required />
              <small className="muted">PDF, Word (.docx), .txt or .md, up to 10 MB</small>
            </label>
          ) : (
            <label>
              Text
              <textarea name="text" rows={10} maxLength={200000} required />
            </label>
          )}
          <label>
            Name (optional)
            <input name="name" maxLength={200} />
          </label>
          <button disabled={busy}>{busy ? "Reading…" : "Add document"}</button>
          <small className="muted">
            Only the text is stored. It is sent to your AI provider when a session uses it, and to
            OpenAI or Gemini for search if you have set one of those keys.
          </small>
        </form>
      </section>
    </main>
  );
}
