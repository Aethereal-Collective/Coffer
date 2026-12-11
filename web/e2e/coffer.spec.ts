import { test, expect, type Page } from "@playwright/test";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

async function injectWallet(page: Page, privateKey: `0x${string}`) {
  const account = privateKeyToAccount(privateKey);

  await page.exposeFunction("__cofferPersonalSign", async (message: string) => {
    return account.signMessage({ message });
  });

  await page.addInitScript((addr: string) => {
    // Pre-accept essential cookies so banner never blocks clicks during E2E
    localStorage.setItem(
      "coffer_cookie_consent_v1",
      JSON.stringify({ essential: true, analytics: false, savedAt: new Date().toISOString() })
    );
    (window as unknown as { ethereum: unknown }).ethereum = {
      isMetaMask: true,
      request: async ({ method, params }: { method: string; params?: unknown[] }) => {
        if (method === "eth_requestAccounts" || method === "eth_accounts") {
          return [addr];
        }
        if (method === "wallet_switchEthereumChain" || method === "wallet_addEthereumChain") {
          return null;
        }
        if (method === "personal_sign") {
          const msg = String(params?.[0] ?? "");
          return (
            window as unknown as { __cofferPersonalSign: (m: string) => Promise<string> }
          ).__cofferPersonalSign(msg);
        }
        if (method === "eth_sendTransaction") {
          // These smoke tests never touch the chain; any write is a bug.
          throw new Error("Unexpected on-chain transaction in smoke test");
        }
        return null;
      },
    };
  }, account.address);

  return account;
}

async function signIn(page: Page, org: string, role?: "buyer" | "vendor") {
  await page.goto("/");
  await page.getByRole("button", { name: "Sign in" }).first().click();
  await page.getByTestId("wallet-signin-btn").click();

  // First-time wallets see 1-step account setup; returning wallets skip straight to dashboard.
  const onboardForm = page.getByTestId("onboarding-form");
  const roleBadge = page.getByTestId("active-role-badge");
  await Promise.race([
    onboardForm.waitFor({ state: "visible", timeout: 15000 }).catch(() => {}),
    roleBadge.waitFor({ state: "visible", timeout: 15000 }).catch(() => {}),
  ]);

  if (await onboardForm.isVisible()) {
    await page.locator("#auth-org").fill(org);
    if (role && (await page.getByTestId(`role-${role}`).isVisible().catch(() => false))) {
      await page.getByTestId(`role-${role}`).click();
    }
    await page.getByTestId("onboarding-submit-btn").click();
  }

  await expect(roleBadge).toBeVisible();
}

test.describe("Coffer E2E smoke & RBAC verification", () => {
  test("Landing page, legal modals, cookie consent, and no-wallet guard", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("h1")).toContainText("Sealed");
    await expect(page.locator("h1")).toContainText("price.");

    // The hero must expose a live on-chain proof area, never fabricated demo bids.
    await expect(page.getByText("Live on QDay Aevum Testnet").first()).toBeVisible();

    // Legal modal opens cleanly
    await page.getByRole("button", { name: "Terms & Conditions" }).first().click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.getByRole("button", { name: "Close" }).click();

    // Cookie banner saves preference and stays hidden after reload
    const essentialBtn = page.getByRole("button", { name: "Essential only" });
    if (await essentialBtn.isVisible()) {
      await essentialBtn.click();
    }
    await page.reload();
    await expect(page.getByRole("button", { name: "Essential only" })).toHaveCount(0);

    // Sign-in screen without wallet: no local key backdoor, real wallet error shown
    await page.getByRole("button", { name: "Sign in" }).first().click();
    await expect(page.getByText("Continue with Local Key")).toHaveCount(0);
    await page.getByTestId("wallet-signin-btn").click();
    await expect(page.getByRole("alert")).toContainText("No browser wallet detected");
  });

  test("Wallet sign-in and role-based navigation", async ({ browser }) => {
    const suffix = String(Date.now()).slice(-5);
    const buyerCtx = await browser.newContext();
    const vendorCtx = await browser.newContext();
    const buyerPage = await buyerCtx.newPage();
    const vendorPage = await vendorCtx.newPage();

    await injectWallet(buyerPage, generatePrivateKey());
    await injectWallet(vendorPage, generatePrivateKey());

    try {
      await signIn(buyerPage, `Buyer Org ${suffix}`, "buyer");
      await expect(buyerPage.getByTestId("active-role-badge")).toHaveText("Buyer");
      await expect(buyerPage.getByTestId("nav-mandates")).toBeVisible();
      await expect(buyerPage.getByTestId("new-tender-btn")).toBeVisible();

      await signIn(vendorPage, `Vendor Org ${suffix}`, "vendor");
      await expect(vendorPage.getByTestId("active-role-badge")).toHaveText("Vendor");
      await expect(vendorPage.getByTestId("nav-mandates")).toHaveCount(0);
      await expect(vendorPage.getByTestId("new-tender-btn")).toHaveCount(0);
    } finally {
      await buyerCtx.close();
      await vendorCtx.close();
    }
  });
});
