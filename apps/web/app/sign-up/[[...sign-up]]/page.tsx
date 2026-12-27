import { redirect } from "next/navigation";
import { SignUp } from "@clerk/nextjs";
import { AuthShell } from "@/components/auth/AuthShell";
import { IS_DEMO } from "@/lib/demo";

export default function SignUpPage() {
  if (IS_DEMO) redirect("/sign-in");
  return (
    <AuthShell>
      <SignUp path="/sign-up" signInUrl="/sign-in" />
    </AuthShell>
  );
}
