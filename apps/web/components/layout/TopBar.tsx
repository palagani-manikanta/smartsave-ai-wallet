"use client";

import React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Bell, Sun, Moon, ShieldCheck } from "lucide-react";
import { useTheme } from "@/components/providers/ThemeProvider";
import { cn } from "@/lib/utils";
import { formatCurrency } from "@/lib/format";

interface TopBarProps {
  totalBalance?: number;
  notificationCount?: number;
  userName?: string;
  avatarUrl?: string;
}

export function TopBar({ totalBalance = 0, notificationCount = 0, userName, avatarUrl }: TopBarProps) {
  const { resolvedTheme, toggleTheme } = useTheme();
  // Home already shows the total in large type; the chip would repeat it.
  const showTotal = usePathname() !== "/";

  return (
    <header
      className={cn(
        "fixed top-0 left-1/2 -translate-x-1/2 w-full max-w-app z-nav",
        "h-top-bar",
        "bg-bg-base/80 backdrop-blur-xl",
        "border-b border-border-subtle"
      )}
      style={{ paddingTop: "env(safe-area-inset-top)" }}
    >
      <div className="flex items-center justify-between h-full px-4">
        {/* Logo: same mark as the sign-in page. The user's initial is in the avatar on the right. */}
        <Link href="/" className="flex items-center gap-1.5" aria-label="SmartSave home">
          <div className="w-7 h-7 rounded-lg bg-accent-primary flex items-center justify-center">
            <ShieldCheck size={15} className="text-white" strokeWidth={2.2} />
          </div>
          <p className="text-sm font-semibold text-text-primary leading-tight">SmartSave</p>
        </Link>

        {/* Total across all accounts (hidden on Home, which shows it already) */}
        <div
          className={cn(
            "flex flex-col items-center px-3 py-1 rounded-full bg-bg-elevated border border-border-subtle",
            !showTotal && "invisible"
          )}
          aria-hidden={!showTotal}
        >
          <p className="text-2xs text-text-tertiary leading-none">Total</p>
          <p className="text-sm font-bold text-text-primary number-font">
            {/* Exact amount; "$1.0K" for $1,025 hid real money. Short form only for big totals. */}
            {formatCurrency(totalBalance, { compact: totalBalance >= 100_000 })}
          </p>
        </div>

        {/* Actions */}
        <div className="flex items-center gap-1">
          {/* Theme Toggle */}
          <button
            onClick={toggleTheme}
            className={cn(
              "w-9 h-9 rounded-full flex items-center justify-center",
              "bg-transparent hover:bg-bg-elevated",
              "text-text-tertiary hover:text-text-primary",
              "transition-all duration-150 active:scale-90"
            )}
            aria-label="Toggle theme"
          >
            {resolvedTheme === "dark" ? <Sun size={18} strokeWidth={1.8} /> : <Moon size={18} strokeWidth={1.8} />}
          </button>

          {/* Notifications */}
          <Link
            href="/notifications"
            className={cn(
              "relative w-9 h-9 rounded-full flex items-center justify-center",
              "bg-transparent hover:bg-bg-elevated",
              "text-text-tertiary hover:text-text-primary",
              "transition-all duration-150 active:scale-90"
            )}
            aria-label={`${notificationCount} notifications`}
          >
            <Bell size={18} strokeWidth={1.8} />
            {notificationCount > 0 && (
              <span className="absolute top-1.5 right-1.5 w-4 h-4 rounded-full bg-error text-white text-2xs font-bold flex items-center justify-center">
                {notificationCount > 9 ? "9+" : notificationCount}
              </span>
            )}
          </Link>

          {/* Avatar */}
          <Link href="/profile" className="block">
            <div className="w-8 h-8 rounded-full overflow-hidden border-2 border-accent-primary/40 ml-0.5 cursor-pointer">
              {avatarUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={avatarUrl} alt={userName ?? ""} className="w-full h-full object-cover" />
              ) : (
                <div className="w-full h-full bg-accent-primary flex items-center justify-center text-white text-xs font-bold">
                  {(userName || "S").charAt(0).toUpperCase()}
                </div>
              )}
            </div>
          </Link>
        </div>
      </div>
    </header>
  );
}
