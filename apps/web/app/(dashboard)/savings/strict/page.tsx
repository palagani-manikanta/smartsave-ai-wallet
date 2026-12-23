"use client";

import React, { useState } from "react";
import { Lock, Plus, ArrowUpRight, ChevronLeft, AlertCircle } from "lucide-react";
import Link from "next/link";
import { AccountCard, StatBox } from "@/components/shared/Cards";
import { BalanceDisplay, Badge } from "@/components/shared/Typography";
import { ActionButton, Button } from "@/components/shared/Button";
import { TransactionList, forAccount } from "@/components/shared/Lists";
import { Modal } from "@/components/shared/Overlays";
import { useSmartSaveStore, useStoreFields } from "@/store/use-smartsave-store";
import { formatCurrency } from "@/lib/format";

const DAY_MS = 24 * 60 * 60 * 1000;

function formatDate(iso: string) {
  const d = new Date(iso);
  return isNaN(d.getTime()) ? "-" : d.toLocaleDateString("en-GB");
}

export default function StrictSavingsPage() {
  const { wallet, strictSavings, transactions, depositToStrictSavings } = useStoreFields(
    "wallet",
    "strictSavings",
    "transactions",
    "depositToStrictSavings"
  );

  // The dashboard only renders after the data has loaded on the client, so Date.now() is safe here.
  const endMs = new Date(strictSavings.endDate).getTime();
  const lockEnded = !isNaN(endMs) && Date.now() >= endMs;
  const daysLeft = lockEnded || isNaN(endMs) ? 0 : Math.ceil((endMs - Date.now()) / DAY_MS);

  const [isBalanceVisible, setIsBalanceVisible] = useState(true);
  const [isDepositOpen, setIsDepositOpen] = useState(false);
  const [depositAmount, setDepositAmount] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [isLoading, setIsLoading] = useState(false);

  const strictTransactions = transactions.filter((t) => t.walletType === "STRICT");
  const paidOut = strictTransactions.filter((t) => t.type === "WITHDRAWAL" && t.status === "COMPLETED");
  const refused = strictTransactions.filter(
    (t) => t.type === "WITHDRAWAL" && t.status === "FAILED" && t.classification === "NON_ESSENTIAL"
  );
  const sum = (list: typeof strictTransactions) => list.reduce((total, t) => total + t.amount, 0);

  const closeDeposit = () => {
    setIsDepositOpen(false);
    setDepositAmount("");
    setErrorMsg("");
  };

  const handleDeposit = async () => {
    setErrorMsg("");
    const amount = parseFloat(depositAmount);
    if (isNaN(amount) || amount <= 0) return setErrorMsg("Enter an amount greater than zero.");
    if (!/^\d+(\.\d{0,2})?$/.test(depositAmount)) return setErrorMsg("Use at most 2 decimal places.");
    if (amount > wallet.balance) return setErrorMsg("Not enough money in your wallet.");

    setIsLoading(true);
    const ok = await depositToStrictSavings(amount);
    setIsLoading(false);
    if (ok) closeDeposit();
    else setErrorMsg(useSmartSaveStore.getState().lastError ?? "The deposit failed. Please try again.");
  };

  return (
    <div className="px-4 py-4 flex flex-col gap-6">
      <div className="flex items-center gap-3 px-1">
        <Link
          href="/savings"
          aria-label="Back to savings"
          className="w-9 h-9 rounded-full bg-bg-surface border border-border-subtle flex items-center justify-center text-text-secondary"
        >
          <ChevronLeft size={16} />
        </Link>
        <div>
          <h1 className="text-xl font-semibold text-text-primary">Strict savings</h1>
          <p className="text-xs text-text-tertiary">Money you locked until a set date</p>
        </div>
      </div>

      <AccountCard tone="strict">
        <div className="flex flex-col gap-6">
          <div className="flex items-center justify-between">
            <span className="text-xs text-white/70 font-medium">Strict savings</span>
            <Badge variant={lockEnded ? "success" : "warning"} size="sm">
              {lockEnded ? "Lock ended" : "Locked"}
            </Badge>
          </div>

          <BalanceDisplay
            amount={strictSavings.balance}
            label={lockEnded ? "Balance" : "Locked balance"}
            isVisible={isBalanceVisible}
            onToggleVisibility={() => setIsBalanceVisible((v) => !v)}
            size="xl"
          />

          <dl className="grid grid-cols-3 gap-3 border-t border-white/10 pt-4 text-xs">
            <div>
              <dt className="text-white/50">Started</dt>
              <dd className="font-semibold text-white/80 number-font mt-0.5">{formatDate(strictSavings.startDate)}</dd>
            </div>
            <div>
              <dt className="text-white/50">Lock ends</dt>
              <dd className="font-semibold text-white/80 number-font mt-0.5">{formatDate(strictSavings.endDate)}</dd>
            </div>
            <div>
              <dt className="text-white/50">Days left</dt>
              <dd className="font-semibold text-white/80 number-font mt-0.5">{daysLeft}</dd>
            </div>
          </dl>

          <p className="flex gap-2 text-sm text-white/80 leading-relaxed">
            <Lock size={14} className="text-white/50 mt-1 shrink-0" />
            {lockEnded
              ? "The lock has ended. Withdrawals go straight to your wallet."
              : "Until the lock ends, each withdrawal needs a bill for an essential expense, with a total at least as large as the amount."}
          </p>

          <div className="flex items-center gap-4">
            <ActionButton icon={<Plus size={20} />} label="Deposit" onClick={() => setIsDepositOpen(true)} />
            <Link href="/savings/strict/withdraw" className="flex flex-col items-center gap-2 group">
              <div className="w-14 h-14 rounded-2xl flex items-center justify-center bg-bg-elevated border border-border-subtle text-accent-primary group-hover:bg-accent-primary group-hover:text-white group-hover:border-accent-primary transition-colors">
                <ArrowUpRight size={20} />
              </div>
              <span className="text-xs font-medium text-text-secondary group-hover:text-text-primary transition-colors">
                Withdraw
              </span>
            </Link>
          </div>
        </div>
      </AccountCard>

      <section className="grid grid-cols-2 gap-3">
        <StatBox
          label="Paid out"
          value={formatCurrency(sum(paidOut))}
          note={`${paidOut.length} ${paidOut.length === 1 ? "withdrawal" : "withdrawals"}`}
        />
        <StatBox
          label="Refused"
          value={formatCurrency(sum(refused))}
          note={`${refused.length} ${refused.length === 1 ? "request" : "requests"}`}
        />
      </section>

      <TransactionList transactions={forAccount(transactions, "STRICT")} title="Strict savings history" />

      <Modal
        isOpen={isDepositOpen}
        onClose={closeDeposit}
        title="Add to strict savings"
        description={`Moves money from your wallet (${formatCurrency(wallet.balance)} available). It stays locked until ${formatDate(strictSavings.endDate)}.`}
      >
        <div className="flex flex-col gap-4 mt-2">
          <div className="relative">
            <span className="absolute left-4 top-1/2 -translate-y-1/2 text-text-secondary font-semibold">$</span>
            <input
              type="number"
              inputMode="decimal"
              aria-label="Amount"
              placeholder="0.00"
              value={depositAmount}
              onChange={(e) => {
                setDepositAmount(e.target.value);
                setErrorMsg("");
              }}
              className="w-full h-14 pl-8 pr-4 bg-bg-elevated border border-border-default rounded-xl text-text-primary placeholder:text-text-tertiary text-lg font-semibold focus:outline-none focus:border-accent-primary"
            />
          </div>

          {errorMsg && (
            <div role="alert" className="flex items-center gap-1.5 text-error text-xs">
              <AlertCircle size={14} className="shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          <Button onClick={handleDeposit} className="w-full mt-2" size="lg" disabled={isLoading}>
            {isLoading ? "Working..." : "Add money"}
          </Button>
        </div>
      </Modal>
    </div>
  );
}
