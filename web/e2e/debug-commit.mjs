import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import { createPublicClient, createWalletClient, defineChain, http } from "viem";
import { privateKeyToAccount } from "viem/accounts";

const keys = JSON.parse(fs.readFileSync(path.resolve("..", "demo", ".demo-keys.json"), "utf8"));
const accounts = {
  buyer: privateKeyToAccount(keys.buyer),
  vendor: privateKeyToAccount(keys.vendor),
};
let active = "buyer";

const RPC_URL = "https://rpc-test.qday.info";
const aevum = defineChain({
  id: 44005,
  name: "QDay Aevum Testnet",
  nativeCurrency: { name: "tQDAY", symbol: "tQDAY", decimals: 18 },
  rpcUrls: { default: { http: [RPC_URL] } },
});
const publicClient = createPublicClient({ chain: aevum, transport: http(RPC_URL) });

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1366, height: 900 } });
const page = await context.newPage();
page.on("pageerror", (error) => console.log("PAGEERROR", error.message));
page.on("console", (msg) => {
  if (msg.type() === "error") console.log("CONSOLE", msg.text());
});

await page.exposeFunction("__cofferGetAddress", () => accounts[active].address);
await page.exposeFunction("__cofferPersonalSign", (message) => accounts[active].signMessage({ message }));
await page.exposeFunction("__cofferSendTransaction", async (tx) => {
  const account = accounts[active];
  const wallet = createWalletClient({ account, chain: aevum, transport: http(RPC_URL) });
  const { from, chainId, ...rest } = tx ?? {};
  const clean = Object.fromEntries(
    Object.entries(rest).filter(([, value]) => value !== null && value !== undefined)
  );
  return wallet.sendTransaction({ ...clean, account });
});
await page.exposeFunction("__cofferRpc", (method, params) => publicClient.request({ method, params }));

await page.addInitScript(() => {
  localStorage.setItem(
    "coffer_cookie_consent_v1",
    JSON.stringify({ essential: true, analytics: false, savedAt: new Date().toISOString() })
  );
  window.ethereum = {
    isMetaMask: true,
    request: async ({ method, params }) => {
      if (method === "eth_requestAccounts" || method === "eth_accounts") return [await window.__cofferGetAddress()];
      if (method === "wallet_switchEthereumChain" || method === "wallet_addEthereumChain") return null;
      if (method === "personal_sign") return window.__cofferPersonalSign(String(params?.[0] ?? ""));
      if (method === "eth_sendTransaction") return window.__cofferSendTransaction(params?.[0] ?? {});
      return window.__cofferRpc(method, params ?? []);
    },
  };
});

async function signIn(role, org) {
  active = role;
  const signout = page.getByTestId("signout-btn");
  if (await signout.isVisible().catch(() => false)) {
    await signout.click();
    await page.waitForTimeout(300);
  }
  await page.getByRole("button", { name: "Sign in" }).first().click();
  await page.getByTestId("wallet-signin-btn").click();
  const outcome = await Promise.race([
    page.getByTestId("active-role-badge").waitFor({ state: "visible", timeout: 30000 }).then(() => "badge").catch(() => null),
    page.getByTestId("onboarding-form").waitFor({ state: "visible", timeout: 30000 }).then(() => "onboard").catch(() => null),
    page.getByRole("alert").waitFor({ state: "visible", timeout: 30000 }).then(() => "alert").catch(() => null),
  ]);
  if (outcome === "alert") {
    console.log("AUTH ALERT", await page.getByRole("alert").textContent());
    throw new Error("auth failed");
  }
  if (outcome === "onboard") {
    await page.locator("#auth-org").fill(org);
    await page.getByTestId("onboarding-submit-btn").click();
    await page.getByTestId("active-role-badge").waitFor({ state: "visible", timeout: 30000 });
  }
  console.log("signed in", role, await page.getByTestId("active-role-badge").textContent());
}

await page.goto("http://127.0.0.1:5173", { waitUntil: "networkidle" });
await signIn("buyer", "Alpha Treasury");

await page.getByTestId("nav-tenders").click();
const title = `Debug Commit ${Date.now()}`;
await page.getByTestId("new-tender-btn").click();
await page.getByTestId("tender-title-input").fill(title);
await page.getByTestId("tender-budget-input").fill("2");
await page.locator("#t-bond").fill("0.2");
await page.getByTestId("tender-spec-input").fill("debug commit");
await page.getByTestId("create-tender-submit").click();
await page.getByTestId("open-reveal-btn").waitFor({ state: "visible", timeout: 60000 });
console.log("tender created", title);

await signIn("vendor", "Beta Security Labs");
await page.getByTestId("nav-tenders").click();
await page.getByText(title).first().click();
await page.getByTestId("bid-amount-input").fill("1.2");
await page.getByTestId("bid-proposal-input").fill("debug proposal");
await page.getByTestId("commit-bid-submit").click();

for (let i = 0; i < 60; i++) {
  if (await page.getByTestId("bid-already-committed").isVisible().catch(() => false)) {
    console.log("COMMIT OK");
    break;
  }
  const alert = page.getByRole("alert");
  if (await alert.isVisible().catch(() => false)) {
    console.log("ALERT", await alert.textContent());
    break;
  }
  await page.waitForTimeout(1000);
}

await browser.close();
