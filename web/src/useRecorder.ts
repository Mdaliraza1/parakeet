import { useEffect, useRef, useState } from "react";

/** Record one microphone clip at a time and hand it over when recording stops. */
export function useRecorder(onClip: (clip: Blob, extension: string) => void) {
  const [recording, setRecording] = useState(false);
  const recorder = useRef<MediaRecorder | null>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      recorder.current?.stream.getTracks().forEach((t) => t.stop());
    };
  }, []);

  async function start() {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    if (!mounted.current) return stream.getTracks().forEach((t) => t.stop());
    const active = new MediaRecorder(stream);
    const chunks: Blob[] = [];
    active.ondataavailable = (e) => chunks.push(e.data);
    active.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      if (!mounted.current) return;
      setRecording(false);
      // Chrome and Firefox record webm or ogg; Safari records mp4.
      const extension = active.mimeType.match(/webm|ogg|mp4/)?.[0] ?? "webm";
      onClip(new Blob(chunks, { type: active.mimeType }), extension);
    };
    recorder.current = active;
    active.start();
    setRecording(true);
  }

  return { recording, start, stop: () => recorder.current?.stop() };
}
