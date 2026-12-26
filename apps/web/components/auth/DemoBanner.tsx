"use client";

import React, { useState } from "react";
import { useSmartSaveStore } from "@/store/use-smartsave-store";

/** Shown on every page in demo mode. The demo account is shared, so anyone can reset it. */
export function DemoBanner() {
  const resetDemo = useSmartSaveStore((s) => s.resetDemo);
  const [state, setState] = useState<"idle" | "busy" | "done" | "error">("idle");

  const reset = async () => {
    if (!window.confirm("Reset the demo account? Balances go back to the start and the history is cleared.")) return;
    setState("busy");
    setState((await resetDemo()) ? "done" : "error");
  };

  return (
    <div className="mx-4 mt-3 flex items-center justify-between gap-3 rounded-lg border border-warning/30 bg-warning/10 px-3 py-2 text-xs text-text-secondary">
      <span>
        Demo mode: pretend money, one shared account.
        {state === "done" && " Reset done."}
        {state === "error" && " Reset failed."}
      </span>
      <button
        type="button"
        onClick={reset}
        disabled={state === "busy"}
        className="shrink-0 font-medium text-text-primary underline underline-offset-2 disabled:opacity-50"
      >
        {state === "busy" ? "Resetting..." : "Reset demo"}
      </button>
    </div>
  );
}
