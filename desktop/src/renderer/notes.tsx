import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "@web/styles.css";
import type { PrivateNote } from "../shared/types";
import "./desktop.css";

function Notes() {
  const [notes, setNotes] = useState<PrivateNote[]>();
  const [privacyMode, setPrivacyMode] = useState(true);
  const [shown, setShown] = useState<string | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    window.privateNotes.load().then(
      (data) => {
        setNotes(data.notes);
        setPrivacyMode(data.privacyMode);
      },
      // Leave notes unset, so that nothing can overwrite the file.
      () => setError("Your private notes could not be read. They can only be opened by the Windows user who wrote them."),
    );
    return window.privateNotes.onPrivacyMode((on) => {
      setPrivacyMode(on);
      setShown(null); // cover everything again whenever the protection changes
    });
  }, []);

  function save(next: PrivateNote[]) {
    setNotes(next);
    window.privateNotes.save(next).then(
      () => setError(""),
      () => setError("Your last change could not be saved."),
    );
  }
  const edit = (id: string, change: Partial<PrivateNote>) =>
    save(notes!.map((n) => (n.id === id ? { ...n, ...change } : n)));

  function add() {
    const note = { id: crypto.randomUUID(), title: "", body: "" };
    save([note, ...notes!]);
    setShown(note.id);
  }

  return (
    <>
      <div className={privacyMode ? "banner on" : "banner off"} role="status">
        <div>
          <strong>{privacyMode ? "🔒 Privacy Mode is on" : "🔓 Privacy Mode is off"}</strong>
          <div>
            {privacyMode
              ? "This window is left out of screen shares and recordings."
              : "This window can be seen in screen shares and recordings."}
          </div>
        </div>
        <button className="quiet" onClick={() => window.privateNotes.setPrivacyMode(!privacyMode)}>
          Turn {privacyMode ? "off" : "on"}
        </button>
      </div>
      <main className="page body">
        {error && <p className="error" role="alert">{error}</p>}
        {notes && (
          <div className="row">
            <p className="muted compact">
              For keys, passwords and personal notes. Encrypted on this computer, and never sent to
              the server or to AI.
            </p>
            <button onClick={add}>Add</button>
          </div>
        )}
        {notes?.map((note) => (
          <section key={note.id} className="card note">
            <input
              value={note.title}
              placeholder="Name"
              aria-label="Name"
              onChange={(e) => edit(note.id, { title: e.target.value })}
            />
            {shown === note.id ? (
              <textarea
                rows={5}
                value={note.body}
                aria-label="Private text"
                spellCheck={false}
                onChange={(e) => edit(note.id, { body: e.target.value })}
              />
            ) : (
              <p className="muted compact">{note.body ? "••••••••••••" : "Empty"}</p>
            )}
            <div className="buttons">
              <button className="quiet" onClick={() => setShown(shown === note.id ? null : note.id)}>
                {shown === note.id ? "Cover" : "Show"}
              </button>
              <button
                className="quiet"
                disabled={!note.body}
                onClick={() =>
                  navigator.clipboard.writeText(note.body).catch(() => setError("Could not copy."))
                }
              >
                Copy
              </button>
              <button
                className="quiet"
                onClick={() => {
                  if (confirm(`Delete "${note.title || "this note"}"?`))
                    save(notes.filter((n) => n.id !== note.id));
                }}
              >
                Delete
              </button>
            </div>
          </section>
        ))}
      </main>
    </>
  );
}

createRoot(document.getElementById("root")!).render(<Notes />);
