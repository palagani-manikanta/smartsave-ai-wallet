"use client";

import React, { useState } from "react";
import { PiggyBank, Lock, ChevronRight, CheckCircle2 } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/shared/Button";
import { Modal } from "@/components/shared/Overlays";
import { useSmartSaveStore } from "@/store/use-smartsave-store";
import { formatCurrency } from "@/lib/format";
import { cn } from "@/lib/utils";

const inputClass =
  "w-full h-12 pl-8 pr-4 bg-bg-elevated border rounded-xl text-base text-text-primary focus:outline-none focus:border-accent-primary";

export default function SavingsSummaryPage() {
  const wallet = useSmartSaveStore((s) => s.wallet);
  const normalSavings = useSmartSaveStore((s) => s.normalSavings);
  const strictSavings = useSmartSaveStore((s) => s.strictSavings);
  const depositToNormalSavings = useSmartSaveStore((s) => s.depositToNormalSavings);
  const depositToStrictSavings = useSmartSaveStore((s) => s.depositToStrictSavings);

  // ── Split deposit: fill strict savings up to a goal, the rest goes to normal savings ──
  const [isSplitOpen, setIsSplitOpen] = useState(false);
  const [totalAmount, setTotalAmount] = useState("");
  const [strictGoal, setStrictGoal] = useState("500");
  const [errorMsg, setErrorMsg] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [done, setDone] = useState<{ strictAmt: number; flexibleAmt: number } | null>(null);

  // Work in whole cents so the two parts always add up to the amount typed.
  const toCents = (v: string | number) => Math.max(0, Math.round((Number(v) || 0) * 100));
  const totalCents = toCents(totalAmount);
  const strictCents = Math.min(totalCents, Math.max(0, toCents(strictGoal) - toCents(strictSavings.balance)));
  const parsedTotal = totalCents / 100;
  const strictAmt = strictCents / 100;
  const flexibleAmt = (totalCents - strictCents) / 100;

  const handleSplit = async () => {
    setErrorMsg("");
    if (parsedTotal <= 0) return setErrorMsg("Enter an amount greater than zero.");
    if (!/^\d+(\.\d{0,2})?$/.test(totalAmount)) return setErrorMsg("Use at most 2 decimal places.");
    if (totalCents > toCents(wallet.balance)) return setErrorMsg("Not enough money in your wallet.");

    setIsLoading(true);
    // Two separate transfers. If the second one fails, say what already happened.
    const strictOk = strictAmt > 0 ? await depositToStrictSavings(strictAmt) : true;
    const flexOk = strictOk && flexibleAmt > 0 ? await depositToNormalSavings(flexibleAmt) : strictOk;
    setIsLoading(false);

    if (strictOk && flexOk) {
      setDone({ strictAmt, flexibleAmt });
      return;
    }
    const reason = useSmartSaveStore.getState().lastError ?? "The transfer failed.";
    setErrorMsg(
      strictOk && strictAmt > 0
        ? `${formatCurrency(strictAmt)} went to strict savings, but the rest did not move. ${reason}`
        : reason
    );
  };

  const handleClose = () => {
    setIsSplitOpen(false);
    setTotalAmount("");
    setStrictGoal("500");
    setErrorMsg("");
    setDone(null);
  };

  return (
    <div className="px-4 py-4 flex flex-col gap-4">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold text-text-primary">Savings</h1>
        <Button size="sm" onClick={() => setIsSplitOpen(true)}>
          Split a deposit
        </Button>
      </div>

      <AccountRow
        href="/savings/normal"
        icon={<PiggyBank size={18} />}
        iconClass="bg-success/15 text-success"
        title="Normal savings"
        note="Take money out any time."
        balance={normalSavings.balance}
      />

      <AccountRow
        href="/savings/strict"
        icon={<Lock size={18} />}
        iconClass="bg-accent-primary/15 text-accent-primary-light"
        title="Strict savings"
        note={`Locked until ${strictSavings.endDate ? new Date(strictSavings.endDate).toLocaleDateString("en-GB") : "-"}. Withdrawals need a bill for an essential expense.`}
        balance={strictSavings.balance}
      />

      <div className="rounded-xl border border-border-subtle bg-bg-surface px-4 py-3 flex items-center justify-between text-sm">
        <span className="text-text-secondary">Total in savings</span>
        <span className="font-semibold text-text-primary number-font">
          {formatCurrency(normalSavings.balance + strictSavings.balance)}
        </span>
      </div>

      <Modal
        isOpen={isSplitOpen}
        onClose={handleClose}
        title="Split a deposit"
        description="Strict savings is filled up to your goal first. The rest goes to normal savings."
      >
        {done ? (
          <div className="flex flex-col items-center gap-4 py-2 text-center">
            <CheckCircle2 size={36} className="text-success" />
            <p className="text-base font-semibold text-text-primary">Saved</p>
            <dl className="w-full rounded-xl border border-border-subtle divide-y divide-border-subtle text-sm">
              {done.strictAmt > 0 && <SplitRow label="Strict savings" value={done.strictAmt} />}
              {done.flexibleAmt > 0 && <SplitRow label="Normal savings" value={done.flexibleAmt} />}
            </dl>
            <Button onClick={handleClose} size="lg" className="w-full">
              Done
            </Button>
          </div>
        ) : (
          <div className="flex flex-col gap-4 mt-2">
            <p className="text-sm text-text-secondary">
              In your wallet: <span className="font-semibold text-text-primary">{formatCurrency(wallet.balance)}</span>
            </p>

            <MoneyInput
              label="Amount to save"
              value={totalAmount}
              invalid={!!errorMsg}
              onChange={(v) => {
                setTotalAmount(v);
                setErrorMsg("");
              }}
            />
            <MoneyInput
              label="Strict savings goal"
              value={strictGoal}
              onChange={setStrictGoal}
              hint={`Strict savings now: ${formatCurrency(strictSavings.balance)}`}
            />

            {parsedTotal > 0 && (
              <dl className="rounded-xl border border-border-subtle divide-y divide-border-subtle text-sm">
                <SplitRow label="To strict savings" value={strictAmt} />
                <SplitRow label="To normal savings" value={flexibleAmt} />
              </dl>
            )}

            {errorMsg && (
              <p role="alert" className="text-sm text-error">
                {errorMsg}
              </p>
            )}

            <Button onClick={handleSplit} size="lg" className="w-full" disabled={isLoading || parsedTotal <= 0}>
              {isLoading ? "Saving..." : parsedTotal > 0 ? `Save ${formatCurrency(parsedTotal)}` : "Save"}
            </Button>
          </div>
        )}
      </Modal>
    </div>
  );
}

function AccountRow(props: {
  href: string;
  icon: React.ReactNode;
  iconClass: string;
  title: string;
  note: string;
  balance: number;
}) {
  return (
    <Link
      href={props.href}
      className="rounded-xl border border-border-default bg-bg-surface p-4 flex items-start gap-3 hover:border-border-strong transition-colors"
    >
      <div className={cn("w-9 h-9 rounded-lg flex items-center justify-center shrink-0", props.iconClass)}>{props.icon}</div>
      <div className="flex-1 min-w-0">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-text-primary">{props.title}</h2>
          <span className="text-base font-semibold text-text-primary number-font">{formatCurrency(props.balance)}</span>
        </div>
        <p className="text-xs text-text-tertiary mt-1 leading-relaxed">{props.note}</p>
      </div>
      <ChevronRight size={16} className="text-text-tertiary mt-0.5 shrink-0" />
    </Link>
  );
}

function MoneyInput(props: { label: string; value: string; onChange: (v: string) => void; invalid?: boolean; hint?: string }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-sm font-medium text-text-secondary">{props.label}</span>
      <div className="relative">
        <span className="absolute left-4 top-1/2 -translate-y-1/2 text-text-tertiary">$</span>
        <input
          type="number"
          inputMode="decimal"
          step="0.01"
          min="0"
          placeholder="0.00"
          value={props.value}
          onChange={(e) => props.onChange(e.target.value)}
          className={cn(inputClass, props.invalid ? "border-error" : "border-border-default")}
        />
      </div>
      {props.hint && <span className="text-xs text-text-tertiary">{props.hint}</span>}
    </label>
  );
}

function SplitRow({ label, value }: { label: string; value: number }) {
  return (
    <div className="px-4 py-2.5 flex items-center justify-between">
      <dt className="text-text-secondary">{label}</dt>
      <dd className="font-semibold text-text-primary number-font">{value > 0 ? formatCurrency(value) : "-"}</dd>
    </div>
  );
}
