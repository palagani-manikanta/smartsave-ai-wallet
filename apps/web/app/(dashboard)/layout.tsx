import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { auth } from "@clerk/nextjs/server";
import { DashboardShell } from "@/components/layout/DashboardShell";
import { IS_DEMO, DEMO_COOKIE } from "@/lib/demo";

/**
 * Every page in the app is behind this check. It runs on the server for each request.
 * The data itself is protected by the API, which checks the token on every call.
 */
export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  if (IS_DEMO) {
    // Demo mode: "Continue as demo user" on /sign-in sets this cookie.
    if ((await cookies()).get(DEMO_COOKIE)?.value !== "1") redirect("/sign-in");
  } else {
    const { userId } = await auth();
    if (!userId) redirect("/sign-in");
  }
  return <DashboardShell>{children}</DashboardShell>;
}
