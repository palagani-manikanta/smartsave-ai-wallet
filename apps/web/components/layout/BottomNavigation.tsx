"use client";

import React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import { navItems } from "@/components/layout/nav-items";

/** Phone and tablet navigation. On wide screens the top bar has these links instead. */
export function BottomNavigation() {
  const pathname = usePathname();

  return (
    <nav
      className="lg:hidden fixed bottom-0 left-1/2 -translate-x-1/2 w-full max-w-app z-nav bg-bg-surface border-t border-border-subtle"
      style={{ paddingBottom: "max(env(safe-area-inset-bottom), 8px)" }}
      aria-label="Main"
    >
      <ul className="flex items-center h-16">
        {navItems.map((item) => {
          const isActive = item.match.test(pathname);
          const Icon = item.icon;
          return (
            <li key={item.href} className="flex-1">
              <Link
                href={item.href}
                aria-current={isActive ? "page" : undefined}
                className={cn(
                  "relative flex flex-col items-center gap-1 py-2 transition-colors",
                  isActive ? "text-accent-primary" : "text-text-tertiary hover:text-text-secondary"
                )}
              >
                {isActive && <span className="absolute top-0 w-6 h-0.5 rounded-full bg-accent-primary" />}
                <Icon size={22} strokeWidth={isActive ? 2.4 : 1.8} />
                <span className="text-2xs font-medium">{item.label}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
