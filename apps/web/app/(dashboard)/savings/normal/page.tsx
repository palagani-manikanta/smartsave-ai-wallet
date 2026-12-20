"use client";

import React, { useState } from "react";
import { PiggyBank, Plus, ArrowUpRight, ChevronLeft, AlertCircle } from "lucide-react";
import Link from "next/link";
import { SavingsCard } from "@/components/shared/Cards";
import { BalanceDisplay } from "@/components/shared/Typography";
import { ActionButton, Button } from "@/components/shared/Button";
import { TransactionList } from "@/components/shared/Lists";
import { Modal } from "@/components/shared/Overlays";
import { useSmartSaveStore, useStoreFields } from "@/store/use-smartsave-store";
import { formatCurrency } from "@/lib/format";

export default function NormalSavingsPage() {
  const { wallet, normalSavings, transactions, depositToNormalSavings, withdrawFromNormalSavings } = useStoreFields("wallet", "normalSavings", "transactions", "depositToNormalSavings", "withdrawFromNormalSavings");

  const [isBalanceVisible, setIsBalanceVisible] = useState(true);
  const [modalType, setModalType] = useState<"DEPOSIT" | "WITHDRAW" | null>(null);
  const [amount, setAmount] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [isLoading, setIsLoading] = useState(false);

  const savingsTransactions = transactions.filter((t) => t.walletType === "SAVINGS");

  const handleAction = async () => {
    setErrorMsg("");
    const parsedAmount = parseFloat(amount);
    if (isNaN(parsedAmount) || parsedAmount <= 0) {
      setErrorMsg("Please enter a valid positive amount.");
      return;
    }
    if (!/^\d+(\.\d{0,2})?$/.test(amount)) {
      setErrorMsg("Amount must have at most 2 decimal places.");
      return;
    }
    setIsLoading(true);
    if (modalType === "DEPOSIT") {
      if (wallet.balance < parsedAmount) {
        setErrorMsg("Not enough money in your wallet.");
        setIsLoading(false);
        return;
      }
      const success = await depositToNormalSavings(parsedAmount);
      if (success) { setModalType(null); setAmount(""); }
      else setErrorMsg(useSmartSaveStore.getState().lastError ?? "Deposit failed. Please try again.");
    } else if (modalType === "WITHDRAW") {
      if (normalSavings.balance < parsedAmount) {
        setErrorMsg("Not enough money in normal savings.");
        setIsLoading(false);
        return;
      }
      const success = await withdrawFromNormalSavings(parsedAmount);
      if (success) { setModalType(null); setAmount(""); }
      else setErrorMsg(useSmartSaveStore.getState().lastError ?? "Withdrawal failed. Please try again.");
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
          <h1 className="text-xl font-semibold text-text-primary">Normal savings</h1>
          <p className="text-xs text-text-tertiary">Take money out any time</p>
        </div>
      </div>

      {/* ── Savings Card ────────────────────────────────────────── */}
      <SavingsCard balance={normalSavings.balance}>
        <div className="flex flex-col gap-6">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <PiggyBank size={14} className="text-white/70" strokeWidth={1.5} />
              <span className="text-xs text-white/70 font-medium">Normal savings</span>
            </div>
          </div>

          <BalanceDisplay
            amount={normalSavings.balance}
            label="Balance"
            isVisible={isBalanceVisible}
            onToggleVisibility={() => setIsBalanceVisible((v) => !v)}
            size="xl"
          />

          <div className="flex items-center gap-4 pt-2">
            <ActionButton
              icon={<Plus size={20} />}
              label="Deposit"
              onClick={() => setModalType("DEPOSIT")}
            />
            <ActionButton
              icon={<ArrowUpRight size={20} />}
              label="Withdraw"
              onClick={() => setModalType("WITHDRAW")}
            />
          </div>
        </div>
      </SavingsCard>

      {/* ── History ─────────────────────────────────────────────── */}
      <TransactionList
        transactions={savingsTransactions}
        title="Normal savings history"
        limit={5}
      />

      {/* ── Transfer Modal ───────────────────────────────────────── */}
      <Modal
        isOpen={modalType !== null}
        onClose={() => {
          setModalType(null);
          setAmount("");
          setErrorMsg("");
        }}
        title={modalType === "DEPOSIT" ? "Add to normal savings" : "Move to wallet"}
        description={
          modalType === "DEPOSIT"
            ? `From your wallet (${formatCurrency(wallet.balance)} available)`
            : `${formatCurrency(normalSavings.balance)} available`
        }
      >
        <div className="flex flex-col gap-4 mt-2">
          {/* Amount input */}
          <div className="relative">
            <span className="absolute left-4 top-1/2 -translate-y-1/2 text-text-secondary font-bold">$</span>
            <input
              type="number"
              placeholder="0.00"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className="w-full h-14 pl-8 pr-4 bg-bg-elevated border border-border-default rounded-2xl text-text-primary placeholder:text-text-tertiary text-lg font-bold focus:outline-none focus:border-accent-primary"
            />
          </div>

          {errorMsg && (
            <div className="flex items-center gap-1.5 text-error text-xs">
              <AlertCircle size={14} />
              <span>{errorMsg}</span>
            </div>
          )}

          <Button
            onClick={handleAction}
            className="w-full mt-2"
            variant="primary"
            size="lg"
            disabled={isLoading}
          >
            {isLoading ? "Working..." : modalType === "DEPOSIT" ? "Add money" : "Move money"}
          </Button>
        </div>
      </Modal>
    </div>
  );
}
