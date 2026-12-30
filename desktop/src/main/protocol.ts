import { protocol, type Session } from "electron";
import { readFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";

export const ORIGIN = "app://interviewpilot";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
};
const POLICY =
  "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; " +
  "object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

export type Backend = { url: () => string; onSignedOut: () => void };

/** Must run before the app is ready. */
export function registerScheme() {
  const privileges = { standard: true, secure: true, supportFetchAPI: true, stream: true };
  protocol.registerSchemesAsPrivileged([{ scheme: "app", privileges }]);
}

/**
 * Copy a response body, stopping the backend request when the page stops reading. Electron does not
 * abort request.signal in that case, so without this a cancelled answer would keep the model running.
 */
function relay(body: ReadableStream<Uint8Array>, stop: () => void) {
  const reader = body.getReader();
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const { done, value } = await reader.read();
      if (done) controller.close();
      else controller.enqueue(value);
    },
    cancel: stop,
  });
}

const problem = (status: number, detail: string) => Response.json({ detail }, { status });

/**
 * Pass an API call on to the backend. The windows use the same relative /api addresses as the web
 * app, and the login cookie stays in this session's cookie store, out of reach of page scripts.
 */
async function forward(request: Request, path: string, session: Session, backend: Backend) {
  const server = backend.url();
  const headers = new Headers();
  const type = request.headers.get("content-type");
  if (type) headers.set("content-type", type);
  const abort = new AbortController();
  let response: Response;
  try {
    response = await session.fetch(server + path, {
      method: request.method,
      headers,
      body: ["GET", "HEAD"].includes(request.method) ? undefined : await request.arrayBuffer(),
      credentials: "include",
      redirect: "error",
      signal: abort.signal,
    });
  } catch {
    return problem(502, `Cannot reach the InterviewPilot server at ${server}. Is it running?`);
  }
  if (response.status === 401 && !path.startsWith("/api/auth/")) backend.onSignedOut();
  return new Response(response.body && relay(response.body, () => abort.abort()), {
    status: response.status,
    headers: { "content-type": response.headers.get("content-type") ?? "application/json" },
  });
}

/** Serve the app's own files and, only for sessions given a backend, its API. */
export function serveApp(session: Session, folder: string, backend?: Backend) {
  session.protocol.handle("app", async (request) => {
    const url = new URL(request.url);
    if (url.origin !== ORIGIN && url.host !== "interviewpilot") return problem(404, "Not found.");
    if (url.pathname.startsWith("/api/")) {
      if (!backend) return problem(403, "This window cannot use the server.");
      return forward(request, url.pathname + url.search, session, backend);
    }
    const file = resolve(folder, `.${decodeURIComponent(url.pathname)}`);
    const contentType = TYPES[extname(file)];
    if (!file.startsWith(folder + sep) || !contentType) return problem(404, "Not found.");
    try {
      const headers = { "content-type": contentType, "content-security-policy": POLICY };
      return new Response(new Uint8Array(await readFile(file)), { headers });
    } catch {
      return problem(404, "Not found.");
    }
  });
}
