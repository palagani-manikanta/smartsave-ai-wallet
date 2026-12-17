import { env } from "@/config/env";
import { logger } from "@/config/logger";

export class ServiceCallError extends Error {
  constructor(
    message: string,
    public readonly service: string,
    /** HTTP status from the service, or undefined when it could not be reached. */
    public readonly status?: number,
    public readonly body?: unknown
  ) {
    super(message);
  }
}

interface CallOptions {
  service: string;
  url: string;
  init: RequestInit;
  /** Extra attempts after the first one. Only use > 0 for calls that are safe to repeat. */
  retries?: number;
  timeoutMs?: number;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * fetch with a timeout and optional retries.
 * Retries happen on network errors, timeouts and 502/503/504 only.
 */
export async function callService<T>({ service, url, init, retries = 0, timeoutMs = env.serviceTimeoutMs }: CallOptions): Promise<T> {
  let lastError: ServiceCallError | undefined;

  for (let attempt = 0; attempt <= retries; attempt++) {
    if (attempt > 0) await sleep(250 * 2 ** (attempt - 1));
    try {
      const res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
      const text = await res.text();
      let body: unknown = text;
      try {
        body = text ? JSON.parse(text) : undefined;
      } catch {
        /* not JSON */
      }
      if (res.ok) return body as T;

      lastError = new ServiceCallError(`${service} returned ${res.status}`, service, res.status, body);
      if (![502, 503, 504].includes(res.status)) throw lastError;
    } catch (err) {
      if (err instanceof ServiceCallError && err.status && ![502, 503, 504].includes(err.status)) throw err;
      if (!(err instanceof ServiceCallError)) {
        const reason = err instanceof Error && err.name === "TimeoutError" ? "timed out" : "unreachable";
        lastError = new ServiceCallError(`${service} ${reason}`, service);
      }
    }
    logger.warn({ service, attempt: attempt + 1, err: lastError?.message }, "Service call failed");
  }
  throw lastError ?? new ServiceCallError(`${service} failed`, service);
}

/** Pull a readable message out of a FastAPI error body ({ detail: "..." } or a validation list). */
export function detailOf(body: unknown, fallback: string): string {
  if (body && typeof body === "object" && "detail" in body) {
    const detail = (body as { detail: unknown }).detail;
    if (typeof detail === "string") return detail;
    if (Array.isArray(detail) && detail[0]?.msg) return String(detail[0].msg);
  }
  return fallback;
}
