import { useEffect, useRef, useState, type FormEvent } from "react";
import Markdown from "react-markdown";
import { useParams } from "react-router-dom";
import type { Speaker } from "@web/api";
import type { Settings } from "../shared/types";
import { useCommand } from "./useCommand";
import { useInterview } from "./useInterview";

const NAMES: Record<Speaker, string> = { you: "You", interviewer: "Interviewer" };

export function LiveSession({ shortcuts }: { shortcuts: Settings["shortcuts"] }) {
  const id = useParams().id!;
  const [autoAnswer, setAutoAnswer] = useState(true);
  const [withMic, setWithMic] = useState(true);
  const [question, setQuestion] = useState("");
  const interview = useInterview(id, autoAnswer);
  const { session, providers, live, listening, transcribing, starting } = interview;
  const transcript = useRef<HTMLDivElement>(null);

  const active = !!session && !session.ended_at;
  const canListen = active && !!providers?.transcription && !starting && !interview.ending;
  const heard = !!session?.segments.some((s) => s.speaker === "interviewer");

  function toggleListening() {
    if (listening) interview.stopListening();
    else if (canListen) void interview.listen(withMic);
  }
  useCommand("listen", toggleListening);
  useCommand("answer", () => {
    if (active && !live && heard) void interview.ask("");
  });

  const lines = session?.segments.length;
  useEffect(() => {
    // Scroll only this box. scrollIntoView would also move the answer out of sight.
    transcript.current?.scrollTo({ top: transcript.current.scrollHeight });
  }, [lines]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (await interview.ask(question.trim())) setQuestion("");
  }

  if (!session) return <p className="page error">{interview.error}</p>;

  const phase = live ? (live.text ? "Answering…" : "Thinking…") : "Ready";
  const hearing = starting
    ? "Waiting for permission…"
    : !listening
      ? "Not listening"
      : transcribing
        ? "Listening, transcribing…"
        : "Listening";

  return (
    <main className="page">
      <div className="row">
        <div>
          <h1>{session.title}</h1>
          <p className="muted compact">
            {[session.role, session.company, session.provider].filter(Boolean).join(" · ")}
          </p>
          <p className="muted compact">
            {session.documents.length
              ? `Using: ${session.documents.map((d) => d.name).join(", ")}`
              : "No resume or job description attached"}
          </p>
        </div>
        {active && (
          <button className="quiet" onClick={interview.end} disabled={interview.ending}>
            {interview.ending ? "Ending…" : "End"}
          </button>
        )}
      </div>

      {active && (
        <div className="phases" role="status">
          <span className={listening ? "phase busy" : "phase"}>{hearing}</span>
          <span className={live ? "phase busy" : "phase"}>AI: {phase}</span>
        </div>
      )}
      {interview.error && <p className="error" role="alert">{interview.error}</p>}

      {!active && (
        <section className="card">
          <h2>Summary</h2>
          {session.summary_status === "pending" && <p className="muted">Writing the summary…</p>}
          {session.summary && <Markdown>{session.summary}</Markdown>}
          {session.summary_status === "failed" && (
            <p>
              The summary could not be created. <button onClick={interview.end}>Try again</button>
            </p>
          )}
        </section>
      )}

      {active && (
        <section className="card listen">
          <button onClick={toggleListening} disabled={!listening && !canListen} title={shortcuts.listen}>
            {listening ? "Stop listening" : "Start listening"}
          </button>
          <label className="check">
            <input type="checkbox" checked={autoAnswer} onChange={(e) => setAutoAnswer(e.target.checked)} />
            Answer the interviewer's questions automatically
          </label>
          {!listening && ( // leave the room to the answers during a call
            <>
              <label className="check">
                <input
                  type="checkbox"
                  checked={withMic}
                  disabled={starting}
                  onChange={(e) => setWithMic(e.target.checked)}
                />
                Also transcribe my microphone (use headphones)
              </label>
              <small className="muted">
                {providers?.transcription === false
                  ? "Listening needs OPENAI_API_KEY on the server."
                  : "Works with Zoom, Meet, Teams or any app. Make sure everyone on the call has agreed."}
              </small>
            </>
          )}
        </section>
      )}

      {live && (
        <article className="card live" aria-busy="true">
          {live.question && <strong>{live.question}</strong>}
          {live.text ? <Markdown>{live.text}</Markdown> : <p className="muted">Thinking…</p>}
        </article>
      )}
      {session.answers.toReversed().map((a, i) => (
        <details key={a.id} className="card" open={i === 0 && !live}>
          <summary>{a.question}</summary>
          <Markdown>{a.content}</Markdown>
          <small className="muted">
            {a.model}
            {a.status !== "complete" && ` · ${a.status}`}
          </small>
        </details>
      ))}

      {active && (
        <form onSubmit={submit} className="card">
          <label>
            Question
            <textarea
              rows={2}
              value={question}
              maxLength={8000}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="Leave empty to answer the interviewer's last line"
            />
          </label>
          {live ? (
            <button type="button" onClick={interview.stopAnswer}>Stop</button>
          ) : (
            <button disabled={!question.trim() && !heard} title={shortcuts.answer}>
              Suggest an answer
            </button>
          )}
        </form>
      )}

      <h2>Transcript</h2>
      <div className="card transcript" ref={transcript}>
        {session.segments.length === 0 && <p className="muted">Nothing yet.</p>}
        {session.segments.map((s) => (
          <p key={s.id} className={s.speaker}>
            <strong>{NAMES[s.speaker]}</strong> {s.text}
          </p>
        ))}
      </div>
    </main>
  );
}
