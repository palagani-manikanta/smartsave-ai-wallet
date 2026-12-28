import dotenv from "dotenv";

dotenv.config();

function num(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) {
    throw new Error(`${name} must be a positive number, got "${raw}"`);
  }
  return n;
}

const trimSlash = (url: string) => url.replace(/\/+$/, "");

export const env = {
  nodeEnv: process.env.NODE_ENV ?? "development",
  port: num("PORT", 5000),
  logLevel: process.env.LOG_LEVEL ?? "info",

  /** Demo mode: every request with the token "demo" acts as one shared demo user. */
  demoMode: process.env.DEMO_MODE === "true",
  clerkSecretKey: process.env.CLERK_SECRET_KEY ?? "",
  /**
   * Optional. The Clerk instance's PEM public key ("JWKS Public Key" in the Clerk dashboard,
   * API keys page). When set, sign-in tokens are checked locally, with no call to Clerk.
   * Literal "\n" in the value is turned into a newline so it fits on one line in .env.
   */
  clerkJwtKey: (process.env.CLERK_JWT_KEY ?? "").replace(/\\n/g, "\n").trim(),
  /**
   * Optional, comma separated. The web app origins allowed to use the API
   * (for example https://smartsave.example.com). Clerk puts the origin in each token ("azp").
   */
  clerkAuthorizedParties: (process.env.CLERK_AUTHORIZED_PARTIES ?? "")
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean),

  ocrUrl: trimSlash(process.env.OCR_SERVICE_URL ?? "http://localhost:5001"),
  aiUrl: trimSlash(process.env.AI_SERVICE_URL ?? "http://localhost:5002"),
  walletUrl: trimSlash(process.env.WALLET_SERVICE_URL ?? "http://localhost:5003"),
  serviceTimeoutMs: num("SERVICE_TIMEOUT_MS", 15000),
  /** Extra wait after a transfer deadline before checking whether it committed (allows for clock drift). */
  transferDeadlineGraceMs: num("TRANSFER_DEADLINE_GRACE_MS", 2000),

  corsOrigins: (process.env.CORS_ORIGIN ?? "http://localhost:3000")
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean),
  rateLimitPer15Min: num("RATE_LIMIT_PER_15_MIN", 600),
};

export const DEMO_TOKEN = "demo";
export const DEMO_USER_ID = "demo_user";
