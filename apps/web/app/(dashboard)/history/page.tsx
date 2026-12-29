"use client";

import React, { Suspense, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { TransactionList, forAccount } from "@/components/shared/Lists";
import { SearchBar } from "@/components/shared/SearchBar";
import { useStoreFields } from "@/store/use-smartsave-store";
import { cn } from "@/lib/utils";

type Filter = "ALL" | "MAIN" | "SAVINGS" | "STRICT";
const FILTERS: { id: Filter; label: string }[] = [
  { id: "ALL", label: "All" },
  { id: "MAIN", label: "Wallet" },
  { id: "SAVINGS", label: "Savings" },
  { id: "STRICT", label: "Strict savings" },
];

// useSearchParams needs a Suspense boundary in Next.js 15.
export default function HistoryPage() {
  return (
    <Suspense>
      <History />
    </Suspense>
  );
}

function History() {
  const { transactions } = useStoreFields("transactions");
  const [searchQuery, setSearchQuery] = useState("");
  // The account filter lives in the address (?account=MAIN), so "See all" on
  // an account page opens its own history, and Back keeps the filter.
  const router = useRouter();
  const pathname = usePathname();
  const fromUrl = useSearchParams().get("account");
  const activeFilter: Filter = FILTERS.some((f) => f.id === fromUrl) ? (fromUrl as Filter) : "ALL";
  const setActiveFilter = (id: Filter) =>
    router.replace(id === "ALL" ? pathname : `${pathname}?account=${id}`, { scroll: false });

  // Account filter first (keeps both rows of a move), then search. A move
  // matches the search if either of its rows does, so it stays one line.
  const query = searchQuery.trim().toLowerCase();
  const inAccount = forAccount(transactions, activeFilter);
  const matches = (txn: (typeof transactions)[number]) =>
    !query ||
    [txn.counterpartyName, txn.description, txn.type].some((field) => field?.toLowerCase().includes(query));
  const matchedMoves = new Set(inAccount.filter((t) => t.transferId && matches(t)).map((t) => t.transferId));
  const filteredTransactions = inAccount.filter((t) => matches(t) || (t.transferId && matchedMoves.has(t.transferId)));

  return (
    <div className="px-4 py-4 flex flex-col gap-6">
      {/* ── Page Header ─────────────────────────────────────────── */}
      <div className="flex items-center justify-between px-1">
        <div>
          <h1 className="text-xl font-semibold text-text-primary">History</h1>
          <p className="text-xs text-text-tertiary">Everything that moved in your accounts</p>
        </div>
      </div>

      {/* ── Search & Filter Controls ────────────────────────────── */}
      <div className="flex flex-col gap-3">
        {/* Search Bar */}
        <SearchBar
          placeholder="Search"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
        />

        {/* Filter Pills */}
        <div className="flex gap-2 overflow-x-auto no-scrollbar pb-1">
          {FILTERS.map((filter) => {
            const isActive = activeFilter === filter.id;

            return (
              <button
                key={filter.id}
                type="button"
                aria-pressed={isActive}
                onClick={() => setActiveFilter(filter.id)}
                className={cn(
                  "px-3.5 py-1.5 rounded-full text-xs font-medium whitespace-nowrap transition-colors border",
                  isActive
                    ? "bg-accent-primary border-accent-primary text-white"
                    : "bg-bg-surface border-border-subtle text-text-secondary hover:text-text-primary"
                )}
              >
                {filter.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* ── Transaction List ──────────────────────────────────────── */}
      <div className="rounded-2xl border border-border-subtle bg-bg-surface">
        <TransactionList
          transactions={filteredTransactions}
          account={activeFilter === "ALL" ? undefined : activeFilter}
          title=""
        />
      </div>
    </div>
  );
}
