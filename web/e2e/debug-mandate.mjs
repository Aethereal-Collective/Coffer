import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import { createPublicClient, createWalletClient, defineChain, http } from "viem";
import { privateKeyToAccount } from "viem/accounts";

const keys = JSON.parse(fs.readFileSync(path.resolve("..", "demo", ".demo-keys.json"), "utf8"));
const buyer = privateKeyToAccount(keys.buyer);
const delegate = privateKeyToAccount(keys.delegate);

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

await page.exposeFunction("__cofferGetAddress", () => buyer.address);
await page.exposeFunction("__cofferPersonalSign", (message) => buyer.signMessage({ message }));
await page.exposeFunction("__cofferSendTransaction", async (tx) => {
  const wallet = createWalletClient({ account: buyer, chain: aevum, transport: http(RPC_URL) });
  const { from, chainId, ...rest } = tx ?? {};
  const clean = Object.fromEntries(
    Object.entries(rest).filter(([, value]) => value !== null && value !== undefined)
  );
  return wallet.sendTransaction({ ...clean, account: buyer });
});
await page.exposeFunction("__cofferRpc", (method, params) => publicClient.request({ method, params }));

await page.addInitScript((addr) => {
  localStorage.setItem(
    "coffer_cookie_consent_v1",
    JSON.stringify({ essential: true, analytics: false, savedAt: new Date().toISOString() })
  );
  window.ethereum = {
    isMetaMask: true,
    request: async ({ method, params }) => {
      if (method === "eth_requestAccounts" || method === "eth_accounts") return [addr];
      if (method === "wallet_switchEthereumChain" || method === "wallet_addEthereumChain") return null;
      if (method === "personal_sign") return window.__cofferPersonalSign(String(params?.[0] ?? ""));
      if (method === "eth_sendTransaction") return window.__cofferSendTransaction(params?.[0] ?? {});
      return window.__cofferRpc(method, params ?? []);
    },
  };
}, buyer.address);

await page.goto("http://127.0.0.1:5173", { waitUntil: "networkidle" });
await page.getByRole("button", { name: "Sign in" }).first().click();
await page.getByTestId("wallet-signin-btn").click();
await page.getByTestId("active-role-badge").waitFor({ state: "visible", timeout: 30000 });
console.log("signed in", await page.getByTestId("active-role-badge").textContent());

await page.getByTestId("nav-mandates").click();
await page.getByTestId("mandate-delegate-input").fill(delegate.address);
await page.locator("#m-rfp").fill("15");
await page.locator("#m-day").fill("50");
await page.locator("#m-tot").fill("200");
await page.getByTestId("mandate-save-btn").click();

for (let i = 0; i < 30; i++) {
  const row = page.getByTestId(`mandate-row-${delegate.address.toLowerCase()}`);
  if (await row.isVisible().catch(() => false)) {
    console.log("ROW OK");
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
