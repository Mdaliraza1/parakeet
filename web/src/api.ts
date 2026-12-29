import { readEvents } from "./sse";

export type Speaker = "you" | "interviewer";
export type User = { id: string; email: string };
export type Segment = { id: number; speaker: Speaker; text: string; created_at: string };
export type DocumentKind = "resume" | "job" | "other";
export type Document = {
  id: string;
  kind: DocumentKind;
  name: string;
  embedding_model: string | null;
  created_at: string;
};
export type Answer = { id: number; question: string; content: string; model: string; status: string };
export type Session = {
  id: string;
  title: string;
  role: string;
  company: string;
  notes: string;
  provider: string;
  created_at: string;
  ended_at: string | null;
  summary: string | null;
  summary_status: "none" | "pending" | "ready" | "failed";
};
export type SessionDetail = Session & { documents: Document[]; segments: Segment[]; answers: Answer[] };
export type Providers = {
  default: string | null;
  chat: { name: string; model: string }[];
  transcription: boolean;
};

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

async function send(method: string, path: string, body?: unknown, signal?: AbortSignal) {
  const isForm = body instanceof FormData;
  const response = await fetch(`/api${path}`, {
    method,
    signal,
    headers: body && !isForm ? { "Content-Type": "application/json" } : undefined,
    body: isForm ? body : body ? JSON.stringify(body) : undefined,
  });
  if (!response.ok) {
    const detail = (await response.json().catch(() => null))?.detail;
    // FastAPI validation errors are a list; every other error is a string.
    const message = Array.isArray(detail)
      ? detail.map((d) => `${d.loc.at(-1)}: ${d.msg}`).join(". ")
      : (detail ?? "The server could not be reached.");
    throw new ApiError(response.status, message);
  }
  return response;
}

async function json<T>(method: string, path: string, body?: unknown): Promise<T> {
  return (await send(method, path, body)).json();
}

export const api = {
  me: () => json<User>("GET", "/auth/me"),
  login: (email: string, password: string) => json<User>("POST", "/auth/login", { email, password }),
  register: (email: string, password: string) =>
    json<User>("POST", "/auth/register", { email, password }),
  logout: () => send("POST", "/auth/logout"),
  providers: () => json<Providers>("GET", "/providers"),
  sessions: () => json<Session[]>("GET", "/sessions"),
  session: (id: string) => json<SessionDetail>("GET", `/sessions/${id}`),
  createSession: (body: Partial<Session> & { document_ids: string[] }) => json<Session>("POST", "/sessions", body),
  deleteSession: (id: string) => send("DELETE", `/sessions/${id}`),
  endSession: (id: string) => json<Session>("POST", `/sessions/${id}/end`),
  documents: () => json<Document[]>("GET", "/documents"),
  document: (id: string) => json<Document & { text: string }>("GET", `/documents/${id}`),
  addDocument: (form: FormData) => json<Document>("POST", "/documents", form),
  deleteDocument: (id: string) => send("DELETE", `/documents/${id}`),
  addSegment: (id: string, speaker: Speaker, text: string) =>
    json<Segment>("POST", `/sessions/${id}/segments`, { speaker, text }),
  sendAudio: (id: string, speaker: Speaker, clip: Blob, extension: string) => {
    const form = new FormData();
    form.append("speaker", speaker);
    form.append("file", clip, `clip.${extension}`);
    return json<Segment | null>("POST", `/sessions/${id}/audio`, form);
  },
  /** Stream an answer. Aborting the signal also stops the model on the server. */
  async ask(id: string, question: string, onText: (text: string) => void, signal: AbortSignal) {
    const body = question ? { question } : {};
    const response = await send("POST", `/sessions/${id}/answer`, body, signal);
    for await (const { event, data } of readEvents(response.body!)) {
      if (event === "delta") onText(data.text);
      else if (event === "error") throw new Error(data.message);
      else if (event === "done") return;
    }
    throw new Error("The connection dropped before the answer finished.");
  },
};
