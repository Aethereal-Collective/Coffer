import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { parseUnits } from "viem";
import {
  Plus,
  Lock,
  Unlock,
  CheckCircle2,
  ExternalLink,
  ShieldCheck,
  ShieldAlert,
  ArrowLeft,
  Search,
  ChevronRight,
  Clock,
  Check,
  Link2,
} from "lucide-react";
import { AEVUM_EXPLORER_URL, hashText, shortHex } from "../lib/chain";
import {
  awardOnchain,
  commitBidOnchain,
  confirmDeliveryOnchain,
  createRfpOnchain,
  getOnchainRfp,
  makeSpecHash,
  publicClient,
  revealBidOnchain,
  submitDeliveryOnchain,
  type OnchainRfp,
} from "../lib/aevum";
import {
  advanceTenderToReveal,
  awardTenderToWinner,
  buildSealedBidSecret,
  commitSealedBid,
  confirmTenderPayout,
  createTenderRecord,
  fetchBidsForTender,
  fetchTenders,
  loadLocalBidSecret,
  reconcileTenderStageFromChain,
  revealSealedBid,
  submitTenderDelivery,
  type Bid,
  type Mandate,
  type Profile,
  type Tender,
  type TenderStage,
} from "../lib/store";
import { Card, CardContent, CardHeader, CardTitle } from "./ui/card";
import { Input } from "./ui/input";
import { Textarea } from "./ui/textarea";
import { Label } from "./ui/label";
import { Button } from "./ui/button";
import { Badge } from "./ui/badge";
import { Skeleton } from "./ui/skeleton";
import { Dialog } from "./ui/dialog";

interface TendersWorkspaceProps {
  profile: Profile;
  mandates: Mandate[];
}

const EASE: [number, number, number, number] = [0.16, 1, 0.3, 1];

const LIFECYCLE_STEPS: { id: TenderStage; label: string; desc: string }[] = [
  { id: "Open", label: "1. Open Bidding", desc: "Vendors send private quotes" },
  { id: "Revealing", label: "2. Unlock Quotes", desc: "Prices revealed & compared" },
  { id: "Awarded", label: "3. Work in Progress", desc: "Winner completes scope" },
  { id: "Delivered", label: "4. Review Delivery", desc: "Buyer verifies work" },
  { id: "Completed", label: "5. Paid", desc: "99.5% released to vendor" },
];

function stepIndex(stage: TenderStage): number {
  const idx = LIFECYCLE_STEPS.findIndex((s) => s.id === stage);
  return idx >= 0 ? idx : 0;
}

function stageBadgeVariant(stage: string): "default" | "secondary" | "muted" | "destructive" {
  if (stage === "Cancelled") return "destructive";
  if (stage === "Completed") return "muted";
  if (stage === "Awarded") return "secondary";
  return "default";
}

function chainStatusToStage(status: number): TenderStage | null {
  if (status === 1) return "Awarded";
  if (status === 2) return "Delivered";
  if (status === 3) return "Completed";
  if (status === 4 || status === 5) return "Cancelled";
  return null;
}

type FilterTab = "all" | "open" | "active" | "completed" | "mine";

export function TendersWorkspace({ profile, mandates }: TendersWorkspaceProps) {
  const wallet = profile.wallet_address.toLowerCase() as `0x${string}`;
  const isBuyer = profile.role === "buyer";
  const isDelegate = profile.role === "delegate";
  const isVendor = profile.role === "vendor";

  const activeDelegateMandates = mandates.filter((m) => m.delegate_wallet === wallet && !m.frozen);
  const frozenDelegateMandates = mandates.filter((m) => m.delegate_wallet === wallet && m.frozen);
  const canCreateTender = isBuyer || (isDelegate && activeDelegateMandates.length > 0);

  const [tenders, setTenders] = useState<Tender[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [bids, setBids] = useState<Bid[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingBids, setLoadingBids] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [filterTab, setFilterTab] = useState<FilterTab>("all");
  const [searchQuery, setSearchQuery] = useState("");

  const [showCreate, setShowCreate] = useState(false);
  const [title, setTitle] = useState("");
  const [category, setCategory] = useState("Security");
  const [specSummary, setSpecSummary] = useState("");
  const [maxBudget, setMaxBudget] = useState("10");
  const [bidBond, setBidBond] = useState("0.5");

  const [bidAmount, setBidAmount] = useState("");
  const [bidProposal, setBidProposal] = useState("");
  const [deliveryProof, setDeliveryProof] = useState("");

  const [chainRfp, setChainRfp] = useState<OnchainRfp | null>(null);
  const [chainClock, setChainClock] = useState<{ ts: number; at: number } | null>(null);
  const [, setTick] = useState(0);
  const [lastTxHash, setLastTxHash] = useState<string | null>(null);

  async function loadTenders() {
    setLoading(true);
    try {
      const list = await fetchTenders(wallet);
      setTenders(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load tenders.");
    } finally {
      setLoading(false);
    }
  }

  async function loadBids(tenderId: number) {
    setLoadingBids(true);
    try {
      const list = await fetchBidsForTender(wallet, tenderId);
      setBids(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load quotes.");
    } finally {
      setLoadingBids(false);
    }
  }

  useEffect(() => {
    loadTenders();
  }, [wallet]);

  useEffect(() => {
    if (selectedId !== null) {
      loadBids(selectedId);
    } else {
      setBids([]);
    }
  }, [selectedId, wallet]);

  useEffect(() => {
    const timer = window.setInterval(() => setTick((value) => value + 1), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const syncChainClock = async () => {
      try {
        const block = await publicClient.getBlock();
        if (!cancelled) setChainClock({ ts: Number(block.timestamp), at: Date.now() });
      } catch {
        // keep the last known chain clock
      }
    };
    syncChainClock();
    const timer = window.setInterval(syncChainClock, 10_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  const selected = tenders.find((t) => t.id === selectedId) ?? null;
  const selectedStageRef = useRef<TenderStage | null>(null);
  selectedStageRef.current = selected?.stage ?? null;
  const nowSec = chainClock
    ? chainClock.ts + Math.floor((Date.now() - chainClock.at) / 1000)
    : Math.floor(Date.now() / 1000);

  useEffect(() => {
    setChainRfp(null);
    if (!selected?.onchain_rfp_id) return;
    let cancelled = false;
    const loadChain = async () => {
      const rfp = await getOnchainRfp(BigInt(selected.onchain_rfp_id as number));
      if (cancelled) return;
      setChainRfp(rfp);
      if (!rfp) return;
      const mapped = chainStatusToStage(rfp.status);
      const canSync =
        selected.buyer_wallet === wallet ||
        selected.delegate_wallet === wallet ||
        selected.winner_wallet === wallet;
      if (mapped && canSync && mapped !== selectedStageRef.current) {
        selectedStageRef.current = mapped;
        await reconcileTenderStageFromChain(wallet, selected.id, mapped, {
          winnerWallet:
            rfp.winningVendor !== "0x0000000000000000000000000000000000000000"
              ? rfp.winningVendor
              : null,
          winningBid: rfp.winningBid > 0n ? Number(rfp.winningBid) / 1_000_000 : null,
        });
        await loadTenders();
      }
    };
    loadChain();
    const timer = window.setInterval(loadChain, 15_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [selected?.id, selected?.onchain_rfp_id]);

  const commitRemaining = chainRfp ? Math.max(0, Number(chainRfp.commitDeadline) - nowSec) : null;
  const revealRemaining = chainRfp ? Math.max(0, Number(chainRfp.revealDeadline) - nowSec) : null;
  const chainAllowsReveal = chainRfp ? nowSec >= Number(chainRfp.commitDeadline) : false;
  const chainAllowsAward = chainRfp ? nowSec >= Number(chainRfp.revealDeadline) : false;

  function formatRemaining(seconds: number | null): string {
    if (seconds === null) return "";
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}:${String(secs).padStart(2, "0")}`;
  }

  // Overview KPIs tailored to the active user
  const stats = useMemo(() => {
    const openCount = tenders.filter((t) => t.stage === "Open").length;
    const inProgressCount = tenders.filter(
      (t) => t.stage === "Revealing" || t.stage === "Awarded" || t.stage === "Delivered"
    ).length;
    const completedCount = tenders.filter((t) => t.stage === "Completed").length;
    const myOwnedCount = tenders.filter((t) => t.buyer_wallet === wallet).length;
    const myWonCount = tenders.filter((t) => t.winner_wallet === wallet).length;
    const totalSettled = tenders
      .filter((t) => t.stage === "Completed" && t.winning_bid != null)
      .reduce((sum, t) => sum + Number(t.winning_bid || 0), 0);
    return { openCount, inProgressCount, completedCount, myOwnedCount, myWonCount, totalSettled };
  }, [tenders, wallet]);

  const filteredTenders = useMemo(() => {
    return tenders.filter((t) => {
      if (filterTab === "open" && t.stage !== "Open") return false;
      if (
        filterTab === "active" &&
        t.stage !== "Revealing" &&
        t.stage !== "Awarded" &&
        t.stage !== "Delivered"
      )
        return false;
      if (filterTab === "completed" && t.stage !== "Completed") return false;
      if (filterTab === "mine" && t.buyer_wallet !== wallet && t.winner_wallet !== wallet)
        return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        return (
          t.title.toLowerCase().includes(q) ||
          t.category.toLowerCase().includes(q) ||
          (t.winner_handle || "").toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [tenders, filterTab, searchQuery, wallet]);

  async function handleCreateTender(e: React.FormEvent) {
    e.preventDefault();
    if (!canCreateTender) return;
    setError(null);
    setNotice(null);

    const budgetNum = Number(maxBudget);
    const bondNum = Number(bidBond);
    if (!title.trim() || Number.isNaN(budgetNum) || budgetNum <= 0) {
      setError("Enter a valid tender title and positive budget limit.");
      return;
    }

    let buyerWallet = wallet;
    let delegateWallet: string | null = null;
    if (isDelegate) {
      const m = activeDelegateMandates[0];
      if (!m) {
        setError("No active spending limit available.");
        return;
      }
      if (budgetNum > Number(m.max_per_rfp)) {
        setError(`Budget exceeds your delegate per-tender cap of ${m.max_per_rfp} USD8.`);
        return;
      }
      buyerWallet = m.buyer_wallet as `0x${string}`;
      delegateWallet = wallet;
    }

    setBusy(true);
    try {
      const bondUnits = Number.isNaN(bondNum) ? 0 : bondNum;
      const { hash, rfpId } = await createRfpOnchain({
        account: wallet,
        buyerOwner: buyerWallet as `0x${string}`,
        title: title.trim(),
        specHash: makeSpecHash(title, specSummary),
        maxBudget: parseUnits(String(budgetNum), 6),
        bidBond: parseUnits(String(bondUnits), 6),
        requireVerifiedVendors: false,
      });

      const created = await createTenderRecord({
        actorWallet: wallet,
        buyerWallet,
        delegateWallet,
        title,
        category,
        specSummary,
        maxBudget: budgetNum,
        bidBond: bondUnits,
        onchainRfpId: Number(rfpId),
        txHash: hash,
      });

      setShowCreate(false);
      setTitle("");
      setSpecSummary("");
      setLastTxHash(hash);
      setNotice(`Tender #${created.id} published on-chain as RFP #${rfpId}. $0 locked upfront.`);
      await loadTenders();
      setSelectedId(created.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to publish tender on-chain.");
    } finally {
      setBusy(false);
    }
  }

  async function handleCommitBid(e: React.FormEvent) {
    e.preventDefault();
    if (!selected || !isVendor || !profile.vendor_handle) return;
    setError(null);
    setNotice(null);

    const amt = Number(bidAmount);
    if (Number.isNaN(amt) || amt <= 0 || !bidProposal.trim()) {
      setError("Enter a valid quote amount and short summary.");
      return;
    }

    if (!selected.onchain_rfp_id) {
      setError("This tender is not anchored on-chain. Ask the buyer to republish it.");
      return;
    }

    setBusy(true);
    try {
      const rfpId = BigInt(selected.onchain_rfp_id);
      const secret = buildSealedBidSecret({
        tenderId: selected.id,
        rfpId,
        vendorWallet: wallet,
        amount: amt,
        proposal: bidProposal,
      });
      const hash = await commitBidOnchain({
        account: wallet,
        rfpId,
        bidBond: parseUnits(String(selected.bid_bond), 6),
        commitHash: secret.commitHash,
      });
      await commitSealedBid({
        tenderId: selected.id,
        vendorWallet: wallet,
        vendorHandle: profile.vendor_handle,
        amount: amt,
        proposal: bidProposal,
        rfpId,
        txHash: hash,
        secret,
      });
      setBidAmount("");
      setBidProposal("");
      setLastTxHash(hash);
      setNotice("Private quote committed on-chain. Your price stays hidden until bidding closes.");
      await loadBids(selected.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to submit quote.");
    } finally {
      setBusy(false);
    }
  }

  async function handleOpenReveal() {
    if (!selected) return;
    setError(null);
    setNotice(null);
    if (!selected.onchain_rfp_id) {
      setError("This tender is not anchored on-chain. Ask the buyer to republish it.");
      return;
    }

    setBusy(true);
    try {
      if (selected.onchain_rfp_id) {
        const rfp = chainRfp ?? (await getOnchainRfp(BigInt(selected.onchain_rfp_id)));
        if (rfp && nowSec < Number(rfp.commitDeadline)) {
          const remaining = Number(rfp.commitDeadline) - nowSec;
          setError(
            `On-chain bidding window is still open. Reveal unlocks in ${formatRemaining(remaining)}.`
          );
          return;
        }
        setChainRfp(rfp);
      }
      await advanceTenderToReveal(wallet, selected.id);
      setNotice("Bidding closed. Vendors can now unlock their private quotes on-chain.");
      await loadTenders();
      await loadBids(selected.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to close bidding.");
    } finally {
      setBusy(false);
    }
  }

  async function handleRevealMyBid(bid: Bid) {
    if (!selected) return;
    setError(null);
    setNotice(null);
    const secret = loadLocalBidSecret(selected.id, wallet);
    if (!secret) {
      setError("Saved quote secret not found in this browser.");
      return;
    }
    if (!selected.onchain_rfp_id) {
      setError("This tender is not anchored on-chain.");
      return;
    }
    const rfp = chainRfp ?? (await getOnchainRfp(BigInt(selected.onchain_rfp_id)));
    if (!rfp) {
      setError("Could not read the on-chain RFP state.");
      return;
    }
    if (nowSec < Number(rfp.commitDeadline)) {
      setError(
        `Reveal window is not open yet. Opens in ${formatRemaining(
          Number(rfp.commitDeadline) - nowSec
        )}.`
      );
      return;
    }
    if (nowSec >= Number(rfp.revealDeadline)) {
      setError("Reveal window has closed on-chain. The bid can no longer be revealed.");
      return;
    }

    setBusy(true);
    try {
      const rfpId = BigInt(selected.onchain_rfp_id);
      const hash = await revealBidOnchain({
        account: wallet,
        rfpId,
        amount: parseUnits(String(secret.amount), 6),
        proposalHash: secret.proposalHash,
        salt: secret.salt,
      });
      const revealed = await revealSealedBid({
        tender: selected,
        bid,
        vendorWallet: wallet,
        amount: secret.amount,
        proposal: secret.proposal,
        salt: secret.salt,
        txHash: hash,
      });
      setLastTxHash(hash);
      setNotice(
        revealed.rejected_over_budget
          ? "Quote unlocked on-chain and rejected automatically (above buyer budget limit)."
          : `Quote of ${revealed.amount} USD8 unlocked and verified on-chain.`
      );
      await loadBids(selected.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to unlock quote.");
    } finally {
      setBusy(false);
    }
  }

  async function handleAward(bid: Bid) {
    if (!selected) return;
    setError(null);
    setNotice(null);
    const isOwner = selected.buyer_wallet === wallet;
    const isActiveDelegate =
      selected.delegate_wallet === wallet &&
      activeDelegateMandates.some((m) => m.buyer_wallet === selected.buyer_wallet);
    if (!isOwner && !isActiveDelegate) {
      setError("Only the buyer owner or an active delegate can settle the winning bid.");
      return;
    }
    if (!selected.onchain_rfp_id) {
      setError("This tender is not anchored on-chain.");
      return;
    }
    if (!chainAllowsAward) {
      setError(`Reveal window is still open. Settlement unlocks in ${formatRemaining(revealRemaining)}.`);
      return;
    }
    if (bid.amount === null) {
      setError("This quote has not been revealed.");
      return;
    }

    setBusy(true);
    try {
      const rfpId = BigInt(selected.onchain_rfp_id);
      const lowest = bids
        .filter((b) => b.revealed && !b.rejected_over_budget && b.amount !== null)
        .reduce<number | null>((min, b) => (min === null || Number(b.amount) < min ? Number(b.amount) : min), null);
      if (lowest !== null && Number(bid.amount) !== lowest) {
        setError(`On-chain winner is the lowest valid bid (${lowest} USD8), not this quote.`);
        return;
      }

      const hash = await awardOnchain({
        account: wallet,
        rfpId,
        winningBid: parseUnits(String(bid.amount), 6),
      });
      await awardTenderToWinner(wallet, selected.id, bid, hash);
      setLastTxHash(hash);
      setNotice(`Settled on-chain. Tender #${selected.id} awarded to @${bid.vendor_handle} at ${bid.amount} USD8.`);
      await loadTenders();
      await loadBids(selected.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to award tender.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSubmitDelivery(e: React.FormEvent) {
    e.preventDefault();
    if (!selected || !deliveryProof.trim()) return;
    setError(null);
    setNotice(null);
    if (!selected.onchain_rfp_id) {
      setError("This tender is not anchored on-chain.");
      return;
    }

    setBusy(true);
    try {
      const hash = await submitDeliveryOnchain({
        account: wallet,
        rfpId: BigInt(selected.onchain_rfp_id),
        deliveryHash: hashText(deliveryProof.trim()),
      });
      await submitTenderDelivery(wallet, selected.id, deliveryProof, hash);
      setDeliveryProof("");
      setLastTxHash(hash);
      setNotice("Delivery anchored on-chain. Waiting for buyer confirmation to release payment.");
      await loadTenders();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to submit delivery.");
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmPayout() {
    if (!selected) return;
    setError(null);
    setNotice(null);
    if (!selected.onchain_rfp_id) {
      setError("This tender is not anchored on-chain.");
      return;
    }

    setBusy(true);
    try {
      const hash = await confirmDeliveryOnchain({
        account: wallet,
        rfpId: BigInt(selected.onchain_rfp_id),
      });
      await confirmTenderPayout(wallet, selected, hash);
      setLastTxHash(hash);
      setNotice("Delivery confirmed on-chain and final payment released.");
      await loadTenders();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to confirm payout.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <AnimatePresence mode="wait">
      {selected ? (
        <motion.div
          key={`detail-${selected.id}`}
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -6 }}
          transition={{ duration: 0.2, ease: EASE }}
          className="space-y-6"
        >
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              setSelectedId(null);
              setError(null);
              setNotice(null);
            }}
            className="-ml-2"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Back to tenders
          </Button>

          {error && (
            <div role="alert" className="rounded-lg bg-[var(--danger-soft)] p-3 text-xs text-[var(--danger)]">
              {error}
            </div>
          )}
          {notice && (
            <div className="rounded-lg bg-[var(--accent-soft)] p-3 text-xs font-medium text-[var(--accent)]">
              {notice}
            </div>
          )}
          {lastTxHash && (
            <a
              href={`${AEVUM_EXPLORER_URL}/tx/${lastTxHash}`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 text-xs font-mono text-[var(--accent)] hover:underline"
            >
              <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
              On-chain receipt {shortHex(lastTxHash, 8, 6)}
              <ExternalLink className="h-3 w-3" aria-hidden="true" />
            </a>
          )}

          {(() => {
            const isBuyerOwner = selected.buyer_wallet === wallet;
            const isActiveDelegate =
              selected.delegate_wallet === wallet &&
              activeDelegateMandates.some((m) => m.buyer_wallet === selected.buyer_wallet);
            const canManageTender = isBuyerOwner || isActiveDelegate;
            const isWinner = selected.winner_wallet === wallet;
            const myBid = bids.find((b) => b.vendor_wallet === wallet) ?? null;
            const currentIdx = stepIndex(selected.stage);

            // Clear contextual "What happens next?" guidance
            let nextStepHint = "";
            if (selected.stage === "Open") {
              if (canManageTender) {
                nextStepHint =
                  "Your turn (Buyer): Vendors can submit private quotes now. Close bidding whenever you are ready to unlock and compare prices.";
              } else if (isVendor) {
                nextStepHint = myBid
                  ? "Waiting on Buyer: Your quote is locked privately. Once the buyer closes bidding, come back here to unlock your price."
                  : "Your turn (Vendor): Submit your private quote below. No rival or buyer can see your price until bidding closes.";
              } else {
                nextStepHint = "Open for verified vendors. Quotes remain hidden until bidding closes.";
              }
            } else if (selected.stage === "Revealing") {
              if (myBid && !myBid.revealed) {
                nextStepHint =
                  "Your turn (Vendor): Bidding is closed. Click Unlock My Quote below so the buyer can review your offer.";
              } else if (canManageTender) {
                nextStepHint =
                  "Your turn (Buyer): Review unlocked quotes below and award the winning vendor. Over-budget quotes are blocked automatically.";
              } else {
                nextStepHint = "Vendors are unlocking their quotes so the buyer can pick a winner.";
              }
            } else if (selected.stage === "Awarded") {
              nextStepHint = isWinner
                ? "Your turn (Winning Vendor): Complete the work and submit your deliverable link below."
                : `Awarded to @${selected.winner_handle}. Waiting for the vendor to submit completed work.`;
            } else if (selected.stage === "Delivered") {
              nextStepHint = isBuyerOwner
                ? "Your turn (Buyer): Review the submitted deliverable and confirm to release payment (99.5% to vendor, 0.5% fee)."
                : "Work has been delivered. Waiting for the buyer to confirm and release payment (auto-releases after 48h if buyer is silent).";
            } else if (selected.stage === "Completed") {
              nextStepHint = `Completed. Paid @${selected.winner_handle} ${selected.winning_bid} USD8.`;
            }

            return (
              <>
                {/* 5-STEP VISUAL LIFECYCLE STEPPER */}
                <Card className="p-5">
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                    {LIFECYCLE_STEPS.map((st, idx) => {
                      const done = idx < currentIdx || selected.stage === "Completed";
                      const current = idx === currentIdx && selected.stage !== "Completed";
                      return (
                        <div
                          key={st.id}
                          className={`rounded-lg border p-3 transition-colors ${
                            current
                              ? "border-[var(--accent)] bg-[var(--accent-soft)]"
                              : done
                              ? "border-[var(--border)] bg-[var(--surface-subtle)]/50"
                              : "border-[var(--border)]/60 opacity-55"
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1">
                            <span
                              className={`text-xs font-semibold ${
                                current ? "text-[var(--accent)]" : "text-[var(--fg)]"
                              }`}
                            >
                              {st.label}
                            </span>
                            {done && <Check className="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />}
                          </div>
                          <div className="mt-1 text-[11px] text-[var(--muted)]">{st.desc}</div>
                        </div>
                      );
                    })}
                  </div>
                </Card>

                {/* TENDER SUMMARY + 4 FINANCIAL TILES */}
                <Card className="p-6 space-y-5">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs text-[var(--muted)]">
                          Tender #{selected.id}
                        </span>
                        <Badge
                          data-testid="tender-detail-stage"
                          variant={stageBadgeVariant(selected.stage)}
                        >
                          {selected.stage}
                        </Badge>
                        <Badge variant="secondary">{selected.category}</Badge>
                        {selected.onchain_rfp_id ? (
                          <Badge variant="outline" className="font-mono">
                            <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                            On-chain RFP #{selected.onchain_rfp_id}
                          </Badge>
                        ) : (
                          <Badge variant="destructive">No on-chain anchor</Badge>
                        )}
                        {isBuyerOwner && <Badge variant="outline">You own this tender</Badge>}
                      </div>
                      <h1 className="text-2xl font-semibold text-[var(--fg)]">{selected.title}</h1>
                      {selected.spec_summary && (
                        <p className="text-sm text-[var(--muted)] max-w-2xl">{selected.spec_summary}</p>
                      )}
                    </div>
                  </div>

                  {/* 4 Financial Breakdown Tiles */}
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <div className="rounded-lg bg-[var(--surface-subtle)]/60 p-3.5">
                      <div className="text-[11px] text-[var(--muted)]">Budget Limit</div>
                      <div className="mt-1 font-mono text-base font-bold text-[var(--fg)]">
                        {selected.max_budget} USD8
                      </div>
                    </div>
                    <div className="rounded-lg bg-[var(--surface-subtle)]/60 p-3.5">
                      <div className="text-[11px] text-[var(--muted)]">Vendor Deposit</div>
                      <div className="mt-1 font-mono text-base font-bold text-[var(--fg)]">
                        {selected.bid_bond} USD8
                      </div>
                    </div>
                    <div className="rounded-lg bg-[var(--surface-subtle)]/60 p-3.5">
                      <div className="text-[11px] text-[var(--muted)]">Buyer Owner</div>
                      <div className="mt-1 font-mono text-xs font-semibold text-[var(--fg)]">
                        {shortHex(selected.buyer_wallet, 6, 4)}
                      </div>
                    </div>
                    <div className="rounded-lg bg-[var(--surface-subtle)]/60 p-3.5">
                      <div className="text-[11px] text-[var(--muted)]">Settlement</div>
                      <div className="mt-1 font-mono text-xs font-semibold text-[var(--fg)]">
                        {selected.winning_bid != null
                          ? `${selected.winning_bid} USD8`
                          : "$0 locked upfront"}
                      </div>
                    </div>
                  </div>

                  {chainRfp && (
                    <div className="rounded-lg border border-[var(--accent)]/30 bg-[var(--accent-soft)]/60 px-4 py-3 text-xs text-[var(--fg-body)] flex flex-wrap items-center gap-x-5 gap-y-1.5">
                      <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--accent)]">
                        <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
                        Live on QDay Aevum
                      </span>
                      <span>
                        Commit window:{" "}
                        <strong className="text-[var(--fg)]">
                          {commitRemaining && commitRemaining > 0 ? `${formatRemaining(commitRemaining)} left` : "closed"}
                        </strong>
                      </span>
                      <span>
                        Reveal window:{" "}
                        <strong className="text-[var(--fg)]">
                          {revealRemaining && revealRemaining > 0 ? `${formatRemaining(revealRemaining)} left` : "closed"}
                        </strong>
                      </span>
                      <span>
                        Sealed commitments: <strong className="text-[var(--fg)]">{Number(chainRfp.commitCount)}</strong>
                      </span>
                    </div>
                  )}

                  {/* Contextual Next-Step Guidance Banner */}
                  {nextStepHint && (
                    <div className="rounded-lg border border-[var(--border)] bg-[var(--bg)] px-4 py-3 text-xs text-[var(--fg-body)] flex items-start gap-2.5">
                      <Clock className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent)]" aria-hidden="true" />
                      <span>{nextStepHint}</span>
                    </div>
                  )}

                  {selected.stage === "Open" && canManageTender && (
                    <div className="border-t border-[var(--border)] pt-4 flex flex-wrap items-center justify-between gap-4">
                      <p className="text-xs text-[var(--muted)]">
                        Ready to see the quotes? Closing bidding opens the reveal window.
                      </p>
                      <Button
                        type="button"
                        size="sm"
                        data-testid="open-reveal-btn"
                        disabled={busy || !chainAllowsReveal}
                        onClick={handleOpenReveal}
                      >
                        <Unlock className="h-3.5 w-3.5" aria-hidden="true" />
                        {chainAllowsReveal
                          ? "Open Reveal Window"
                          : `Reveal unlocks in ${formatRemaining(commitRemaining)}`}
                      </Button>
                    </div>
                  )}

                  {selected.stage === "Awarded" && isWinner && (
                    <form
                      onSubmit={handleSubmitDelivery}
                      data-testid="delivery-submit-form"
                      className="border-t border-[var(--border)] pt-4 space-y-3"
                    >
                      <div className="text-sm font-semibold text-[var(--fg)]">
                        You won this tender ({selected.winning_bid} USD8). Share your completed work:
                      </div>
                      <div className="flex flex-col gap-2.5 sm:flex-row">
                        <Input
                          type="text"
                          data-testid="delivery-proof-input"
                          required
                          placeholder="Link to completed deliverable or report"
                          value={deliveryProof}
                          onChange={(e) => setDeliveryProof(e.target.value)}
                          className="flex-1"
                        />
                        <Button type="submit" data-testid="delivery-submit-btn" disabled={busy}>
                          Submit Work
                        </Button>
                      </div>
                    </form>
                  )}

                  {selected.stage === "Delivered" && (
                    <div className="border-t border-[var(--border)] pt-4 flex flex-wrap items-center justify-between gap-4">
                      <div className="text-xs space-y-1">
                        <div className="font-semibold text-[var(--fg)]">
                          Work submitted by @{selected.winner_handle}
                        </div>
                        <div className="font-mono text-[var(--muted)]">{selected.delivery_proof}</div>
                      </div>
                      {isBuyerOwner && (
                        <Button
                          type="button"
                          size="sm"
                          data-testid="confirm-payout-btn"
                          disabled={busy}
                          onClick={handleConfirmPayout}
                        >
                          <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                          Confirm &amp; Release Payment
                        </Button>
                      )}
                    </div>
                  )}

                  {selected.stage === "Completed" && (
                    <div className="border-t border-[var(--border)] pt-4 flex flex-wrap items-center justify-between gap-3 text-xs">
                      <div className="flex items-center gap-2 text-[var(--accent)] font-semibold">
                        <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                        Paid @{selected.winner_handle} ({selected.winning_bid} USD8)
                      </div>
                      {selected.tx_hash && (
                        <a
                          href={`${AEVUM_EXPLORER_URL}/tx/${selected.tx_hash}`}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 font-mono text-[var(--accent)] hover:underline"
                        >
                          View receipt
                          <ExternalLink className="h-3 w-3" aria-hidden="true" />
                        </a>
                      )}
                    </div>
                  )}
                </Card>

                {/* Vendor Private Quote Form */}
                {selected.stage === "Open" && isVendor && !isBuyerOwner && (
                  <Card>
                    <CardContent className="p-6">
                      {!profile.vendor_handle ? (
                        <div data-testid="vendor-handle-required" className="text-sm text-[var(--muted)]">
                          Claim your vendor handle in the <strong>Vendors</strong> tab before
                          submitting a quote.
                        </div>
                      ) : myBid ? (
                        <div
                          data-testid="bid-already-committed"
                          className="flex items-center gap-2 text-sm text-[var(--accent)] font-medium"
                        >
                          <Lock className="h-4 w-4" aria-hidden="true" />
                          <span>
                            Your private quote is locked in. Waiting for the buyer to close bidding.
                          </span>
                        </div>
                      ) : (
                        <form onSubmit={handleCommitBid} data-testid="commit-bid-form" className="space-y-4">
                          <div className="flex items-center justify-between">
                            <h2 className="text-base font-semibold text-[var(--fg)]">
                              Submit Private Quote
                            </h2>
                            <Badge variant="secondary">@{profile.vendor_handle}</Badge>
                          </div>
                          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                            <div>
                              <Label htmlFor="bid-amt">Your Price (USD8)</Label>
                              <Input
                                id="bid-amt"
                                data-testid="bid-amount-input"
                                type="number"
                                step="any"
                                min="0.01"
                                required
                                placeholder={`Up to ${selected.max_budget}`}
                                value={bidAmount}
                                onChange={(e) => setBidAmount(e.target.value)}
                                className="font-mono"
                              />
                            </div>
                            <div className="sm:col-span-2">
                              <Label htmlFor="bid-prop">Short Proposal (hidden until reveal)</Label>
                              <Input
                                id="bid-prop"
                                data-testid="bid-proposal-input"
                                type="text"
                                required
                                placeholder="Scope, timeline, and deliverables"
                                value={bidProposal}
                                onChange={(e) => setBidProposal(e.target.value)}
                              />
                            </div>
                          </div>
                          <Button type="submit" data-testid="commit-bid-submit" disabled={busy}>
                            <Lock className="h-4 w-4" aria-hidden="true" />
                            Submit Private Quote
                          </Button>
                        </form>
                      )}
                    </CardContent>
                  </Card>
                )}

                {/* Vendor Unlock Quote Action */}
                {selected.stage === "Revealing" && myBid && !myBid.revealed && (
                  <Card className="border-[var(--accent)]/40 bg-[var(--accent-soft)] p-5 flex flex-wrap items-center justify-between gap-4">
                    <div className="text-sm font-medium text-[var(--fg)]">
                      Bidding is closed. Unlock your private quote now so the buyer can review it.
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      data-testid="reveal-bid-btn"
                      disabled={busy}
                      onClick={() => handleRevealMyBid(myBid)}
                    >
                      <Unlock className="h-3.5 w-3.5" aria-hidden="true" />
                      Unlock My Quote
                    </Button>
                  </Card>
                )}

                {/* Quotes List */}
                <Card className="overflow-hidden">
                  <CardHeader className="border-b border-[var(--border)] py-4">
                    <CardTitle className="text-sm">Quotes ({bids.length})</CardTitle>
                  </CardHeader>
                  {loadingBids ? (
                    <div className="p-5 space-y-3">
                      <Skeleton className="h-12 w-full" />
                      <Skeleton className="h-12 w-full" />
                    </div>
                  ) : bids.length === 0 ? (
                    <div className="p-6 text-xs text-[var(--muted)]">
                      {selected.stage === "Open"
                        ? "Other vendors' quotes stay private until bidding closes."
                        : "No quotes unlocked yet."}
                    </div>
                  ) : (
                    <div className="divide-y divide-[var(--border)]">
                      {bids.map((b) => (
                        <div
                          key={b.id}
                          data-testid={`bid-row-${b.vendor_handle}`}
                          className="p-5 flex flex-wrap items-center justify-between gap-4"
                        >
                          <div className="space-y-1">
                            <div className="flex items-center gap-2">
                              <span className="font-mono text-sm font-semibold text-[var(--fg)]">
                                @{b.vendor_handle}
                              </span>
                              {!b.revealed ? (
                                <Badge variant="muted">Private</Badge>
                              ) : b.rejected_over_budget ? (
                                <Badge variant="destructive">
                                  <ShieldAlert className="h-3 w-3" aria-hidden="true" />
                                  Over Budget
                                </Badge>
                              ) : (
                                <Badge>{b.amount} USD8</Badge>
                              )}
                            </div>
                            {b.revealed && b.proposal && (
                              <div className="text-xs text-[var(--muted)]">{b.proposal}</div>
                            )}
                          </div>

                          {selected.stage === "Revealing" &&
                            canManageTender &&
                            b.revealed &&
                            !b.rejected_over_budget &&
                            (() => {
                              const valid = bids.filter(
                                (x) => x.revealed && !x.rejected_over_budget && x.amount !== null
                              );
                              const lowest = valid.reduce<number | null>(
                                (min, x) =>
                                  min === null || Number(x.amount) < min ? Number(x.amount) : min,
                                null
                              );
                              return lowest !== null && Number(b.amount) === lowest;
                            })() && (
                              <Button
                                type="button"
                                size="sm"
                                data-testid={`award-btn-${b.vendor_handle}`}
                                disabled={busy || !chainAllowsAward}
                                onClick={() => handleAward(b)}
                              >
                                {chainAllowsAward
                                  ? "Settle Lowest Bid On-Chain"
                                  : `Settle unlocks in ${formatRemaining(revealRemaining)}`}
                              </Button>
                            )}
                        </div>
                      ))}
                    </div>
                  )}
                </Card>
              </>
            );
          })()}
        </motion.div>
      ) : (
        <motion.div
          key="tender-list"
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -6 }}
          transition={{ duration: 0.2, ease: EASE }}
          className="space-y-6"
        >
          {/* Header + Primary CTA */}
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <h1 className="text-2xl font-semibold tracking-tight text-[var(--fg)]">Tenders</h1>
              <p className="mt-1 text-sm text-[var(--muted)]">
                {isVendor
                  ? "Pick an open tender, submit a private quote, and get paid upon delivery."
                  : isDelegate
                  ? "Open and manage tenders within the spending limits assigned to you."
                  : "Open tenders with $0 locked upfront. Compare unlocked quotes and pay only on delivery."}
              </p>
            </div>

            {canCreateTender && (
              <Button type="button" data-testid="new-tender-btn" onClick={() => setShowCreate(true)}>
                <Plus className="h-4 w-4" aria-hidden="true" />
                New Tender
              </Button>
            )}
          </div>

          {/* 4-Card KPI Summary Strip */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Card className="p-4">
              <div className="text-xs text-[var(--muted)]">Open Bidding</div>
              <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-[var(--fg)]">
                {loading ? <Skeleton className="h-7 w-10" /> : stats.openCount}
              </div>
              <div className="mt-0.5 text-[11px] text-[var(--muted)]">Accepting private quotes</div>
            </Card>
            <Card className="p-4">
              <div className="text-xs text-[var(--muted)]">In Progress</div>
              <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-[var(--fg)]">
                {loading ? <Skeleton className="h-7 w-10" /> : stats.inProgressCount}
              </div>
              <div className="mt-0.5 text-[11px] text-[var(--muted)]">Reviewing or in delivery</div>
            </Card>
            <Card className="p-4">
              <div className="text-xs text-[var(--muted)]">
                {isVendor ? "Tenders Won" : "Your Tenders"}
              </div>
              <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-[var(--fg)]">
                {loading ? (
                  <Skeleton className="h-7 w-10" />
                ) : isVendor ? (
                  stats.myWonCount
                ) : (
                  stats.myOwnedCount
                )}
              </div>
              <div className="mt-0.5 text-[11px] text-[var(--muted)]">
                {isVendor ? "Awarded to your wallet" : "Created by your wallet"}
              </div>
            </Card>
            <Card className="p-4">
              <div className="text-xs text-[var(--muted)]">Total Settled</div>
              <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-[var(--accent)]">
                {loading ? (
                  <Skeleton className="h-7 w-20" />
                ) : (
                  `${stats.totalSettled.toFixed(2)} USD8`
                )}
              </div>
              <div className="mt-0.5 text-[11px] text-[var(--muted)]">
                {stats.completedCount} completed payouts
              </div>
            </Card>
          </div>

          {isDelegate && activeDelegateMandates.length === 0 && frozenDelegateMandates.length > 0 && (
            <div
              data-testid="delegate-frozen-banner"
              className="rounded-xl border border-[var(--danger)]/40 bg-[var(--danger-soft)] p-4 text-xs text-[var(--danger)]"
            >
              Your spending access is currently paused by the buyer. Opening or awarding tenders is
              disabled until resumed.
            </div>
          )}

          {error && (
            <div role="alert" className="rounded-lg bg-[var(--danger-soft)] p-3 text-xs text-[var(--danger)]">
              {error}
            </div>
          )}
          {notice && (
            <div className="rounded-lg bg-[var(--accent-soft)] p-3 text-xs font-medium text-[var(--accent)]">
              {notice}
            </div>
          )}

          {/* Filter Pills + Search Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex flex-wrap gap-1.5 rounded-lg bg-[var(--surface-subtle)]/70 p-1">
              {(
                [
                  { id: "all", label: "All" },
                  { id: "open", label: "Open" },
                  { id: "active", label: "In Progress" },
                  { id: "completed", label: "Completed" },
                  { id: "mine", label: "Mine" },
                ] as { id: FilterTab; label: string }[]
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilterTab(tab.id)}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                    filterTab === tab.id
                      ? "bg-[var(--surface)] text-[var(--fg)] shadow-2xs font-semibold"
                      : "text-[var(--muted)] hover:text-[var(--fg)]"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="relative w-full sm:w-64">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--muted)]"
                aria-hidden="true"
              />
              <Input
                type="search"
                placeholder="Search tenders..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="h-9 pl-9 text-xs"
              />
            </div>
          </div>

          {/* Tender Rows */}
          <div className="space-y-3">
            {loading ? (
              Array.from({ length: 4 }).map((_, i) => (
                <Card key={i} className="p-5 flex items-center justify-between gap-4">
                  <div className="space-y-2 flex-1">
                    <div className="flex gap-2">
                      <Skeleton className="h-4 w-10" />
                      <Skeleton className="h-4 w-16" />
                    </div>
                    <Skeleton className="h-5 w-64" />
                  </div>
                  <Skeleton className="h-8 w-24" />
                </Card>
              ))
            ) : filteredTenders.length === 0 ? (
              <Card className="p-10 text-center text-sm text-[var(--muted)]">
                No tenders match this filter.
              </Card>
            ) : (
              filteredTenders.map((t, idx) => (
                <motion.button
                  key={t.id}
                  type="button"
                  data-testid={`tender-card-${t.id}`}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.2, delay: Math.min(idx * 0.03, 0.2), ease: EASE }}
                  onClick={() => setSelectedId(t.id)}
                  className="w-full text-left rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5 hover:border-[var(--accent)]/60 hover:bg-[var(--surface-subtle)]/30 transition-all flex flex-wrap items-center justify-between gap-4 cursor-pointer group"
                >
                  <div className="space-y-1.5 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs text-[var(--muted)]">#{t.id}</span>
                      <Badge variant={stageBadgeVariant(t.stage)}>{t.stage}</Badge>
                      <span className="text-xs text-[var(--muted)]">{t.category}</span>
                      {t.buyer_wallet === wallet && <Badge variant="outline">Owner</Badge>}
                      {t.winner_wallet === wallet && <Badge>You Won</Badge>}
                    </div>
                    <div className="text-base font-semibold text-[var(--fg)] group-hover:text-[var(--accent)] transition-colors">
                      {t.title}
                    </div>
                    <div className="flex flex-wrap items-center gap-3 text-xs text-[var(--muted)]">
                      <span>Buyer {shortHex(t.buyer_wallet, 6, 4)}</span>
                      <span>Deposit {t.bid_bond} USD8</span>
                      {t.winner_handle && (
                        <span className="font-mono text-[var(--accent)]">
                          Winner @{t.winner_handle} ({t.winning_bid} USD8)
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-4">
                    <div className="text-right font-mono">
                      <div className="text-[11px] text-[var(--muted)]">Budget Limit</div>
                      <div className="text-base font-bold text-[var(--fg)]">{t.max_budget} USD8</div>
                    </div>
                    <ChevronRight
                      className="h-4 w-4 text-[var(--muted)] group-hover:translate-x-0.5 group-hover:text-[var(--fg)] transition-all"
                      aria-hidden="true"
                    />
                  </div>
                </motion.button>
              ))
            )}
          </div>

          <Dialog
            open={showCreate && canCreateTender}
            onClose={() => setShowCreate(false)}
            title="New Tender"
            description="Your funds stay in your account until a winning quote is selected."
          >
            <form onSubmit={handleCreateTender} data-testid="create-tender-form" className="space-y-4">
              <div>
                <Label htmlFor="t-title">Title</Label>
                <Input
                  id="t-title"
                  data-testid="tender-title-input"
                  type="text"
                  required
                  placeholder="e.g. Q4 Treasury Security Audit"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <Label htmlFor="t-cat">Category</Label>
                  <select
                    id="t-cat"
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className="flex h-10 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm text-[var(--fg)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                  >
                    <option value="Security">Security</option>
                    <option value="Infrastructure">Infrastructure</option>
                    <option value="Design">Design</option>
                    <option value="Operations">Operations</option>
                  </select>
                </div>
                <div>
                  <Label htmlFor="t-budget">Budget Limit (USD8)</Label>
                  <Input
                    id="t-budget"
                    data-testid="tender-budget-input"
                    type="number"
                    step="any"
                    min="0.01"
                    required
                    value={maxBudget}
                    onChange={(e) => setMaxBudget(e.target.value)}
                    className="font-mono"
                  />
                </div>
                <div>
                  <Label htmlFor="t-bond">Deposit (USD8)</Label>
                  <Input
                    id="t-bond"
                    type="number"
                    step="any"
                    min="0"
                    value={bidBond}
                    onChange={(e) => setBidBond(e.target.value)}
                    className="font-mono"
                  />
                </div>
              </div>

              <div>
                <Label htmlFor="t-spec">Scope Summary</Label>
                <Textarea
                  id="t-spec"
                  data-testid="tender-spec-input"
                  rows={3}
                  placeholder="Describe deliverables and review criteria"
                  value={specSummary}
                  onChange={(e) => setSpecSummary(e.target.value)}
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <Button type="button" variant="outline" onClick={() => setShowCreate(false)}>
                  Cancel
                </Button>
                <Button type="submit" data-testid="create-tender-submit" disabled={busy}>
                  {busy ? "Publishing..." : "Publish Tender ($0 Locked)"}
                </Button>
              </div>
            </form>
          </Dialog>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
