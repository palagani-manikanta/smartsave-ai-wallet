"use client";

import { useClerk } from "@clerk/nextjs";
import { useSmartSaveStore } from "@/store/use-smartsave-store";
import { IS_DEMO, DEMO_COOKIE } from "@/lib/demo";

function useDemoSignOut() {
  const reset = useSmartSaveStore((s) => s.resetAllData);
  return async () => {
    document.cookie = `${DEMO_COOKIE}=; Max-Age=0; path=/; SameSite=Lax`;
    reset();
    window.location.href = "/sign-in";
  };
}

function useClerkSignOut() {
  const { signOut } = useClerk();
  const reset = useSmartSaveStore((s) => s.resetAllData);
  return async () => {
    reset();
    await signOut({ redirectUrl: "/sign-in" });
  };
}

/** Sign out in either mode. IS_DEMO is fixed at build time, so the hook order never changes. */
export const useSignOut = IS_DEMO ? useDemoSignOut : useClerkSignOut;
