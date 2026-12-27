import React from "react";
import { ShieldCheck } from "lucide-react";

/** Plain frame for the sign-in and sign-up pages. */
export function AuthShell({ children }: { children: React.ReactNode }) {
  return (
    <main className="min-h-dvh flex flex-col items-center justify-center bg-bg-base px-4 py-10">
      <div className="flex items-center gap-2 mb-6">
        <div className="w-9 h-9 rounded-lg bg-accent-primary flex items-center justify-center">
          <ShieldCheck size={18} className="text-white" />
        </div>
        <span className="text-lg font-semibold text-text-primary">SmartSave</span>
      </div>
      {children}
    </main>
  );
}
