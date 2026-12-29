import { expect, test } from "vitest";
import { isQuestion } from "./question";
import { encodeWav, SAMPLE_RATE, SpeechSplitter } from "./speech";

const FRAME = 512;

function run(parts: [seconds: number, level: number][]) {
  const clips: number[] = [];
  const splitter = new SpeechSplitter((s) => clips.push(s.length / SAMPLE_RATE));
  for (const [seconds, level] of parts)
    for (let i = 0; i < (seconds * SAMPLE_RATE) / FRAME; i++)
      splitter.push(new Float32Array(FRAME).map((_, n) => level * Math.sin(n / 3)));
  return { clips, splitter };
}

test("silence sends nothing", () => {
  expect(run([[60, 0]]).clips).toEqual([]);
});

test("a pause splits utterances, a short breath does not", () => {
  const { clips } = run([[2, 0], [2, 0.2], [0.4, 0], [1, 0.2], [2, 0], [1, 0.2], [2, 0]]);
  expect(clips).toHaveLength(2);
  expect(clips[0]).toBeGreaterThan(4); // 3.4 s of speech, plus pre-roll and closing silence
  expect(clips[0]).toBeLessThan(4.8);
});

test("clicks are ignored", () => {
  expect(run([[1, 0], [0.1, 0.5], [2, 0]]).clips).toEqual([]);
});

test("quiet speech after loud speech is still heard", () => {
  expect(run([[10, 0.3], [2, 0.001], [2, 0.05], [2, 0.001]]).clips).toHaveLength(2);
});

test("long speech is cut, not lost", () => {
  const { clips, splitter } = run([[60, 0.2]]);
  splitter.flush();
  expect(Math.max(...clips)).toBeLessThan(25.1);
  expect(clips.reduce((a, b) => a + b)).toBeCloseTo(60, 0);
});

test("steady background hum stops being treated as speech", () => {
  const { clips } = run([[300, 0.02]]);
  expect(clips.length).toBeLessThan(5);
});

test("wav header matches its data", async () => {
  const view = new DataView(await encodeWav(new Float32Array([0, 1, -2])).arrayBuffer());
  expect(view.byteLength).toBe(50);
  expect(view.getUint32(4, true)).toBe(42);
  expect(view.getUint32(40, true)).toBe(6);
  expect([view.getInt16(46, true), view.getInt16(48, true)]).toEqual([32767, -32767]);
});

test.each([
  "Tell me about yourself.",
  "Why do you want to leave your current job?",
  "Great, thanks. Walk me through your last project.",
  "So how would you design a rate limiter.",
  "Can you hear me? Okay. What is your biggest weakness?",
  "¿Por qué quieres este trabajo?",
  "आप यह नौकरी क्यों चाहते हैं?",
  "なぜ転職したいのですか？",
])("question: %s", (text) => expect(isQuestion(text)).toBe(true));

test.each([
  "Can you hear me?",
  "Hi Ali, how are you doing today?",
  "Right?",
  "Our team has twelve engineers.",
  "What a day.",
  "Thanks, that makes sense.",
  "",
])("not a question: %s", (text) => expect(isQuestion(text)).toBe(false));
