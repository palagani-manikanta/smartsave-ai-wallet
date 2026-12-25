// Take the README screenshots from a running stack in demo mode.
// Usage: WEB=http://localhost:3000 node scripts/screenshots.mjs [out-dir]
// It resets the demo account first, then uses the app like a person would:
// lock $300, approve a withdrawal with the hospital bill, get one blocked
// with the gaming invoice. Nothing on the screens is edited afterwards.
import { createRequire } from "module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const WEB = process.env.WEB || "http://localhost:3000";
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = process.argv[2] || path.join(root, "docs", "screenshots");
const demoDir = path.join(root, "demo");
fs.mkdirSync(out, { recursive: true });

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, colorScheme: "dark" });
const shot = async (name) => {
  await page.waitForTimeout(400); // let the short fade-ins finish
  await page.screenshot({ path: path.join(out, `${name}.png`) });
  console.log("saved", name);
};

await page.goto(WEB + "/sign-in");
await page.getByRole("button", { name: "Continue as demo user" }).click();
await page.waitForURL(WEB + "/");
page.once("dialog", (d) => d.accept());
await page.getByRole("button", { name: "Reset demo" }).click();
await page.getByText("Reset done.").waitFor();

await page.goto(WEB + "/savings/strict");
await page.getByRole("button", { name: "Deposit" }).click();
await page.getByRole("dialog").locator("input").fill("300");
await page.getByRole("button", { name: "Add money" }).click();
await page.getByRole("dialog").waitFor({ state: "detached" });

const withdraw = async (amount, bill, result) => {
  await page.goto(WEB + "/savings/strict/withdraw");
  await page.locator("input").first().fill(String(amount));
  await page.getByRole("button", { name: "Continue" }).click();
  await page.waitForURL(/\/savings\/strict\/upload/);
  await page.locator('input[type="file"]').setInputFiles(path.join(demoDir, bill));
  await page.getByRole("button", { name: "Check document" }).click();
  await page.getByText(result).waitFor({ timeout: 30000 });
};

await withdraw(120, "hospital_bill.png.txt", "Withdrawal approved");
await shot("withdrawal-approved");
await withdraw(50, "gaming_invoice.png.txt", "Withdrawal blocked");
await shot("withdrawal-blocked");

await page.goto(WEB + "/");
await page.getByText("Total across your accounts").waitFor();
await shot("home");
await page.goto(WEB + "/savings/strict");
await page.getByText("Lock ends", { exact: true }).waitFor();
await shot("strict-savings");

// The same account on a laptop screen (links in the top bar, no bottom bar).
await page.setViewportSize({ width: 1280, height: 800 });
await page.goto(WEB + "/");
await page.getByText("Total across your accounts").waitFor();
await shot("home-desktop");

await browser.close();
