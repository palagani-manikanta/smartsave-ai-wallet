"use client";

import React, { useEffect } from "react";
import { usePathname } from "next/navigation";
import { useAuth, useUser } from "@clerk/nextjs";
import { ThemeProvider } from "./ThemeProvider";
import { useSmartSaveStore } from "@/store/use-smartsave-store";
import { setTokenGetter } from "@/lib/api";
import { IS_DEMO, DEMO_TOKEN } from "@/lib/demo";

const isAuthPage = (path: string | null) => !!path && /^\/(sign-in|sign-up)/.test(path);

/** Demo mode: one shared demo account, no Clerk. */
function DemoSession() {
  const pathname = usePathname();
  const status = useSmartSaveStore((s) => s.status);
  const load = useSmartSaveStore((s) => s.load);

  useEffect(() => {
    setTokenGetter(async () => DEMO_TOKEN);
  }, []);

  useEffect(() => {
    if (!isAuthPage(pathname) && status === "idle") {
      // The API ignores these fields for the demo user; they are only here to satisfy validation.
      load({ firstName: "Demo", lastName: "User", email: "demo@smartsave.local" });
    }
  }, [pathname, status, load]);

  return null;
}

/** Normal mode: Clerk session. A fresh token is fetched for every API call. */
function ClerkSession() {
  const { isLoaded, isSignedIn, getToken } = useAuth();
  const { user } = useUser();
  const load = useSmartSaveStore((s) => s.load);
  const reset = useSmartSaveStore((s) => s.resetAllData);

  useEffect(() => {
    if (!isLoaded) return;
    if (!isSignedIn || !user) {
      setTokenGetter(async () => null);
      reset();
      return;
    }
    setTokenGetter(() => getToken());
    load({
      firstName: user.firstName ?? "",
      lastName: user.lastName ?? "",
      email: user.primaryEmailAddress?.emailAddress ?? user.emailAddresses[0]?.emailAddress ?? "",
      avatarUrl: user.imageUrl ?? null,
    });
    // Run once per signed-in user, not on every render of the Clerk objects.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLoaded, isSignedIn, user?.id]);

  return null;
}

export function AppProviders({ children }: { children: React.ReactNode }) {
  return (
    <ThemeProvider>
      {IS_DEMO ? <DemoSession /> : <ClerkSession />}
      {children}
    </ThemeProvider>
  );
}
