import { useCallback, useEffect, useRef, useState } from "react";
import type { Speaker } from "./api";
import { encodeWav, SAMPLE_RATE, SpeechSplitter } from "./speech";

const MAX_FAILURES = 3;

type Options = {
  /** Transcribe and store one utterance. */
  onSpeech: (speaker: Speaker, clip: Blob) => Promise<void>;
  onError: (message: string) => void;
};

async function shareCallAudio(): Promise<MediaStream> {
  if (!navigator.mediaDevices?.getDisplayMedia)
    throw new Error("This browser cannot capture call audio. Use Chrome or Edge on a computer.");
  const options = {
    video: true, // browsers refuse to share audio on its own
    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    systemAudio: "include",
    selfBrowserSurface: "exclude",
  };
  const stream = await navigator.mediaDevices.getDisplayMedia(options);
  if (!stream.getAudioTracks().length) {
    stream.getTracks().forEach((t) => t.stop());
    throw new Error(
      "No audio was shared. Choose the call's tab and turn on the audio option in the share window.",
    );
  }
  // Only the sound is used, so stop looking at the picture straight away.
  stream.getVideoTracks().forEach((t) => t.stop());
  return stream;
}

/** Listen to the call and, optionally, the microphone, one utterance at a time. */
export function useLiveAudio(options: Options) {
  const latest = useRef(options);
  latest.current = options;
  const [listening, setListening] = useState(false);
  const [waiting, setWaiting] = useState(0); // utterances being transcribed
  const uploads = useRef(new Set<Promise<void>>());
  const cleanup = useRef<(() => void) | null>(null);
  const run = useRef(0); // identifies the current start, so that a stale one can be dropped

  /** Stop listening. Speech already heard is still transcribed. */
  const stop = useCallback(() => {
    run.current++;
    cleanup.current?.();
    cleanup.current = null;
    setListening(false);
  }, []);

  useEffect(() => stop, [stop]);

  async function start(withMicrophone: boolean) {
    stop();
    const id = run.current;
    const streams: MediaStream[] = [];
    const splitters: SpeechSplitter[] = [];
    let context: AudioContext | undefined;
    const release = () => {
      splitters.forEach((s) => s.flush());
      streams.forEach((s) => s.getTracks().forEach((t) => t.stop()));
      if (context && context.state !== "closed") void context.close();
    };
    let failures = 0;

    try {
      const call = await shareCallAudio();
      streams.push(call);
      const sources: [Speaker, MediaStream][] = [["interviewer", call]];
      if (withMicrophone) {
        const mic = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true },
        });
        streams.push(mic);
        sources.push(["you", mic]);
      }
      context = new AudioContext({ sampleRate: SAMPLE_RATE });
      await context.audioWorklet.addModule("/capture-worklet.js");
      await context.resume();
      if (id !== run.current) return release();

      for (const [speaker, stream] of sources) {
        // One upload at a time per speaker keeps their lines in order.
        let queue = Promise.resolve();
        const splitter = new SpeechSplitter((samples) => {
          setWaiting((n) => n + 1);
          const upload = queue.then(async () => {
            try {
              await latest.current.onSpeech(speaker, encodeWav(samples));
              failures = 0;
            } catch (e) {
              latest.current.onError((e as Error).message);
              if (++failures >= MAX_FAILURES && id === run.current) {
                stop();
                latest.current.onError(`Stopped listening: ${(e as Error).message}`);
              }
            } finally {
              setWaiting((n) => n - 1);
              uploads.current.delete(upload);
            }
          });
          uploads.current.add(upload);
          queue = upload;
        });
        splitters.push(splitter);
        const node = new AudioWorkletNode(context, "capture", { numberOfOutputs: 0 });
        node.port.onmessage = (e) => splitter.push(e.data);
        context.createMediaStreamSource(new MediaStream(stream.getAudioTracks())).connect(node);
        stream.getAudioTracks()[0].onended = () => {
          if (id !== run.current) return;
          stop();
          latest.current.onError(
            speaker === "you" ? "The microphone was disconnected." : "Audio sharing has ended.",
          );
        };
      }
      cleanup.current = release;
      setListening(true);
    } catch (e) {
      release();
      const denied = e instanceof DOMException && e.name === "NotAllowedError";
      throw denied ? new Error("Permission to use the audio was not given.") : e;
    }
  }

  /** Stop, and wait until everything already heard has been transcribed. */
  async function finish() {
    stop();
    await Promise.all(uploads.current);
  }

  return { listening, waiting, start, stop, finish };
}
