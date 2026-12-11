#!/usr/bin/env node
/**
 * SilentTender MCP Server (Model Context Protocol JSON-RPC 2.0 over stdio)
 * Enables Claude, Cursor, and autonomous AI agents to interact with SilentTender
 * on QDay Aevum Testnet (Chain ID 44005) without exposing raw private keys in prompts.
 *
 * Tools exposed (6):
 *  1. compute_sealed_commit  - Compute keccak256 sealed commitment hash + random salt
 *  2. inspect_rfp            - Read live RFP state, deadlines, and winning bid on-chain
 *  3. check_vendor_cop       - Verify vendor Confirmation of Payee & reputation in VendorRegistry
 *  4. create_rfp             - Publish a zero-lockup sealed-bid RFP within scoped agent mandate
 *  5. commit_sealed_bid      - Submit a sealed bid commitment on-chain
 *  6. trigger_pq_freeze      - Trigger Post-Quantum hash-preimage emergency freeze
 */
import "dotenv/config";
import readline from "node:readline";
import crypto from "node:crypto";
import {
  createPublicClient,
  createWalletClient,
  http,
  keccak256,
  encodePacked,
  toHex,
  parseUnits,
  formatUnits,
  defineChain,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { SILENT_TENDER_ABI, VENDOR_REGISTRY_ABI } from "./abi.mjs";

const AEVUM_RPC_URL = process.env.AEVUM_RPC_URL || "https://rpc-test.qday.info";
const TENDER_ADDRESS = process.env.SILENT_TENDER_ADDRESS;
const REGISTRY_ADDRESS = process.env.VENDOR_REGISTRY_ADDRESS;

const aevumTestnet = defineChain({
  id: 44005,
  name: "QDay Aevum Testnet",
  nativeCurrency: { name: "tQDAY", symbol: "tQDAY", decimals: 18 },
  rpcUrls: { default: { http: [AEVUM_RPC_URL] } },
  blockExplorers: { default: { name: "QDay Explorer", url: "https://explorer-test.qday.info" } },
});

const publicClient = createPublicClient({ chain: aevumTestnet, transport: http(AEVUM_RPC_URL) });

function getWalletClient() {
  const pk = process.env.AGENT_PRIVATE_KEY || process.env.BUYER_PRIVATE_KEY || process.env.DEPLOYER_PRIVATE_KEY;
  if (!pk) throw new Error("AGENT_PRIVATE_KEY not configured in environment");
  const account = privateKeyToAccount(pk);
  return {
    account,
    client: createWalletClient({ account, chain: aevumTestnet, transport: http(AEVUM_RPC_URL) }),
  };
}

const TOOLS = [
  {
    name: "compute_sealed_commit",
    description: "Compute a quantum-resistant keccak256 sealed bid commitment hash and secret salt off-chain.",
    inputSchema: {
      type: "object",
      properties: {
        rfpId: { type: "string", description: "Numeric RFP ID" },
        vendorAddress: { type: "string", description: "0x vendor address" },
        bidAmountUsd: { type: "string", description: "Bid amount in tUSD8 (e.g. '32.5')" },
        proposalText: { type: "string", description: "Proposal summary or IPFS URI to hash" },
      },
      required: ["rfpId", "vendorAddress", "bidAmountUsd", "proposalText"],
    },
  },
  {
    name: "inspect_rfp",
    description: "Read an RFP's current on-chain state, maxBudget, commit/reveal counts, and winning bid on QDay Aevum (44005).",
    inputSchema: {
      type: "object",
      properties: {
        rfpId: { type: "string", description: "Numeric RFP ID" },
      },
      required: ["rfpId"],
    },
  },
  {
    name: "check_vendor_cop",
    description: "Check Confirmation of Payee (CoP) verification status, payout wallet, completed jobs, and slash count in VendorRegistry.",
    inputSchema: {
      type: "object",
      properties: {
        vendorAddress: { type: "string", description: "0x vendor wallet address" },
      },
      required: ["vendorAddress"],
    },
  },
  {
    name: "create_rfp",
    description: "Publish a new zero-lockup sealed-bid RFP on SilentTender within the AI agent's scoped mandate.",
    inputSchema: {
      type: "object",
      properties: {
        buyerOwner: { type: "string", description: "0x buyer owner wallet" },
        title: { type: "string", description: "RFP title" },
        maxBudgetUsd: { type: "string", description: "Maximum budget cap in tUSD8" },
        bidBondUsd: { type: "string", description: "Anti-griefing bid bond in tUSD8 (default '1')" },
        commitSeconds: { type: "number", description: "Commit window duration in seconds" },
        revealSeconds: { type: "number", description: "Reveal window duration in seconds" },
      },
      required: ["buyerOwner", "title", "maxBudgetUsd"],
    },
  },
  {
    name: "commit_sealed_bid",
    description: "Submit a sealed keccak256 bid commitment to SilentTender on-chain.",
    inputSchema: {
      type: "object",
      properties: {
        rfpId: { type: "string", description: "Numeric RFP ID" },
        commitHash: { type: "string", description: "0x bytes32 keccak256 commitment hash" },
      },
      required: ["rfpId", "commitHash"],
    },
  },
  {
    name: "trigger_pq_freeze",
    description: "Trigger Post-Quantum hash-preimage emergency freeze on a compromised procurement mandate without needing the owner ECDSA key.",
    inputSchema: {
      type: "object",
      properties: {
        buyerOwner: { type: "string", description: "0x buyer owner address" },
        agentAddress: { type: "string", description: "0x agent address to freeze" },
        preimageText: { type: "string", description: "Secret preimage matching pqFreezeHash" },
      },
      required: ["buyerOwner", "agentAddress", "preimageText"],
    },
  },
];

async function handleToolCall(name, args = {}) {
  switch (name) {
    case "compute_sealed_commit": {
      const salt = `0x${crypto.randomBytes(32).toString("hex")}`;
      const proposalHash = keccak256(toHex(args.proposalText));
      const bidWei = parseUnits(String(args.bidAmountUsd), 6);
      const commitHash = keccak256(
        encodePacked(
          ["uint256", "address", "uint256", "bytes32", "bytes32"],
          [BigInt(args.rfpId), args.vendorAddress, bidWei, proposalHash, salt]
        )
      );
      return {
        rfpId: args.rfpId,
        vendorAddress: args.vendorAddress,
        bidAmountUsd: args.bidAmountUsd,
        proposalHash,
        salt,
        commitHash,
        note: "Store salt privately until reveal phase. Only commitHash is published on-chain.",
      };
    }

    case "inspect_rfp": {
      if (!TENDER_ADDRESS) throw new Error("SILENT_TENDER_ADDRESS not set");
      const rfp = await publicClient.readContract({
        address: TENDER_ADDRESS,
        abi: SILENT_TENDER_ABI,
        functionName: "getRFP",
        args: [BigInt(args.rfpId)],
      });
      const statuses = ["Open", "Awarded", "Delivered", "Completed", "Cancelled", "Refunded"];
      return {
        id: rfp.id.toString(),
        title: rfp.title,
        status: statuses[rfp.status] || "Unknown",
        buyerOwner: rfp.buyerOwner,
        maxBudget: `${formatUnits(rfp.maxBudget, 6)} tUSD8`,
        bidBond: `${formatUnits(rfp.bidBond, 6)} tUSD8`,
        commitCount: Number(rfp.commitCount),
        revealCount: Number(rfp.revealCount),
        winningVendor: rfp.winningVendor,
        winningBid: `${formatUnits(rfp.winningBid, 6)} tUSD8`,
      };
    }

    case "check_vendor_cop": {
      if (!REGISTRY_ADDRESS) throw new Error("VENDOR_REGISTRY_ADDRESS not set");
      const v = await publicClient.readContract({
        address: REGISTRY_ADDRESS,
        abi: VENDOR_REGISTRY_ABI,
        functionName: "getVendor",
        args: [args.vendorAddress],
      });
      return {
        wallet: v.wallet,
        handle: v.handle || "(unregistered)",
        verified: v.verified,
        active: v.active,
        payoutWallet: v.payoutWallet,
        completedJobs: Number(v.completedJobs),
        slashedCount: Number(v.slashedCount),
        totalEarned: `${formatUnits(v.totalEarned, 6)} tUSD8`,
      };
    }

    case "create_rfp": {
      if (!TENDER_ADDRESS) throw new Error("SILENT_TENDER_ADDRESS not set");
      const { client } = getWalletClient();
      const hash = await client.writeContract({
        address: TENDER_ADDRESS,
        abi: SILENT_TENDER_ABI,
        functionName: "createRFP",
        type: "legacy",
        args: [
          args.buyerOwner,
          args.title,
          keccak256(toHex(args.title)),
          parseUnits(String(args.maxBudgetUsd), 6),
          parseUnits(String(args.bidBondUsd || "1"), 6),
          BigInt(args.commitSeconds || 300),
          BigInt(args.revealSeconds || 300),
          86400n,
          3600n,
          true,
        ],
      });
      return { txHash: hash, explorer: `https://explorer-test.qday.info/tx/${hash}` };
    }

    case "commit_sealed_bid": {
      if (!TENDER_ADDRESS) throw new Error("SILENT_TENDER_ADDRESS not set");
      const { client } = getWalletClient();
      const hash = await client.writeContract({
        address: TENDER_ADDRESS,
        abi: SILENT_TENDER_ABI,
        functionName: "commitBid",
        type: "legacy",
        args: [BigInt(args.rfpId), args.commitHash],
      });
      return { txHash: hash, explorer: `https://explorer-test.qday.info/tx/${hash}` };
    }

    case "trigger_pq_freeze": {
      if (!TENDER_ADDRESS) throw new Error("SILENT_TENDER_ADDRESS not set");
      const { client } = getWalletClient();
      const hash = await client.writeContract({
        address: TENDER_ADDRESS,
        abi: SILENT_TENDER_ABI,
        functionName: "emergencyFreezeWithPQPreimage",
        type: "legacy",
        args: [args.buyerOwner, args.agentAddress, toHex(args.preimageText)],
      });
      return { txHash: hash, explorer: `https://explorer-test.qday.info/tx/${hash}` };
    }

    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

function send(msg) {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

const rl = readline.createInterface({ input: process.stdin, terminal: false });
rl.on("line", async (line) => {
  if (!line.trim()) return;
  let req;
  try {
    req = JSON.parse(line);
  } catch {
    return;
  }

  const { id, method, params } = req;
  try {
    if (method === "initialize") {
      send({
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: "2024-11-05",
          capabilities: { tools: {} },
          serverInfo: { name: "silenttender-mcp", version: "1.0.0" },
        },
      });
    } else if (method === "tools/list") {
      send({ jsonrpc: "2.0", id, result: { tools: TOOLS } });
    } else if (method === "tools/call") {
      const data = await handleToolCall(params?.name, params?.arguments);
      send({
        jsonrpc: "2.0",
        id,
        result: { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] },
      });
    } else if (id !== undefined) {
      send({ jsonrpc: "2.0", id, result: {} });
    }
  } catch (err) {
    if (id !== undefined) {
      send({
        jsonrpc: "2.0",
        id,
        error: { code: -32000, message: err instanceof Error ? err.message : String(err) },
      });
    }
  }
});
