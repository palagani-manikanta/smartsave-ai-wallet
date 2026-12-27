/**
 * Demo mode: the app runs without Clerk. "Sign in" sets a cookie and every API
 * call uses the token "demo", which the API accepts only when its own
 * DEMO_MODE=true. Set NEXT_PUBLIC_DEMO_MODE=true at build time to enable.
 */
export const IS_DEMO = process.env.NEXT_PUBLIC_DEMO_MODE === "true";
export const DEMO_COOKIE = "smartsave_demo";
export const DEMO_TOKEN = "demo";
