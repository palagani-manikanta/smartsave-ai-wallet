// Test helpers: a fake OCR / AI / wallet service on a random local port,
// so the API's money logic can be tested without the Python services.
import http from "http";
import { AddressInfo } from "net";

export interface StubCall {
  path: string;
  body: string;
}

export type StubHandler = (call: StubCall) => { status: number; body: unknown; delayMs?: number };

export interface Stub {
  url: string;
  calls: StubCall[];
  handlers: Record<string, StubHandler>;
  close: () => Promise<void>;
}

export const defaultHandlers = (): Record<string, StubHandler> => ({
  "/health": () => ({ status: 200, body: { status: "UP" } }),
  "/ocr": () => ({
    status: 200,
    body: {
      success: true,
      rawText: "CITY HOSPITAL\nTotal Due: 100.00",
      confidence: 0.9,
      pages: 1,
      fields: { merchant: "CITY HOSPITAL", date: "2026-01-01", amount: "100.00" },
      amountFound: true,
    },
  }),
  "/verify": () => ({
    status: 200,
    body: { approved: true, essential: true, category: "Medical", confidence: 0.95, reason: "Hospital bill", model: "stub" },
  }),
  "/transfer": () => ({
    status: 200,
    body: {
      success: true,
      duplicate: false,
      transactionId: "00000000-0000-0000-0000-000000000000",
      walletBalance: 0,
      strictSavingsBalance: 0,
      normalSavingsBalance: 0,
      message: "ok",
    },
  }),
});

export async function startStub(): Promise<Stub> {
  const calls: StubCall[] = [];
  const handlers = defaultHandlers();
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const call = { path: req.url ?? "", body: Buffer.concat(chunks).toString("utf8") };
      if (call.path !== "/health") calls.push(call);
      const handler = handlers[call.path];
      const out = handler ? handler(call) : { status: 404, body: { detail: "not found" } };
      const send = () => {
        if (res.destroyed) return;
        res.writeHead(out.status, { "Content-Type": "application/json" });
        res.end(JSON.stringify(out.body));
      };
      if (out.delayMs) setTimeout(send, out.delayMs);
      else send();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    calls,
    handlers,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

/** Point the API at the stub. Must run before the app is imported. */
export function configureEnv(stubUrl: string) {
  process.env.OCR_SERVICE_URL = stubUrl;
  process.env.AI_SERVICE_URL = stubUrl;
  process.env.WALLET_SERVICE_URL = stubUrl;
  process.env.SERVICE_TIMEOUT_MS = "300";
  process.env.TRANSFER_DEADLINE_GRACE_MS = "200";
  process.env.DEMO_MODE = "true";
  process.env.RATE_LIMIT_PER_15_MIN = "100000";
}
