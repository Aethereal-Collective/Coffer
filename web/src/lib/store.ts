import { parseUnits } from "viem";
import { getSupabase } from "./supabase";
import { computeCommitHash, hashText, randomSalt } from "./chain";

export type UserRole = "buyer" | "vendor" | "delegate";
export type TenderStage = "Open" | "Revealing" | "Awarded" | "Delivered" | "Completed" | "Cancelled";

export interface Profile {
  wallet_address: string;
  organization: string;
  role: UserRole;
  vendor_handle: string | null;
  payout_wallet: string | null;
  pending_payout_wallet: string | null;
  payout_unlock_at: string | null;
  completed_jobs: number;
  slashed_count: number;
  total_earned: number;
  created_at: string;
}

export interface Tender {
  id: number;
  onchain_rfp_id: number | null;
  buyer_wallet: string;
  delegate_wallet: string | null;
  title: string;
  category: string;
  spec_summary: string;
  max_budget: number;
  bid_bond: number;
  stage: TenderStage;
  winner_wallet: string | null;
  winner_handle: string | null;
  winning_bid: number | null;
  delivery_proof: string | null;
  delivery_submitted_at: string | null;
  tx_hash: string | null;
  created_at: string;
}

export interface Bid {
  id: string;
  tender_id: number;
  vendor_wallet: string;
  vendor_handle: string;
  commit_hash: string;
  revealed: boolean;
  amount: number | null;
  proposal: string | null;
  proposal_hash: string | null;
  rejected_over_budget: boolean;
  deposit_refunded: boolean;
  created_at: string;
}

export interface Mandate {
  id: string;
  buyer_wallet: string;
  delegate_wallet: string;
  max_per_rfp: number;
  daily_cap: number;
  total_cap: number;
  spent_today: number;
  spent_total: number;
  require_verified_vendor: boolean;
  frozen: boolean;
  pq_root: string | null;
  created_at: string;
}

export interface ActivityLog {
  id: string;
  actor_wallet: string;
  action: string;
  summary: string;
  tender_id: number | null;
  tx_hash: string | null;
  created_at: string;
}

const SALT_STORAGE_PREFIX = "coffer_bid_secret_v1:";

export interface LocalBidSecret {
  amount: number;
  proposal: string;
  proposalHash: `0x${string}`;
  salt: `0x${string}`;
  commitHash: `0x${string}`;
}

export function saveLocalBidSecret(tenderId: number, wallet: string, secret: LocalBidSecret) {
  localStorage.setItem(`${SALT_STORAGE_PREFIX}${tenderId}:${wallet.toLowerCase()}`, JSON.stringify(secret));
}

export function loadLocalBidSecret(tenderId: number, wallet: string): LocalBidSecret | null {
  try {
    const raw = localStorage.getItem(`${SALT_STORAGE_PREFIX}${tenderId}:${wallet.toLowerCase()}`);
    return raw ? (JSON.parse(raw) as LocalBidSecret) : null;
  } catch {
    return null;
  }
}

export function buildSealedBidSecret(params: {
  tenderId: number;
  rfpId: bigint;
  vendorWallet: `0x${string}`;
  amount: number;
  proposal: string;
}): LocalBidSecret {
  const addr = params.vendorWallet.toLowerCase() as `0x${string}`;
  const salt = randomSalt();
  const proposal = params.proposal.trim();
  const proposalHash = hashText(proposal);
  const commitHash = computeCommitHash(
    params.rfpId,
    addr,
    parseUnits(String(params.amount), 6),
    proposalHash,
    salt
  );
  const secret: LocalBidSecret = { amount: params.amount, proposal, proposalHash, salt, commitHash };
  saveLocalBidSecret(params.tenderId, addr, secret);
  return secret;
}

export async function fetchProfile(wallet: string): Promise<Profile | null> {
  const addr = wallet.toLowerCase();
  const { data, error } = await getSupabase(addr)
    .from("profiles")
    .select("*")
    .eq("wallet_address", addr)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data as Profile | null;
}

export async function upsertProfile(
  wallet: string,
  organization: string,
  role: UserRole
): Promise<Profile> {
  const addr = wallet.toLowerCase();
  const existing = await fetchProfile(addr);
  if (existing) {
    const { data, error } = await getSupabase(addr)
      .from("profiles")
      .update({ organization, updated_at: new Date().toISOString() })
      .eq("wallet_address", addr)
      .select("*")
      .single();
    if (error) throw new Error(error.message);
    return data as Profile;
  }

  // Auto-detect if this wallet already has an active delegate mandate from a buyer
  const { data: delegateMandate } = await getSupabase(addr)
    .from("mandates")
    .select("id")
    .eq("delegate_wallet", addr)
    .limit(1)
    .maybeSingle();

  const resolvedRole: UserRole = delegateMandate ? "delegate" : role;

  const { data, error } = await getSupabase(addr)
    .from("profiles")
    .insert({
      wallet_address: addr,
      organization,
      role: resolvedRole,
    })
    .select("*")
    .single();
  if (error) throw new Error(error.message);
  return data as Profile;
}

export async function fetchVendors(wallet: string): Promise<Profile[]> {
  const { data, error } = await getSupabase(wallet)
    .from("profiles")
    .select("*")
    .not("vendor_handle", "is", null)
    .order("completed_jobs", { ascending: false });
  if (error) throw new Error(error.message);
  return (data ?? []) as Profile[];
}

export async function registerVendorHandle(
  wallet: string,
  handle: string,
  payoutWallet?: string,
  txHash?: string | null
): Promise<Profile> {
  const addr = wallet.toLowerCase();
  const cleanHandle = handle.trim().toLowerCase();
  if (!/^[a-z0-9](?:[a-z0-9-]{1,30}[a-z0-9])$/.test(cleanHandle) || cleanHandle.includes("--")) {
    throw new Error("Use lowercase letters, numbers, and single hyphens only (3 to 32 characters).");
  }
  const payout = (payoutWallet || addr).trim().toLowerCase();
  if (!/^0x[a-f0-9]{40}$/.test(payout)) {
    throw new Error("Invalid payout wallet address.");
  }

  const { data, error } = await getSupabase(addr)
    .from("profiles")
    .update({
      role: "vendor",
      vendor_handle: cleanHandle,
      payout_wallet: payout,
      updated_at: new Date().toISOString(),
    })
    .eq("wallet_address", addr)
    .select("*")
    .single();

  if (error) {
    if (error.code === "23505") {
      throw new Error("That vendor handle is already taken.");
    }
    throw new Error(error.message);
  }

  await logActivity(addr, "vendor.registered", `Registered vendor handle @${cleanHandle}`, null, txHash ?? null);
  return data as Profile;
}

export async function requestPayoutChange(
  wallet: string,
  nextPayout: string,
  txHash?: string | null
): Promise<Profile> {
  const addr = wallet.toLowerCase();
  const clean = nextPayout.trim().toLowerCase();
  if (!/^0x[a-f0-9]{40}$/.test(clean)) {
    throw new Error("Invalid wallet address format (0x...).");
  }
  const unlockAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  const { data, error } = await getSupabase(addr)
    .from("profiles")
    .update({
      pending_payout_wallet: clean,
      payout_unlock_at: unlockAt,
      updated_at: new Date().toISOString(),
    })
    .eq("wallet_address", addr)
    .select("*")
    .single();
  if (error) throw new Error(error.message);
  await logActivity(addr, "vendor.payout_queued", `Queued payout wallet change (24h cooldown)`, null, txHash ?? null);
  return data as Profile;
}

export async function finalizePayoutChange(
  wallet: string,
  txHash?: string | null
): Promise<Profile> {
  const addr = wallet.toLowerCase();
  const existing = await fetchProfile(addr);
  if (!existing?.pending_payout_wallet) {
    throw new Error("No pending payout address change found.");
  }
  const { data, error } = await getSupabase(addr)
    .from("profiles")
    .update({
      payout_wallet: existing.pending_payout_wallet,
      pending_payout_wallet: null,
      payout_unlock_at: null,
      updated_at: new Date().toISOString(),
    })
    .eq("wallet_address", addr)
    .select("*")
    .single();
  if (error) throw new Error(error.message);
  await logActivity(
    addr,
    "vendor.payout_updated",
    `Payout wallet change executed on-chain`,
    null,
    txHash ?? null
  );
  return data as Profile;
}

export async function fetchTenders(wallet: string): Promise<Tender[]> {  const { data, error } = await getSupabase(wallet)
    .from("tenders")
    .select("*")
    .order("id", { ascending: false });
  if (error) throw new Error(error.message);
  return (data ?? []) as Tender[];
}

export async function fetchBidsForTender(wallet: string, tenderId: number): Promise<Bid[]> {
  const { data, error } = await getSupabase(wallet)
    .from("bids")
    .select("*")
    .eq("tender_id", tenderId)
    .order("created_at", { ascending: true });
  if (error) throw new Error(error.message);
  return (data ?? []) as Bid[];
}

export async function createTenderRecord(params: {
  actorWallet: string;
  buyerWallet: string;
  delegateWallet?: string | null;
  title: string;
  category: string;
  specSummary: string;
  maxBudget: number;
  bidBond: number;
  onchainRfpId?: number | null;
  txHash?: string | null;
}): Promise<Tender> {
  const actor = params.actorWallet.toLowerCase();
  const { data, error } = await getSupabase(actor)
    .from("tenders")
    .insert({
      buyer_wallet: params.buyerWallet.toLowerCase(),
      delegate_wallet: params.delegateWallet ? params.delegateWallet.toLowerCase() : null,
      title: params.title.trim(),
      category: params.category.trim(),
      spec_summary: params.specSummary.trim(),
      max_budget: params.maxBudget,
      bid_bond: params.bidBond,
      onchain_rfp_id: params.onchainRfpId ?? null,
      stage: "Open",
      tx_hash: params.txHash ?? null,
    })
    .select("*")
    .single();
  if (error) throw new Error(error.message);
  const created = data as Tender;
  await logActivity(
    actor,
    "tender.created",
    `Opened Tender #${created.id}: ${created.title} (Max ${created.max_budget} USD8)`,
    created.id,
    params.txHash ?? null
  );
  return created;
}

export async function commitSealedBid(params: {
  tenderId: number;
  vendorWallet: `0x${string}`;
  vendorHandle: string;
  amount: number;
  proposal: string;
  rfpId?: bigint;
  txHash?: string | null;
  secret?: LocalBidSecret;
}): Promise<Bid> {
  const addr = params.vendorWallet.toLowerCase() as `0x${string}`;
  const secret =
    params.secret ??
    buildSealedBidSecret({
      tenderId: params.tenderId,
      rfpId: params.rfpId ?? BigInt(params.tenderId),
      vendorWallet: addr,
      amount: params.amount,
      proposal: params.proposal,
    });
  const commitHash = secret.commitHash;

  // Store secret locally on vendor's device ONLY; never send amount or proposal to DB during Open phase
  saveLocalBidSecret(params.tenderId, addr, secret);

  const { data, error } = await getSupabase(addr)
    .from("bids")
    .insert({
      tender_id: params.tenderId,
      vendor_wallet: addr,
      vendor_handle: params.vendorHandle,
      commit_hash: commitHash,
      revealed: false,
      amount: null,
      proposal: null,
      proposal_hash: null,
    })
    .select("*")
    .single();

  if (error) {
    if (error.code === "23505") {
      throw new Error("You have already submitted a sealed bid on this tender.");
    }
    throw new Error(error.message);
  }

  await logActivity(
    addr,
    "bid.committed",
    `@${params.vendorHandle} committed sealed bid hash on Tender #${params.tenderId}`,
    params.tenderId,
    params.txHash ?? null
  );
  return data as Bid;
}

export async function advanceTenderToReveal(actorWallet: string, tenderId: number): Promise<Tender> {
  const actor = actorWallet.toLowerCase();
  const { data, error } = await getSupabase(actor)
    .from("tenders")
    .update({ stage: "Revealing", updated_at: new Date().toISOString() })
    .eq("id", tenderId)
    .select("*")
    .single();
  if (error) throw new Error(error.message);
  await logActivity(actor, "tender.reveal_opened", `Opened reveal window for Tender #${tenderId}`, tenderId);
  return data as Tender;
}

export async function revealSealedBid(params: {
  tender: Tender;
  bid: Bid;
  vendorWallet: `0x${string}`;
  amount: number;
  proposal: string;
  salt: `0x${string}`;
  txHash?: string | null;
}): Promise<Bid> {
  const addr = params.vendorWallet.toLowerCase() as `0x${string}`;
  const proposalHash = hashText(params.proposal.trim());
  const recomputed = computeCommitHash(
    BigInt(params.tender.onchain_rfp_id ?? params.tender.id),
    addr,
    parseUnits(String(params.amount), 6),
    proposalHash,
    params.salt
  );
  if (recomputed.toLowerCase() !== params.bid.commit_hash.toLowerCase()) {
    throw new Error("Hash mismatch: revealed amount, proposal, or salt does not match your sealed commit.");
  }

  const overBudget = params.amount > Number(params.tender.max_budget);
  const { data, error } = await getSupabase(addr)
    .from("bids")
    .update({
      revealed: true,
      amount: params.amount,
      proposal: params.proposal.trim(),
      proposal_hash: proposalHash,
      rejected_over_budget: overBudget,
    })
    .eq("id", params.bid.id)
    .select("*")
    .single();
  if (error) throw new Error(error.message);

  await logActivity(
    addr,
    overBudget ? "bid.rejected_over_budget" : "bid.revealed",
    overBudget
      ? `@${params.bid.vendor_handle} revealed ${params.amount} USD8 (rejected: above max cap ${params.tender.max_budget})`
      : `@${params.bid.vendor_handle} revealed ${params.amount} USD8 on Tender #${params.tender.id}`,
    params.tender.id,
    params.txHash ?? null
  );
  return data as Bid;
}

export async function awardTenderToWinner(
  actorWallet: string,
  tenderId: number,
  winnerBid: Bid,
  txHash?: string | null
): Promise<Tender> {
  const actor = actorWallet.toLowerCase();
  if (!winnerBid.revealed || winnerBid.rejected_over_budget || winnerBid.amount === null) {
    throw new Error("Cannot award an unrevealed or over-budget bid.");
  }
  const { data, error } = await getSupabase(actor)
    .from("tenders")
    .update({
      stage: "Awarded",
      winner_wallet: winnerBid.vendor_wallet,
      winner_handle: winnerBid.vendor_handle,
      winning_bid: winnerBid.amount,
      ...(txHash ? { tx_hash: txHash } : {}),
      updated_at: new Date().toISOString(),
    })
    .eq("id", tenderId)
    .select("*")
    .single();
  if (error) throw new Error(error.message);

  await logActivity(
    actor,
    "tender.awarded",
    `Awarded Tender #${tenderId} to @${winnerBid.vendor_handle} at ${winnerBid.amount} USD8`,
    tenderId,
    txHash ?? null
  );
  return data as Tender;
}

export async function reconcileTenderStageFromChain(
  actorWallet: string,
  tenderId: number,
  stage: TenderStage,
  extra?: {
    winnerWallet?: string | null;
    winningBid?: number | null;
  }
): Promise<void> {
  const actor = actorWallet.toLowerCase();
  await getSupabase(actor)
    .from("tenders")
    .update({
      stage,
      ...(extra?.winnerWallet ? { winner_wallet: extra.winnerWallet.toLowerCase() } : {}),
      ...(extra?.winningBid != null ? { winning_bid: extra.winningBid } : {}),
      updated_at: new Date().toISOString(),
    })
    .eq("id", tenderId);
}

export async function submitTenderDelivery(  vendorWallet: string,
  tenderId: number,
  deliveryProof: string,
  txHash?: string | null
): Promise<Tender> {
  const actor = vendorWallet.toLowerCase();
  const { data, error } = await getSupabase(actor)
    .from("tenders")
    .update({
      stage: "Delivered",
      delivery_proof: deliveryProof.trim(),
      delivery_submitted_at: new Date().toISOString(),
      ...(txHash ? { tx_hash: txHash } : {}),
      updated_at: new Date().toISOString(),
    })
    .eq("id", tenderId)
    .select("*")
    .single();
  if (error) throw new Error(error.message);

  await logActivity(
    actor,
    "tender.delivered",
    `Winning vendor submitted delivery proof for Tender #${tenderId}`,
    tenderId,
    txHash ?? null
  );
  return data as Tender;
}

export async function confirmTenderPayout(
  actorWallet: string,
  tender: Tender,
  txHash?: string | null
): Promise<Tender> {
  const actor = actorWallet.toLowerCase();
  const { data, error } = await getSupabase(actor)
    .from("tenders")
    .update({
      stage: "Completed",
      ...(txHash ? { tx_hash: txHash } : {}),
      updated_at: new Date().toISOString(),
    })
    .eq("id", tender.id)
    .select("*")
    .single();
  if (error) throw new Error(error.message);

  await logActivity(
    actor,
    "tender.completed",
    `Confirmed delivery and released ${tender.winning_bid ?? 0} USD8 payout to @${tender.winner_handle ?? "vendor"}`,
    tender.id,
    txHash ?? null
  );
  return data as Tender;
}

export async function fetchMandates(wallet: string): Promise<Mandate[]> {
  const addr = wallet.toLowerCase();
  const { data, error } = await getSupabase(addr)
    .from("mandates")
    .select("*")
    .or(`buyer_wallet.eq.${addr},delegate_wallet.eq.${addr}`)
    .order("created_at", { ascending: false });
  if (error) throw new Error(error.message);
  return (data ?? []) as Mandate[];
}

export async function saveMandate(params: {
  buyerWallet: string;
  delegateWallet: string;
  maxPerRfp: number;
  dailyCap: number;
  totalCap: number;
  requireVerifiedVendor: boolean;
  pqRoot?: string | null;
  txHash?: string | null;
}): Promise<Mandate> {
  const buyer = params.buyerWallet.toLowerCase();
  const delegate = params.delegateWallet.trim().toLowerCase();
  if (!/^0x[a-f0-9]{40}$/.test(delegate)) {
    throw new Error("Enter a valid 0x delegate wallet address.");
  }
  if (delegate === buyer) {
    throw new Error("Delegate address cannot be the same as your buyer wallet.");
  }

  const { data, error } = await getSupabase(buyer)
    .from("mandates")
    .upsert(
      {
        buyer_wallet: buyer,
        delegate_wallet: delegate,
        max_per_rfp: params.maxPerRfp,
        daily_cap: params.dailyCap,
        total_cap: params.totalCap,
        require_verified_vendor: params.requireVerifiedVendor,
        pq_root: params.pqRoot ?? null,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "buyer_wallet,delegate_wallet" }
    )
    .select("*")
    .single();
  if (error) throw new Error(error.message);

  await logActivity(
    buyer,
    "mandate.saved",
    `Updated delegate mandate for ${delegate.slice(0, 6)}...${delegate.slice(-4)} (Cap ${params.maxPerRfp}/${params.dailyCap}/${params.totalCap} USD8)`,
    null,
    params.txHash ?? null
  );
  return data as Mandate;
}

export async function setMandateFrozenState(
  buyerWallet: string,
  mandateId: string,
  frozen: boolean,
  viaRecovery = false,
  txHash?: string | null
): Promise<Mandate> {
  const buyer = buyerWallet.toLowerCase();
  const { data, error } = await getSupabase(buyer)
    .from("mandates")
    .update({ frozen, updated_at: new Date().toISOString() })
    .eq("id", mandateId)
    .select("*")
    .single();
  if (error) throw new Error(error.message);

  await logActivity(
    buyer,
    frozen ? "mandate.frozen" : "mandate.unfrozen",
    frozen
      ? viaRecovery
        ? "Frozen delegate mandate using emergency recovery key"
        : "Activated instant kill switch on delegate mandate"
      : "Re-authorized delegate mandate",
    null,
    txHash ?? null
  );
  return data as Mandate;
}

export async function revokeMandate(
  buyerWallet: string,
  mandateId: string,
  txHash?: string | null
): Promise<void> {
  const buyer = buyerWallet.toLowerCase();
  const { error } = await getSupabase(buyer).from("mandates").delete().eq("id", mandateId);
  if (error) throw new Error(error.message);
  await logActivity(buyer, "mandate.revoked", "Revoked delegate mandate", null, txHash ?? null);
}

export async function fetchActivityLogs(wallet: string): Promise<ActivityLog[]> {
  const { data, error } = await getSupabase(wallet)
    .from("activity_logs")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(50);
  if (error) throw new Error(error.message);
  return (data ?? []) as ActivityLog[];
}

export async function logActivity(
  actorWallet: string,
  action: string,
  summary: string,
  tenderId?: number | null,
  txHash?: string | null
): Promise<void> {
  const actor = actorWallet.toLowerCase();
  await getSupabase(actor).from("activity_logs").insert({
    actor_wallet: actor,
    action,
    summary,
    tender_id: tenderId ?? null,
    tx_hash: txHash ?? null,
  });
}
