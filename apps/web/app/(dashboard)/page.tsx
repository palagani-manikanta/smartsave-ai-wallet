"use client";

import React from "react";
import Link from "next/link";
import { ArrowDownLeft, ChevronRight, CreditCard, PiggyBank, Plus, Shield } from "lucide-react";
import { TransactionList } from "@/components/shared/Lists";
import { useStoreFields } from "@/store/use-smartsave-store";
import { formatCurrency, formatDate } from "@/lib/format";

export default function DashboardPage() {
  const { wallet, normalSavings, strictSavings, transactions } = useStoreFields("wallet", "normalSavings", "strictSavings", "transactions");

  const total = wallet.balance + normalSavings.balance + strictSavings.balance;
  const lockEnded = new Date() >= new Date(strictSavings.endDate);

  const accounts = [
    {
      href: "/wallet",
      icon: CreditCard,
      name: "Wallet",
      note: "Spend or move any time",
      balance: wallet.balance,
    },
    {
      href: "/savings/normal",
      icon: PiggyBank,
      name: "Savings",
      note: "Take out any time",
      balance: normalSavings.balance,
    },
    {
      href: "/savings/strict",
      icon: Shield,
      name: "Strict savings",
      note: lockEnded
        ? "Lock ended, free to take out"
        : `Locked until ${formatDate(strictSavings.endDate, "long")}`,
      balance: strictSavings.balance,
    },
  ];

  return (
    <div className="px-4 py-4 flex flex-col gap-6">
      {/* ── Total ───────────────────────────────────────────────── */}
      <section className="px-1">
        <p className="text-sm text-text-secondary">Total across your accounts</p>
        <p className="text-3xl font-semibold text-text-primary number-font mt-1">{formatCurrency(total)}</p>
      </section>

      {/* ── Accounts ────────────────────────────────────────────── */}
      <section className="rounded-2xl border border-border-subtle bg-bg-surface divide-y divide-border-subtle">
        {accounts.map(({ href, icon: Icon, name, note, balance }) => (
          <Link key={href} href={href} className="flex items-center gap-3 px-4 py-3.5 hover:bg-bg-elevated transition-colors first:rounded-t-2xl last:rounded-b-2xl">
            <div className="w-9 h-9 rounded-full bg-bg-elevated flex items-center justify-center text-text-secondary flex-shrink-0">
              <Icon size={16} />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-sm font-medium text-text-primary">{name}</p>
              <p className="text-xs text-text-tertiary truncate">{note}</p>
            </div>
            <p className="text-sm font-semibold text-text-primary number-font">{formatCurrency(balance)}</p>
            <ChevronRight size={16} className="text-text-tertiary flex-shrink-0" />
          </Link>
        ))}
      </section>

      {/* ── Shortcuts ───────────────────────────────────────────── */}
      <section className="grid grid-cols-2 gap-3">
        <Link
          href="/wallet"
          className="flex items-center gap-2 rounded-xl border border-border-subtle bg-bg-surface px-3 py-3 text-sm font-medium text-text-primary hover:bg-bg-elevated transition-colors"
        >
          <Plus size={16} className="text-text-secondary" />
          Add money
        </Link>
        <Link
          href="/savings/strict/withdraw"
          className="flex items-center gap-2 rounded-xl border border-border-subtle bg-bg-surface px-3 py-3 text-sm font-medium text-text-primary hover:bg-bg-elevated transition-colors"
        >
          <ArrowDownLeft size={16} className="text-text-secondary" />
          Strict withdrawal
        </Link>
      </section>

      {/* ── Recent activity ─────────────────────────────────────── */}
      <TransactionList transactions={transactions} title="Recent activity" seeAllHref="/history" limit={5} />
    </div>
  );
}
