"use client";

import React from "react";
import { DEMO_COOKIE } from "@/lib/demo";

export function DemoSignIn() {
  const enter = () => {
    document.cookie = `${DEMO_COOKIE}=1; path=/; max-age=${60 * 60 * 24 * 30}; SameSite=Lax`;
    window.location.href = "/";
  };

  return (
    <div className="w-full max-w-sm rounded-xl border border-border-default bg-bg-surface p-6">
      <h1 className="text-xl font-semibold text-text-primary">Sign in</h1>
      <p className="mt-2 text-sm text-text-secondary">
        This copy of SmartSave runs in demo mode. There are no accounts; everyone uses the same demo wallet,
        which starts with $1,000 of pretend money.
      </p>
      <button
        type="button"
        onClick={enter}
        className="mt-6 w-full h-11 rounded-lg bg-accent-primary text-white text-sm font-medium hover:bg-accent-primary-hover transition-colors"
      >
        Continue as demo user
      </button>
      <p className="mt-4 text-xs text-text-tertiary">
        To use real accounts, set DEMO_MODE=false and add Clerk keys. See the README.
      </p>
    </div>
  );
}
