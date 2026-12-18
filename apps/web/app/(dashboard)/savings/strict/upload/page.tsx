"use client";

import React, { useRef, useState } from "react";
import Link from "next/link";
import { ChevronLeft, CheckCircle2, XCircle, FileText, Upload, Loader2, AlertCircle } from "lucide-react";
import { Button } from "@/components/shared/Button";
import { useSmartSaveStore, type VerificationResult } from "@/store/use-smartsave-store";
import { formatCurrency } from "@/lib/format";
import { cn } from "@/lib/utils";

const ACCEPT = ".pdf,.png,.jpg,.jpeg,.txt";
const MAX_BYTES = 10 * 1024 * 1024;

export default function DocumentUploadPage() {
  const request = useSmartSaveStore((s) => s.currentVerificationRequest);
  const uploadProofDocument = useSmartSaveStore((s) => s.uploadProofDocument);
  const cancelVerification = useSmartSaveStore((s) => s.cancelVerification);

  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<(VerificationResult & { amount: number }) | null>(null);

  const pick = (f: File | undefined) => {
    setError(null);
    if (!f) return;
    if (f.size > MAX_BYTES) return setError("That file is larger than 10 MB.");
    setFile(f);
  };

  const submit = async () => {
    if (!file || !request) return;
    setBusy(true);
    setError(null);
    const amount = request.amount;
    const res = await uploadProofDocument(file);
    setBusy(false);
    if (res) setResult({ ...res, amount });
    else setError(useSmartSaveStore.getState().lastError ?? "Could not check the document. Please try again.");
  };

  // ── Result ─────────────────────────────────────────────────────
  if (result) {
    const approved = result.status === "APPROVED";
    return (
      <div className="px-4 py-8 flex flex-col gap-6 max-w-md mx-auto">
        <div className="flex flex-col items-center text-center gap-3">
          {approved ? <CheckCircle2 size={44} className="text-success" /> : <XCircle size={44} className="text-error" />}
          <h1 className="text-2xl font-semibold text-text-primary">{approved ? "Withdrawal approved" : "Withdrawal blocked"}</h1>
          <p className="text-sm text-text-secondary">
            {approved
              ? `${formatCurrency(result.amount)} moved from strict savings to your wallet.`
              : `${formatCurrency(result.amount)} stays in strict savings.`}
          </p>
        </div>

        <dl className="rounded-xl border border-border-default bg-bg-surface divide-y divide-border-subtle text-sm">
          <Row label="Category" value={result.category} />
          {result.ocr.fields?.merchant && <Row label="Read from document" value={result.ocr.fields.merchant} />}
          {result.ocr.fields?.amount && result.ocr.fields.amount !== "0.00" && (
            <Row label="Amount on document" value={formatCurrency(Number(result.ocr.fields.amount))} />
          )}
          <Row label="Checked by" value={checkedBy(result.model)} />
          <div className="px-4 py-3">
            <dt className="text-text-tertiary">Reason</dt>
            <dd className="mt-1 text-text-primary leading-relaxed">{result.reasoning}</dd>
          </div>
        </dl>

        <div className="flex flex-col gap-2">
          <Link href={approved ? "/wallet" : "/savings/strict"}>
            <Button className="w-full" size="lg">
              {approved ? "Go to wallet" : "Back to strict savings"}
            </Button>
          </Link>
          {!approved && (
            <Link href="/savings/strict/withdraw">
              <Button className="w-full" variant="ghost" size="lg">
                Try again with another document
              </Button>
            </Link>
          )}
        </div>
      </div>
    );
  }

  // ── No open request ───────────────────────────────────────────
  if (!request) {
    return (
      <div className="px-4 py-16 flex flex-col items-center text-center gap-4 max-w-md mx-auto">
        <AlertCircle size={36} className="text-text-tertiary" />
        <div>
          <h1 className="text-lg font-semibold text-text-primary">No withdrawal in progress</h1>
          <p className="text-sm text-text-secondary mt-1">{error ?? "Start a withdrawal first, then upload a bill."}</p>
        </div>
        <Link href="/savings/strict/withdraw">
          <Button>Start a withdrawal</Button>
        </Link>
      </div>
    );
  }

  // ── Upload form ───────────────────────────────────────────────
  return (
    <div className="px-4 py-4 flex flex-col gap-5 max-w-md mx-auto">
      <div className="flex items-center gap-3">
        <Link
          href="/savings/strict/withdraw"
          aria-label="Back"
          className="w-9 h-9 rounded-full border border-border-subtle flex items-center justify-center text-text-secondary"
        >
          <ChevronLeft size={18} />
        </Link>
        <h1 className="text-lg font-semibold text-text-primary">Upload a bill</h1>
      </div>

      <p className="text-sm text-text-secondary">
        To withdraw <span className="font-semibold text-text-primary">{formatCurrency(request.amount)}</span> from strict
        savings, upload a bill or receipt for an essential expense such as medical care, rent, utilities, education or
        insurance. The server reads it and decides. Shopping, games and other non-essential spending are refused.
      </p>

      <button
        type="button"
        onClick={() => inputRef.current?.click()}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          pick(e.dataTransfer.files?.[0]);
        }}
        disabled={busy}
        className={cn(
          "rounded-xl border-2 border-dashed px-4 py-10 flex flex-col items-center gap-2 text-center transition-colors",
          file ? "border-accent-primary/60 bg-accent-primary/5" : "border-border-default hover:border-border-strong"
        )}
      >
        {file ? <FileText size={28} className="text-accent-primary-light" /> : <Upload size={28} className="text-text-tertiary" />}
        <span className="text-sm font-medium text-text-primary">{file ? file.name : "Choose a file or drop it here"}</span>
        <span className="text-xs text-text-tertiary">PDF, PNG, JPG or TXT, up to 10 MB</span>
      </button>
      <input
        ref={inputRef}
        type="file"
        accept={ACCEPT}
        className="hidden"
        onChange={(e) => pick(e.target.files?.[0])}
      />

      <p className="text-xs text-text-tertiary leading-relaxed">
        The bill total must be at least {formatCurrency(request.amount)}, and each bill can be used for one withdrawal
        only. No bill at hand? The <code>demo/</code> folder in the repository has samples:{" "}
        <code>hospital_bill.png.txt</code> ($750.00), <code>rent_receipt.png.txt</code> ($1,200.00) and{" "}
        <code>electricity_bill.png.txt</code> ($145.20) are essential; <code>gaming_invoice.png.txt</code> and{" "}
        <code>shopping_receipt.png.txt</code> are refused.
      </p>

      {error && (
        <div role="alert" className="rounded-lg border border-error/30 bg-error/10 px-3 py-2 text-sm text-error">
          {error}
        </div>
      )}

      <div className="flex flex-col gap-2">
        <Button size="lg" className="w-full" onClick={submit} disabled={!file || busy}>
          {busy ? (
            <span className="inline-flex items-center gap-2">
              <Loader2 size={16} className="animate-spin" /> Checking document...
            </span>
          ) : (
            "Check document"
          )}
        </Button>
        <Button
          variant="ghost"
          size="lg"
          className="w-full"
          disabled={busy}
          onClick={async () => {
            await cancelVerification();
            window.location.href = "/savings/strict";
          }}
        >
          Cancel withdrawal
        </Button>
      </div>
    </div>
  );
}

function checkedBy(model: string) {
  if (model === "heuristic-fallback") return "Keyword rules";
  if (model === "none") return "Amount and text checks";
  return model;
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="px-4 py-3 flex items-center justify-between gap-4">
      <dt className="text-text-tertiary">{label}</dt>
      <dd className="text-text-primary text-right">{value}</dd>
    </div>
  );
}
