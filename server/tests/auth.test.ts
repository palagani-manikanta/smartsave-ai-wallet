// Real sign-in (DEMO_MODE off). Tokens are signed here with a test RSA key in the same
// format Clerk uses (RS256, sub, azp, iat, nbf, exp), and the API checks them with
// CLERK_JWT_KEY, the same code path a real Clerk instance uses with its PEM key.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import crypto from "crypto";
import type { Express } from "express";
import type { PrismaClient } from "@prisma/client";
import { configureEnv, startStub, Stub } from "./helpers";

let stub: Stub;
let app: Express;
let prisma: PrismaClient;

const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const other = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const ORIGIN = "http://localhost:3000";

const A = "user_test_auth_a";
const B = "user_test_auth_b";
const ALL = [A, B, "user_test_auth_new", "user_test_auth_phone", "user_test_auth_recreated"];

const b64 = (v: object | Buffer) => (Buffer.isBuffer(v) ? v : Buffer.from(JSON.stringify(v))).toString("base64url");

function sign(claims: Record<string, unknown>, key: crypto.KeyObject = privateKey) {
  const now = Math.floor(Date.now() / 1000);
  const payload = { iat: now, nbf: now, exp: now + 60, azp: ORIGIN, sid: "sess_test", ...claims };
  const head = `${b64({ alg: "RS256", typ: "JWT", kid: "ins_test" })}.${b64(payload)}`;
  const sig = crypto.sign("RSA-SHA256", Buffer.from(head), key);
  return `${head}.${b64(sig)}`;
}

const as = (sub: string) => ({ Authorization: `Bearer ${sign({ sub })}` });
const profileOf = (sub: string, email: string) => ({ firstName: "Test", lastName: sub.slice(-1).toUpperCase(), email });

async function cleanUp() {
  await prisma.user.deleteMany({ where: { id: { in: ALL } } });
  await prisma.user.deleteMany({ where: { email: { endsWith: "@auth.example.test" } } });
}

beforeAll(async () => {
  stub = await startStub();
  configureEnv(stub.url);
  process.env.DEMO_MODE = "false";
  process.env.CLERK_SECRET_KEY = "";
  // One line with literal "\n", the way it is written in .env.
  process.env.CLERK_JWT_KEY = (publicKey.export({ type: "spki", format: "pem" }) as string).trim().replace(/\n/g, "\\n");
  process.env.CLERK_AUTHORIZED_PARTIES = `${ORIGIN}, https://smartsave.example.test`;
  app = (await import("@/app")).default;
  prisma = (await import("@/prisma/client")).prisma;
  await cleanUp();
});

afterAll(async () => {
  await cleanUp();
  await stub?.close();
  await prisma?.$disconnect();
});

describe("sign-in tokens (DEMO_MODE off)", () => {
  it("a valid token for a new user: first sync creates their accounts at $0", async () => {
    const res = await request(app).post("/api/v1/users/sync").set(as(A)).send(profileOf(A, "a@auth.example.test"));
    expect(res.status).toBe(200);
    const p = res.body.data.profile;
    expect(p.id).toBe(A);
    expect(Number(p.wallet.balance)).toBe(0);
    expect(Number(p.normalSavings.balance)).toBe(0);
    expect(Number(p.strictSavings.balance)).toBe(0);
    expect(p.settings).toBeTruthy();
  });

  it("before the first sync the user has no wallet yet (404, not a crash)", async () => {
    const res = await request(app).get("/api/v1/wallet").set(as("user_test_auth_new"));
    expect(res.status).toBe(404);
  });

  it("the demo token is refused when demo mode is off", async () => {
    const res = await request(app).get("/api/v1/wallet").set({ Authorization: "Bearer demo" });
    expect(res.status).toBe(401);
  });

  it("demo reset does not exist when demo mode is off", async () => {
    const res = await request(app).post("/api/v1/demo/reset").set(as(A));
    expect(res.status).toBe(404);
  });

  it.each([
    ["expired", () => sign({ sub: A, iat: 1_000, nbf: 1_000, exp: 1_060 })],
    ["not valid yet", () => sign({ sub: A, nbf: Math.floor(Date.now() / 1000) + 3600 })],
    ["signed with another key", () => sign({ sub: A }, other.privateKey)],
    ["made for another site (azp)", () => sign({ sub: A, azp: "https://evil.example.test" })],
    ["without a user id (sub)", () => sign({ sub: undefined })],
    ["with a changed payload", () => {
      const [h, , s] = sign({ sub: B }).split(".");
      return `${h}.${b64({ sub: A, exp: Math.floor(Date.now() / 1000) + 60 })}.${s}`;
    }],
    ["not a token at all", () => "not-a-jwt"],
  ])("refuses a token that is %s", async (_name, make) => {
    const res = await request(app).get("/api/v1/users/profile").set({ Authorization: `Bearer ${make()}` });
    expect(res.status).toBe(401);
    expect(res.body.message ?? JSON.stringify(res.body)).not.toMatch(/stack|at /);
  });

  it("accepts a token from the second listed origin", async () => {
    const token = sign({ sub: A, azp: "https://smartsave.example.test" });
    const res = await request(app).get("/api/v1/users/profile").set({ Authorization: `Bearer ${token}` });
    expect(res.status).toBe(200);
  });
});

describe("two users cannot see or touch each other's money", () => {
  let requestIdOfA: string;

  beforeAll(async () => {
    await request(app).post("/api/v1/users/sync").set(as(A)).send(profileOf(A, "a@auth.example.test"));
    await request(app).post("/api/v1/users/sync").set(as(B)).send(profileOf(B, "b@auth.example.test"));
    await prisma.strictSavings.update({ where: { userId: A }, data: { balance: 300 } });
    const res = await request(app).post("/api/v1/strict-savings/withdraw").set(as(A)).send({ amount: 50 });
    expect(res.status).toBe(200);
    requestIdOfA = res.body.data.requestId;
  });

  it("each user's profile shows only their own accounts", async () => {
    const a = (await request(app).get("/api/v1/users/profile").set(as(A))).body.data;
    const b = (await request(app).get("/api/v1/users/profile").set(as(B))).body.data;
    expect(a.profile.id).toBe(A);
    expect(b.profile.id).toBe(B);
    expect(Number(a.profile.strictSavings.balance)).toBe(300);
    expect(Number(b.profile.strictSavings.balance)).toBe(0);
    expect(a.openWithdrawals).toHaveLength(1);
    expect(b.openWithdrawals).toHaveLength(0);
  });

  it("B cannot upload a bill for A's withdrawal", async () => {
    const res = await request(app)
      .post("/api/v1/strict-savings/upload")
      .set(as(B))
      .field("requestId", requestIdOfA)
      .attach("document", Buffer.from("CITY HOSPITAL\nTotal Due: 100.00"), { filename: "bill.txt", contentType: "text/plain" });
    expect(res.status).toBe(404);
    expect(stub.calls.filter((c) => c.path === "/transfer")).toHaveLength(0);
  });

  it("B cannot cancel A's withdrawal", async () => {
    const res = await request(app).post("/api/v1/strict-savings/decide").set(as(B)).send({ requestId: requestIdOfA, status: "REJECTED" });
    expect(res.status).toBe(404);
    const row = await prisma.verificationRequest.findUniqueOrThrow({ where: { id: requestIdOfA } });
    expect(row.status).toBe("PENDING_VERIFICATION");
  });

  it("B's history and notifications do not include A's", async () => {
    await prisma.notification.create({ data: { userId: A, type: "INFO", title: "only for A", message: "x" } });
    await prisma.transaction.create({ data: { userId: A, amount: 1, type: "DEPOSIT", direction: "CREDIT", walletType: "MAIN", status: "COMPLETED", description: "only for A" } });
    const n = (await request(app).get("/api/v1/notifications").set(as(B))).body.data.notifications;
    const t = (await request(app).get("/api/v1/transactions").set(as(B))).body.data.transactions;
    expect(n.some((x: { title: string }) => x.title === "only for A")).toBe(false);
    expect(t.some((x: { description: string }) => x.description === "only for A")).toBe(false);
    // Clearing B's notifications leaves A's alone.
    await request(app).delete("/api/v1/notifications/clear-all").set(as(B));
    expect(await prisma.notification.count({ where: { userId: A, title: "only for A" } })).toBe(1);
  });

  it("money moves are sent to the wallet service for the signed-in user only", async () => {
    stub.calls.length = 0;
    const res = await request(app).post("/api/v1/wallet/deposit").set(as(B)).send({ amount: 10 });
    expect(res.status).toBe(200);
    const sent = stub.calls.filter((c) => c.path === "/transfer").map((c) => JSON.parse(c.body));
    expect(sent).toHaveLength(1);
    expect(sent[0].userId).toBe(B);
  });
});

describe("email is profile info, not identity", () => {
  it("a user deleted and made again in Clerk (new id, same email) can still sign in", async () => {
    const email = "again@auth.example.test";
    expect((await request(app).post("/api/v1/users/sync").set(as(B)).send(profileOf(B, email))).status).toBe(200);
    const res = await request(app).post("/api/v1/users/sync").set(as("user_test_auth_recreated")).send(profileOf("x", email));
    expect(res.status).toBe(200);
    expect(res.body.data.profile.id).toBe("user_test_auth_recreated");
  });

  it("someone else using your email address does not lock you out", async () => {
    const email = "victim@auth.example.test";
    await request(app).post("/api/v1/users/sync").set(as(B)).send(profileOf(B, email));
    const res = await request(app).post("/api/v1/users/sync").set(as(A)).send(profileOf(A, email));
    expect(res.status).toBe(200);
  });

  it("an account with no email address (phone sign-up) can sign in", async () => {
    const res = await request(app).post("/api/v1/users/sync").set(as("user_test_auth_phone")).send({ firstName: "", lastName: "", email: "" });
    expect(res.status).toBe(200);
    expect(res.body.data.profile.email).toBe("");
  });

  it("a wrong email is still refused", async () => {
    const res = await request(app).post("/api/v1/users/sync").set(as(A)).send(profileOf(A, "not-an-email"));
    expect(res.status).toBe(400);
  });
});
