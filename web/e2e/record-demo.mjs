import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import { createPublicClient, createWalletClient, defineChain, http, parseEther, parseUnits } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

const BASE_URL = "http://127.0.0.1:5173";
const RPC_URL = "https://rpc-test.qday.info";
const OUT_DIR = path.resolve("..", "demo", "raw");
const KEYS_FILE = path.resolve("..", "demo", ".demo-keys.json");
fs.mkdirSync(OUT_DIR, { recursive: true });

const TUSD8 = "0x456569838f1d43009A91ebA4263147Afd7233483";
const TUSD8_ABI = [
  {
    name: "balanceOf",
    type: "function",
    stateMutability: "view",
    inputs: [{ name: "account", type: "address" }],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    name: "transfer",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [
      { name: "to", type: "address" },
      { name: "amount", type: "uint256" },
    ],
    outputs: [{ name: "", type: "bool" }],
  },
];

const suffix = String(Date.now()).slice(-4);
const TENDER_TITLE = `Q4 Smart Contract Security Audit`;
const VENDOR_HANDLE = `beta-security-${suffix}`;

const aevum = defineChain({
  id: 44005,
  name: "QDay Aevum Testnet",
  nativeCurrency: { name: "tQDAY", symbol: "tQDAY", decimals: 18 },
  rpcUrls: { default: { http: [RPC_URL] } },
  blockExplorers: { default: { name: "QDay Explorer", url: "https://explorer-test.qday.info" } },
});
const publicClient = createPublicClient({ chain: aevum, transport: http(RPC_URL) });

function loadDemoKeys() {
  if (fs.existsSync(KEYS_FILE)) {
    return JSON.parse(fs.readFileSync(KEYS_FILE, "utf8"));
  }
  const keys = {
    buyer: generatePrivateKey(),
    vendor: generatePrivateKey(),
    delegate: generatePrivateKey(),
    stranger: generatePrivateKey(),
  };
  fs.writeFileSync(KEYS_FILE, JSON.stringify(keys, null, 2));
  return keys;
}

const demoKeys = loadDemoKeys();
const accounts = {
  buyer: privateKeyToAccount(demoKeys.buyer),
  vendor: privateKeyToAccount(demoKeys.vendor),
  delegate: privateKeyToAccount(demoKeys.delegate),
  stranger: privateKeyToAccount(demoKeys.stranger),
};

function readDeployerKey() {
  if (process.env.DEMO_FUNDER_PRIVATE_KEY) return process.env.DEMO_FUNDER_PRIVATE_KEY;
  const envPath = path.resolve("..", "contracts", ".env");
  if (!fs.existsSync(envPath)) throw new Error("Missing contracts/.env with DEPLOYER_PRIVATE_KEY.");
  const raw = fs.readFileSync(envPath, "utf8");
  const line = raw.split(/\r?\n/).find((l) => l.startsWith("DEPLOYER_PRIVATE_KEY="));
  if (!line) throw new Error("Missing DEPLOYER_PRIVATE_KEY in contracts/.env.");
  return line.slice("DEPLOYER_PRIVATE_KEY=".length).trim();
}

async function ensureDemoFunds() {
  const funder = privateKeyToAccount(readDeployerKey());
  const wallet = createWalletClient({ account: funder, chain: aevum, transport: http(RPC_URL) });
  const gas = parseEther("0.03");
  const topUps = [
    [accounts.buyer, parseUnits("1.5", 6)],
    [accounts.vendor, parseUnits("0.3", 6)],
    [accounts.delegate, 0n],
    [accounts.stranger, 0n],
  ];

  for (const [account, tokenAmount] of topUps) {
    const gasBalance = await publicClient.getBalance({ address: account.address });
    if (gasBalance < gas) {
      const hash = await wallet.sendTransaction({ to: account.address, value: gas, type: "legacy" });
      await publicClient.waitForTransactionReceipt({ hash });
    }
    if (tokenAmount > 0n) {
      const tokenBalance = await publicClient.readContract({
        address: TUSD8,
        abi: TUSD8_ABI,
        functionName: "balanceOf",
        args: [account.address],
      });
      if (tokenBalance < tokenAmount) {
        const hash = await wallet.writeContract({
          address: TUSD8,
          abi: TUSD8_ABI,
          functionName: "transfer",
          args: [account.address, tokenAmount - tokenBalance],
          type: "legacy",
        });
        await publicClient.waitForTransactionReceipt({ hash });
      }
    }
  }
}

let activeRole = "buyer";

// Smooth white pointer glide + golden click ripple
async function glideTo(page, locator, steps = 18) {
  await locator.scrollIntoViewIfNeeded().catch(() => {});
  const box = await locator.boundingBox();
  if (box) {
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y, { steps });
    await page.waitForTimeout(100);
    return { x, y };
  }
  return null;
}

async function glideClick(page, locator, steps = 18) {
  const pos = await glideTo(page, locator, steps);
  if (pos) {
    await page.evaluate(({ x, y }) => {
      window.__cofferRipple?.(x, y);
    }, pos);
  }
  await locator.click();
}

async function glideFill(page, locator, text, delay = 22) {
  await glideClick(page, locator, 14);
  await locator.fill("");
  if (text) {
    await locator.type(text, { delay });
  }
}


async function waitForTestIdOrAlert(page, testId, timeout = 60000) {
  const target = page.getByTestId(testId);
  const alert = page.getByRole("alert");
  const winner = await Promise.race([
    target.waitFor({ state: "visible", timeout }).then(() => "target").catch(() => null),
    alert.waitFor({ state: "visible", timeout }).then(() => "alert").catch(() => null),
  ]);
  if (winner === "alert") {
    throw new Error(`UI error while waiting for ${testId}: ${await alert.textContent()}`);
  }
  if (!winner) throw new Error(`Timed out waiting for ${testId}`);
}
async function smoothScrollTo(page, selector) {
  await page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
  }, selector);
}

async function signInAs(page, roleKey, org, roleChoice) {
  activeRole = roleKey;
  const signout = page.getByTestId("signout-btn");
  if (await signout.isVisible().catch(() => false)) {
    await glideClick(page, signout, 12);
    await page.waitForTimeout(280);
  }
  const signInBtn = page.getByRole("button", { name: "Sign in" }).first();
  if (await signInBtn.isVisible().catch(() => false)) {
    await glideClick(page, signInBtn, 12);
    await page.waitForTimeout(280);
  }
  await glideClick(page, page.getByTestId("wallet-signin-btn"), 12);

  const onboardForm = page.getByTestId("onboarding-form");
  const roleBadge = page.getByTestId("active-role-badge");
  await Promise.race([
    onboardForm.waitFor({ state: "visible", timeout: 30000 }).catch(() => {}),
    roleBadge.waitFor({ state: "visible", timeout: 30000 }).catch(() => {}),
  ]);

  if (await onboardForm.isVisible()) {
    await glideFill(page, page.locator("#auth-org"), org, 14);
    if (roleChoice && (await page.getByTestId(`role-${roleChoice}`).isVisible().catch(() => false))) {
      await glideClick(page, page.getByTestId(`role-${roleChoice}`), 10);
      await page.waitForTimeout(150);
    }
    await glideClick(page, page.getByTestId("onboarding-submit-btn"), 12);
  }

  await roleBadge.waitFor({ state: "visible", timeout: 30000 });
}

(async () => {
  await ensureDemoFunds();
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: 1920, height: 1080 },
    recordVideo: { dir: OUT_DIR, size: { width: 1920, height: 1080 } },
  });

  const recStartMs = Date.now();
  const page = await context.newPage();

  await page.exposeFunction("__cofferGetAddress", () => accounts[activeRole].address);
  await page.exposeFunction("__cofferPersonalSign", async (msg) => {
    return accounts[activeRole].signMessage({ message: msg });
  });
  await page.exposeFunction("__cofferSendTransaction", async (tx) => {
    const account = accounts[activeRole];
    const wallet = createWalletClient({ account, chain: aevum, transport: http(RPC_URL) });
    const { from, chainId, ...rest } = tx ?? {};
    const clean = Object.fromEntries(
      Object.entries(rest).filter(([, value]) => value !== null && value !== undefined)
    );
    return wallet.sendTransaction({ ...clean, account });
  });
  await page.exposeFunction("__cofferRpc", async (method, params) => {
    return publicClient.request({ method, params });
  });

  // Inject: (1) EIP-1193 provider, (2) Crisp white pointer + click ripple, (3) 30fps CFR heartbeat so Playwright never drops idle frames
  await page.addInitScript(() => {
    window.__cofferEth = {
      isMetaMask: true,
      request: async ({ method, params }) => {
        if (method === "eth_requestAccounts" || method === "eth_accounts") {
          const addr = await window.__cofferGetAddress();
          return [addr];
        }
        if (method === "wallet_switchEthereumChain" || method === "wallet_addEthereumChain") {
          return null;
        }
        if (method === "personal_sign") {
          return window.__cofferPersonalSign(String(params?.[0] ?? ""));
        }
        if (method === "eth_sendTransaction") {
          return window.__cofferSendTransaction(params?.[0] ?? {});
        }
        return window.__cofferRpc(method, params ?? []);
      },
    };
    window.ethereum = undefined;

    function mountCursorAndHeartbeat() {
      if (document.getElementById("__coffer-cursor")) return;

      // Subtle 1px CFR heartbeat in bottom-right corner so WebM stays strictly real-time synced
      const hb = document.createElement("div");
      hb.id = "__coffer-hb";
      hb.style.cssText =
        "position:fixed;right:0;bottom:0;width:2px;height:2px;pointer-events:none;z-index:2147483645;opacity:0.015;background:#fff;";
      document.body.appendChild(hb);
      let tick = 0;
      const beat = () => {
        tick = (tick + 1) % 2;
        hb.style.transform = tick ? "translateX(0px)" : "translateX(1px)";
        requestAnimationFrame(beat);
      };
      requestAnimationFrame(beat);

      // Crisp white pointer SVG with dark shadow (highly visible on both dark & light themes)
      const cursor = document.createElement("div");
      cursor.id = "__coffer-cursor";
      cursor.style.cssText =
        "position:fixed;top:0;left:0;width:28px;height:28px;pointer-events:none;z-index:2147483647;transform:translate3d(960px,540px,0);will-change:transform;";
      cursor.innerHTML = `<svg width="28" height="28" viewBox="0 0 28 28" fill="none" xmlns="http://www.w3.org/2000/svg" style="filter:drop-shadow(0 2px 4px rgba(0,0,0,0.65))">
        <path d="M4 2.5L23 14.2L14.2 15.8L10.3 24.5L4 2.5Z" fill="#FFFFFF" stroke="#0B0D10" stroke-width="1.8" stroke-linejoin="round"/>
      </svg>`;
      document.body.appendChild(cursor);

      window.addEventListener(
        "mousemove",
        (e) => {
          cursor.style.transform = `translate3d(${e.clientX - 3}px, ${e.clientY - 2}px, 0)`;
        },
        { passive: true }
      );

      window.__cofferRipple = (x, y) => {
        const ring = document.createElement("div");
        ring.style.cssText = `position:fixed;left:${x - 18}px;top:${y - 18}px;width:36px;height:36px;border-radius:9999px;border:2.5px solid #e8c547;background:rgba(232,197,71,0.22);pointer-events:none;z-index:2147483646;transform:scale(0.35);opacity:1;transition:transform 340ms cubic-bezier(0.16,1,0.3,1),opacity 340ms ease;`;
        document.body.appendChild(ring);
        requestAnimationFrame(() => {
          ring.style.transform = "scale(1.35)";
          ring.style.opacity = "0";
        });
        setTimeout(() => ring.remove(), 380);
      };
    }

    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", mountCursorAndHeartbeat);
    } else {
      mountCursorAndHeartbeat();
    }
  });

  // Load page FIRST before starting t=0 so ZERO white about:blank frames appear in the final video!
  await page.goto(BASE_URL, { waitUntil: "networkidle" });
  await page.waitForTimeout(1650); // Let splash curtain finish cleanly onto Coffer Hero

  const t0 = Date.now();
  const trimOffsetSec = (t0 - recStartMs) / 1000;
  console.log(`TRIM_OFFSET_SEC=${trimOffsetSec.toFixed(3)}`);

  const elapsed = () => (Date.now() - t0) / 1000;
  const waitUntil = async (sec) => {
    const rem = sec * 1000 - (Date.now() - t0);
    if (rem > 0) await page.waitForTimeout(rem);
  };

  // Position white cursor cleanly on hero
  await page.mouse.move(960, 320, { steps: 10 });

  // 00:00 - 00:34: Hero intro ("Most on-chain procurement breaks... Meet Coffer...")
  await waitUntil(18.5);
  await page.evaluate(() => window.scrollTo({ top: 340, behavior: "smooth" }));
  await page.mouse.move(960, 480, { steps: 16 });

  // 00:34.8 - 00:56.0: Interactive 4-stage simulator
  // [41.48] "Open, sealed, reveal, and paid."
  await waitUntil(39.8);
  await glideClick(page, page.getByRole("button", { name: "01 Open" }), 14);
  await waitUntil(41.9);
  await glideClick(page, page.getByRole("button", { name: "02 Sealed" }), 10);
  await waitUntil(42.7);
  await glideClick(page, page.getByRole("button", { name: "03 Reveal" }), 10);
  await waitUntil(43.8);
  await glideClick(page, page.getByRole("button", { name: "04 Paid" }), 10);

  // [47.30] "a $2 maximum cap settled at $1.20, saving 40%, while an over-budget $500 bid was rejected..."
  await waitUntil(47.2);
  await glideClick(page, page.getByRole("button", { name: "03 Reveal" }), 12);
  await waitUntil(54.2);
  await glideClick(page, page.getByRole("button", { name: "04 Paid" }), 10);

  // [56.72] "Scrolling down, Coffer lays out all four workspace roles clearly."
  await waitUntil(56.6);
  await smoothScrollTo(page, "#actors");
  await waitUntil(61.2);
  await page.mouse.move(420, 460, { steps: 16 });
  await waitUntil(62.2);
  await page.mouse.move(820, 460, { steps: 14 });
  await waitUntil(63.2);
  await page.mouse.move(1220, 460, { steps: 14 });
  await waitUntil(64.0);
  await page.mouse.move(1560, 460, { steps: 14 });

  // [65.22] "Below that is a side-by-side comparison of open procurement versus sealed tenders..."
  await waitUntil(65.2);
  await smoothScrollTo(page, "#compare");

  // [81.14] "Pricing is straightforward. No monthly subscriptions, $0 locked..."
  await waitUntil(81.0);
  await smoothScrollTo(page, "#fees");
  await waitUntil(83.5);
  await page.mouse.move(1150, 420, { steps: 16 });
  await waitUntil(86.5);
  await page.mouse.move(740, 420, { steps: 16 });

  // [91.38] "Everything from frequently asked questions to full terms, privacy policy, cookie policy, and granular cookie preferences..."
  await waitUntil(91.2);
  await smoothScrollTo(page, "#faq");
  await waitUntil(92.4);
  await glideClick(page, page.getByRole("button", { name: /Does Coffer hold our treasury/i }), 14);
  await waitUntil(94.4);
  await glideClick(page, page.getByRole("button", { name: "Terms & Conditions" }).first(), 14);
  await waitUntil(96.6);
  await glideClick(page, page.getByRole("button", { name: "Close" }), 12);
  await waitUntil(97.5);
  const prefBtn = page.getByRole("button", { name: "Preferences" }).first();
  if (await prefBtn.isVisible().catch(() => false)) {
    await glideClick(page, prefBtn, 12);
  } else {
    await glideClick(page, page.getByRole("button", { name: "Cookie Preferences" }).first(), 12);
  }
  await waitUntil(99.6);
  await glideClick(page, page.getByRole("button", { name: "Save preferences" }), 12);

  // [100.88] "Now, let us enter the application."
  await waitUntil(100.8);
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  await glideClick(page, page.getByRole("button", { name: "Sign in" }).first(), 14);

  // [110.74] "If no browser wallet is detected, access is blocked cleanly."
  await waitUntil(110.8);
  await glideClick(page, page.getByTestId("wallet-signin-btn"), 14);
  await page.getByRole("alert").waitFor({ state: "visible", timeout: 5000 });

  // Enable real secp256k1 provider for 4-actor walkthrough
  await page.evaluate(() => {
    window.ethereum = window.__cofferEth;
  });

  // [115.46] "First, we sign in as actor 1, a buyer owner."
  await waitUntil(115.3);
  console.log(`[${elapsed().toFixed(2)}s] Actor 1: Buyer Owner sign-in`);
  await signInAs(page, "buyer", "Alpha Treasury", "buyer");

  // [122.58] Hover sidebar items ("Tenders, vendors, controls, and activity, with the buyer role badge")
  await waitUntil(122.5);
  await glideTo(page, page.getByTestId("nav-tenders"), 10);
  await glideTo(page, page.getByTestId("nav-vendors"), 8);
  await glideTo(page, page.getByTestId("nav-mandates"), 8);
  await glideTo(page, page.getByTestId("nav-ledger"), 8);
  await glideTo(page, page.getByTestId("active-role-badge"), 12);
  await glideTo(page, page.getByTestId("topbar-identity"), 14);

  // [128.54] "Opening the vendor's directory, notice that buyers only have read-only access."
  await waitUntil(128.4);
  await glideClick(page, page.getByTestId("nav-vendors"), 12);

  // [136.80] "Next, in Tenders, the buyer clicks New Tender and publishes a 25 USD8 Q4 Treasury Security Audit..."
  await waitUntil(136.6);
  await glideClick(page, page.getByTestId("nav-tenders"), 12);
  await waitUntil(138.2);
  await glideClick(page, page.getByTestId("new-tender-btn"), 14);
  await glideFill(page, page.getByTestId("tender-title-input"), TENDER_TITLE, 20);
  await glideFill(page, page.getByTestId("tender-budget-input"), "2", 30);
  await glideFill(page, page.locator("#t-bond"), "0.2", 30);
  await glideFill(
    page,
    page.getByTestId("tender-spec-input"),
    "Full treasury security review and settlement verification.",
    14
  );
  await waitUntil(144.8);
  await glideClick(page, page.getByTestId("create-tender-submit"), 12);
  await page.getByTestId("open-reveal-btn").waitFor({ state: "visible", timeout: 30000 });

  // [146.68] "Inside the Tender Detail page, the buyer sees the Close Bidding and Open Reveal control..."
  await waitUntil(148.5);
  await glideTo(page, page.getByTestId("open-reveal-btn"), 16);

  // [157.30] "Now, the buyer opens controls to delegate day-to-day operations safely."
  await waitUntil(157.2);
  console.log(`[${elapsed().toFixed(2)}s] Buyer opens Controls & grants mandate`);
  await glideClick(page, page.getByTestId("nav-mandates"), 14);

  // [161.38] "They enter a delegate wallet address, set a 15 USD8 per Tender cap, 50 USD8 rolling 24h, 200 USD8 lifetime..."
  await waitUntil(161.5);
  await glideFill(page, page.getByTestId("mandate-delegate-input"), accounts.delegate.address, 8);
  await waitUntil(164.5);
  await glideFill(page, page.locator("#m-rfp"), "15", 30);
  await waitUntil(167.5);
  await glideFill(page, page.locator("#m-day"), "50", 30);
  await waitUntil(170.5);
  await glideFill(page, page.locator("#m-tot"), "200", 30);
  await waitUntil(174.0);
  await glideClick(page, page.getByTestId("mandate-save-btn"), 12);
  await waitForTestIdOrAlert(page, `mandate-row-${accounts.delegate.address.toLowerCase()}`, 120000);

  // [178.88] "Now, let us switch to actor 2, a vendor wallet."
  await waitUntil(178.7);
  console.log(`[${elapsed().toFixed(2)}s] Actor 2: Vendor sign-in`);
  await signInAs(page, "vendor", "Beta Security Labs", "vendor");

  // [185.46] "Notice the controls tab does not exist in the sidebar, and the new Tender button is gone."
  await waitUntil(185.4);
  await glideTo(page, page.getByTestId("nav-ledger"), 14);
  await waitUntil(188.0);
  await page.mouse.move(1580, 100, { steps: 16 });

  // [190.22] "When the vendor opens the buyer's tender before registering a handle, bidding is blocked..."
  await waitUntil(190.2);
  await glideClick(page, page.getByText(TENDER_TITLE).first(), 14);
  await page.getByTestId("vendor-handle-required").waitFor({ state: "visible", timeout: 10000 });
  await glideTo(page, page.getByTestId("vendor-handle-required"), 14);

  // [197.94] "In the vendors tab, anti-lookalike validation rejects uppercase letters and invalid symbols..."
  await waitUntil(197.8);
  await glideClick(page, page.getByTestId("nav-vendors"), 12);
  await waitUntil(199.5);
  await glideFill(page, page.getByTestId("vendor-handle-input"), "Bad_Handle!", 28);
  await glideClick(page, page.getByTestId("vendor-register-submit"), 10);
  await page.getByRole("alert").waitFor({ state: "visible", timeout: 5000 });

  // [204.68] "Once the vendor registers a valid lowercase handle, it binds permanently..."
  await waitUntil(204.6);
  await glideFill(page, page.getByTestId("vendor-handle-input"), VENDOR_HANDLE, 25);
  await glideClick(page, page.getByTestId("vendor-register-submit"), 10);
  await page.getByTestId("vendor-payout-form").waitFor({ state: "visible", timeout: 60000 });
  await waitUntil(210.0);
  await glideTo(page, page.getByTestId("vendor-payout-form"), 14);

  // [214.28] "Returning to the Tender, the vendor submits a sealed quote of 18 USD8..."
  await waitUntil(214.2);
  await glideClick(page, page.getByTestId("nav-tenders"), 12);
  await glideClick(page, page.getByText(TENDER_TITLE).first(), 12);
  await glideFill(page, page.getByTestId("bid-amount-input"), "1.2", 35);
  await glideFill(
    page,
    page.getByTestId("bid-proposal-input"),
    "Complete security review and final report in 48 hours.",
    16
  );
  await waitUntil(221.5);
  await glideClick(page, page.getByTestId("commit-bid-submit"), 12);
  await page.getByTestId("bid-already-committed").waitFor({ state: "visible", timeout: 60000 });
  await glideTo(page, page.getByTestId("bid-already-committed"), 12);

  // [232.44] "Next, actor 3, an unrelated stranger signs in with a separate buyer wallet."
  await waitUntil(232.2);
  console.log(`[${elapsed().toFixed(2)}s] Actor 3: Stranger sign-in`);
  await signInAs(page, "stranger", "Stranger Org", "buyer");

  // [237.62] "Opening the same Tender, the stranger sees zero management buttons, zero bid form, and 18 USD8 invisible."
  await waitUntil(237.5);
  await glideClick(page, page.getByText(TENDER_TITLE).first(), 12);

  // [249.52] "Checking controls, the buyer's delegate mandate is completely hidden from third parties."
  await waitUntil(249.4);
  await glideClick(page, page.getByTestId("nav-mandates"), 12);

  // [254.74] "Now, watch actor 4, the delegate wallet signs in."
  await waitUntil(254.6);
  console.log(`[${elapsed().toFixed(2)}s] Actor 4: Delegate sign-in`);
  await signInAs(page, "delegate", "Delegate Ops", "buyer");

  // [262.94] "Inside controls, the delegate sees a strictly read-only view of their spending limits..."
  await waitUntil(262.8);
  await glideClick(page, page.getByTestId("nav-mandates"), 12);
  await waitUntil(266.0);
  await glideTo(
    page,
    page.getByTestId(`mandate-row-${accounts.delegate.address.toLowerCase()}`),
    14
  );

  // [272.44] "In Tenders, when the delegate tries to open a 100 USD8 Tender above their 15 USD8 ceiling, it is blocked instantly."
  await waitUntil(272.3);
  await glideClick(page, page.getByTestId("nav-tenders"), 12);
  await glideClick(page, page.getByTestId("new-tender-btn"), 12);
  await glideFill(page, page.getByTestId("tender-title-input"), "Over-Cap Infrastructure Audit", 18);
  await glideFill(page, page.getByTestId("tender-budget-input"), "100", 25);
  await waitUntil(277.8);
  await glideClick(page, page.getByTestId("create-tender-submit"), 10);
  await page.getByRole("alert").waitFor({ state: "visible", timeout: 5000 });
  await waitUntil(280.1);
  await glideClick(page, page.getByRole("button", { name: "Cancel" }), 10);

  // [281.06] "Even stronger, when the buyer triggers freeze with recovery key..."
  await waitUntil(281.0);
  console.log(`[${elapsed().toFixed(2)}s] Buyer triggers Emergency Recovery Freeze`);
  await signInAs(page, "buyer", "Alpha Treasury");
  await glideClick(page, page.getByTestId("nav-mandates"), 10);
  await glideClick(page, page.getByTestId("mandate-recovery-freeze-btn"), 12);
  await page.getByTestId("mandate-unfreeze-btn").waitFor({ state: "visible", timeout: 60000 });

  // [287.8] "and the moment the delegate reloads, their new Tender access disappears completely."
  await waitUntil(287.5);
  await signInAs(page, "delegate", "Delegate Ops");
  await page.getByTestId("delegate-frozen-banner").waitFor({ state: "visible", timeout: 30000 });
  await glideTo(page, page.getByTestId("delegate-frozen-banner"), 12);

  // [293.14] "Finally, let us finish the full settlement lifecycle. The buyer closes bidding and opens the reveal window."
  await waitUntil(293.2);
  console.log(`[${elapsed().toFixed(2)}s] Settlement: Open Reveal`);
  await signInAs(page, "buyer", "Alpha Treasury");
  await glideClick(page, page.getByText(TENDER_TITLE).first(), 10);
  await page.waitForFunction(
    (sel) => {
      const btn = document.querySelector(sel);
      return btn && !btn.hasAttribute("disabled");
    },
    '[data-testid="open-reveal-btn"]',
    { timeout: 300000 }
  );
  await glideClick(page, page.getByTestId("open-reveal-btn"), 12);

  // [299.86] "The vendor clicks reveal my sealed bid..."
  await waitUntil(299.8);
  console.log(`[${elapsed().toFixed(2)}s] Settlement: Vendor Reveals`);
  await signInAs(page, "vendor", "Beta Security Labs");
  await glideClick(page, page.getByText(TENDER_TITLE).first(), 10);
  await glideClick(page, page.getByTestId("reveal-bid-btn"), 12);
  await page.getByText("1.2 USD8").first().waitFor({ state: "visible", timeout: 60000 });

  // [308.64] "The buyer clicks award winner."
  await waitUntil(307.2);
  console.log(`[${elapsed().toFixed(2)}s] Settlement: Buyer Awards Winner`);
  await signInAs(page, "buyer", "Alpha Treasury");
  await glideClick(page, page.getByText(TENDER_TITLE).first(), 10);
  await page.waitForFunction(
    (sel) => {
      const btn = document.querySelector(sel);
      return btn && !btn.hasAttribute("disabled");
    },
    `[data-testid="award-btn-${VENDOR_HANDLE}"]`,
    { timeout: 90_000 }
  );
  await glideClick(page, page.getByTestId(`award-btn-${VENDOR_HANDLE}`), 12);
  await page
    .getByTestId("tender-detail-stage")
    .filter({ hasText: "Awarded" })
    .waitFor({ state: "visible", timeout: 60000 });

  // [310.70] "Only the winning vendor sees the submit delivery form..."
  await waitUntil(310.7);
  console.log(`[${elapsed().toFixed(2)}s] Settlement: Vendor Submits Delivery`);
  await signInAs(page, "vendor", "Beta Security Labs");
  await glideClick(page, page.getByText(TENDER_TITLE).first(), 10);
  await glideFill(
    page,
    page.getByTestId("delivery-proof-input"),
    "https://coffer.app/reports/q4-audit-final.pdf",
    14
  );
  await glideClick(page, page.getByTestId("delivery-submit-btn"), 10);
  await page
    .getByTestId("tender-detail-stage")
    .filter({ hasText: "Delivered" })
    .waitFor({ state: "visible", timeout: 60000 });

  // [318.34] "The buyer clicks confirm delivery and release payout..."
  await waitUntil(318.0);
  console.log(`[${elapsed().toFixed(2)}s] Settlement: Buyer Confirms Payout`);
  await signInAs(page, "buyer", "Alpha Treasury");
  await glideClick(page, page.getByText(TENDER_TITLE).first(), 10);
  await glideClick(page, page.getByTestId("confirm-payout-btn"), 12);
  await page
    .getByTestId("tender-detail-stage")
    .filter({ hasText: "Completed" })
    .waitFor({ state: "visible", timeout: 60000 });

  // [328.70] "Opening the activity ledger..."
  await waitUntil(328.5);
  console.log(`[${elapsed().toFixed(2)}s] Opening Activity Ledger`);
  await glideClick(page, page.getByTestId("nav-ledger"), 12);
  await waitUntil(333.5);
  await page.evaluate(() => window.scrollTo({ top: 280, behavior: "smooth" }));

  // [341.44] "Coffer, sealed quotes, strict treasury controls, and fair market settlement."
  await waitUntil(341.5);
  await glideClick(page, page.getByRole("button", { name: "Coffer" }).first(), 12);
  await waitUntil(348.5);

  const videoPath = await page.video().path();
  await context.close();
  await browser.close();

  console.log(`RAW_VIDEO=${videoPath}`);
})();
