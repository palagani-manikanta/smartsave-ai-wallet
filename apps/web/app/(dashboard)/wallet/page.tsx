"use client";

import React, { useState } from "react";
import { ArrowUpRight, CreditCard, Plus, AlertCircle } from "lucide-react";
import { WalletCard } from "@/components/shared/Cards";
import { BalanceDisplay } from "@/components/shared/Typography";
import { ActionButton, Button } from "@/components/shared/Button";
import { TransactionList } from "@/components/shared/Lists";
import { Modal } from "@/components/shared/Overlays";
import { useSmartSaveStore, useStoreFields } from "@/store/use-smartsave-store";
import { formatCurrency } from "@/lib/format";

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

export default function WalletPage() {
  const { wallet, transactions, depositToMain, withdrawFromMain } = useStoreFields("wallet", "transactions", "depositToMain", "withdrawFromMain");

  const [isBalanceVisible, setIsBalanceVisible] = useState(true);
  const [modalType, setModalType] = useState<"SEND" | "ADD" | null>(null);
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [isLoading, setIsLoading] = useState(false);

  const walletTransactions = transactions.filter((t) => t.walletType === "MAIN");

  // Money in and out of the wallet over the last 30 days, from real transactions.
  const since = Date.now() - THIRTY_DAYS_MS;
  const recent = walletTransactions.filter((t) => t.status === "COMPLETED" && new Date(t.createdAt).getTime() >= since);
  const moneyIn = recent.filter((t) => t.direction === "CREDIT").reduce((sum, t) => sum + t.amount, 0);
  const moneyOut = recent.filter((t) => t.direction === "DEBIT").reduce((sum, t) => sum + t.amount, 0);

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
    if (modalType === "SEND") {
      if (wallet.balance < parsedAmount) {
        setErrorMsg("Not enough money in your wallet.");
        setIsLoading(false);
        return;
      }
      const success = await withdrawFromMain(parsedAmount, note || "Sent money");
      if (success) {
        setModalType(null);
        setAmount("");
        setNote("");
      } else {
        setErrorMsg(useSmartSaveStore.getState().lastError ?? "Transfer failed. Please try again.");
      }
    } else if (modalType === "ADD") {
      const success = await depositToMain(parsedAmount, note || "Added money");
      if (success) {
        setModalType(null);
        setAmount("");
        setNote("");
      } else {
        setErrorMsg(useSmartSaveStore.getState().lastError ?? "Deposit failed. Please try again.");
      }
    }
    setIsLoading(false);
  };

  const closeModal = () => {
    setModalType(null);
    setAmount("");
    setNote("");
    setErrorMsg("");
  };

  return (
    <div className="px-4 py-4 flex flex-col gap-6">
      {/* ── Wallet card ─────────────────────────────────────────── */}
      <WalletCard balance={wallet.balance}>
        <div className="flex flex-col gap-6">
          <div className="flex items-center gap-2">
            <CreditCard size={14} className="text-white/70" strokeWidth={1.5} />
            <span className="text-xs text-white/70 font-medium">Wallet</span>
          </div>

          <BalanceDisplay
            amount={wallet.balance}
            label="Available"
            isVisible={isBalanceVisible}
            onToggleVisibility={() => setIsBalanceVisible((v) => !v)}
            size="xl"
          />

          <div className="flex items-center gap-4 pt-2">
            <ActionButton icon={<Plus size={20} />} label="Add money" onClick={() => setModalType("ADD")} />
            <ActionButton icon={<ArrowUpRight size={20} />} label="Send out" onClick={() => setModalType("SEND")} />
          </div>
        </div>
      </WalletCard>

      {/* ── Last 30 days ────────────────────────────────────────── */}
      <section className="grid grid-cols-2 gap-3">
        <div className="rounded-xl border border-border-subtle bg-bg-surface p-4">
          <p className="text-xs text-text-tertiary">In, last 30 days</p>
          <p className="text-lg font-semibold text-text-primary number-font mt-1">{formatCurrency(moneyIn)}</p>
        </div>
        <div className="rounded-xl border border-border-subtle bg-bg-surface p-4">
          <p className="text-xs text-text-tertiary">Out, last 30 days</p>
          <p className="text-lg font-semibold text-text-primary number-font mt-1">{formatCurrency(moneyOut)}</p>
        </div>
      </section>

      {/* ── Recent transactions ─────────────────────────────────── */}
      <TransactionList transactions={walletTransactions} title="Wallet history" seeAllHref="/history" limit={5} />

      {/* ── Add / send modal ────────────────────────────────────── */}
      <Modal
        isOpen={modalType !== null}
        onClose={closeModal}
        title={modalType === "SEND" ? "Send money out" : "Add money"}
        description={
          modalType === "SEND"
            ? "Takes money out of your wallet. In demo mode nothing is sent to a real bank."
            : "Puts money into your wallet. In demo mode this is test money, no card is charged."
        }
      >
        <div className="flex flex-col gap-4 mt-2">
          <div className="relative">
            <span className="absolute left-4 top-1/2 -translate-y-1/2 text-text-secondary font-semibold">$</span>
            <input
              type="number"
              inputMode="decimal"
              aria-label="Amount"
              placeholder="0.00"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className="w-full h-14 pl-8 pr-4 bg-bg-elevated border border-border-default rounded-xl text-text-primary placeholder:text-text-tertiary text-lg font-semibold focus:outline-none focus:border-accent-primary"
            />
          </div>

          <input
            type="text"
            aria-label="Note"
            placeholder="Note (optional)"
            maxLength={100}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            className="w-full h-12 px-4 bg-bg-elevated border border-border-default rounded-xl text-sm text-text-primary placeholder:text-text-tertiary focus:outline-none focus:border-accent-primary"
          />

          {errorMsg && (
            <div role="alert" className="flex items-center gap-1.5 text-error text-xs">
              <AlertCircle size={14} />
              <span>{errorMsg}</span>
            </div>
          )}

          <Button onClick={handleAction} className="w-full mt-2" variant="primary" size="lg" disabled={isLoading}>
            {isLoading ? "Working..." : modalType === "SEND" ? "Send" : "Add"}
          </Button>
        </div>
      </Modal>
    </div>
  );
}
