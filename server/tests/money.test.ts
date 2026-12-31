import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import type { Express } from "express";
import type { PrismaClient } from "@prisma/client";
import { configureEnv, defaultHandlers, startStub, Stub } from "./helpers";

let stub: Stub;
let app: Express;
let prisma: PrismaClient;

const DEMO = "demo_user";
const auth = { Authorization: "Bearer demo" };

beforeAll(async () => {
  stub = await startStub();
  configureEnv(stub.url);
  // Import after the environment is set, because config is read at import time.
  app = (await import("@/app")).default;
  prisma = (await import("@/prisma/client")).prisma;
  await request(app).post("/api/v1/users/sync").set(auth).send({ firstName: "a", lastName: "b", email: "demo@smartsave.local" });
});

afterAll(async () => {
  await stub?.close();
  await prisma?.$disconnect();
});

beforeEach(async () => {
  stub.calls.length = 0;
  Object.assign(stub.handlers, defaultHandlers());
  await prisma.verificationRequest.deleteMany({ where: { userId: DEMO } });
  await prisma.transaction.deleteMany({ where: { userId: DEMO } });
  await prisma.notification.deleteMany({ where: { userId: DEMO } });
  await prisma.strictSavings.update({
    where: { userId: DEMO },
    data: { balance: 500, endDate: new Date(Date.now() + 30 * 24 * 3600 * 1000) },
  });
  await prisma.wallet.update({ where: { userId: DEMO }, data: { balance: 1000 } });
});

const transferCalls = () => stub.calls.filter((c) => c.path === "/transfer").map((c) => JSON.parse(c.body));

async function startWithdrawal(amount = 100) {
  const res = await request(app).post("/api/v1/strict-savings/withdraw").set(auth).send({ amount });
  expect(res.status).toBe(200);
  return res.body.data.requestId as string;
}

function upload(requestId: string, content = "CITY HOSPITAL\nTotal Due: 100.00") {
  return request(app)
    .post("/api/v1/strict-savings/upload")
    .set(auth)
    .field("requestId", requestId)
    .attach("document", Buffer.from(content), { filename: "bill.txt", contentType: "text/plain" });
}

const ocrWith = (amount: string, amountFound = true) => () => ({
  status: 200,
  body: {
    success: true,
    rawText: `CITY HOSPITAL\nTotal Due: ${amount}`,
    confidence: 0.9,
    pages: 1,
    fields: { merchant: "CITY HOSPITAL", date: "2026-01-01", amount },
    amountFound,
  },
});

const statusOf = async (id: string) => (await prisma.verificationRequest.findUniqueOrThrow({ where: { id } })).status;

describe("auth", () => {
  it("rejects requests without a token", async () => {
    expect((await request(app).get("/api/v1/wallet")).status).toBe(401);
  });

  it("rejects an unknown token", async () => {
    expect((await request(app).get("/api/v1/wallet").set({ Authorization: "Bearer mock_user_x" })).status).toBe(401);
  });

  it("accepts the demo token in demo mode", async () => {
    const res = await request(app).get("/api/v1/wallet").set(auth);
    expect(res.status).toBe(200);
    expect(Number(res.body.data.wallet.balance)).toBe(1000);
  });
});

describe("input validation", () => {
  it.each([[0], [-1], [1.234], ["10"], [null], [2_000_000]])("rejects amount %s", async (amount) => {
    const res = await request(app).post("/api/v1/wallet/deposit").set(auth).send({ amount });
    expect(res.status).toBe(400);
    expect(transferCalls()).toHaveLength(0);
  });

  it("rejects malformed JSON", async () => {
    const res = await request(app).post("/api/v1/wallet/deposit").set(auth).set("Content-Type", "application/json").send("{oops");
    expect(res.status).toBe(400);
  });

  it("rejects a bad transactions limit", async () => {
    expect((await request(app).get("/api/v1/transactions?limit=-3").set(auth)).status).toBe(400);
  });

  it.each([
    [{}, "Amount is required"],
    [{ amount: "10" }, "Amount must be a number"],
    [{ amount: 0 }, "Amount must be greater than zero"],
    [{ amount: 1.234 }, "Amount can have at most 2 decimal places"],
  ])("gives a clear message for %j", async (body, message) => {
    const res = await request(app).post("/api/v1/wallet/deposit").set(auth).send(body);
    expect(res.status).toBe(400);
    expect(res.body.message).toBe(message);
    expect(res.body.errors.amount).toContain(message);
  });

  it("settings: unknown fields and a bad end date are refused", async () => {
    const extra = await request(app).put("/api/v1/users/settings").set(auth).send({ theme: "dark", isAdmin: true });
    expect(extra.status).toBe(400);
    const badDate = await request(app).put("/api/v1/users/settings").set(auth).send({ endDate: "next week" });
    expect(badDate.status).toBe(400);
    expect(badDate.body.errors.endDate).toBeDefined();
  });

  it("sync: a bad email is refused, a missing name becomes empty", async () => {
    const bad = await request(app).post("/api/v1/users/sync").set(auth).send({ email: "not-an-email" });
    expect(bad.status).toBe(400);
    expect(bad.body.errors.email).toContain("Invalid email address");
    const ok = await request(app).post("/api/v1/users/sync").set(auth).send({ email: "  demo@smartsave.local " });
    expect(ok.status).toBe(200);
  });

  it("cancel: only REJECTED is accepted, with a clear message", async () => {
    const res = await request(app)
      .post("/api/v1/strict-savings/decide")
      .set(auth)
      .send({ requestId: "123e4567-e89b-42d3-a456-426614174000", status: "APPROVED" });
    expect(res.status).toBe(400);
    expect(res.body.errors.status[0]).toMatch(/Only cancelling/);
  });
});

describe("wallet and savings", () => {
  it("deposit sends EXTERNAL -> MAIN_WALLET with the amount as a 2-decimal string", async () => {
    const res = await request(app).post("/api/v1/wallet/deposit").set(auth).send({ amount: 12.5, description: "Top up" });
    expect(res.status).toBe(200);
    expect(transferCalls()).toEqual([
      expect.objectContaining({ userId: DEMO, amount: "12.50", from: "EXTERNAL", to: "MAIN_WALLET", transactionType: "DEPOSIT", description: "Top up" }),
    ]);
  });

  it("savings deposit and withdraw move between main wallet and normal savings", async () => {
    await request(app).post("/api/v1/savings/deposit").set(auth).send({ amount: 10 });
    await request(app).post("/api/v1/savings/withdraw").set(auth).send({ amount: 5 });
    const calls = transferCalls();
    expect(calls[0]).toMatchObject({ from: "MAIN_WALLET", to: "NORMAL_SAVINGS" });
    expect(calls[1]).toMatchObject({ from: "NORMAL_SAVINGS", to: "MAIN_WALLET" });
  });

  it("strict deposit moves main wallet -> strict savings", async () => {
    await request(app).post("/api/v1/strict-savings/deposit").set(auth).send({ amount: 10 });
    expect(transferCalls()[0]).toMatchObject({ from: "MAIN_WALLET", to: "STRICT_SAVINGS" });
  });

  it("passes on 'not enough money' from the wallet service as 409", async () => {
    stub.handlers["/transfer"] = () => ({ status: 409, body: { detail: "Not enough money in your wallet. Available: $1.00" } });
    const res = await request(app).post("/api/v1/wallet/withdraw").set(auth).send({ amount: 50 });
    expect(res.status).toBe(409);
    expect(res.body.message).toContain("Not enough money");
  });

  it("does not retry a transfer without a reference (it could double-spend)", async () => {
    stub.handlers["/transfer"] = () => ({ status: 503, body: { detail: "db down" } });
    const res = await request(app).post("/api/v1/wallet/withdraw").set(auth).send({ amount: 50 });
    expect(res.status).toBe(503);
    expect(transferCalls()).toHaveLength(1);
  });
});

describe("Idempotency-Key on simple money moves", () => {
  // A wallet stub that remembers references like the real one: the first call
  // with a reference writes a row, later calls with it answer duplicate: true.
  function rememberingWallet() {
    const seen = new Map<string, Promise<string>>();
    stub.handlers["/transfer"] = ({ body }) => {
      const b = JSON.parse(body);
      const ok = (id: string, duplicate: boolean) => ({
        status: 200,
        body: { success: true, duplicate, transactionId: id, walletBalance: 0, strictSavingsBalance: 0, normalSavingsBalance: 0 },
      });
      if (!b.reference) return ok("00000000-0000-0000-0000-000000000000", false);
      if (seen.has(b.reference)) return ok("", true);
      seen.set(
        b.reference,
        prisma.transaction
          .create({
            data: { userId: b.userId, type: "DEPOSIT", direction: "CREDIT", amount: b.amount, status: "COMPLETED", walletType: "MAIN", reference: b.reference },
          })
          .then((row) => row.id),
      );
      return ok("00000000-0000-0000-0000-000000000000", false);
    };
    return seen;
  }

  // The stub handler is synchronous, so the row id of a duplicate is filled in here.
  async function withRowIds(seen: Map<string, Promise<string>>) {
    const ids = new Map<string, string>();
    for (const [ref, p] of seen) ids.set(ref, await p);
    const inner = stub.handlers["/transfer"];
    stub.handlers["/transfer"] = (call) => {
      const out = inner(call) as { status: number; body: { duplicate: boolean; transactionId: string } };
      const ref = JSON.parse(call.body).reference;
      if (out.body.duplicate) out.body.transactionId = ids.get(ref) ?? "";
      return out;
    };
  }

  it("sends the key as the wallet reference, scoped to the user and the action", async () => {
    rememberingWallet();
    const res = await request(app).post("/api/v1/wallet/deposit").set(auth).set("Idempotency-Key", "key-abc-123").send({ amount: 20 });
    expect(res.status).toBe(200);
    expect(transferCalls()[0].reference).toBe(`client:wallet-deposit:${DEMO}:key-abc-123`);
    expect(res.headers["idempotent-replayed"]).toBeUndefined();
  });

  it("the same key sent again does not move money twice and says it was replayed", async () => {
    const seen = rememberingWallet();
    const first = await request(app).post("/api/v1/savings/deposit").set(auth).set("Idempotency-Key", "retry-key-1").send({ amount: 20 });
    expect(first.status).toBe(200);
    await withRowIds(seen);
    const again = await request(app).post("/api/v1/savings/deposit").set(auth).set("Idempotency-Key", "retry-key-1").send({ amount: 20 });
    expect(again.status).toBe(200);
    expect(again.headers["idempotent-replayed"]).toBe("true");
    expect(await prisma.transaction.count({ where: { userId: DEMO } })).toBe(1);
  });

  it("the same key with a different amount is refused with 409", async () => {
    const seen = rememberingWallet();
    await request(app).post("/api/v1/wallet/withdraw").set(auth).set("Idempotency-Key", "retry-key-2").send({ amount: 20 });
    await withRowIds(seen);
    const res = await request(app).post("/api/v1/wallet/withdraw").set(auth).set("Idempotency-Key", "retry-key-2").send({ amount: 25 });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("IDEMPOTENCY_KEY_REUSED");
  });

  it("the same key on another action is a different reference", async () => {
    rememberingWallet();
    await request(app).post("/api/v1/savings/deposit").set(auth).set("Idempotency-Key", "shared-key").send({ amount: 5 });
    await request(app).post("/api/v1/strict-savings/deposit").set(auth).set("Idempotency-Key", "shared-key").send({ amount: 5 });
    const refs = transferCalls().map((c) => c.reference);
    expect(refs).toEqual([`client:savings-deposit:${DEMO}:shared-key`, `client:strict-deposit:${DEMO}:shared-key`]);
  });

  it("a malformed key is refused before any money moves", async () => {
    for (const key of ["short", "has space in it", "x".repeat(65), "bad/char-key"]) {
      const res = await request(app).post("/api/v1/wallet/deposit").set(auth).set("Idempotency-Key", key).send({ amount: 5 });
      expect(res.status).toBe(400);
    }
    expect(transferCalls()).toHaveLength(0);
  });

  it("with a key a busy wallet service is tried again, and the answer says retrying is safe", async () => {
    stub.handlers["/transfer"] = () => ({ status: 503, body: { detail: "db down" } });
    const res = await request(app).post("/api/v1/wallet/withdraw").set(auth).set("Idempotency-Key", "retry-key-3").send({ amount: 50 });
    expect(res.status).toBe(503);
    expect(res.body.message).toContain("safe to try again");
    const calls = transferCalls();
    expect(calls).toHaveLength(3);
    expect(new Set(calls.map((c) => c.reference)).size).toBe(1);
  });
});

describe("Idempotency-Key on starting a strict withdrawal", () => {
  const start = (key: string, amount = 100) =>
    request(app).post("/api/v1/strict-savings/withdraw").set(auth).set("Idempotency-Key", key).send({ amount });

  it("the same key opens one request and the repeat returns it", async () => {
    const first = await start("open-key-1");
    expect(first.status).toBe(200);
    expect(first.body.data.status).toBe("PENDING_VERIFICATION");
    const again = await start("open-key-1");
    expect(again.status).toBe(200);
    expect(again.headers["idempotent-replayed"]).toBe("true");
    expect(again.body.data).toMatchObject({ status: "PENDING_VERIFICATION", requestId: first.body.data.requestId });
    expect(await prisma.verificationRequest.count({ where: { userId: DEMO } })).toBe(1);
  });

  it("the same key in parallel opens one request", async () => {
    const results = await Promise.all([start("open-key-2"), start("open-key-2"), start("open-key-2")]);
    for (const r of results) expect(r.status).toBe(200);
    expect(new Set(results.map((r) => r.body.data.requestId)).size).toBe(1);
    expect(await prisma.verificationRequest.count({ where: { userId: DEMO } })).toBe(1);
  });

  it("a repeat after the bill was approved returns the decision, not a new request", async () => {
    const first = await start("open-key-3");
    expect((await upload(first.body.data.requestId)).body.data.decision).toBe("APPROVED");
    const again = await start("open-key-3");
    expect(again.status).toBe(200);
    expect(again.body.data).toMatchObject({ status: "APPROVED", requestId: first.body.data.requestId });
    expect(await prisma.verificationRequest.count({ where: { userId: DEMO } })).toBe(1);
  });

  it("the same key with another amount is refused with 409", async () => {
    await start("open-key-4", 100);
    const res = await start("open-key-4", 120);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("IDEMPOTENCY_KEY_REUSED");
  });

  it("a key for a cancelled request is refused, so the client starts a new one", async () => {
    const first = await start("open-key-5");
    await request(app).post("/api/v1/strict-savings/decide").set(auth).send({ requestId: first.body.data.requestId, status: "REJECTED" });
    const res = await start("open-key-5");
    expect(res.status).toBe(409);
    expect(await prisma.verificationRequest.count({ where: { userId: DEMO } })).toBe(1);
  });

  it("stores the key on the request", async () => {
    await start("open-key-6");
    const owner = await prisma.verificationRequest.findFirstOrThrow({ where: { userId: DEMO } });
    expect(owner.idempotencyKey).toBe("open-key-6");
  });

  it("a malformed key is refused", async () => {
    const res = await start("bad key");
    expect(res.status).toBe(400);
    expect(await prisma.verificationRequest.count({ where: { userId: DEMO } })).toBe(0);
  });
});

describe("strict savings withdrawal", () => {
  it("refuses to start a withdrawal larger than the strict balance", async () => {
    const res = await request(app).post("/api/v1/strict-savings/withdraw").set(auth).send({ amount: 501 });
    expect(res.status).toBe(409);
  });

  it("approves an essential bill and pays out once with an idempotency reference", async () => {
    const id = await startWithdrawal(100);
    const res = await upload(id);
    expect(res.status).toBe(200);
    expect(res.body.data.decision).toBe("APPROVED");
    expect(transferCalls()).toEqual([
      expect.objectContaining({ amount: "100.00", from: "STRICT_SAVINGS", to: "MAIN_WALLET", transactionType: "WITHDRAWAL", reference: `strict-withdrawal:${id}` }),
    ]);
    const saved = await prisma.verificationRequest.findUniqueOrThrow({ where: { id } });
    expect(saved).toMatchObject({ status: "APPROVED", classification: "ESSENTIAL", category: "Medical" });
    // One notification per withdrawal: the result. Starting one does not add a second.
    expect(await prisma.notification.count({ where: { userId: DEMO } })).toBe(1);
    expect(await prisma.notification.count({ where: { userId: DEMO, title: "Withdrawal approved" } })).toBe(1);
  });

  it("rejects a non-essential receipt, moves no money and records a blocked transaction", async () => {
    stub.handlers["/verify"] = () => ({
      status: 200,
      body: { approved: false, essential: false, category: "Gaming", confidence: 0.9, reason: "Video games", model: "stub" },
    });
    const id = await startWithdrawal(100);
    const res = await upload(id);
    expect(res.body.data.decision).toBe("REJECTED");
    expect(transferCalls()).toHaveLength(0);
    expect(await statusOf(id)).toBe("REJECTED");
    expect(await prisma.transaction.count({ where: { userId: DEMO, status: "FAILED", walletType: "STRICT" } })).toBe(1);
  });

  it("rejects an unreadable document without calling the AI service", async () => {
    stub.handlers["/ocr"] = () => ({ status: 200, body: { success: false, rawText: "", confidence: 0, pages: 1, fields: { merchant: "", date: "", amount: "0" } } });
    const id = await startWithdrawal(100);
    const res = await upload(id);
    expect(res.body.data.decision).toBe("REJECTED");
    expect(stub.calls.some((c) => c.path === "/verify")).toBe(false);
  });

  it("only one of several parallel uploads for the same request is processed", async () => {
    stub.handlers["/ocr"] = () => ({ ...defaultHandlers()["/ocr"]!({ path: "", body: "" }), delayMs: 100 });
    const id = await startWithdrawal(100);
    const results = await Promise.all(Array.from({ length: 5 }, () => upload(id)));
    const codes = results.map((r) => r.status).sort();
    expect(codes).toEqual([200, 409, 409, 409, 409]);
    expect(transferCalls()).toHaveLength(1);
  });

  it("a second upload after a decision is refused", async () => {
    const id = await startWithdrawal(100);
    expect((await upload(id)).status).toBe(200);
    expect((await upload(id)).status).toBe(409);
    expect(transferCalls()).toHaveLength(1);
  });

  it("OCR down: 503, no money moves, request can be retried", async () => {
    stub.handlers["/ocr"] = () => ({ status: 503, body: { detail: "down" } });
    const id = await startWithdrawal(100);
    expect((await upload(id)).status).toBe(503);
    expect(await statusOf(id)).toBe("PENDING_VERIFICATION");
    expect(transferCalls()).toHaveLength(0);

    stub.handlers["/ocr"] = defaultHandlers()["/ocr"]!;
    expect((await upload(id)).body.data.decision).toBe("APPROVED");
  });

  it("OCR or AI answering 503 is tried a second time", async () => {
    let ocrCalls = 0;
    stub.handlers["/ocr"] = (call) => (++ocrCalls === 1 ? { status: 503, body: { detail: "busy" } } : defaultHandlers()["/ocr"]!(call));
    const id = await startWithdrawal(100);
    expect((await upload(id)).body.data.decision).toBe("APPROVED");
    expect(stub.calls.filter((c) => c.path === "/ocr")).toHaveLength(2);
  });

  it("OCR timing out is not tried again (that would double the wait)", async () => {
    stub.handlers["/ocr"] = () => ({ status: 200, body: {}, delayMs: 1000 });
    const id = await startWithdrawal(100);
    expect((await upload(id)).status).toBe(503);
    expect(stub.calls.filter((c) => c.path === "/ocr")).toHaveLength(1);
    expect(await statusOf(id)).toBe("PENDING_VERIFICATION");
    expect(transferCalls()).toHaveLength(0);
  });

  it("AI check timing out is not tried again, and no money moves", async () => {
    stub.handlers["/verify"] = () => ({ status: 200, body: {}, delayMs: 2000 });
    const id = await startWithdrawal(100);
    const started = Date.now();
    expect((await upload(id)).status).toBe(503);
    // One AI attempt of 3 x 300 ms in tests, not two.
    expect(Date.now() - started).toBeLessThan(1700);
    expect(stub.calls.filter((c) => c.path === "/verify")).toHaveLength(1);
    expect(await statusOf(id)).toBe("PENDING_VERIFICATION");
    expect(transferCalls()).toHaveLength(0);
  });

  it("wallet times out during payout: request is released and the retry reuses the same reference", async () => {
    stub.handlers["/transfer"] = () => ({ status: 200, body: {}, delayMs: 2000 });
    const id = await startWithdrawal(100);
    expect((await upload(id)).status).toBe(503);
    expect(await statusOf(id)).toBe("PENDING_VERIFICATION");

    stub.handlers["/transfer"] = defaultHandlers()["/transfer"]!;
    expect((await upload(id)).body.data.decision).toBe("APPROVED");
    const refs = new Set(transferCalls().map((c) => c.reference));
    expect(refs).toEqual(new Set([`strict-withdrawal:${id}`]));
  });

  it("not enough money at payout time turns into a rejection", async () => {
    stub.handlers["/transfer"] = () => ({ status: 409, body: { detail: "Not enough money in strict savings. Available: $0.00" } });
    const id = await startWithdrawal(100);
    const res = await upload(id);
    expect(res.body.data.decision).toBe("REJECTED");
    expect(await statusOf(id)).toBe("REJECTED");
  });

  it("the client cannot approve its own request; it can only cancel", async () => {
    const id = await startWithdrawal(100);
    const approve = await request(app).post("/api/v1/strict-savings/decide").set(auth).send({ requestId: id, status: "APPROVED" });
    expect(approve.status).toBe(400);
    const cancel = await request(app).post("/api/v1/strict-savings/decide").set(auth).send({ requestId: id, status: "REJECTED" });
    expect(cancel.status).toBe(200);
    expect(await statusOf(id)).toBe("CANCELLED");
    expect((await upload(id)).status).toBe(409);
    expect(transferCalls()).toHaveLength(0);
  });

  it("an expired request cannot be used", async () => {
    const id = await startWithdrawal(100);
    await prisma.verificationRequest.update({ where: { id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    const res = await upload(id);
    expect(res.status).toBe(409);
    expect(res.body.message).toContain("expired");
    expect(await statusOf(id)).toBe("EXPIRED");
  });

  it("another user's request id is not found", async () => {
    const other = await prisma.user.upsert({
      where: { id: "test_other" },
      update: {},
      create: { id: "test_other", firstName: "O", lastName: "U", email: "other@example.test" },
    });
    const req = await prisma.verificationRequest.create({
      data: { userId: other.id, amount: 10, status: "PENDING_VERIFICATION", expiresAt: new Date(Date.now() + 60_000) },
    });
    expect((await upload(req.id)).status).toBe(404);
    await prisma.user.delete({ where: { id: other.id } });
  });

  it("rejects files of the wrong type and missing files", async () => {
    const id = await startWithdrawal(100);
    const exe = await request(app)
      .post("/api/v1/strict-savings/upload")
      .set(auth)
      .field("requestId", id)
      .attach("document", Buffer.from("MZ"), { filename: "x.exe", contentType: "application/octet-stream" });
    expect(exe.status).toBe(400);
    const none = await request(app).post("/api/v1/strict-savings/upload").set(auth).field("requestId", id);
    expect(none.status).toBe(400);
    const badId = await request(app).post("/api/v1/strict-savings/upload").set(auth).field("requestId", "not-a-uuid");
    expect(badId.status).toBe(400);
  });
});

describe("payout answer lost (wallet replied after the timeout)", () => {
  // The wallet service commits the payout but answers too late, so the API
  // never sees the answer.
  const payoutRow = (userId: string, amount: string | number, reference: string) =>
    prisma.transaction.create({
      data: {
        userId,
        type: "WITHDRAWAL",
        direction: "DEBIT",
        amount,
        description: "Verified withdrawal",
        status: "COMPLETED",
        walletType: "STRICT",
        reference,
      },
    });

  it("every transfer carries a deadline the wallet service must not commit after", async () => {
    const before = Date.now();
    await request(app).post("/api/v1/wallet/deposit").set(auth).send({ amount: 5 });
    const [call] = transferCalls();
    expect(call.deadlineMs).toBeGreaterThan(before);
    expect(call.deadlineMs).toBeLessThan(before + 10_000);
  });

  it("answer lost but the payout went through: the upload waits and reports approved", async () => {
    let committed: Promise<unknown> | null = null;
    stub.handlers["/transfer"] = (call) => {
      const body = JSON.parse(call.body);
      // The first attempt commits; retries find the same reference. (.then() starts Prisma's lazy query.)
      committed ??= payoutRow(body.userId, body.amount, body.reference).then((row) => row);
      return { status: 200, body: {}, delayMs: 2000 };
    };
    const id = await startWithdrawal(100);
    const res = await upload(id);
    await committed;
    expect(res.status).toBe(200);
    expect(res.body.data.decision).toBe("APPROVED");
    expect(await statusOf(id)).toBe("APPROVED");
    expect(await prisma.notification.count({ where: { userId: DEMO, title: "Withdrawal approved" } })).toBe(1);
  });

  it("answer lost and nothing was paid: 503 says no money moved, and the request can be retried", async () => {
    stub.handlers["/transfer"] = () => ({ status: 504, body: { detail: "Deadline passed" } });
    const id = await startWithdrawal(100);
    const res = await upload(id);
    expect(res.status).toBe(503);
    expect(res.body.message).toContain("No money was moved");
    expect(await statusOf(id)).toBe("PENDING_VERIFICATION");
  });

  it("a deposit with no answer does not claim that no money moved", async () => {
    stub.handlers["/transfer"] = () => ({ status: 200, body: {}, delayMs: 2000 });
    const res = await request(app).post("/api/v1/wallet/deposit").set(auth).send({ amount: 5 });
    expect(res.status).toBe(503);
    expect(res.body.message).toContain("check your balance");
  });

  it("a deposit the wallet service says it did not apply (busy) says no money moved", async () => {
    stub.handlers["/transfer"] = () => ({
      status: 503,
      body: { detail: "The wallet service is busy. Nothing was applied.", applied: false },
    });
    const res = await request(app).post("/api/v1/savings/deposit").set(auth).send({ amount: 5 });
    expect(res.status).toBe(503);
    expect(res.body.message).toContain("No money was moved");
  });

  it("a 500 without applied:false is still treated as unknown", async () => {
    stub.handlers["/transfer"] = () => ({ status: 500, body: { detail: "Internal Server Error" } });
    const res = await request(app).post("/api/v1/savings/deposit").set(auth).send({ amount: 5 });
    expect(res.status).toBe(503);
    expect(res.body.message).toContain("check your balance");
  });

  // If the API stops between the payout and saving the result, the request is
  // left pending although the money moved. These tests set up that state.
  async function paidButPending() {
    const id = await startWithdrawal(100);
    await prisma.verificationRequest.update({
      where: { id },
      data: { category: "Medical", classification: "ESSENTIAL", confidence: 0.95, reasoning: "Hospital bill" },
    });
    await payoutRow(DEMO, 100, `strict-withdrawal:${id}`);
    return id;
  }

  it("a later upload does not block a withdrawal that was already paid", async () => {
    const id = await paidButPending();
    stub.handlers["/verify"] = () => ({
      status: 200,
      body: { approved: false, essential: false, category: "Gaming", confidence: 0.9, reason: "Video games", model: "stub" },
    });
    const res = await upload(id, "GAME STORE\nTotal: 100.00");
    expect(res.status).toBe(200);
    expect(res.body.data.decision).toBe("APPROVED");
    expect(res.body.data.ai.category).toBe("Medical");
    // The new document is not read and no second payout is tried.
    expect(stub.calls).toEqual([]);
    expect(await prisma.verificationRequest.findUniqueOrThrow({ where: { id } })).toMatchObject({
      status: "APPROVED",
      category: "Medical",
      classification: "ESSENTIAL",
    });
    expect(await prisma.transaction.count({ where: { userId: DEMO, status: "FAILED" } })).toBe(0);
    expect(await prisma.notification.count({ where: { userId: DEMO, title: "Withdrawal approved" } })).toBe(1);
    // Once settled, more uploads are refused as for any decided request.
    expect((await upload(id, "ANOTHER BILL\nTotal: 100.00")).status).toBe(409);
  });

  it("a paid request is marked approved, not expired, when the app loads", async () => {
    const id = await paidButPending();
    await prisma.verificationRequest.update({ where: { id }, data: { expiresAt: new Date(Date.now() - 1000) } });

    expect((await request(app).get("/api/v1/users/profile").set(auth)).status).toBe(200);
    expect(await statusOf(id)).toBe("APPROVED");
    // Loading again does not add a second notification.
    await request(app).get("/api/v1/users/profile").set(auth);
    expect(await prisma.notification.count({ where: { userId: DEMO, title: "Withdrawal approved" } })).toBe(1);
  });

  it("an expired request with no payout still expires", async () => {
    const id = await startWithdrawal(100);
    await prisma.verificationRequest.update({
      where: { id },
      data: { category: "Medical", expiresAt: new Date(Date.now() - 1000) },
    });
    expect((await upload(id)).status).toBe(409);
    expect(await statusOf(id)).toBe("EXPIRED");
    await request(app).get("/api/v1/users/profile").set(auth);
    expect(await statusOf(id)).toBe("EXPIRED");
  });

  it("a request stuck in checking after its end time is expired when nothing was paid", async () => {
    const id = await startWithdrawal(100);
    // Raw SQL, because Prisma would set updatedAt to now.
    const ended = new Date(Date.now() - 60_000);
    const lastTouched = new Date(Date.now() - 10 * 60_000);
    await prisma.$executeRaw`UPDATE "VerificationRequest" SET status = 'VERIFYING', "expiresAt" = (${ended}::timestamptz AT TIME ZONE 'UTC'), "updatedAt" = (${lastTouched}::timestamptz AT TIME ZONE 'UTC') WHERE id = ${id}`;
    await request(app).get("/api/v1/strict-savings").set(auth);
    expect(await statusOf(id)).toBe("EXPIRED");
  });
});

describe("bill total and document reuse", () => {
  it("refuses a bill whose total is smaller than the withdrawal, without asking the AI", async () => {
    stub.handlers["/ocr"] = ocrWith("40.00");
    const id = await startWithdrawal(100);
    const res = await upload(id);
    expect(res.body.data.decision).toBe("REJECTED");
    expect(res.body.data.ai.reason).toContain("less than the amount");
    expect(stub.calls.some((c) => c.path === "/verify")).toBe(false);
    expect(transferCalls()).toHaveLength(0);
  });

  it("refuses a document with no total printed on it", async () => {
    stub.handlers["/ocr"] = ocrWith("100.00", false);
    const id = await startWithdrawal(100);
    const res = await upload(id);
    expect(res.body.data.decision).toBe("REJECTED");
    expect(res.body.data.ai.reason).toContain("No total amount");
    expect(transferCalls()).toHaveLength(0);
  });

  it("accepts a bill total equal to or larger than the withdrawal", async () => {
    stub.handlers["/ocr"] = ocrWith("100.00");
    expect((await upload(await startWithdrawal(100))).body.data.decision).toBe("APPROVED");
    stub.handlers["/ocr"] = ocrWith("250.00");
    expect((await upload(await startWithdrawal(100), "other bill")).body.data.decision).toBe("APPROVED");
  });

  it("one bill cannot pay for two withdrawals", async () => {
    const first = await startWithdrawal(100);
    expect((await upload(first)).body.data.decision).toBe("APPROVED");

    const second = await startWithdrawal(100);
    const again = await upload(second);
    expect(again.status).toBe(409);
    expect(again.body.message).toContain("already used");
    expect(again.body.code).toBe("DOCUMENT_ALREADY_USED");
    expect(await statusOf(second)).toBe("PENDING_VERIFICATION");
    expect(transferCalls()).toHaveLength(1);

    // A different bill still works for the second request.
    expect((await upload(second, "CITY HOSPITAL\nInvoice 2\nTotal Due: 100.00")).body.data.decision).toBe("APPROVED");
  });

  it("the same bill uploaded to two requests at once is processed only once", async () => {
    stub.handlers["/ocr"] = () => ({ ...ocrWith("100.00")(), delayMs: 100 });
    const a = await startWithdrawal(100);
    const b = await startWithdrawal(100);
    const results = await Promise.all([upload(a), upload(b)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(transferCalls()).toHaveLength(1);
  });

  it("a rejected bill can be uploaded again for another request", async () => {
    stub.handlers["/verify"] = () => ({
      status: 200,
      body: { approved: false, essential: false, category: "Gaming", confidence: 0.9, reason: "Video games", model: "stub" },
    });
    expect((await upload(await startWithdrawal(100))).body.data.decision).toBe("REJECTED");
    expect((await upload(await startWithdrawal(100))).status).toBe(200);
  });
});

describe("open withdrawals and the strict balance", () => {
  const start = (amount: number) => request(app).post("/api/v1/strict-savings/withdraw").set(auth).send({ amount });

  it("refuses a new request when open ones would add up to more than the balance", async () => {
    expect((await start(300)).status).toBe(200);
    const over = await start(300);
    expect(over.status).toBe(409);
    expect(over.body.code).toBe("OPEN_WITHDRAWALS_EXCEED_BALANCE");
    expect(over.body.message).toContain("$300.00");
    // Exactly the rest of the balance is still fine.
    expect((await start(200)).status).toBe(200);
    expect(await prisma.verificationRequest.count({ where: { userId: DEMO } })).toBe(2);
  });

  it("parallel starts cannot together claim more than the balance", async () => {
    const results = await Promise.all(Array.from({ length: 6 }, () => start(200)));
    expect(results.map((r) => r.status).sort()).toEqual([200, 200, 409, 409, 409, 409]);
    expect(await prisma.verificationRequest.count({ where: { userId: DEMO, status: "PENDING_VERIFICATION" } })).toBe(2);
  });

  it("cancelled, expired, rejected and approved requests no longer count", async () => {
    const cancelled = await startWithdrawal(400);
    await request(app).post("/api/v1/strict-savings/decide").set(auth).send({ requestId: cancelled, status: "REJECTED" });

    const expired = await startWithdrawal(400);
    await prisma.verificationRequest.update({ where: { id: expired }, data: { expiresAt: new Date(Date.now() - 1000) } });

    stub.handlers["/verify"] = () => ({
      status: 200,
      body: { approved: false, essential: false, category: "Gaming", confidence: 0.9, reason: "Video games", model: "stub" },
    });
    expect((await upload(await startWithdrawal(400))).body.data.decision).toBe("REJECTED");

    // Approved: 100 is paid out, leaving 400.
    stub.handlers["/verify"] = defaultHandlers()["/verify"]!;
    expect((await upload(await startWithdrawal(100))).body.data.decision).toBe("APPROVED");
    await prisma.strictSavings.update({ where: { userId: DEMO }, data: { balance: 400 } });

    expect((await start(400)).status).toBe(200);
  });

  it("a request being checked still counts", async () => {
    const id = await startWithdrawal(300);
    await prisma.verificationRequest.update({ where: { id }, data: { status: "VERIFYING" } });
    expect((await start(300)).status).toBe(409);
  });

  it("the profile lists open requests so the app can resume or cancel them", async () => {
    const id = await startWithdrawal(120);
    const before = await request(app).get("/api/v1/users/profile").set(auth);
    expect(before.body.data.openWithdrawals).toEqual([
      expect.objectContaining({ id, amount: 120, status: "PENDING_VERIFICATION" }),
    ]);
    const strict = await request(app).get("/api/v1/strict-savings").set(auth);
    expect(strict.body.data.openWithdrawals).toHaveLength(1);

    await upload(id, "CITY HOSPITAL\nTotal Due: 120.00");
    const after = await request(app).get("/api/v1/users/profile").set(auth);
    expect(after.body.data.openWithdrawals).toEqual([]);
  });
});

describe("lock end date", () => {
  const endLock = () =>
    prisma.strictSavings.update({ where: { userId: DEMO }, data: { endDate: new Date(Date.now() - 1000) } });

  it("after the lock ends, a withdrawal is paid out without a document", async () => {
    await endLock();
    const res = await request(app).post("/api/v1/strict-savings/withdraw").set(auth).send({ amount: 100 });
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe("APPROVED");
    const id = res.body.data.requestId;
    expect(transferCalls()).toEqual([
      expect.objectContaining({ amount: "100.00", from: "STRICT_SAVINGS", to: "MAIN_WALLET", reference: `strict-withdrawal:${id}` }),
    ]);
    expect(await statusOf(id)).toBe("APPROVED");
    expect(stub.calls.some((c) => c.path === "/ocr")).toBe(false);
  });

  it("if the payout fails after the lock ends, the retry reuses the same reference", async () => {
    await endLock();
    stub.handlers["/transfer"] = () => ({ status: 503, body: { detail: "down" } });
    const first = await request(app).post("/api/v1/strict-savings/withdraw").set(auth).send({ amount: 100 });
    expect(first.status).toBe(503);

    stub.handlers["/transfer"] = defaultHandlers()["/transfer"]!;
    const second = await request(app).post("/api/v1/strict-savings/withdraw").set(auth).send({ amount: 100 });
    expect(second.body.data.status).toBe("APPROVED");
    expect(new Set(transferCalls().map((c) => c.reference)).size).toBe(1);
    expect(await prisma.verificationRequest.count({ where: { userId: DEMO } })).toBe(1);
  });

  it("with an Idempotency-Key, a repeated withdrawal after the lock ends pays out once", async () => {
    await endLock();
    const send = () =>
      request(app).post("/api/v1/strict-savings/withdraw").set(auth).set("Idempotency-Key", "unlock-key-1").send({ amount: 100 });
    const first = await send();
    expect(first.status).toBe(200);
    expect(first.body.data.status).toBe("APPROVED");
    const again = await send();
    expect(again.status).toBe(200);
    expect(again.headers["idempotent-replayed"]).toBe("true");
    expect(again.body.data).toMatchObject({ status: "APPROVED", requestId: first.body.data.requestId });
    expect(transferCalls()).toHaveLength(1);
    expect(await prisma.verificationRequest.count({ where: { userId: DEMO } })).toBe(1);
  });

  it("the same key sent in parallel after the lock ends pays out once", async () => {
    await endLock();
    const send = () =>
      request(app).post("/api/v1/strict-savings/withdraw").set(auth).set("Idempotency-Key", "unlock-key-2").send({ amount: 100 });
    const results = await Promise.all([send(), send(), send()]);
    // One pays out. The others either replay it or say it is still being processed (503, safe to retry).
    for (const r of results) expect([200, 503]).toContain(r.status);
    expect(results.filter((r) => r.status === 200 && !r.headers["idempotent-replayed"])).toHaveLength(1);
    expect(transferCalls()).toHaveLength(1);
    expect(await prisma.verificationRequest.count({ where: { userId: DEMO } })).toBe(1);
  });

  it("a key whose payout failed is retried with the same reference", async () => {
    await endLock();
    stub.handlers["/transfer"] = () => ({ status: 503, body: { detail: "down" } });
    const send = () =>
      request(app).post("/api/v1/strict-savings/withdraw").set(auth).set("Idempotency-Key", "unlock-key-3").send({ amount: 100 });
    expect((await send()).status).toBe(503);
    stub.handlers["/transfer"] = defaultHandlers()["/transfer"]!;
    const second = await send();
    expect(second.body.data.status).toBe("APPROVED");
    expect(new Set(transferCalls().map((c) => c.reference)).size).toBe(1);
    expect(await prisma.verificationRequest.count({ where: { userId: DEMO } })).toBe(1);
  });

  it("the end date can be moved later but not earlier", async () => {
    const account = await prisma.strictSavings.findUniqueOrThrow({ where: { userId: DEMO } });
    const earlier = new Date(account.endDate.getTime() - 24 * 3600 * 1000).toISOString();
    const later = new Date(account.endDate.getTime() + 24 * 3600 * 1000).toISOString();

    const bad = await request(app).put("/api/v1/users/settings").set(auth).send({ endDate: earlier });
    expect(bad.status).toBe(400);
    expect((await prisma.strictSavings.findUniqueOrThrow({ where: { userId: DEMO } })).endDate).toEqual(account.endDate);

    const ok = await request(app).put("/api/v1/users/settings").set(auth).send({ endDate: later });
    expect(ok.status).toBe(200);
    expect((await prisma.strictSavings.findUniqueOrThrow({ where: { userId: DEMO } })).endDate.toISOString()).toBe(later);
  });

  it("after the lock ends, the end date cannot be changed", async () => {
    await endLock();
    const res = await request(app)
      .put("/api/v1/users/settings")
      .set(auth)
      .send({ endDate: new Date(Date.now() + 86400000).toISOString() });
    expect(res.status).toBe(400);
  });
});

describe("demo reset", () => {
  it("puts the demo user back to the starting state", async () => {
    const id = await startWithdrawal(100);
    await upload(id);
    await prisma.wallet.update({ where: { userId: DEMO }, data: { balance: 3 } });

    const res = await request(app).post("/api/v1/demo/reset").set(auth);
    expect(res.status).toBe(200);
    expect(Number(res.body.data.profile.wallet.balance)).toBe(1000);
    expect(Number(res.body.data.profile.strictSavings.balance)).toBe(0);
    expect(await prisma.verificationRequest.count({ where: { userId: DEMO } })).toBe(0);
    expect(await prisma.transaction.count({ where: { userId: DEMO } })).toBe(0);
  });

  it("needs a token", async () => {
    expect((await request(app).post("/api/v1/demo/reset")).status).toBe(401);
  });
});
