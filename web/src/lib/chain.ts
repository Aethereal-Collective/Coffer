import { defineChain, encodePacked, keccak256, toHex } from "viem";

const env = import.meta.env;

export const AEVUM_CHAIN_ID = Number(env.VITE_AEVUM_CHAIN_ID ?? 44005);
export const AEVUM_RPC_URL = env.VITE_AEVUM_RPC_URL ?? "https://rpc-test.qday.info";
export const AEVUM_EXPLORER_URL = env.VITE_AEVUM_EXPLORER_URL ?? "https://explorer-test.qday.info";
export const TUSD8_ADDRESS = (env.VITE_TUSD8_ADDRESS ??
  "0x456569838f1d43009A91ebA4263147Afd7233483") as `0x${string}`;
export const SILENT_TENDER_ADDRESS = (env.VITE_SILENT_TENDER_ADDRESS ??
  "0xD91406FC2B55259DaAB44763ce51b38E3783dD7B") as `0x${string}`;
export const VENDOR_REGISTRY_ADDRESS = (env.VITE_VENDOR_REGISTRY_ADDRESS ??
  "0xaC5f1d6016D6f6eA7c70e431Be54B9e07Ae84eB7") as `0x${string}`;

export const aevumTestnet = defineChain({
  id: AEVUM_CHAIN_ID,
  name: "QDay Aevum Testnet",
  nativeCurrency: { name: "tQDAY", symbol: "tQDAY", decimals: 18 },
  rpcUrls: {
    default: { http: [AEVUM_RPC_URL] },
  },
  blockExplorers: {
    default: { name: "QDay Explorer", url: AEVUM_EXPLORER_URL },
  },
});

export function computeCommitHash(
  rfpId: bigint,
  vendor: `0x${string}`,
  bidAmount: bigint,
  proposalHash: `0x${string}`,
  salt: `0x${string}`
): `0x${string}` {
  return keccak256(
    encodePacked(
      ["uint256", "address", "uint256", "bytes32", "bytes32"],
      [rfpId, vendor, bidAmount, proposalHash, salt]
    )
  );
}

export function hashText(text: string): `0x${string}` {
  return keccak256(toHex(text));
}

export function randomSalt(): `0x${string}` {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return `0x${Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")}` as `0x${string}`;
}

export function shortHex(hex: string, head = 6, tail = 4): string {
  if (!hex || hex.length <= head + tail + 2) return hex;
  return `${hex.slice(0, head + 2)}...${hex.slice(-tail)}`;
}

export const TUSD8_ABI = [
  {
    name: "balanceOf",
    type: "function",
    stateMutability: "view",
    inputs: [{ name: "account", type: "address" }],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    name: "allowance",
    type: "function",
    stateMutability: "view",
    inputs: [
      { name: "owner", type: "address" },
      { name: "spender", type: "address" },
    ],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    name: "approve",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [
      { name: "spender", type: "address" },
      { name: "amount", type: "uint256" },
    ],
    outputs: [{ name: "", type: "bool" }],
  },
] as const;

export const VENDOR_REGISTRY_ABI = [
  {
    name: "owner",
    type: "function",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "address" }],
  },
  {
    name: "setVendorVerified",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [
      { name: "vendor", type: "address" },
      { name: "verified", type: "bool" },
    ],
    outputs: [],
  },
  {
    name: "registerVendor",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [
      { name: "handle", type: "string" },
      { name: "agentCardURI", type: "string" },
    ],
    outputs: [],
  },
  {
    name: "proposePayoutWalletChange",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [{ name: "newPayout", type: "address" }],
    outputs: [],
  },
  {
    name: "executePayoutWalletChange",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [],
    outputs: [],
  },
  {
    name: "getVendor",
    type: "function",
    stateMutability: "view",
    inputs: [{ name: "vendor", type: "address" }],
    outputs: [
      {
        type: "tuple",
        components: [
          { name: "wallet", type: "address" },
          { name: "payoutWallet", type: "address" },
          { name: "pendingPayoutWallet", type: "address" },
          { name: "payoutChangeReadyAt", type: "uint64" },
          { name: "registeredAt", type: "uint64" },
          { name: "completedJobs", type: "uint32" },
          { name: "slashedCount", type: "uint32" },
          { name: "totalEarned", type: "uint256" },
          { name: "verified", type: "bool" },
          { name: "active", type: "bool" },
          { name: "handle", type: "string" },
          { name: "agentCardURI", type: "string" },
        ],
      },
    ],
  },
] as const;

export const SILENT_TENDER_ABI = [
  {
    name: "createRFP",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [
      { name: "buyerOwner", type: "address" },
      { name: "title", type: "string" },
      { name: "specHash", type: "bytes32" },
      { name: "maxBudget", type: "uint256" },
      { name: "bidBond", type: "uint256" },
      { name: "commitDuration", type: "uint64" },
      { name: "revealDuration", type: "uint64" },
      { name: "deliveryDuration", type: "uint64" },
      { name: "reviewWindow", type: "uint64" },
      { name: "requireVerifiedVendors", type: "bool" },
    ],
    outputs: [{ name: "rfpId", type: "uint256" }],
  },
  {
    name: "commitBid",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [
      { name: "rfpId", type: "uint256" },
      { name: "commitHash", type: "bytes32" },
    ],
    outputs: [],
  },
  {
    name: "revealBid",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [
      { name: "rfpId", type: "uint256" },
      { name: "bidAmount", type: "uint256" },
      { name: "proposalHash", type: "bytes32" },
      { name: "salt", type: "bytes32" },
    ],
    outputs: [],
  },
  {
    name: "awardAndSettle",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [{ name: "rfpId", type: "uint256" }],
    outputs: [],
  },
  {
    name: "submitDelivery",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [
      { name: "rfpId", type: "uint256" },
      { name: "deliveryHash", type: "bytes32" },
    ],
    outputs: [],
  },
  {
    name: "confirmDelivery",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [{ name: "rfpId", type: "uint256" }],
    outputs: [],
  },
  {
    name: "withdrawCredits",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [],
    outputs: [],
  },
  {
    name: "nextRfpId",
    type: "function",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    name: "getBid",
    type: "function",
    stateMutability: "view",
    inputs: [
      { name: "rfpId", type: "uint256" },
      { name: "vendor", type: "address" },
    ],
    outputs: [
      {
        type: "tuple",
        components: [
          { name: "commitHash", type: "bytes32" },
          { name: "revealedAmount", type: "uint256" },
          { name: "proposalHash", type: "bytes32" },
          { name: "committedAt", type: "uint64" },
          { name: "revealedAt", type: "uint64" },
          { name: "revealed", type: "bool" },
          { name: "rejectedOverBudget", type: "bool" },
          { name: "bondSettled", type: "bool" },
        ],
      },
    ],
  },
  {
    name: "getBidders",
    type: "function",
    stateMutability: "view",
    inputs: [{ name: "rfpId", type: "uint256" }],
    outputs: [{ name: "", type: "address[]" }],
  },
  {
    name: "configureMandate",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [
      { name: "agent", type: "address" },
      { name: "maxPerRfp", type: "uint256" },
      { name: "dailyCap", type: "uint256" },
      { name: "totalCap", type: "uint256" },
      { name: "expiresAt", type: "uint64" },
      { name: "requireVerifiedVendors", type: "bool" },
      { name: "pqFreezeHash", type: "bytes32" },
    ],
    outputs: [],
  },
  {
    name: "revokeMandate",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [{ name: "agent", type: "address" }],
    outputs: [],
  },
  {
    name: "emergencyFreezeWithPQPreimage",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [
      { name: "buyerOwner", type: "address" },
      { name: "agent", type: "address" },
      { name: "preimage", type: "bytes" },
    ],
    outputs: [],
  },
  {
    name: "setMandatePQRoot",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [
      { name: "agent", type: "address" },
      { name: "pqMerkleRoot", type: "bytes32" },
    ],
    outputs: [],
  },
  {
    name: "emergencyFreezeWithWOTS",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [
      { name: "buyerOwner", type: "address" },
      { name: "agent", type: "address" },
      { name: "leafIdx", type: "uint256" },
      { name: "sig", type: "bytes32[67]" },
      { name: "merkleProof", type: "bytes32[4]" },
    ],
    outputs: [],
  },
  {
    name: "getRFP",
    type: "function",
    stateMutability: "view",
    inputs: [{ name: "rfpId", type: "uint256" }],
    outputs: [
      {
        type: "tuple",
        components: [
          { name: "id", type: "uint256" },
          { name: "buyerOwner", type: "address" },
          { name: "buyerAgent", type: "address" },
          { name: "title", type: "string" },
          { name: "specHash", type: "bytes32" },
          { name: "maxBudget", type: "uint256" },
          { name: "bidBond", type: "uint256" },
          { name: "commitDeadline", type: "uint64" },
          { name: "revealDeadline", type: "uint64" },
          { name: "deliveryDeadline", type: "uint64" },
          { name: "reviewWindow", type: "uint64" },
          { name: "deliveredAt", type: "uint64" },
          { name: "requireVerifiedVendors", type: "bool" },
          { name: "status", type: "uint8" },
          { name: "winningBid", type: "uint256" },
          { name: "winningVendor", type: "address" },
          { name: "winningProposalHash", type: "bytes32" },
          { name: "deliveryHash", type: "bytes32" },
          { name: "commitCount", type: "uint32" },
          { name: "revealCount", type: "uint32" },
        ],
      },
    ],
  },
] as const;
