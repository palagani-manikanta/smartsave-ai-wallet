"use client";

import React, { useState, useEffect } from "react";
import {
  Shield,
  Plus,
  ArrowUpRight,
  Lock,
  ChevronLeft,
  CheckCircle2,
  XCircle,
  AlertCircle,
} from "lucide-react";
import Link from "next/link";
import { StrictSavingsCard, GlassCard } from "@/components/shared/Cards";
import { BalanceDisplay, Badge } from "@/components/shared/Typography";
import { ActionButton, Button } from "@/components/shared/Button";
import { TransactionList } from "@/components/shared/Lists";
import { Modal } from "@/components/shared/Overlays";
import { useSmartSaveStore, useStoreFields } from "@/store/use-smartsave-store";
import { formatCurrency } from "@/lib/format";

export default function StrictSavingsDashboardPage() {
  const { wallet, strictSavings, transactions, depositToStrictSavings } = useStoreFields("wallet", "strictSavings", "transactions", "depositToStrictSavings");

  const [mounted, setMounted] = useState(false);
  useEffect(() => { setMounted(true); }, []);

  const now = mounted ? new Date() : new Date(strictSavings.endDate || "2026-08-01T00:00:00Z");
  const startDate = new Date(strictSavings.startDate || "2026-07-01T00:00:00Z");
  const endDate = new Date(strictSavings.endDate || "2026-08-01T00:00:00Z");
  const isMatured = mounted && now >= endDate;
  const diffTime = endDate.getTime() - now.getTime();
  const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
  const daysRemaining = diffDays > 0 ? diffDays : 0;

  const [isBalanceVisible, setIsBalanceVisible] = useState(true);
  const [isDepositOpen, setIsDepositOpen] = useState(false);
  const [depositAmount, setDepositAmount] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [isLoading, setIsLoading] = useState(false);

  const strictTransactions = transactions.filter((t) => t.walletType === "STRICT");

  const approvedTxns = strictTransactions.filter(
    (t) => t.type === "WITHDRAWAL" && t.status === "COMPLETED"
  );
  const blockedTxns = strictTransactions.filter(
    (t) => t.type === "WITHDRAWAL" && t.status === "FAILED" && t.classification === "NON_ESSENTIAL"
  );

  const approvedSum = approvedTxns.reduce((sum, t) => sum + t.amount, 0);
  const blockedSum = blockedTxns.reduce((sum, t) => sum + t.amount, 0);

  const handleDeposit = async () => {
    setErrorMsg("");
    const parsedAmount = parseFloat(depositAmount);
    if (isNaN(parsedAmount) || parsedAmount <= 0) {
      setErrorMsg("Please enter a valid positive amount.");
      return;
    }
    if (!/^\d+(\.\d{0,2})?$/.test(depositAmount)) {
      setErrorMsg("Amount must have at most 2 decimal places.");
      return;
    }
    if (wallet.balance < parsedAmount) {
      setErrorMsg("Not enough money in your wallet.");
      return;
    }
    setIsLoading(true);
    const success = await depositToStrictSavings(parsedAmount);
    if (success) {
      setIsDepositOpen(false);
      setDepositAmount("");
    } else {
      setErrorMsg(useSmartSaveStore.getState().lastError ?? "Deposit failed. Please try again.");
    }
    setIsLoading(false);
  };

  return (
    <div className="px-4 py-4 flex flex-col gap-6">
      {/* ── Header ──────────────────────────────────────────────── */}
      <div className="flex items-center gap-3 px-1">
        <Link
          href="/savings"
          className="w-9 h-9 rounded-full bg-bg-surface border border-border-subtle flex items-center justify-center text-text-secondary"
        >
          <ChevronLeft size={16} />
        </Link>
        <div>
          <h1 className="text-xl font-semibold text-text-primary">Strict savings</h1>
          <p className="text-xs text-text-tertiary">Money you locked until a set date</p>
        </div>
      </div>

      {/* ── Strict Savings Card ──────────────────────────────────── */}
      <StrictSavingsCard balance={strictSavings.balance}>
        <div className="flex flex-col gap-6">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Shield size={14} className="text-white/70" strokeWidth={1.5} />
              <span className="text-xs text-white/70 font-medium">Strict savings</span>
            </div>
          </div>

          <BalanceDisplay
            amount={strictSavings.balance}
            label={isMatured ? "Balance (lock ended)" : "Locked balance"}
            isVisible={isBalanceVisible}
            onToggleVisibility={() => setIsBalanceVisible((v) => !v)}
            size="xl"
          />

          {/* Lock Details Grid */}
          <div className="grid grid-cols-2 gap-3 border-t border-white/10 pt-4 text-xs text-white/70">
            <div>
              <p className="text-xs text-white/50">Started</p>
              <p className="font-semibold number-font mt-0.5" suppressHydrationWarning>
                {mounted ? startDate.toLocaleDateString("en-GB") : "--/--/----"}
              </p>
            </div>
            <div>
              <p className="text-xs text-white/50">Lock ends</p>
              <p className="font-semibold number-font mt-0.5" suppressHydrationWarning>
                {mounted ? endDate.toLocaleDateString("en-GB") : "--/--/----"}
              </p>
            </div>
            <div>
              <p className="text-xs text-white/50">Days left</p>
              <p className="font-semibold number-font mt-0.5" suppressHydrationWarning>
                {mounted ? (isMatured ? "0 days" : `${daysRemaining} days`) : "-- days"}
              </p>
            </div>
            <div className="flex flex-col items-start">
              <span className="text-xs text-white/50">Status</span>
              <Badge variant={mounted && isMatured ? "success" : "warning"} size="sm">
                {mounted && isMatured ? "Lock ended" : "Locked"}
              </Badge>
            </div>
          </div>

          <div className="bg-white/5 border border-white/10 rounded-2xl p-3">
            <div className="flex items-center gap-2 mb-1">
              <Lock size={12} className="text-white/50" />
              <p className="text-xs text-white/50 font-medium">Rule</p>
            </div>
            <p className="text-sm text-white/80 leading-relaxed">
              {isMatured
                ? "The lock has ended. Withdrawals go straight to your wallet."
                : "Until the lock ends, each withdrawal needs a bill for an essential expense, with a total at least as large as the amount."}
            </p>
          </div>

          {/* Actions */}
          <div className="flex items-center gap-4 pt-1">
            <ActionButton
              icon={<Plus size={20} />}
              label="Deposit"
              onClick={() => setIsDepositOpen(true)}
            />
            <Link href="/savings/strict/withdraw" className="flex flex-col items-center gap-2 group">
              <div className="w-14 h-14 rounded-2xl flex items-center justify-center bg-bg-elevated border border-border-subtle text-accent-primary group-hover:bg-accent-primary group-hover:text-white group-hover:border-accent-primary transition-colors duration-200">
                <ArrowUpRight size={20} />
              </div>
              <span className="text-xs font-medium text-text-secondary group-hover:text-text-primary transition-colors">
                Withdraw
              </span>
            </Link>
          </div>
        </div>
      </StrictSavingsCard>

      {/* ── Withdrawal results ───────────────────────────────────── */}
      <div className="grid grid-cols-2 gap-3">
        <GlassCard padding="sm" className="border border-border-subtle bg-bg-surface/50">
          <div className="flex items-center gap-1.5 mb-2">
            <div className="w-5 h-5 rounded-md bg-success/20 flex items-center justify-center text-success">
              <CheckCircle2 size={11} />
            </div>
            <p className="text-xs text-text-tertiary font-medium">Approved</p>
          </div>
          <p className="text-xl font-bold text-success number-font">{formatCurrency(approvedSum)}</p>
          <p className="text-xs text-text-tertiary mt-0.5">{approvedTxns.length} {approvedTxns.length === 1 ? "withdrawal" : "withdrawals"}</p>
        </GlassCard>

        <GlassCard padding="sm" className="border border-border-subtle bg-bg-surface/50">
          <div className="flex items-center gap-1.5 mb-2">
            <div className="w-5 h-5 rounded-md bg-error/20 flex items-center justify-center text-error">
              <XCircle size={11} />
            </div>
            <p className="text-xs text-text-tertiary font-medium">Blocked</p>
          </div>
          <p className="text-xl font-bold text-error number-font">{formatCurrency(blockedSum)}</p>
          <p className="text-xs text-text-tertiary mt-0.5">{blockedTxns.length} {blockedTxns.length === 1 ? "request" : "requests"}</p>
        </GlassCard>
      </div>

      {/* ── Transaction History ───────────────────────────────────── */}
      <TransactionList
        transactions={strictTransactions}
        title="Strict savings history"
      />

      {/* ── Deposit Modal ────────────────────────────────────────── */}
      <Modal
        isOpen={isDepositOpen}
        onClose={() => {
          setIsDepositOpen(false);
          setDepositAmount("");
          setErrorMsg("");
        }}
        title="Add to strict savings"
        description={`Moves money from your wallet (${formatCurrency(wallet.balance)} available).`}
      >
        <div className="flex flex-col gap-4 mt-2">
          <div className="relative">
            <span className="absolute left-4 top-1/2 -translate-y-1/2 text-text-secondary font-bold">$</span>
            <input
              type="number"
              placeholder="0.00"
              value={depositAmount}
              onChange={(e) => setDepositAmount(e.target.value)}
              className="w-full h-14 pl-8 pr-4 bg-bg-elevated border border-border-default rounded-2xl text-text-primary placeholder:text-text-tertiary text-lg font-bold focus:outline-none focus:border-accent-primary"
            />
          </div>

          {errorMsg && (
            <div className="flex items-center gap-1.5 text-error text-xs">
              <AlertCircle size={14} className="flex-shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          <Button
            onClick={handleDeposit}
            className="w-full mt-2"
            variant="primary"
            size="lg"
            disabled={isLoading}
          >
            {isLoading ? "Working..." : "Add money"}
          </Button>
        </div>
      </Modal>
    </div>
  );
}
