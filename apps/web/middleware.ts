import "./env-bootstrap";
import { clerkMiddleware, createRouteMatcher } from "@clerk/nextjs/server";
import { NextRequest, NextResponse } from "next/server";
import { IS_DEMO, DEMO_COOKIE } from "./lib/demo";

const isPublicRoute = createRouteMatcher(["/sign-in(.*)", "/sign-up(.*)"]);

/** Demo mode: pages need the demo cookie, set by "Continue as demo user" on /sign-in. */
function demoMiddleware(request: NextRequest) {
  if (isPublicRoute(request) || request.cookies.get(DEMO_COOKIE)?.value === "1") {
    return NextResponse.next();
  }
  return NextResponse.redirect(new URL("/sign-in", request.url));
}

const authMiddleware = clerkMiddleware(async (auth, request) => {
  if (!isPublicRoute(request)) {
    await auth.protect();
  }
});

export default IS_DEMO ? demoMiddleware : authMiddleware;

export const config = {
  matcher: [
    // Skip Next.js internals, static files and the API proxy (the API checks auth itself).
    "/((?!_next|api/v1|[^?]*\\.[\\w]+$).*)",
  ],
};
