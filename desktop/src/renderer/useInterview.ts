import { useCallback, useEffect, useRef, useState } from "react";
import { api, type Providers, type SessionDetail } from "@web/api";
import { isQuestion } from "@web/question";
import { useLiveAudio } from "@web/useLiveAudio";

const PAINT_EVERY = 50; // ms between redraws while an answer streams in

/** One interview session: what was said, the answers, and the answer being written. */
export function useInterview(id: string, autoAnswer: boolean) {
  const [session, setSession] = useState<SessionDetail>();
  const [providers, setProviders] = useState<Providers>();
  const [error, setError] = useState("");
  const [live, setLive] = useState<{ question: string; text: string } | null>(null);
  const [starting, setStarting] = useState(false);
  const [ending, setEnding] = useState(false);
  const auto = useRef(autoAnswer);
  auto.current = autoAnswer;
  const abort = useRef<AbortController | null>(null);
  const nextQuestion = useRef<string | null>(null);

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

  const summarising = session?.summary_status === "pending";
  useEffect(() => {
    if (!summarising) return;
    const timer = setInterval(() => load().catch(fail), 2000);
    return () => clearInterval(timer);
  }, [summarising, load]);

  /** Answer a question, or the interviewer's last line when it is empty. */
  async function ask(question: string): Promise<boolean> {
    if (abort.current) return false;
    const controller = new AbortController();
    abort.current = controller;
    setError("");
    let text = "";
    let timer: ReturnType<typeof setTimeout> | undefined;
    const paint = () => {
      timer = undefined;
      setLive({ question, text });
    };
    paint();
    let ok = false;
    try {
      await api.ask(
        id,
        question,
        (part) => {
          text += part;
          timer ??= setTimeout(paint, PAINT_EVERY);
        },
        controller.signal,
      );
      ok = true;
    } catch (e) {
      if (!controller.signal.aborted) fail(e);
      // The server stores the partial answer just after it notices the disconnect.
      else await new Promise((resolve) => setTimeout(resolve, 300));
    }
    await load().catch(fail);
    clearTimeout(timer);
    abort.current = null;
    setLive(null);
    const next = nextQuestion.current;
    nextQuestion.current = null;
    if (next) void ask(next);
    return ok;
  }

  const audio = useLiveAudio({
    onError: setError,
    onSpeech: async (speaker, clip) => {
      const segment = await api.sendAudio(id, speaker, clip, "wav");
      if (!segment) return;
      if (speaker === "interviewer" && auto.current && isQuestion(segment.text)) {
        // Let an answer that is being read finish; only the newest question waits behind it.
        if (abort.current) nextQuestion.current = segment.text;
        else void ask(segment.text);
      }
      await load();
    },
  });

  useEffect(() => {
    window.desktop.setListening(audio.listening);
    return () => window.desktop.setListening(false);
  }, [audio.listening]);

  async function listen(withMicrophone: boolean) {
    setStarting(true);
    setError("");
    try {
      await audio.start(withMicrophone);
    } catch (e) {
      // How Electron reports that the user pressed Cancel in the consent dialog.
      if (e instanceof DOMException && e.name === "AbortError")
        setError("InterviewPilot was not allowed to use this computer's sound.");
      else fail(e);
    }
    setStarting(false);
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

  return {
    session,
    providers,
    error,
    live,
    starting,
    ending,
    listening: audio.listening,
    transcribing: audio.waiting > 0,
    ask,
    stopAnswer: () => abort.current?.abort(),
    listen,
    stopListening: audio.stop,
    end,
  };
}
