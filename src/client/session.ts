import { SESSION_HEADER, isValidSessionId } from "../shared/session.js";

const SESSION_STORAGE_KEY = "pdf-studio-session-id";

let cachedSessionId: string | null = null;
let boot: Promise<string> | null = null;

/**
 * Ensure a server-minted session id (HttpOnly cookie + sessionStorage mirror).
 * Client never invents UUIDs and never writes document.cookie (keeps HttpOnly intact).
 */
export async function ensureSession(): Promise<string> {
  if (cachedSessionId && isValidSessionId(cachedSessionId)) return cachedSessionId;
  if (boot) return boot;

  boot = (async () => {
    const res = await fetch("/api/session", {
      method: "GET",
      credentials: "same-origin",
      headers: { Accept: "application/json" },
    });
    if (!res.ok) throw new Error("Failed to establish session");
    const data = (await res.json()) as { sessionId?: string };
    const fromBody = data.sessionId;
    const fromHeader = res.headers.get(SESSION_HEADER);
    const id = isValidSessionId(fromBody)
      ? fromBody
      : isValidSessionId(fromHeader)
        ? fromHeader
        : null;
    if (!id) throw new Error("Invalid session id from server");
    cachedSessionId = id;
    sessionStorage.setItem(SESSION_STORAGE_KEY, id);
    return id;
  })().finally(() => {
    boot = null;
  });

  return boot;
}

/** Sync accessor after `ensureSession()` — falls back to sessionStorage. */
export function getSessionId(): string {
  if (cachedSessionId && isValidSessionId(cachedSessionId)) return cachedSessionId;
  const stored = sessionStorage.getItem(SESSION_STORAGE_KEY);
  if (isValidSessionId(stored)) {
    cachedSessionId = stored;
    return stored;
  }
  throw new Error("Session not initialized — call ensureSession() first");
}

export function sessionStorageKey(base: string): string {
  return `pdf-studio:${getSessionId()}:${base}`;
}

/**
 * Local document blobs stay on-device (local-first). XSS on this origin can still
 * read them — mitigated by strict CSP (no script unsafe-inline) + HTML allowlist.
 */
export function storeGet(base: string): string | null {
  return localStorage.getItem(sessionStorageKey(base));
}

export function storeSet(base: string, value: string): void {
  localStorage.setItem(sessionStorageKey(base), value);
}

export function storeRemove(base: string): void {
  localStorage.removeItem(sessionStorageKey(base));
}

/** fetch() that attaches the anonymous session header (must match HttpOnly cookie). */
export async function apiFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  await ensureSession();
  const headers = new Headers(init.headers);
  headers.set(SESSION_HEADER, getSessionId());
  return fetch(input, { ...init, headers, credentials: "same-origin" });
}
