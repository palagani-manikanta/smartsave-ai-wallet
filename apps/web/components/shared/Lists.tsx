"use client";

import React from "react";
import Link from "next/link";
import {
  ArrowUpRight,
  ArrowDownLeft,
  Shield,
  PiggyBank,
  Building2,
  User,
  ShoppingCart,
  Music,
  Tv,
  HeartPulse,
  XCircle,
  CheckCircle2,
  ArrowLeftRight,
  AlertTriangle,
  Info,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { formatCurrency, formatDate } from "@/lib/format";
import type { Notification, Transaction, TransactionType, WalletType } from "@/types";

const ACCOUNT_LABELS: Record<WalletType, string> = {
  MAIN: "Wallet",
  SAVINGS: "Savings",
  STRICT: "Strict savings",
};

type ListEntry =
  | { kind: "single"; txn: Transaction }
  | { kind: "move"; out: Transaction; in: Transaction };

/**
 * A move between the user's own accounts is stored as two rows (money out of
 * one, into the other). When both rows are in the list, show them as one line.
 */
export function combineMoves(transactions: Transaction[]): ListEntry[] {
  const legs = new Map<string, Transaction[]>();
  for (const t of transactions) {
    if (t.transferId) legs.set(t.transferId, [...(legs.get(t.transferId) ?? []), t]);
  }
  const entries: ListEntry[] = [];
  const done = new Set<string>();
  for (const t of transactions) {
    const pair = t.transferId ? legs.get(t.transferId) : undefined;
    if (!pair || pair.length !== 2) {
      entries.push({ kind: "single", txn: t });
      continue;
    }
    if (done.has(t.transferId!)) continue;
    done.add(t.transferId!);
    const out = pair.find((p) => p.direction === "DEBIT");
    const into = pair.find((p) => p.direction === "CREDIT");
    if (out && into) entries.push({ kind: "move", out, in: into });
    else pair.forEach((p) => entries.push({ kind: "single", txn: p }));
  }
  return entries;
}

/**
 * Rows for one account's history. A move between two of the user's accounts
 * keeps both of its rows when either side is this account, so the list can
 * still show it as one line ("Wallet to strict savings") instead of a bare
 * "Transfer out".
 */
export function forAccount(transactions: Transaction[], account: WalletType | "ALL"): Transaction[] {
  if (account === "ALL") return transactions;
  const moves = new Set(transactions.filter((t) => t.transferId && t.walletType === account).map((t) => t.transferId));
  return transactions.filter((t) => t.walletType === account || (t.transferId && moves.has(t.transferId)));
}

/**
 * One move between two of the user's accounts. With `account` set (an
 * account's own history), the amount is signed from that account's side:
 * "-" when money left it, "+" when money came in. Without it (all accounts),
 * nothing was gained or lost overall, so the amount has no sign.
 */
function MoveItem({ out, into, account }: { out: Transaction; into: Transaction; account?: WalletType }) {
  const side = account === out.walletType ? "out" : account === into.walletType ? "in" : undefined;
  const Icon = side === "out" ? ArrowUpRight : side === "in" ? ArrowDownLeft : ArrowLeftRight;
  return (
    <div className="w-full flex items-center gap-3 px-4 py-3 rounded-2xl">
      <div
        className={cn(
          "w-10 h-10 rounded-full flex items-center justify-center flex-shrink-0",
          side === "in" ? "bg-success/10 text-success" : "bg-bg-overlay text-text-secondary"
        )}
      >
        <Icon size={16} strokeWidth={2} />
      </div>
      <div className="flex-1 min-w-0">
        <p className="text-sm font-semibold text-text-primary truncate">
          {ACCOUNT_LABELS[out.walletType]} to {ACCOUNT_LABELS[into.walletType].toLowerCase()}
        </p>
        <p className="text-xs text-text-tertiary truncate">{out.description ?? "Moved between your accounts"}</p>
      </div>
      <div className="text-right flex-shrink-0">
        <p className={cn("text-sm font-bold number-font", side === "in" ? "text-success" : "text-text-primary")}>
          {side === "out" ? "-" : side === "in" ? "+" : ""}
          {formatCurrency(out.amount, { currency: out.currency })}
        </p>
        <p className="text-2xs text-text-tertiary">{formatDate(out.createdAt, "relative")}</p>
      </div>
    </div>
  );
}

const TYPE_LABELS: Record<TransactionType, string> = {
  SEND: "Sent",
  RECEIVE: "Received",
  DEPOSIT: "Added money",
  WITHDRAWAL: "Withdrawal",
  TRANSFER_IN: "Transfer in",
  TRANSFER_OUT: "Transfer out",
  AUTO_TRANSFER: "Automatic transfer",
};

// ── Icon Map ──────────────────────────────────────────────────────

const iconMap: Record<string, React.ElementType> = {
  "building": Building2,
  "user": User,
  "shield": Shield,
  "piggy-bank": PiggyBank,
  "shopping-cart": ShoppingCart,
  "music": Music,
  "tv": Tv,
  "heart-pulse": HeartPulse,
  "x-circle": XCircle,
  "default-send": ArrowUpRight,
  "default-receive": ArrowDownLeft,
};

function titleFor({ type, direction, status, walletType }: Transaction): string {
  if (status === "FAILED" && type === "WITHDRAWAL") return "Withdrawal blocked";
  // The wallet side of a strict or normal savings withdrawal.
  if (type === "WITHDRAWAL" && direction === "CREDIT" && walletType === "MAIN") return "From savings";
  return TYPE_LABELS[type] ?? type;
}

// ── Transaction Item ───────────────────────────────────────────────

interface TransactionItemProps {
  transaction: Transaction;
}

export function TransactionItem({ transaction }: TransactionItemProps) {
  const {
    type,
    direction,
    amount,
    currency,
    counterpartyName,
    description,
    status,
    classification,
    createdAt,
    icon,
  } = transaction;

  const isCredit = direction === "CREDIT";
  const isFailed = status === "FAILED";
  const isRejected = classification === "NON_ESSENTIAL";
  const isApproved = classification === "ESSENTIAL";

  // Choose icon
  const iconKey = icon || (isCredit ? "default-receive" : "default-send");
  const IconComp = iconMap[iconKey] ?? ArrowUpRight;

  // Icon background color
  const iconBgClass = isRejected
    ? "bg-error/15 text-error"
    : isApproved
    ? "bg-success/15 text-success"
    : isCredit
    ? "bg-success/10 text-success"
    : "bg-bg-overlay text-text-secondary";

  // Amount color
  const amountClass = isRejected
    ? "text-error line-through"
    : isCredit
    ? "text-success"
    : "text-text-primary";

  return (
    <div className={cn("w-full flex items-center gap-3 px-4 py-3 rounded-xl", isFailed && "opacity-50")}>
      {/* Icon */}
      <div className={cn("w-10 h-10 rounded-full flex items-center justify-center flex-shrink-0", iconBgClass)}>
        <IconComp size={16} strokeWidth={2} />
      </div>

      {/* Content */}
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-1.5">
          <p className="text-sm font-semibold text-text-primary truncate">
            {counterpartyName ?? titleFor(transaction)}
          </p>
          {isApproved && (
            <CheckCircle2 size={12} className="text-success flex-shrink-0" />
          )}
          {isRejected && (
            <XCircle size={12} className="text-error flex-shrink-0" />
          )}
        </div>
        <p className="text-xs text-text-tertiary truncate">
          {description ?? formatDate(createdAt)}
        </p>
      </div>

      {/* Amount + Date */}
      <div className="text-right flex-shrink-0">
        <p className={cn("text-sm font-bold number-font", amountClass)}>
          {isCredit ? "+" : "-"}{formatCurrency(amount, { currency })}
        </p>
        <p className="text-2xs text-text-tertiary">{formatDate(createdAt, "relative")}</p>
      </div>
    </div>
  );
}

// ── Transaction List ───────────────────────────────────────────────

interface TransactionListProps {
  transactions: Transaction[];
  title?: string;
  seeAllHref?: string;
  limit?: number;
  isLoading?: boolean;
  className?: string;
  /** Set on one account's history, so moves show "+" or "-" from its side. */
  account?: WalletType;
}

export function TransactionList({
  transactions,
  title = "Recent Transactions",
  seeAllHref,
  limit,
  isLoading = false,
  className,
  account,
}: TransactionListProps) {
  const entries = combineMoves(transactions);
  const items = limit ? entries.slice(0, limit) : entries;

  return (
    <div className={cn("flex flex-col", className)}>
      {title && (
        <div className="flex items-center justify-between mb-2 px-1">
          <h2 className="text-base font-semibold text-text-primary">{title}</h2>
          {seeAllHref && (
            <Link
              href={seeAllHref}
              className="text-sm font-medium text-accent-primary hover:text-accent-primary-light transition-colors"
            >
              See all
            </Link>
          )}
        </div>
      )}

      <div className="flex flex-col">
        {isLoading ? (
          Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="flex items-center gap-3 px-4 py-3">
              <div className="skeleton w-10 h-10 rounded-full flex-shrink-0" />
              <div className="flex-1 flex flex-col gap-1.5">
                <div className="skeleton h-3.5 w-32 rounded" />
                <div className="skeleton h-3 w-20 rounded" />
              </div>
              <div className="skeleton h-4 w-16 rounded" />
            </div>
          ))
        ) : items.length === 0 ? (
          <div className="py-8 text-center text-sm text-text-tertiary">
            No transactions yet
          </div>
        ) : (
          items.map((entry) =>
            entry.kind === "move" ? (
              <MoveItem key={entry.out.transferId!} out={entry.out} into={entry.in} account={account} />
            ) : (
              <TransactionItem key={entry.txn.id} transaction={entry.txn} />
            )
          )
        )}
      </div>

    </div>
  );
}

// ── Notification Card ──────────────────────────────────────────────

const notifIcon = {
  SUCCESS: { icon: CheckCircle2, color: "text-success" },
  WARNING: { icon: AlertTriangle, color: "text-warning" },
  INFO: { icon: Info, color: "text-info" },
  ERROR: { icon: XCircle, color: "text-error" },
};

/** One notification. `isNew` marks it as unread when the page was opened. */
export function NotificationCard({ notification, isNew }: { notification: Notification; isNew: boolean }) {
  const { type, title, message, createdAt } = notification;
  const { icon: Icon, color } = notifIcon[type] ?? notifIcon.INFO;

  return (
    <li className="flex items-start gap-3 p-4 rounded-xl border border-border-subtle bg-bg-surface">
      <Icon size={18} className={cn("shrink-0 mt-0.5", color)} />
      <div className="flex-1 min-w-0">
        <div className="flex items-start justify-between gap-2">
          <p className={cn("text-sm font-semibold", isNew ? "text-text-primary" : "text-text-secondary")}>{title}</p>
          {isNew && <span className="text-2xs font-medium text-accent-primary-light shrink-0 mt-0.5">New</span>}
        </div>
        <p className="text-xs text-text-tertiary mt-0.5">{message}</p>
        <p className="text-2xs text-text-tertiary mt-1">{formatDate(createdAt, "relative")}</p>
      </div>
    </li>
  );
}
