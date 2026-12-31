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
// The reused-bill step expects one 409 from the API; the browser logs it as an error.
// The lost-answer step cuts one response on purpose; the browser logs that as an error too.
let allowCutResponse = false;
page.on(
  "console",
  (m) =>
    m.type() === "error" &&
    !/status of 409/.test(m.text()) &&
    !(allowCutResponse && /ERR_FAILED/.test(m.text())) &&
    errors.push(m.text()),
);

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
  await page.getByText("Total across your accounts").waitFor();
});

await step("03-reset-demo", async () => {
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Reset demo" }).click();
  await page.getByText("Reset done.").waitFor();
});

await step("04-strict-deposit", async () => {
  await page.goto(WEB + "/savings/strict");
  await page.getByRole("button", { name: "Deposit" }).click();
  await page.getByRole("dialog").locator("input").fill("300");
  await page.getByRole("button", { name: "Add money" }).click();
  await page.getByRole("dialog").waitFor({ state: "detached" });
  await page.getByText("$300.00").first().waitFor();
});

const startWithdrawal = async (amount) => {
  await page.goto(WEB + "/savings/strict/withdraw");
  await page.locator("input").first().fill(String(amount));
  await page.getByRole("button", { name: "Continue" }).click();
  await page.waitForURL(/\/savings\/strict\/upload/);
};
const uploadBill = async (name) => {
  await page.locator('input[type="file"]').setInputFiles(path.join(demoDir, name));
  await page.getByRole("button", { name: "Check document" }).click();
};

await step("04b-wallet-add-money", async () => {
  await page.goto(WEB + "/wallet");
  await page.getByRole("button", { name: "Add money" }).click();
  await page.getByRole("dialog").getByLabel("Amount").fill("25");
  await page.getByRole("dialog").getByRole("button", { name: "Add", exact: true }).click();
  await page.getByRole("dialog").waitFor({ state: "detached" });
  // Demo reset starts the wallet at $1,000; $300 went to strict savings.
  await page.getByText("$725.00").first().waitFor();
});

await step("05-withdraw-approved", async () => {
  await startWithdrawal(120);
  await uploadBill("hospital_bill.png.txt");
  await page.getByText("Withdrawal approved").waitFor({ timeout: 30000 });
});

await step("06-reused-bill-refused", async () => {
  await startWithdrawal(20);
  await uploadBill("hospital_bill.png.txt");
  await page.getByRole("alert").getByText(/already used/).waitFor({ timeout: 30000 });
  // The request stays open, so another bill can be used.
  await uploadBill("rent_receipt.png.txt");
  await page.getByText("Withdrawal approved").waitFor({ timeout: 30000 });
});

await step("07-non-essential-blocked", async () => {
  await startWithdrawal(10);
  await uploadBill("gaming_invoice.png.txt");
  await page.getByText("Withdrawal blocked").waitFor({ timeout: 30000 });
});

await step("07b-png-receipt-approved", async () => {
  await startWithdrawal(20);
  await uploadBill("pharmacy_receipt.png");
  await page.getByText("Withdrawal approved").waitFor({ timeout: 30000 });
});

await step("07c-open-withdrawal-after-reload", async () => {
  await startWithdrawal(30);
  // The open request comes back from the server after a reload.
  await page.reload();
  await page.getByText("$30.00", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Check document" }).waitFor();
  await page.goto(WEB + "/savings/strict");
  await page.getByText("A $30.00 withdrawal is waiting for a bill.").waitFor();
  await page.getByRole("link", { name: /waiting for a bill/ }).click();
  await page.waitForURL(/\/savings\/strict\/withdraw/);
  // $140 left and $30 already open: the whole balance cannot be asked for on top.
  await page.locator("input").first().fill("140");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("alert").getByText(/Open withdrawals already need \$30\.00/).waitFor();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await page.getByText("Waiting for a bill").waitFor({ state: "detached" });
  // Cancel from the upload page goes back to Strict savings with nothing left open.
  await startWithdrawal(15);
  await page.getByRole("button", { name: "Cancel withdrawal" }).click();
  await page.waitForURL(/\/savings\/strict$/);
  await page.getByText("Locked balance").waitFor();
  if (await page.getByText(/waiting for a bill/).count()) throw new Error("cancelled request still shown");
});

await step("08-strict-balance", async () => {
  await page.goto(WEB + "/savings/strict");
  await page.getByText("$140.00").first().waitFor();
  await page.getByText("Paid out").waitFor();
  await page.getByText("Lock ends", { exact: true }).waitFor();
});

await step("09-savings", async () => {
  await page.goto(WEB + "/savings");
  await page.getByText("Total in savings").waitFor();
  // Split a deposit: strict savings ($140.00) is filled to the goal, the rest goes to normal savings.
  // A goal with 3 decimals must still give two parts that add up to the amount typed.
  await page.getByRole("button", { name: "Split a deposit" }).click();
  await page.getByLabel("Amount to save").fill("400.10");
  await page.getByLabel("Strict savings goal").fill("500.555");
  await page.getByText("$360.56").waitFor();
  await page.getByText("$39.54").waitFor();
  await page.getByRole("button", { name: "Save $400.10" }).click();
  await page.getByText("Saved", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Done" }).click();
  await page.getByText("$500.56").first().waitFor();
});

await step("09b-account-history-signs", async () => {
  // The split moved $360.56 wallet -> strict and $39.54 wallet -> savings.
  // Each account's history signs a move from its own side.
  const amountText = (t) => page.getByText(t, { exact: true }).first().waitFor();
  await page.goto(WEB + "/wallet");
  await amountText("-$360.56");
  await amountText("-$39.54");
  await page.goto(WEB + "/savings/strict");
  await amountText("+$360.56");
  await page.goto(WEB + "/savings/normal");
  await amountText("+$39.54");
  // "See all" opens History already filtered to that account.
  await page.getByRole("link", { name: "See all" }).click();
  await page.waitForURL(/\/history\?account=SAVINGS$/);
  await page.getByRole("button", { name: "Savings", exact: true, pressed: true }).waitFor();
  await amountText("+$39.54");
  // All accounts: a move is neither gained nor lost, so it has no sign.
  await page.getByRole("button", { name: "All", exact: true }).click();
  await page.waitForURL(/\/history$/);
  await amountText("$360.56");
});

await step("10-history", async () => {
  await page.goto(WEB + "/history");
  // A move between two of the user's accounts is one line, not two.
  await page.getByText("Wallet to strict savings").first().waitFor();
  // Filtered to one account, a move is still one line, not a bare "Transfer out".
  await page.getByRole("button", { name: "Wallet", exact: true }).click();
  await page.getByText("Wallet to strict savings").first().waitFor();
  // The filter is kept in the address, so a reload keeps it.
  await page.waitForURL(/\/history\?account=MAIN$/);
  await page.reload();
  await page.getByRole("button", { name: "Wallet", exact: true, pressed: true }).waitFor();
  if (await page.getByText("Transfer out").count()) throw new Error("history (Wallet filter) shows half of a move");
  // Searching for the other side's words still finds the move.
  await page.getByPlaceholder("Search").fill("moved from your wallet");
  await page.getByText("Wallet to strict savings").first().waitFor();
  await page.getByPlaceholder("Search").fill("");
});

await step("11-notifications", async () => {
  await page.goto(WEB + "/notifications");
  // Unread ones keep a "New" label on this visit, even after they are marked read.
  await page.getByText("Withdrawal approved").first().waitFor();
  await page.getByText("New", { exact: true }).first().waitFor();
  // Opening the page marks them read, so the bell count goes to zero.
  await page.getByRole("link", { name: "0 notifications" }).waitFor();
  if (shots) await page.screenshot({ path: path.join(shots, "11a-notifications-list.png"), fullPage: true });
  await page.getByRole("button", { name: "Clear all" }).click();
  await page.getByRole("button", { name: "Delete all" }).click();
  await page.getByText("No notifications").waitFor();
});

await step("12-settings", async () => {
  await page.goto(WEB + "/settings");
  await page.getByText("Lock end date").waitFor();
  await page.getByRole("link", { name: /Notifications/ }).waitFor();
});

await step("13-profile", async () => {
  await page.goto(WEB + "/profile");
  await page.getByText("Put into strict savings so far").waitFor();
});

await step("14-lost-answer-retry", async () => {
  // The first "Add money" reaches the server, but its answer is lost on the way back.
  // Pressing Add again must not add the money a second time.
  const walletBalance = async () => {
    const res = await page.request.get(WEB + "/api/v1/users/profile", { headers: { Authorization: "Bearer demo" } });
    return Number((await res.json()).data.profile.wallet.balance);
  };
  const before = await walletBalance();
  const keys = [];
  page.on("request", (r) => r.url().endsWith("/api/v1/wallet/deposit") && keys.push(r.headers()["idempotency-key"]));
  allowCutResponse = true;
  await page.route("**/api/v1/wallet/deposit", async (route) => {
    await route.fetch(); // the server applies it
    await route.abort("failed"); // the browser never hears back
  }, { times: 1 });
  await page.goto(WEB + "/wallet");
  await page.getByRole("button", { name: "Add money" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Amount").fill("13");
  await dialog.getByRole("button", { name: "Add", exact: true }).click();
  await dialog.getByText("Could not reach the server").waitFor();
  await dialog.getByRole("button", { name: "Add", exact: true }).click();
  await dialog.waitFor({ state: "detached" });
  allowCutResponse = false;
  const after = await walletBalance();
  if (keys.length !== 2 || !keys[0] || keys[0] !== keys[1]) throw new Error(`expected one key sent twice, got ${JSON.stringify(keys)}`);
  if (Math.round((after - before) * 100) !== 1300) throw new Error(`wallet went from ${before} to ${after}, expected +13`);
});

const apiGet = async (p) =>
  (await (await page.request.get(WEB + "/api/v1" + p, { headers: { Authorization: "Bearer demo" } })).json()).data;

await step("15-lost-answer-reload", async () => {
  // Same as above, but the page is reloaded before trying again. The key is kept
  // in sessionStorage, so the retry still adds the money only once.
  const balance = async () => Number((await apiGet("/users/profile")).profile.wallet.balance);
  const before = await balance();
  const keys = [];
  page.on("request", (r) => r.url().endsWith("/api/v1/wallet/deposit") && keys.push(r.headers()["idempotency-key"]));
  allowCutResponse = true;
  await page.route("**/api/v1/wallet/deposit", async (route) => {
    await route.fetch();
    await route.abort("failed");
  }, { times: 1 });
  await page.goto(WEB + "/wallet");
  await page.getByRole("button", { name: "Add money" }).click();
  let dialog = page.getByRole("dialog");
  await dialog.getByLabel("Amount").fill("11");
  await dialog.getByRole("button", { name: "Add", exact: true }).click();
  await dialog.getByText("Could not reach the server").waitFor();
  await page.reload();
  await page.getByRole("button", { name: "Add money" }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByLabel("Amount").fill("11");
  await dialog.getByRole("button", { name: "Add", exact: true }).click();
  await dialog.waitFor({ state: "detached" });
  allowCutResponse = false;
  const after = await balance();
  if (keys.length !== 2 || !keys[0] || keys[0] !== keys[1]) throw new Error(`expected one key sent twice, got ${JSON.stringify(keys)}`);
  if (Math.round((after - before) * 100) !== 1100) throw new Error(`wallet went from ${before} to ${after}, expected +11`);
});

await step("16-lost-answer-strict-withdrawal", async () => {
  // Starting a strict withdrawal reaches the server but the answer is lost.
  // Pressing Continue again must open the same request, not a second one.
  const openBefore = (await apiGet("/users/profile")).openWithdrawals.length;
  const keys = [];
  page.on("request", (r) => r.url().endsWith("/api/v1/strict-savings/withdraw") && keys.push(r.headers()["idempotency-key"]));
  allowCutResponse = true;
  await page.route("**/api/v1/strict-savings/withdraw", async (route) => {
    await route.fetch();
    await route.abort("failed");
  }, { times: 1 });
  await page.goto(WEB + "/savings/strict/withdraw");
  await page.locator("input").first().fill("7");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("alert").getByText("Could not reach the server").waitFor();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.waitForURL(/\/savings\/strict\/upload/);
  allowCutResponse = false;
  const open = (await apiGet("/users/profile")).openWithdrawals;
  if (keys.length !== 2 || !keys[0] || keys[0] !== keys[1]) throw new Error(`expected one key sent twice, got ${JSON.stringify(keys)}`);
  if (open.length !== openBefore + 1) throw new Error(`expected one new open withdrawal, got ${open.length - openBefore}`);
  await page.getByRole("button", { name: "Cancel withdrawal" }).click();
  await page.waitForURL(/\/savings\/strict$/);
});

await browser.close();
if (errors.length) {
  console.error("Browser errors:\n" + errors.join("\n"));
  process.exit(1);
}
console.log("UI smoke test passed");
