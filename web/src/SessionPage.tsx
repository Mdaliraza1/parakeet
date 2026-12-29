import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import Markdown from "react-markdown";
import { useParams } from "react-router-dom";
import { api, type Providers, type SessionDetail, type Speaker } from "./api";
import { isQuestion } from "./question";
import { useLiveAudio } from "./useLiveAudio";
import { useRecorder } from "./useRecorder";

const NAMES: Record<Speaker, string> = { you: "You", interviewer: "Interviewer" };

export function SessionPage() {
  const id = useParams().id!;
  const [session, setSession] = useState<SessionDetail>();
  const [providers, setProviders] = useState<Providers>();
  const [error, setError] = useState("");
  const [speaker, setSpeaker] = useState<Speaker>("interviewer");
  const [line, setLine] = useState("");
  const [question, setQuestion] = useState("");
  const [live, setLive] = useState<string | null>(null);
  const [transcribing, setTranscribing] = useState(false);
  const [ending, setEnding] = useState(false);
  const [withMic, setWithMic] = useState(true);
  const [autoAnswer, setAutoAnswer] = useState(true);
  const autoAnswerRef = useRef(autoAnswer);
  autoAnswerRef.current = autoAnswer;
  const nextQuestion = useRef<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  const transcriptEnd = useRef<HTMLDivElement>(null);

  const fail = (e: unknown) => setError((e as Error).message);
  const load = useCallback(() => api.session(id).then(setSession), [id]);

  useEffect(() => {
    load().catch(fail);
    api.providers().then(setProviders, fail);
    return () => {
      nextQuestion.current = null;
      abort.current?.abort();
    };
  }, [load]);

  const pending = session?.summary_status === "pending";
  useEffect(() => {
    if (!pending) return;
    const timer = setInterval(() => load().catch(fail), 2000);
    return () => clearInterval(timer);
  }, [pending, load]);

  const count = session?.segments.length;
  useEffect(() => {
    // Braces matter: newer browsers return a promise here, which React would call as cleanup.
    transcriptEnd.current?.scrollIntoView({ block: "nearest" });
  }, [count]);

  const recorder = useRecorder(async (clip, extension) => {
    setTranscribing(true);
    setError("");
    try {
      if (!(await api.sendAudio(id, speaker, clip, extension))) setError("No speech was detected.");
      await load();
    } catch (e) {
      fail(e);
    } finally {
      setTranscribing(false);
    }
  });

  async function addLine(event: FormEvent) {
    event.preventDefault();
    setError("");
    try {
      await api.addSegment(id, speaker, line);
      setLine("");
      await load();
    } catch (e) {
      fail(e);
    }
  }

  const audio = useLiveAudio({
    onError: setError,
    onSpeech: async (from, clip) => {
      const segment = await api.sendAudio(id, from, clip, "wav");
      if (!segment) return;
      if (from === "interviewer" && autoAnswerRef.current && isQuestion(segment.text)) {
        // Let an answer that is being read finish; only the newest question waits behind it.
        if (abort.current) nextQuestion.current = segment.text;
        else void answer(segment.text);
      }
      await load();
    },
  });

  /** Answer a question, or the interviewer's last line when it is empty. */
  async function answer(text: string): Promise<boolean> {
    const controller = new AbortController();
    abort.current = controller;
    setError("");
    setLive("");
    let ok = false;
    try {
      await api.ask(id, text, (t) => setLive((s) => (s ?? "") + t), controller.signal);
      ok = true;
    } catch (e) {
      if (!controller.signal.aborted) fail(e);
      // The server stores the partial answer just after it notices the disconnect.
      else await new Promise((resolve) => setTimeout(resolve, 300));
    }
    await load().catch(fail);
    abort.current = null;
    setLive(null);
    const next = nextQuestion.current;
    nextQuestion.current = null;
    if (next) void answer(next);
    return ok;
  }

  async function ask(event: FormEvent) {
    event.preventDefault();
    if (abort.current) return;
    if (await answer(question.trim())) setQuestion("");
  }

  async function end() {
    setEnding(true);
    await audio.finish();
    nextQuestion.current = null;
    try {
      await api.endSession(id);
      await load();
    } catch (e) {
      fail(e);
    }
    setEnding(false);
  }

  if (!session) return <p className="page error">{error}</p>;
  const active = !session.ended_at;
  const canAsk = question.trim() || session.segments.some((s) => s.speaker === "interviewer");

  return (
    <main className="page">
      <div className="row">
        <div>
          <h1>{session.title}</h1>
          <p className="muted">
            {[session.role, session.company, session.provider].filter(Boolean).join(" · ")}
          </p>
          {session.documents.length > 0 && (
            <p className="muted">Using: {session.documents.map((d) => d.name).join(", ")}</p>
          )}
        </div>
        {active && <button className="quiet" onClick={end} disabled={ending}>{ending ? "Ending…" : "End session"}</button>}
      </div>
      {error && <p className="error" role="alert">{error}</p>}

      {!active && (
        <section className="card">
          <h2>Summary</h2>
          {pending && <p className="muted">Writing the summary…</p>}
          {session.summary && <Markdown>{session.summary}</Markdown>}
          {session.summary_status === "failed" && (
            <p>
              The summary could not be created. <button onClick={end}>Try again</button>
            </p>
          )}
        </section>
      )}

      {active && (
        <section className="card listen">
          <div className="row">
            <div>
              <h2>Listen to the call</h2>
              <p className="muted" role="status">
                {!audio.listening
                  ? "Pick your Google Meet tab and turn on its audio in the share window."
                  : audio.waiting > 0
                    ? "Listening. Transcribing…"
                    : "Listening."}
              </p>
            </div>
            {audio.listening ? (
              <button onClick={audio.stop}>Stop listening</button>
            ) : (
              <button
                disabled={!providers?.transcription || recorder.recording}
                onClick={() => {
                  setError("");
                  audio.start(withMic).catch(fail);
                }}
              >
                Start listening
              </button>
            )}
          </div>
          <label className="check">
            <input
              type="checkbox"
              checked={autoAnswer}
              onChange={(e) => setAutoAnswer(e.target.checked)}
            />
            Suggest answers automatically when the interviewer asks something
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={withMic}
              disabled={audio.listening}
              onChange={(e) => setWithMic(e.target.checked)}
            />
            Also transcribe my microphone (use headphones)
          </label>
          <small className="muted">
            {providers?.transcription === false
              ? "Listening needs OPENAI_API_KEY."
              : "Speech is sent to OpenAI for transcription. Make sure everyone on the call has agreed."}
          </small>
        </section>
      )}

      <div className="columns">
        <section>
          <h2>Suggested answers</h2>
          {active && (
            <form onSubmit={ask} className="card">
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
              {live === null ? (
                <button disabled={!canAsk}>Suggest an answer</button>
              ) : (
                <button type="button" onClick={() => abort.current?.abort()}>
                  Stop
                </button>
              )}
            </form>
          )}
          {live !== null && (
            <article className="card live" aria-busy="true">
              {live ? <Markdown>{live}</Markdown> : <p className="muted">Thinking…</p>}
            </article>
          )}
          {session.answers.toReversed().map((a) => (
            <article key={a.id} className="card">
              <strong>{a.question}</strong>
              <Markdown>{a.content}</Markdown>
              <small className="muted">
                {a.model}
                {a.status !== "complete" && ` · ${a.status}`}
              </small>
            </article>
          ))}
          {live === null && session.answers.length === 0 && (
            <p className="muted">Answers will appear here.</p>
          )}
        </section>

        <section>
          <h2>Transcript</h2>
          <div className="card transcript">
            {session.segments.length === 0 && <p className="muted">Nothing yet.</p>}
            {session.segments.map((s) => (
              <p key={s.id} className={s.speaker}>
                <strong>{NAMES[s.speaker]}</strong> {s.text}
              </p>
            ))}
            <div ref={transcriptEnd} />
          </div>
          {active && (
            <form onSubmit={addLine} className="card">
              <label>
                Who is speaking
                <select
                  value={speaker}
                  disabled={recorder.recording || transcribing}
                  onChange={(e) => setSpeaker(e.target.value as Speaker)}
                >
                  <option value="interviewer">Interviewer</option>
                  <option value="you">You</option>
                </select>
              </label>
              <label>
                What was said
                <input value={line} maxLength={8000} onChange={(e) => setLine(e.target.value)} />
              </label>
              <div className="buttons">
                <button disabled={!line.trim()}>Add line</button>
                <button
                  type="button"
                  className="quiet"
                  disabled={!providers?.transcription || transcribing || audio.listening}
                  onClick={() => (recorder.recording ? recorder.stop() : recorder.start().catch(fail))}
                >
                  {transcribing ? "Transcribing…" : recorder.recording ? "Stop recording" : "Record"}
                </button>
              </div>
              <small className="muted">
                {providers?.transcription === false
                  ? "Recording needs OPENAI_API_KEY."
                  : "Recordings are sent to OpenAI. Record only with everyone's consent."}
              </small>
            </form>
          )}
        </section>
      </div>
    </main>
  );
}
