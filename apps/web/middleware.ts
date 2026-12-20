import "./env-bootstrap";
import { clerkMiddleware } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import { IS_DEMO } from "./lib/demo";

// Clerk's middleware only makes the session readable with auth(). It does not decide
// who may see a page: app/(dashboard)/layout.tsx does that, and the API checks every call.
// Demo mode has no Clerk, so the middleware does nothing.
export default IS_DEMO ? () => NextResponse.next() : clerkMiddleware();

export const config = {
  matcher: [
    // Skip Next.js internals, static files and the API proxy (the API checks auth itself).
    "/((?!_next|api/v1|[^?]*\\.[\\w]+$).*)",
  ],
};
