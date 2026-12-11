import {
  createPublicClient,
  createWalletClient,
  custom,
  http,
  type Abi,
  type Address,
  type Hash,
  type Hex,
} from "viem";
import {
  AEVUM_CHAIN_ID,
  AEVUM_EXPLORER_URL,
  AEVUM_RPC_URL,
  SILENT_TENDER_ABI,
  SILENT_TENDER_ADDRESS,
  TUSD8_ABI,
  TUSD8_ADDRESS,
  VENDOR_REGISTRY_ABI,
  VENDOR_REGISTRY_ADDRESS,
  aevumTestnet,
  hashText,
} from "./chain";

export const DEPLOYED_TENDER = SILENT_TENDER_ADDRESS as Address;
export const DEPLOYED_REGISTRY = VENDOR_REGISTRY_ADDRESS as Address;
export const COMMIT_SECONDS = BigInt(Number(import.meta.env.VITE_COMMIT_SECONDS ?? 180));
export const REVEAL_SECONDS = BigInt(Number(import.meta.env.VITE_REVEAL_SECONDS ?? 120));
export const DELIVERY_SECONDS = 86_400n;
export const REVIEW_WINDOW_SECONDS = 3_600n;

export const publicClient = createPublicClient({
  chain: aevumTestnet,
  transport: http(AEVUM_RPC_URL),
});

type InjectedProvider = {
  request: (args: { method: string; params?: unknown[] }) => Promise<unknown>;
};

export function getInjectedProvider(): InjectedProvider | null {
  const eth = (window as unknown as { ethereum?: InjectedProvider }).ethereum;
  return eth && typeof eth.request === "function" ? eth : null;
}

let chainReady: Promise<void> | null = null;

export async function ensureAevumChain(): Promise<void> {
  const eth = getInjectedProvider();
  if (!eth) throw new Error("No browser wallet detected. Install MetaMask or a compatible wallet.");
  const chainIdHex = `0x${AEVUM_CHAIN_ID.toString(16)}`;
  if (!chainReady) {
    chainReady = (async () => {
      try {
        await eth.request({ method: "wallet_switchEthereumChain", params: [{ chainId: chainIdHex }] });
      } catch {
        await eth.request({
          method: "wallet_addEthereumChain",
          params: [
            {
              chainId: chainIdHex,
              chainName: "QDay Aevum Testnet",
              nativeCurrency: { name: "tQDAY", symbol: "tQDAY", decimals: 18 },
              rpcUrls: [AEVUM_RPC_URL],
              blockExplorerUrls: [AEVUM_EXPLORER_URL],
            },
          ],
        });
      }
    })().finally(() => {
      chainReady = null;
    });
  }
  return chainReady;
}

async function writeAndWait(params: {
  account: Address;
  address: Address;
  abi: Abi;
  functionName: string;
  args: readonly unknown[];
}): Promise<Hash> {
  await ensureAevumChain();
  const eth = getInjectedProvider();
  if (!eth) throw new Error("No browser wallet detected.");
  const wallet = createWalletClient({
    account: params.account,
    chain: aevumTestnet,
    transport: custom(eth),
  });
  const hash = await wallet.writeContract({
    address: params.address,
    abi: params.abi,
    functionName: params.functionName,
    args: params.args,
  } as never);
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") {
    throw new Error(`Transaction reverted: ${hash}`);
  }
  return hash;
}

export async function getNextRfpId(): Promise<bigint> {
  return (await publicClient.readContract({
    address: DEPLOYED_TENDER,
    abi: SILENT_TENDER_ABI,
    functionName: "nextRfpId",
  })) as bigint;
}

export interface OnchainRfp {
  id: bigint;
  buyerOwner: Address;
  buyerAgent: Address;
  title: string;
  maxBudget: bigint;
  bidBond: bigint;
  commitDeadline: bigint;
  revealDeadline: bigint;
  deliveryDeadline: bigint;
  status: number;
  winningBid: bigint;
  winningVendor: Address;
  commitCount: number;
  revealCount: number;
}

export async function getOnchainRfp(rfpId: bigint | number): Promise<OnchainRfp | null> {
  try {
    const rfp = (await publicClient.readContract({
      address: DEPLOYED_TENDER,
      abi: SILENT_TENDER_ABI,
      functionName: "getRFP",
      args: [BigInt(rfpId)],
    })) as unknown as OnchainRfp;
    return rfp.id === 0n ? null : rfp;
  } catch {
    return null;
  }
}

export async function getOnchainBid(rfpId: bigint | number, vendor: Address) {
  try {
    return await publicClient.readContract({
      address: DEPLOYED_TENDER,
      abi: SILENT_TENDER_ABI,
      functionName: "getBid",
      args: [BigInt(rfpId), vendor],
    });
  } catch {
    return null;
  }
}

export async function getTokenBalance(account: Address): Promise<bigint> {
  return (await publicClient.readContract({
    address: TUSD8_ADDRESS,
    abi: TUSD8_ABI,
    functionName: "balanceOf",
    args: [account],
  })) as bigint;
}

export async function approveIfNeeded(
  account: Address,
  spender: Address,
  amount: bigint
): Promise<Hash | null> {
  if (amount <= 0n) return null;
  const allowance = (await publicClient.readContract({
    address: TUSD8_ADDRESS,
    abi: TUSD8_ABI,
    functionName: "allowance",
    args: [account, spender],
  })) as bigint;
  if (allowance >= amount) return null;
  return writeAndWait({
    account,
    address: TUSD8_ADDRESS,
    abi: TUSD8_ABI,
    functionName: "approve",
    args: [spender, amount],
  });
}

export async function createRfpOnchain(params: {
  account: Address;
  buyerOwner: Address;
  title: string;
  specHash: Hex;
  maxBudget: bigint;
  bidBond: bigint;
  requireVerifiedVendors?: boolean;
}): Promise<{ hash: Hash; rfpId: bigint }> {
  const rfpId = await getNextRfpId();
  const hash = await writeAndWait({
    account: params.account,
    address: DEPLOYED_TENDER,
    abi: SILENT_TENDER_ABI,
    functionName: "createRFP",
    args: [
      params.buyerOwner,
      params.title,
      params.specHash,
      params.maxBudget,
      params.bidBond,
      COMMIT_SECONDS,
      REVEAL_SECONDS,
      DELIVERY_SECONDS,
      REVIEW_WINDOW_SECONDS,
      params.requireVerifiedVendors ?? false,
    ],
  });
  return { hash, rfpId };
}

export async function commitBidOnchain(params: {
  account: Address;
  rfpId: bigint;
  bidBond: bigint;
  commitHash: Hex;
}): Promise<Hash> {
  await approveIfNeeded(params.account, DEPLOYED_TENDER, params.bidBond);
  return writeAndWait({
    account: params.account,
    address: DEPLOYED_TENDER,
    abi: SILENT_TENDER_ABI,
    functionName: "commitBid",
    args: [params.rfpId, params.commitHash],
  });
}

export async function revealBidOnchain(params: {
  account: Address;
  rfpId: bigint;
  amount: bigint;
  proposalHash: Hex;
  salt: Hex;
}): Promise<Hash> {
  return writeAndWait({
    account: params.account,
    address: DEPLOYED_TENDER,
    abi: SILENT_TENDER_ABI,
    functionName: "revealBid",
    args: [params.rfpId, params.amount, params.proposalHash, params.salt],
  });
}

export async function awardOnchain(params: {
  account: Address;
  rfpId: bigint;
  winningBid: bigint;
}): Promise<Hash> {
  await approveIfNeeded(params.account, DEPLOYED_TENDER, params.winningBid);
  return writeAndWait({
    account: params.account,
    address: DEPLOYED_TENDER,
    abi: SILENT_TENDER_ABI,
    functionName: "awardAndSettle",
    args: [params.rfpId],
  });
}

export async function submitDeliveryOnchain(params: {
  account: Address;
  rfpId: bigint;
  deliveryHash: Hex;
}): Promise<Hash> {
  return writeAndWait({
    account: params.account,
    address: DEPLOYED_TENDER,
    abi: SILENT_TENDER_ABI,
    functionName: "submitDelivery",
    args: [params.rfpId, params.deliveryHash],
  });
}

export async function confirmDeliveryOnchain(params: {
  account: Address;
  rfpId: bigint;
}): Promise<Hash> {
  return writeAndWait({
    account: params.account,
    address: DEPLOYED_TENDER,
    abi: SILENT_TENDER_ABI,
    functionName: "confirmDelivery",
    args: [params.rfpId],
  });
}

export async function configureMandateOnchain(params: {
  account: Address;
  delegate: Address;
  maxPerRfp: bigint;
  dailyCap: bigint;
  totalCap: bigint;
  expiresAt: bigint;
  requireVerifiedVendors: boolean;
  pqFreezeHash: Hex;
}): Promise<Hash> {
  return writeAndWait({
    account: params.account,
    address: DEPLOYED_TENDER,
    abi: SILENT_TENDER_ABI,
    functionName: "configureMandate",
    args: [
      params.delegate,
      params.maxPerRfp,
      params.dailyCap,
      params.totalCap,
      params.expiresAt,
      params.requireVerifiedVendors,
      params.pqFreezeHash,
    ],
  });
}

export async function revokeMandateOnchain(params: {
  account: Address;
  delegate: Address;
}): Promise<Hash> {
  return writeAndWait({
    account: params.account,
    address: DEPLOYED_TENDER,
    abi: SILENT_TENDER_ABI,
    functionName: "revokeMandate",
    args: [params.delegate],
  });
}

export async function recoveryFreezeOnchain(params: {
  account: Address;
  buyerOwner: Address;
  delegate: Address;
  preimage: Hex;
}): Promise<Hash> {
  return writeAndWait({
    account: params.account,
    address: DEPLOYED_TENDER,
    abi: SILENT_TENDER_ABI,
    functionName: "emergencyFreezeWithPQPreimage",
    args: [params.buyerOwner, params.delegate, params.preimage],
  });
}

export async function setMandatePqRootOnchain(params: {
  account: Address;
  delegate: Address;
  root: Hex;
}): Promise<Hash> {
  return writeAndWait({
    account: params.account,
    address: DEPLOYED_TENDER,
    abi: SILENT_TENDER_ABI,
    functionName: "setMandatePQRoot",
    args: [params.delegate, params.root],
  });
}

export async function recoveryFreezeWotsOnchain(params: {
  account: Address;
  buyerOwner: Address;
  delegate: Address;
  leafIdx: bigint;
  signature: Hex[];
  merkleProof: Hex[];
}): Promise<Hash> {
  return writeAndWait({
    account: params.account,
    address: DEPLOYED_TENDER,
    abi: SILENT_TENDER_ABI,
    functionName: "emergencyFreezeWithWOTS",
    args: [params.buyerOwner, params.delegate, params.leafIdx, params.signature, params.merkleProof],
  });
}

export async function registerVendorOnchain(params: {
  account: Address;
  handle: string;
  agentCardURI: string;
}): Promise<Hash | null> {
  const existing = (await publicClient.readContract({
    address: DEPLOYED_REGISTRY,
    abi: VENDOR_REGISTRY_ABI,
    functionName: "getVendor",
    args: [params.account],
  })) as unknown as { registeredAt: bigint };
  if (existing.registeredAt > 0n) return null;
  return writeAndWait({
    account: params.account,
    address: DEPLOYED_REGISTRY,
    abi: VENDOR_REGISTRY_ABI,
    functionName: "registerVendor",
    args: [params.handle, params.agentCardURI],
  });
}

export async function proposePayoutOnchain(params: {
  account: Address;
  payout: Address;
}): Promise<Hash> {
  return writeAndWait({
    account: params.account,
    address: DEPLOYED_REGISTRY,
    abi: VENDOR_REGISTRY_ABI,
    functionName: "proposePayoutWalletChange",
    args: [params.payout],
  });
}

export async function getRegistryOwner(): Promise<Address | null> {
  try {
    return (await publicClient.readContract({
      address: DEPLOYED_REGISTRY,
      abi: VENDOR_REGISTRY_ABI,
      functionName: "owner",
    })) as Address;
  } catch {
    return null;
  }
}

export async function setVendorVerifiedOnchain(params: {
  account: Address;
  vendor: Address;
  verified: boolean;
}): Promise<Hash> {
  return writeAndWait({
    account: params.account,
    address: DEPLOYED_REGISTRY,
    abi: VENDOR_REGISTRY_ABI,
    functionName: "setVendorVerified",
    args: [params.vendor, params.verified],
  });
}

export async function executePayoutChangeOnchain(params: {
  account: Address;
}): Promise<Hash> {
  return writeAndWait({
    account: params.account,
    address: DEPLOYED_REGISTRY,
    abi: VENDOR_REGISTRY_ABI,
    functionName: "executePayoutWalletChange",
    args: [],
  });
}

export interface OnchainVendor {
  wallet: Address;
  payoutWallet: Address;
  pendingPayoutWallet: Address;
  payoutChangeReadyAt: bigint;
  registeredAt: bigint;
  completedJobs: number;
  slashedCount: number;
  totalEarned: bigint;
  verified: boolean;
  active: boolean;
  handle: string;
  agentCardURI: string;
}

export async function getVendorOnchain(vendor: Address): Promise<OnchainVendor | null> {
  try {
    const raw = (await publicClient.readContract({
      address: DEPLOYED_REGISTRY,
      abi: VENDOR_REGISTRY_ABI,
      functionName: "getVendor",
      args: [vendor],
    })) as unknown as OnchainVendor;
    return raw.registeredAt > 0n ? raw : null;
  } catch {
    return null;
  }
}


export function makeSpecHash(title: string, spec: string): Hex {
  return hashText(`${title.trim()}\n---\n${spec.trim()}`);
}
