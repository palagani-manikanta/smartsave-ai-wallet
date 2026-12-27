"use client";

import React, { useState } from "react";
import { CheckCircle2, XCircle } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { PageHeader } from "@/components/shared/Typography";
import { Button } from "@/components/shared/Button";
import { useSmartSaveStore, type StrictWithdrawalStart } from "@/store/use-smartsave-store";
import { formatCurrency, formatTime } from "@/lib/format";
import { cn } from "@/lib/utils";

export default function StrictWithdrawalPage() {
  const router = useRouter();
  const balance = useSmartSaveStore((s) => s.strictSavings.balance);
  const endDate = useSmartSaveStore((s) => s.strictSavings.endDate);
  const initiateStrictSavingsWithdrawal = useSmartSaveStore((s) => s.initiateStrictSavingsWithdrawal);
  const openWithdrawals = useSmartSaveStore((s) => s.openWithdrawals);
  const resumeVerification = useSmartSaveStore((s) => s.resumeVerification);
  const cancelVerification = useSmartSaveStore((s) => s.cancelVerification);
  const [cancelling, setCancelling] = useState<string | null>(null);

  const [amount, setAmount] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [done, setDone] = useState<(StrictWithdrawalStart & { amount: number }) | null>(null);

  // The server decides; this only picks the wording.
  const lockEnded = !!endDate && new Date(endDate).getTime() <= Date.now();
  const parsedAmt = parseFloat(amount) || 0;
  const reserved = openWithdrawals.reduce((total, r) => total + r.amount, 0);

  const resume = (id: string) => {
    resumeVerification(id);
    router.push("/savings/strict/upload");
  };

  const cancel = async (id: string) => {
    setCancelling(id);
    setErrorMsg("");
    const ok = await cancelVerification(id);
    setCancelling(null);
    if (!ok) setErrorMsg(useSmartSaveStore.getState().lastError ?? "Could not cancel. Please try again.");
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg("");

    const parsedAmount = parseFloat(amount);
    if (isNaN(parsedAmount) || parsedAmount <= 0) return setErrorMsg("Enter an amount greater than zero.");
    if (!/^\d+(\.\d{0,2})?$/.test(amount)) return setErrorMsg("Use at most 2 decimal places.");
    if (balance < parsedAmount) return setErrorMsg(`You have ${formatCurrency(balance)} in strict savings.`);
    if (!lockEnded && reserved + parsedAmount > balance) {
      return setErrorMsg(
        `Open withdrawals already need ${formatCurrency(reserved)} of your ${formatCurrency(balance)}. Finish or cancel one first.`
      );
    }

    setIsLoading(true);
    const started = await initiateStrictSavingsWithdrawal(parsedAmount);
    setIsLoading(false);
    if (!started) {
      setErrorMsg(useSmartSaveStore.getState().lastError ?? "Could not start the withdrawal. Please try again.");
      return;
    }
    if (started.status === "PENDING_VERIFICATION") {
      router.push("/savings/strict/upload");
      return;
    }
    // Lock has ended: the server already paid out (or refused).
    setDone({ ...started, amount: parsedAmount });
  };

  if (done) {
    const approved = done.status === "APPROVED";
    return (
      <div className="px-4 py-8 flex flex-col items-center text-center gap-4 max-w-md mx-auto">
        {approved ? <CheckCircle2 size={40} className="text-success" /> : <XCircle size={40} className="text-error" />}
        <h1 className="text-xl font-semibold text-text-primary">{approved ? "Money moved" : "Withdrawal refused"}</h1>
        <p className="text-sm text-text-secondary">{done.message}</p>
        <Link href={approved ? "/wallet" : "/savings/strict"} className="w-full">
          <Button className="w-full" size="lg">
            {approved ? "Go to wallet" : "Back to strict savings"}
          </Button>
        </Link>
      </div>
    );
  }

  return (
    <div className="px-4 py-4 flex flex-col gap-5 max-w-md mx-auto">
      <PageHeader back="/savings/strict" title="Withdraw from strict savings" />

      <div className="rounded-xl border border-border-default bg-bg-surface px-4 py-3 flex items-center justify-between text-sm">
        <span className="text-text-secondary">Available</span>
        <span className="font-semibold text-text-primary number-font">{formatCurrency(balance)}</span>
      </div>

      {!lockEnded && openWithdrawals.length > 0 && (
        <section aria-label="Waiting for a bill" className="flex flex-col gap-2">
          <h2 className="text-sm font-medium text-text-secondary">Waiting for a bill</h2>
          <ul className="rounded-xl border border-border-default bg-bg-surface divide-y divide-border-subtle">
            {openWithdrawals.map((r) => (
              <li key={r.id} className="px-4 py-3 flex items-center justify-between gap-3 text-sm">
                <div>
                  <p className="font-semibold text-text-primary number-font">{formatCurrency(r.amount)}</p>
                  <p className="text-xs text-text-tertiary">Open until {formatTime(r.expiresAt)}</p>
                </div>
                <div className="flex gap-2">
                  <Button size="sm" variant="ghost" disabled={cancelling !== null} onClick={() => cancel(r.id)}>
                    {cancelling === r.id ? "Cancelling..." : "Cancel"}
                  </Button>
                  <Button size="sm" disabled={cancelling !== null} onClick={() => resume(r.id)}>
                    Upload bill
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      <p className="text-sm text-text-secondary">
        {lockEnded
          ? "Your lock has ended, so the money goes straight to your wallet. No document is needed."
          : "While the lock is on, you need a bill for an essential expense. Its total must be at least the amount you withdraw. You upload it on the next screen."}
      </p>

      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        <label className="flex flex-col gap-1.5">
          <span className="text-sm font-medium text-text-secondary">Amount</span>
          <div className="relative">
            <span className="absolute left-4 top-1/2 -translate-y-1/2 text-text-tertiary">$</span>
            <input
              type="number"
              inputMode="decimal"
              step="0.01"
              min="0"
              placeholder="0.00"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              aria-invalid={!!errorMsg}
              className={cn(
                "w-full h-12 pl-8 pr-4 bg-bg-surface border rounded-xl text-base text-text-primary focus:outline-none focus:border-accent-primary",
                errorMsg ? "border-error" : "border-border-default"
              )}
            />
          </div>
        </label>

        {errorMsg && (
          <p role="alert" className="text-sm text-error">
            {errorMsg}
          </p>
        )}

        <Button type="submit" size="lg" className="w-full" disabled={isLoading || parsedAmt <= 0}>
          {isLoading ? "Working..." : lockEnded ? "Withdraw" : "Continue"}
        </Button>
      </form>
    </div>
  );
}
