import fs from "node:fs";
import path from "node:path";
import {
  createPublicClient,
  createWalletClient,
  http,
  keccak256,
  encodePacked,
  toHex,
  parseUnits,
  parseEther,
  defineChain,
} from "viem";
import { privateKeyToAccount, generatePrivateKey } from "viem/accounts";
import { TUSD8_ABI, SILENT_TENDER_ABI } from "./abi.mjs";

const envRaw = fs.readFileSync(path.resolve("../contracts/.env"), "utf8");
const envMap = Object.fromEntries(
  envRaw
    .split(/\r?\n/)
    .filter((l) => l.includes("="))
    .map((l) => {
      const idx = l.indexOf("=");
      return [l.slice(0, idx).trim(), l.slice(idx + 1).trim()];
    })
);

const RPC_URL = "https://rpc-test.qday.info";
const EXPLORER = "https://explorer-test.qday.info";
const TUSD8 = "0x456569838f1d43009A91ebA4263147Afd7233483";
const TENDER = "0xD91406FC2B55259DaAB44763ce51b38E3783dD7B";

const aevum = defineChain({
  id: 44005,
  name: "QDay Aevum Testnet",
  nativeCurrency: { name: "tQDAY", symbol: "tQDAY", decimals: 18 },
  rpcUrls: { default: { http: [RPC_URL] } },
  blockExplorers: { default: { name: "QDay Explorer", url: EXPLORER } },
});

const publicClient = createPublicClient({ chain: aevum, transport: http(RPC_URL) });
const buyer = privateKeyToAccount(envMap.DEPLOYER_PRIVATE_KEY);
const vendor = privateKeyToAccount(generatePrivateKey());
const buyerWallet = createWalletClient({ account: buyer, chain: aevum, transport: http(RPC_URL) });
const vendorWallet = createWalletClient({ account: vendor, chain: aevum, transport: http(RPC_URL) });

async function send(label, promise) {
  const hash = await promise;
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new Error(`reverted: ${label}`);
  console.log(`[OK] ${label} ${EXPLORER}/tx/${hash}`);
  return hash;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  console.log(`buyer=${buyer.address}`);
  console.log(`vendor=${vendor.address}`);

  await send(
    "fund vendor gas",
    buyerWallet.sendTransaction({ to: vendor.address, value: parseEther("0.03"), type: "legacy" })
  );
  await send(
    "fund vendor tUSD8",
    buyerWallet.writeContract({
      address: TUSD8,
      abi: TUSD8_ABI,
      functionName: "transfer",
      args: [vendor.address, parseUnits("0.05", 6)],
      type: "legacy",
    })
  );

  const rfpId = await publicClient.readContract({
    address: TENDER,
    abi: SILENT_TENDER_ABI,
    functionName: "nextRfpId",
  });

  const maxBudget = parseUnits("0.05", 6);
  const bidBond = parseUnits("0.01", 6);
  const bid = parseUnits("0.04", 6);

  const createHash = await send(
    "createRFP (UI flow)",
    buyerWallet.writeContract({
      address: TENDER,
      abi: SILENT_TENDER_ABI,
      functionName: "createRFP",
      args: [
        buyer.address,
        "UI Flow Verification",
        keccak256(toHex("ui-flow-spec")),
        maxBudget,
        bidBond,
        60n,
        60n,
        86400n,
        3600n,
        false,
      ],
      type: "legacy",
    })
  );
  console.log(`rfpId=${rfpId} create=${createHash}`);

  const salt = keccak256(toHex(`ui-salt-${Date.now()}`));
  const proposalHash = keccak256(toHex("UI flow proposal"));
  const commitHash = keccak256(
    encodePacked(
      ["uint256", "address", "uint256", "bytes32", "bytes32"],
      [rfpId, vendor.address, bid, proposalHash, salt]
    )
  );

  await send(
    "approve bond",
    vendorWallet.writeContract({
      address: TUSD8,
      abi: TUSD8_ABI,
      functionName: "approve",
      args: [TENDER, bidBond],
      type: "legacy",
    })
  );
  await send(
    "commitBid",
    vendorWallet.writeContract({
      address: TENDER,
      abi: SILENT_TENDER_ABI,
      functionName: "commitBid",
      args: [rfpId, commitHash],
      type: "legacy",
    })
  );

  let state = await publicClient.readContract({ address: TENDER, abi: SILENT_TENDER_ABI, functionName: "getRFP", args: [rfpId] });
  let block = await publicClient.getBlock();
  let wait = Number(state.commitDeadline) - Number(block.timestamp) + 3;
  console.log(`waiting ${wait}s for commit deadline...`);
  if (wait > 0) await sleep(wait * 1000);

  await send(
    "revealBid",
    vendorWallet.writeContract({
      address: TENDER,
      abi: SILENT_TENDER_ABI,
      functionName: "revealBid",
      args: [rfpId, bid, proposalHash, salt],
      type: "legacy",
    })
  );

  state = await publicClient.readContract({ address: TENDER, abi: SILENT_TENDER_ABI, functionName: "getRFP", args: [rfpId] });
  block = await publicClient.getBlock();
  wait = Number(state.revealDeadline) - Number(block.timestamp) + 3;
  console.log(`waiting ${wait}s for reveal deadline...`);
  if (wait > 0) await sleep(wait * 1000);

  await send(
    "approve winning bid",
    buyerWallet.writeContract({
      address: TUSD8,
      abi: TUSD8_ABI,
      functionName: "approve",
      args: [TENDER, bid],
      type: "legacy",
    })
  );
  await send(
    "awardAndSettle",
    buyerWallet.writeContract({
      address: TENDER,
      abi: SILENT_TENDER_ABI,
      functionName: "awardAndSettle",
      args: [rfpId],
      type: "legacy",
    })
  );
  await send(
    "submitDelivery",
    vendorWallet.writeContract({
      address: TENDER,
      abi: SILENT_TENDER_ABI,
      functionName: "submitDelivery",
      args: [rfpId, keccak256(toHex("ui-flow-delivery"))],
      type: "legacy",
    })
  );
  await send(
    "confirmDelivery",
    buyerWallet.writeContract({
      address: TENDER,
      abi: SILENT_TENDER_ABI,
      functionName: "confirmDelivery",
      args: [rfpId],
      type: "legacy",
    })
  );

  console.log("UI flow verified on-chain.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
