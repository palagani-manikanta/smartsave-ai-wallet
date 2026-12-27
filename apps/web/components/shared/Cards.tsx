import React from "react";
import { cn } from "@/lib/utils";

const toneClass = {
  wallet: "gradient-wallet border-violet-800/30",
  savings: "gradient-savings border-emerald-800/30",
  strict: "gradient-strict border-violet-900/40",
} as const;

/** The coloured card at the top of the Wallet, Normal savings and Strict savings pages. */
export function AccountCard({
  tone,
  className,
  children,
}: {
  tone: keyof typeof toneClass;
  className?: string;
  children: React.ReactNode;
}) {
  return <div className={cn("rounded-2xl border p-6", toneClass[tone], className)}>{children}</div>;
}

/** A small figure with a label, for example "In, last 30 days". */
export function StatBox({ label, value, note, valueClass }: { label: string; value: string; note?: string; valueClass?: string }) {
  return (
    <div className="rounded-xl border border-border-subtle bg-bg-surface p-4">
      <p className="text-xs text-text-tertiary">{label}</p>
      <p className={cn("text-lg font-semibold text-text-primary number-font mt-1", valueClass)}>{value}</p>
      {note && <p className="text-xs text-text-tertiary mt-0.5">{note}</p>}
    </div>
  );
}
