"use client";

import React from "react";
import { Loader2 } from "lucide-react";
import { TopBar } from "@/components/layout/TopBar";
import { BottomNavigation } from "@/components/layout/BottomNavigation";
import { useSmartSaveStore } from "@/store/use-smartsave-store";
import { IS_DEMO } from "@/lib/demo";

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const status = useSmartSaveStore((s) => s.status);
  const lastError = useSmartSaveStore((s) => s.lastError);
  const firstName = useSmartSaveStore((s) => s.user.firstName);
  const avatarUrl = useSmartSaveStore((s) => s.user.avatarUrl);
  const total = useSmartSaveStore((s) => s.wallet.balance + s.normalSavings.balance + s.strictSavings.balance);
  const unread = useSmartSaveStore((s) => s.notifications.filter((n) => !n.read).length);
  const fetchData = useSmartSaveStore((s) => s.fetchData);

  // Never show balances before the real data has loaded.
  if (status !== "ready") {
    return (
      <div className="min-h-dvh flex flex-col items-center justify-center gap-3 px-6 text-center">
        {status === "error" ? (
          <>
            <p className="text-text-primary font-medium">Could not load your wallet</p>
            <p className="text-sm text-text-secondary max-w-xs">{lastError}</p>
            <button
              type="button"
              className="mt-2 text-sm font-medium text-accent-primary-light underline"
              onClick={() => {
                useSmartSaveStore.setState({ status: "loading" });
                fetchData()
                  .then(() => useSmartSaveStore.setState({ status: "ready", lastError: null }))
                  .catch((err: Error) => useSmartSaveStore.setState({ status: "error", lastError: err.message }));
              }}
            >
              Try again
            </button>
          </>
        ) : (
          <>
            <Loader2 className="animate-spin text-text-tertiary" size={22} />
            <p className="text-sm text-text-tertiary">Loading your wallet...</p>
          </>
        )}
      </div>
    );
  }

  return (
    <>
      <TopBar totalBalance={total} notificationCount={unread} userName={firstName} avatarUrl={avatarUrl} />

      <div className="pt-top-bar min-h-dvh" style={{ paddingBottom: "calc(72px + env(safe-area-inset-bottom))" }}>
        {IS_DEMO && (
          <p className="mx-4 mt-3 rounded-lg border border-warning/30 bg-warning/10 px-3 py-2 text-xs text-text-secondary">
            Demo mode: pretend money, shared demo account.
          </p>
        )}
        {children}
      </div>

      <BottomNavigation />
    </>
  );
}
