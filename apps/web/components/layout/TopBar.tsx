"use client";

import React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Bell, Sun, Moon, ShieldCheck } from "lucide-react";
import { useTheme } from "@/components/providers/ThemeProvider";
import { cn } from "@/lib/utils";
import { formatCurrency } from "@/lib/format";
import { navItems } from "@/components/layout/nav-items";

interface TopBarProps {
  totalBalance?: number;
  notificationCount?: number;
  userName?: string;
  avatarUrl?: string;
}

export function TopBar({ totalBalance = 0, notificationCount = 0, userName, avatarUrl }: TopBarProps) {
  const { resolvedTheme, toggleTheme } = useTheme();
  const pathname = usePathname();
  // Home already shows the total in large type; the chip would repeat it.
  const showTotal = pathname !== "/";

  const totalChip = (className: string) => (
    <div
      className={cn(
        "flex-col items-center px-3 py-1 rounded-full bg-bg-elevated border border-border-subtle",
        !showTotal && "invisible",
        className
      )}
      aria-hidden={!showTotal}
    >
      <p className="text-2xs text-text-tertiary leading-none">Total</p>
      <p className="text-sm font-bold text-text-primary number-font">
        {/* Exact amount; "$1.0K" for $1,025 hid real money. Short form only for big totals. */}
        {formatCurrency(totalBalance, { compact: totalBalance >= 100_000 })}
      </p>
    </div>
  );

  return (
    <header
      className={cn(
        "fixed top-0 left-1/2 -translate-x-1/2 w-full max-w-app lg:max-w-none z-nav",
        "h-top-bar",
        "bg-bg-base",
        "border-b border-border-subtle"
      )}
      style={{ paddingTop: "env(safe-area-inset-top)" }}
    >
      <div className="flex items-center justify-between h-full px-4 lg:max-w-5xl lg:mx-auto lg:px-6">
        {/* Logo: same mark as the sign-in page. The user's initial is in the avatar on the right. */}
        <Link href="/" className="flex items-center gap-1.5" aria-label="SmartSave home">
          <div className="w-7 h-7 rounded-lg bg-accent-primary flex items-center justify-center">
            <ShieldCheck size={15} className="text-white" strokeWidth={2.2} />
          </div>
          <p className="text-sm font-semibold text-text-primary leading-tight">SmartSave</p>
        </Link>

        {/* Total across all accounts (hidden on Home, which shows it already) */}
        {totalChip("flex lg:hidden")}

        {/* Wide screens: the main sections as links here instead of the bottom bar */}
        <nav className="hidden lg:flex items-center gap-1" aria-label="Main">
          {navItems.map((item) => {
            const isActive = item.match.test(pathname);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={isActive ? "page" : undefined}
                className={cn(
                  "px-3 py-1.5 rounded-md text-sm font-medium transition-colors",
                  isActive
                    ? "text-text-primary bg-bg-elevated"
                    : "text-text-secondary hover:text-text-primary hover:bg-bg-elevated"
                )}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>

        {/* Actions */}
        <div className="flex items-center gap-1">
          {totalChip("hidden lg:flex mr-2")}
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
