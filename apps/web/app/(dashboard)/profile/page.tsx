"use client";

import React from "react";
import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { Avatar } from "@/components/shared/Typography";
import { useStoreFields } from "@/store/use-smartsave-store";
import { formatCurrency, formatDate } from "@/lib/format";
import { IS_DEMO } from "@/lib/demo";

export default function ProfilePage() {
  const { user, wallet, normalSavings, strictSavings } = useStoreFields("user", "wallet", "normalSavings", "strictSavings");

  const total = wallet.balance + normalSavings.balance + strictSavings.balance;
  const rows = [
    { label: "Wallet", value: formatCurrency(wallet.balance) },
    { label: "Savings", value: formatCurrency(normalSavings.balance) },
    { label: "Strict savings", value: formatCurrency(strictSavings.balance) },
    { label: "Total", value: formatCurrency(total) },
    { label: "Put into strict savings so far", value: formatCurrency(strictSavings.totalSaved) },
  ];

  return (
    <div className="px-4 py-4 flex flex-col gap-6">
      <div className="flex items-center gap-3 px-1">
        <Link
          href="/settings"
          aria-label="Back to settings"
          className="w-9 h-9 rounded-full bg-bg-surface border border-border-subtle flex items-center justify-center text-text-secondary"
        >
          <ChevronLeft size={16} />
        </Link>
        <h1 className="text-xl font-semibold text-text-primary">Profile</h1>
      </div>

      <section className="flex items-center gap-4 rounded-2xl border border-border-subtle bg-bg-surface p-4">
        <Avatar src={user.avatarUrl} name={`${user.firstName} ${user.lastName}`} size="xl" />
        <div className="min-w-0">
          <p className="text-lg font-semibold text-text-primary truncate">
            {user.firstName} {user.lastName}
          </p>
          <p className="text-sm text-text-secondary truncate">{user.email}</p>
          {user.joinedAt && (
            <p className="text-xs text-text-tertiary mt-1">Joined {formatDate(user.joinedAt, "long")}</p>
          )}
        </div>
      </section>

      <section>
        <h2 className="text-sm font-medium text-text-secondary mb-2 px-1">Summary</h2>
        <dl className="rounded-2xl border border-border-subtle bg-bg-surface divide-y divide-border-subtle">
          {rows.map((row) => (
            <div key={row.label} className="flex items-center justify-between px-4 py-3">
              <dt className="text-sm text-text-secondary">{row.label}</dt>
              <dd className="text-sm font-medium text-text-primary number-font">{row.value}</dd>
            </div>
          ))}
        </dl>
      </section>

      <p className="text-xs text-text-tertiary px-1">
        {IS_DEMO
          ? "Demo mode: everyone who opens this app shares this demo account."
          : "Your name, email and photo come from your sign-in account. Change them there."}
      </p>
    </div>
  );
}
