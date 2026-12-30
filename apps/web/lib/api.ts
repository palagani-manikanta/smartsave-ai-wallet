// Small fetch wrapper for the SmartSave API.
// The auth layer registers a token getter; every call asks it for a fresh token
// (Clerk session tokens expire after about a minute, so tokens are never cached here).

const API_BASE = process.env.NEXT_PUBLIC_API_URL || "/api/v1";
const TIMEOUT_MS = 60_000;

type TokenGetter = () => Promise<string | null>;
let getToken: TokenGetter = async () => null;

export function setTokenGetter(fn: TokenGetter) {
  getToken = fn;
}

export class ApiError extends Error {
  constructor(message: string, public readonly status: number, public readonly code?: string) {
    super(message);
  }
}

interface Options {
  method?: "GET" | "POST" | "PUT" | "DELETE";
  json?: unknown;
  form?: FormData;
  /** Sent as Idempotency-Key: the server moves money at most once per key. */
  idempotencyKey?: string;
}

export async function api<T = unknown>(path: string, { method = "GET", json, form, idempotencyKey }: Options = {}): Promise<T> {
  const token = await getToken();
  if (!token) throw new ApiError("You are signed out. Please sign in again.", 401);

  const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
  if (json !== undefined) headers["Content-Type"] = "application/json";
  if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;

  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method,
      headers,
      body: form ?? (json !== undefined ? JSON.stringify(json) : undefined),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new ApiError("Could not reach the server. Check your connection and try again.", 0);
  }

  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const message = body?.message || (res.status >= 500 ? "Something went wrong on the server. Please try again." : `Request failed (${res.status})`);
    throw new ApiError(message, res.status, typeof body?.code === "string" ? body.code : undefined);
  }
  return body?.data as T;
}

/** A random key for one money action. getRandomValues also works on plain http (randomUUID does not). */
export function newIdempotencyKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}
