"use client";

import React, { useState } from "react";
import Link from "next/link";
import { Lock, Plus, ArrowUpRight, AlertCircle } from "lucide-react";
import { AccountCard, StatBox } from "@/components/shared/Cards";
import { BalanceDisplay, Badge, PageHeader } from "@/components/shared/Typography";
import { ActionButton, Button } from "@/components/shared/Button";
import { TransactionList, forAccount } from "@/components/shared/Lists";
import { Modal } from "@/components/shared/Overlays";
import { useSmartSaveStore, useStoreFields } from "@/store/use-smartsave-store";
import { formatCurrency, formatDate } from "@/lib/format";

const DAY_MS = 24 * 60 * 60 * 1000;

export default function StrictSavingsPage() {
  const { wallet, strictSavings, transactions, openWithdrawals, depositToStrictSavings } = useStoreFields(
    "wallet",
    "strictSavings",
    "transactions",
    "openWithdrawals",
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
      <PageHeader back="/savings" title="Strict savings" subtitle="Money you locked until a set date" />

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
              <dd className="font-semibold text-white/80 number-font mt-0.5">{formatDate(strictSavings.startDate, "medium")}</dd>
            </div>
            <div>
              <dt className="text-white/50">Lock ends</dt>
              <dd className="font-semibold text-white/80 number-font mt-0.5">{formatDate(strictSavings.endDate, "medium")}</dd>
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
            <ActionButton icon={<ArrowUpRight size={20} />} label="Withdraw" href="/savings/strict/withdraw" />
          </div>
        </div>
      </AccountCard>

      {!lockEnded && openWithdrawals.length > 0 && (
        <Link
          href="/savings/strict/withdraw"
          className="rounded-xl border border-border-default bg-bg-surface px-4 py-3 flex items-center justify-between gap-3 text-sm hover:border-border-strong"
        >
          <span className="text-text-secondary">
            {openWithdrawals.length === 1
              ? `A ${formatCurrency(openWithdrawals[0].amount)} withdrawal is waiting for a bill.`
              : `${openWithdrawals.length} withdrawals are waiting for a bill.`}
          </span>
          <span className="font-medium text-text-primary shrink-0">Continue</span>
        </Link>
      )}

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

      <TransactionList
        transactions={forAccount(transactions, "STRICT")}
        account="STRICT"
        title="Strict savings history"
        seeAllHref="/history?account=STRICT"
        limit={5}
      />

      <Modal
        isOpen={isDepositOpen}
        onClose={closeDeposit}
        title="Add to strict savings"
        description={`Moves money from your wallet (${formatCurrency(wallet.balance)} available). It stays locked until ${formatDate(strictSavings.endDate, "long")}.`}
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
