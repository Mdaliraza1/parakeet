import { expect, test } from "vitest";
import { readEvents } from "./sse";

async function parse(bytes: Uint8Array, size: number) {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (let i = 0; i < bytes.length; i += size) controller.enqueue(bytes.slice(i, i + size));
      controller.close();
    },
  });
  const events = [];
  for await (const event of readEvents(body)) events.push(event);
  return events;
}

test("gives the same events however the bytes are chunked", async () => {
  const text = 'event: delta\ndata: {"text":"héllo 👋\\n\\n"}\n\nevent: done\ndata: {"id":1}\n\n';
  const bytes = new TextEncoder().encode(text);
  const expected = [
    { event: "delta", data: { text: "héllo 👋\n\n" } },
    { event: "done", data: { id: 1 } },
  ];
  for (const size of [1, 2, 3, 7, bytes.length]) expect(await parse(bytes, size)).toEqual(expected);
});

test("ignores an unfinished event at the end", async () => {
  const bytes = new TextEncoder().encode('event: done\ndata: {"id":1}\n\nevent: delta\ndata: {"te');
  expect(await parse(bytes, 5)).toEqual([{ event: "done", data: { id: 1 } }]);
});
