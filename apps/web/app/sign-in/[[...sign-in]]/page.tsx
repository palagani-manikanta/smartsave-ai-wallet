import { SignIn } from "@clerk/nextjs";
import { AuthShell } from "@/components/auth/AuthShell";
import { DemoSignIn } from "@/components/auth/DemoSignIn";
import { IS_DEMO } from "@/lib/demo";

export default function SignInPage() {
  return <AuthShell>{IS_DEMO ? <DemoSignIn /> : <SignIn path="/sign-in" signUpUrl="/sign-up" />}</AuthShell>;
}
