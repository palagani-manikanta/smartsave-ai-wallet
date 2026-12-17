// Browser smoke test of the demo flow with Playwright.
// Usage: WEB=http://localhost:3000 node scripts/ui-smoke.mjs [screenshot-dir]
// Needs a running stack in demo mode and the "playwright" package with Chromium.
import { createRequire } from "module";
const require = createRequire(import.meta.url);
// require() so a globally installed playwright also works.
const { chromium } = require("playwright");
import path from "path";
import { fileURLToPath } from "url";

const WEB = process.env.WEB || "http://localhost:3000";
const shots = process.argv[2];
const demoDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "demo");

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 420, height: 900 } });
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));

const step = async (name, fn) => {
  await fn();
  if (shots) await page.screenshot({ path: path.join(shots, `${name}.png`), fullPage: true });
  console.log("ok  ", name);
};
const money = async (selector) => (await page.locator(selector).first().innerText()).trim();

await step("01-sign-in", async () => {
  await page.goto(WEB + "/");
  await page.waitForURL(/\/sign-in/);
  await page.getByRole("button", { name: "Continue as demo user" }).click();
  await page.waitForURL(WEB + "/");
  await page.getByText("Demo mode").waitFor();
});

await step("02-home", async () => {
  await page.getByText("Total Net Worth").waitFor();
});

await step("03-strict-deposit", async () => {
  await page.goto(WEB + "/savings/strict");
  await page.getByText(/Lock|Deposit|Add/i).first().waitFor();
});

await step("04-withdraw", async () => {
  await page.goto(WEB + "/savings/strict/withdraw");
  await page.locator("input").first().fill("1");
  await page.getByRole("button", { name: /continue|withdraw|verify|request/i }).last().click();
  await page.waitForURL(/\/savings\/strict\/upload/);
});

await step("05-upload", async () => {
  await page.locator('input[type="file"]').setInputFiles(path.join(demoDir, "hospital_bill.png.txt"));
  await page.getByRole("button", { name: "Check document" }).click();
  await page.getByText(/Withdrawal approved|Withdrawal blocked|Not enough/).first().waitFor({ timeout: 30000 });
});

await step("06-history", async () => {
  await page.goto(WEB + "/history");
  await page.waitForLoadState("networkidle");
});

await step("07-notifications", async () => {
  await page.goto(WEB + "/notifications");
  await page.waitForLoadState("networkidle");
});

await browser.close();
if (errors.length) {
  console.error("Browser errors:\n" + errors.join("\n"));
  process.exit(1);
}
console.log("UI smoke test passed");
