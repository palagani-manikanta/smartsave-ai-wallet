// Clients for the three Python services (wallet, OCR, AI verification).
import { env } from "@/config/env";
import { callBudgetMs, callService, detailOf, ServiceCallError } from "@/lib/http";
import { ConflictError, NotFoundError, ServiceUnavailableError, ValidationError } from "@/utils/errors";

export type Account = "MAIN_WALLET" | "NORMAL_SAVINGS" | "STRICT_SAVINGS" | "EXTERNAL";

export interface TransferInput {
  userId: string;
  amount: number;
  from: Account;
  to: Account;
  transactionType?: "TRANSFER" | "WITHDRAWAL" | "DEPOSIT";
  description?: string;
  /** Idempotency key. With a reference the call is retried safely; without one it is sent once. */
  reference?: string;
}

export interface TransferResult {
  success: boolean;
  duplicate: boolean;
  transactionId: string;
  walletBalance: number;
  strictSavingsBalance: number;
  normalSavingsBalance: number;
}

/**
 * The wallet service may have applied a transfer even though no answer came
 * back. It never commits after deadlineMs, so after that time the transfer's
 * reference can be looked up to know for sure.
 */
export class TransferUncertainError extends ServiceUnavailableError {
  constructor(public readonly deadlineMs: number) {
    super("The wallet service did not answer in time. Please check your balance before trying again.");
  }
}

const notApplied = (body: unknown) =>
  !!body && typeof body === "object" && (body as { applied?: unknown }).applied === false;

export async function transfer(input: TransferInput): Promise<TransferResult> {
  const retries = input.reference ? 2 : 0;
  // After this time the wallet service will not commit this transfer any more.
  const deadlineMs = Date.now() + callBudgetMs(retries);
  try {
    return await callService<TransferResult>({
      service: "wallet-service",
      url: `${env.walletUrl}/transfer`,
      init: {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // Send the amount as a string so no float rounding happens on the way.
        body: JSON.stringify({ ...input, amount: input.amount.toFixed(2), deadlineMs }),
      },
      retries,
    });
  } catch (err) {
    if (err instanceof ServiceCallError && err.status) {
      const message = detailOf(err.body, "Transfer failed");
      if (err.status === 404) throw new NotFoundError(message);
      if (err.status === 409) throw new ConflictError(message);
      if (err.status >= 400 && err.status < 500) throw new ValidationError(message);
    }
    // "applied": false means that attempt stopped before commit. With no
    // reference there was only one attempt, so no money moved for sure. (With
    // retries an earlier attempt might still have committed, so those go to
    // the reference lookup below instead.)
    if (err instanceof ServiceCallError && retries === 0 && notApplied(err.body)) {
      throw new ServiceUnavailableError("The wallet service is busy. No money was moved. Please try again.");
    }
    if (err instanceof ServiceCallError && err.reached) throw new TransferUncertainError(deadlineMs);
    throw new ServiceUnavailableError("The wallet service is not responding. No money was moved. Please try again.");
  }
}

export interface OcrResult {
  success: boolean;
  rawText: string;
  /** 1 for exact text (TXT or a PDF text layer); for OCR, Tesseract's mean word confidence. */
  confidence: number;
  /** "text" = read exactly, "ocr" = read from an image or a scanned PDF. */
  method?: "text" | "ocr";
  pages: number;
  fields: { merchant: string; date: string | null; amount: string };
  /** False when fields.amount is only the default we sent (no total printed on the bill). */
  amountFound?: boolean;
  error?: string;
}

export async function readDocument(file: { buffer: Buffer; originalname: string; mimetype: string }, defaultAmount: number): Promise<OcrResult> {
  const form = new FormData();
  form.append("file", new Blob([file.buffer], { type: file.mimetype }), file.originalname);
  form.append("default_amount", defaultAmount.toFixed(2));
  try {
    return await callService<OcrResult>({
      service: "ocr-service",
      url: `${env.ocrUrl}/ocr`,
      init: { method: "POST", body: form },
      retries: 1,
      retryOnTimeout: false,
    });
  } catch (err) {
    if (err instanceof ServiceCallError && err.status && err.status < 500) {
      throw new ValidationError(detailOf(err.body, "The document could not be read"));
    }
    throw new ServiceUnavailableError("Could not read the document right now. No money was moved. Please try again.");
  }
}

export interface AiResult {
  approved: boolean;
  essential: boolean;
  category: string;
  confidence: number;
  reason: string;
  model: string;
}

export async function classifyExpense(ocr: OcrResult, defaultAmount: number): Promise<AiResult> {
  try {
    return await callService<AiResult>({
      service: "ai-service",
      url: `${env.aiUrl}/verify`,
      init: {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rawText: ocr.rawText,
          merchant: ocr.fields?.merchant,
          date: ocr.fields?.date,
          amount: ocr.fields?.amount ?? defaultAmount.toFixed(2),
          confidence: ocr.confidence,
          pages: ocr.pages,
          fields: ocr.fields,
        }),
      },
      retries: 1,
      // Gemini can be slow; give the AI service a bit longer than the others.
      // It answers within GEMINI_BUDGET_S (30 s) by falling back to its keyword
      // rules, so a timeout here means it is stuck: do not wait a second time.
      timeoutMs: env.serviceTimeoutMs * 3,
      retryOnTimeout: false,
    });
  } catch {
    throw new ServiceUnavailableError("Could not check the document right now. No money was moved. Please try again.");
  }
}

async function ping(url: string): Promise<"UP" | "DOWN"> {
  try {
    const res = await fetch(`${url}/health`, { signal: AbortSignal.timeout(2000) });
    return res.ok ? "UP" : "DOWN";
  } catch {
    return "DOWN";
  }
}

export async function servicesHealth() {
  const [ocrServer, aiServer, walletServer] = await Promise.all([ping(env.ocrUrl), ping(env.aiUrl), ping(env.walletUrl)]);
  return { ocrServer, aiServer, walletServer };
}
