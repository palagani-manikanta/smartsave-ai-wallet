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
  /** True when at least one attempt may have reached the service (it answered, or the call timed out). */
  reached = false;
}

interface CallOptions {
  service: string;
  url: string;
  init: RequestInit;
  /** Extra attempts after the first one. Only use > 0 for calls that are safe to repeat. */
  retries?: number;
  timeoutMs?: number;
  /**
   * Also retry after a timeout (default true). Set false for slow work such as
   * OCR or the AI check: a timeout there means the service is busy, and a
   * second try would only double the wait. Network errors and 502/503/504 are
   * still retried.
   */
  retryOnTimeout?: boolean;
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const backoffMs = (attempt: number) => 250 * 2 ** (attempt - 1);

/** The longest a callService call with these settings can take (all attempts time out). */
export function callBudgetMs(retries: number, timeoutMs = env.serviceTimeoutMs): number {
  let total = (retries + 1) * timeoutMs;
  for (let attempt = 1; attempt <= retries; attempt++) total += backoffMs(attempt);
  return total;
}

/**
 * fetch with a timeout and optional retries.
 * Retries happen on network errors, timeouts and 502/503/504 only.
 */
export async function callService<T>({
  service,
  url,
  init,
  retries = 0,
  timeoutMs = env.serviceTimeoutMs,
  retryOnTimeout = true,
}: CallOptions): Promise<T> {
  let lastError: ServiceCallError | undefined;
  let reached = false;
  const fail = (err: ServiceCallError) => {
    err.reached = reached;
    return err;
  };

  for (let attempt = 0; attempt <= retries; attempt++) {
    if (attempt > 0) await sleep(backoffMs(attempt));
    try {
      const res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
      reached = true;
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
      if (err instanceof ServiceCallError && err.status && ![502, 503, 504].includes(err.status)) throw fail(err);
      if (!(err instanceof ServiceCallError)) {
        const timedOut = err instanceof Error && err.name === "TimeoutError";
        if (timedOut) reached = true;
        lastError = new ServiceCallError(`${service} ${timedOut ? "timed out" : "unreachable"}`, service);
        if (timedOut && !retryOnTimeout) {
          logger.warn({ service, attempt: attempt + 1, err: lastError.message }, "Service call failed");
          throw fail(lastError);
        }
      }
    }
    logger.warn({ service, attempt: attempt + 1, err: lastError?.message }, "Service call failed");
  }
  throw fail(lastError ?? new ServiceCallError(`${service} failed`, service));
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
