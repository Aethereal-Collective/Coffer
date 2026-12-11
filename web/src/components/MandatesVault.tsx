import { useMemo, useState } from "react";
import { encodePacked, keccak256, parseUnits } from "viem";
import { KeyRound, ShieldCheck, Power, RotateCcw, Trash2, Lock } from "lucide-react";
import { AEVUM_CHAIN_ID, hashText, shortHex } from "../lib/chain";
import {
  DEPLOYED_TENDER,
  configureMandateOnchain,
  recoveryFreezeWotsOnchain,
  revokeMandateOnchain,
  setMandatePqRootOnchain,
} from "../lib/aevum";
import { buildWOTSMerkleTree, getMerkleProof, signWOTS, verifyWOTS } from "../lib/wotsPq";
import {
  revokeMandate,
  saveMandate,
  setMandateFrozenState,
  type Mandate,
  type Profile,
} from "../lib/store";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "./ui/card";
import { Input } from "./ui/input";
import { Label } from "./ui/label";
import { Button } from "./ui/button";
import { Badge } from "./ui/badge";

interface MandatesVaultProps {
  profile: Profile;
  mandates: Mandate[];
  onRefresh: () => Promise<void>;
}

const RECOVERY_SEED_PREFIX = "coffer_recovery_seed_v1:";

function loadOrCreateRecoverySeed(wallet: string): `0x${string}` {
  const storeKey = `${RECOVERY_SEED_PREFIX}${wallet}`;
  try {
    const existing = localStorage.getItem(storeKey);
    if (existing && /^0x[0-9a-f]{64}$/i.test(existing)) {
      return existing as `0x${string}`;
    }
  } catch {
    // localStorage unavailable; fall through to a fresh in-memory seed
  }
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  const seed = `0x${Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")}` as `0x${string}`;
  try {
    localStorage.setItem(storeKey, seed);
  } catch {
    // ignore quota/private-mode errors
  }
  return seed;
}

export function MandatesVault({ profile, mandates, onRefresh }: MandatesVaultProps) {
  const wallet = profile.wallet_address.toLowerCase();
  const isBuyer = profile.role === "buyer";
  const isDelegate = profile.role === "delegate";

  const [delegateInput, setDelegateInput] = useState("");
  const [maxPerRfp, setMaxPerRfp] = useState("50");
  const [dailyCap, setDailyCap] = useState("150");
  const [totalCap, setTotalCap] = useState("1000");
  const [requireCoP, setRequireCoP] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const pqSeed = useMemo(() => loadOrCreateRecoverySeed(wallet), [wallet]);
  const pqTree = useMemo(() => buildWOTSMerkleTree(pqSeed), [pqSeed]);
  const pqFreezeHash = useMemo(() => hashText(pqSeed), [pqSeed]);

  function downloadRecoverySeed() {
    const payload = [
      "Coffer offline recovery seed",
      `Wallet: ${wallet}`,
      `Generated: ${new Date().toISOString()}`,
      "",
      pqSeed,
      "",
      "Keep this file offline. Anyone with this seed can freeze your mandates.",
    ].join("\n");
    const blob = new Blob([payload], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `coffer-recovery-${wallet.slice(0, 10)}.txt`;
    link.click();
    URL.revokeObjectURL(url);
  }

  if (!isBuyer && !isDelegate) {
    return (
      <Card data-testid="controls-forbidden" className="p-10 text-center space-y-2">
        <Lock className="mx-auto h-6 w-6 text-[var(--muted)]" aria-hidden="true" />
        <h1 className="text-lg font-semibold text-[var(--fg)]">Buyer access only</h1>
        <p className="text-sm text-[var(--muted)]">
          Vendor accounts cannot view or change buyer spending limits.
        </p>
      </Card>
    );
  }

  const ownedMandates = mandates.filter((m) => m.buyer_wallet === wallet);
  const assignedMandates = mandates.filter((m) => m.delegate_wallet === wallet);

  async function handleSavePolicy(e: React.FormEvent) {
    e.preventDefault();
    if (!isBuyer) return;
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const expiresAt = BigInt(Math.floor(Date.now() / 1000) + 30 * 24 * 60 * 60);
      const delegate = delegateInput.trim() as `0x${string}`;
      await configureMandateOnchain({
        account: wallet as `0x${string}`,
        delegate,
        maxPerRfp: parseUnits(String(maxPerRfp), 6),
        dailyCap: parseUnits(String(dailyCap), 6),
        totalCap: parseUnits(String(totalCap), 6),
        expiresAt,
        requireVerifiedVendors: requireCoP,
        pqFreezeHash,
      });
      const hash = await setMandatePqRootOnchain({
        account: wallet as `0x${string}`,
        delegate,
        root: pqTree.root,
      });
      await saveMandate({
        buyerWallet: wallet,
        delegateWallet: delegateInput,
        maxPerRfp: Number(maxPerRfp),
        dailyCap: Number(dailyCap),
        totalCap: Number(totalCap),
        requireVerifiedVendor: requireCoP,
        pqRoot: pqTree.root,
        txHash: hash,
      });
      setDelegateInput("");
      setNotice("Spending limit configured on-chain for team member.");
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save spending limit.");
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleFreeze(mandate: Mandate, freeze: boolean, viaRecovery = false) {
    if (!isBuyer || mandate.buyer_wallet !== wallet) return;
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      let hash: `0x${string}` | null = null;
      if (!freeze) {
        const expiresAt = BigInt(Math.floor(Date.now() / 1000) + 30 * 24 * 60 * 60);
        await configureMandateOnchain({
          account: wallet as `0x${string}`,
          delegate: mandate.delegate_wallet as `0x${string}`,
          maxPerRfp: parseUnits(String(mandate.max_per_rfp), 6),
          dailyCap: parseUnits(String(mandate.daily_cap), 6),
          totalCap: parseUnits(String(mandate.total_cap), 6),
          expiresAt,
          requireVerifiedVendors: mandate.require_verified_vendor,
          pqFreezeHash,
        });
        // Re-anchoring the same root is a no-op for the used-leaf bitmap on the hardened
        // contract, and keeps compatibility with older deployments that cleared the root.
        hash = await setMandatePqRootOnchain({
          account: wallet as `0x${string}`,
          delegate: mandate.delegate_wallet as `0x${string}`,
          root: pqTree.root,
        });
      } else if (viaRecovery) {
        const leafIdx = 1;
        const digest = keccak256(
          encodePacked(
            ["string", "uint256", "address", "address", "address", "uint256"],
            [
              "SILENTTENDER_WOTS_FREEZE_V1",
              BigInt(AEVUM_CHAIN_ID),
              DEPLOYED_TENDER,
              wallet as `0x${string}`,
              mandate.delegate_wallet as `0x${string}`,
              BigInt(leafIdx),
            ]
          )
        );
        const sig = signWOTS(pqSeed, leafIdx, digest);
        const proof = getMerkleProof(pqTree, leafIdx);
        const ok = verifyWOTS(pqTree.root, leafIdx, digest, sig, proof);
        if (!ok) throw new Error("Recovery verification failed.");
        hash = await recoveryFreezeWotsOnchain({
          account: wallet as `0x${string}`,
          buyerOwner: wallet as `0x${string}`,
          delegate: mandate.delegate_wallet as `0x${string}`,
          leafIdx: BigInt(leafIdx),
          signature: sig,
          merkleProof: proof,
        });
      } else {
        hash = await revokeMandateOnchain({
          account: wallet as `0x${string}`,
          delegate: mandate.delegate_wallet as `0x${string}`,
        });
      }

      await setMandateFrozenState(wallet, mandate.id, freeze, viaRecovery, hash);
      setNotice(
        freeze
          ? viaRecovery
            ? "Emergency recovery freeze executed on-chain. Team member access is paused."
            : "Kill switch executed on-chain. Team member access is paused."
          : "Team member access re-enabled on-chain."
      );
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update access.");
    } finally {
      setBusy(false);
    }
  }

  async function handleRevoke(mandate: Mandate) {
    if (!isBuyer || mandate.buyer_wallet !== wallet) return;
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const hash = await revokeMandateOnchain({
        account: wallet as `0x${string}`,
        delegate: mandate.delegate_wallet as `0x${string}`,
      });
      await revokeMandate(wallet, mandate.id, hash);
      setNotice("Team member access revoked on-chain.");
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to remove access.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-[var(--fg)]">Spending Limits</h1>
        <p className="mt-1 text-sm text-[var(--muted)]">
          {isBuyer
            ? "Let team members open tenders within strict budget caps, and freeze access anytime."
            : "Your current spending limits assigned by the buyer (read-only)."}
        </p>
      </div>

      {error && (
        <div role="alert" className="rounded-lg bg-[var(--danger-soft)] p-3 text-xs text-[var(--danger)]">
          {error}
        </div>
      )}
      {notice && (
        <div className="flex items-center gap-2 rounded-lg bg-[var(--accent-soft)] p-3 text-xs font-medium text-[var(--accent)]">
          <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{notice}</span>
        </div>
      )}

      {isBuyer && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <Card className="lg:col-span-7">
            <CardHeader>
              <CardTitle>Add team member limit</CardTitle>
              <CardDescription>
                They can open and award tenders up to the limits below, never above.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleSavePolicy} data-testid="mandate-create-form" className="space-y-4">
                <div>
                  <Label htmlFor="m-delegate">Team member wallet address</Label>
                  <Input
                    id="m-delegate"
                    data-testid="mandate-delegate-input"
                    type="text"
                    required
                    placeholder="0x..."
                    value={delegateInput}
                    onChange={(e) => setDelegateInput(e.target.value)}
                    className="font-mono text-xs"
                  />
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                  <div>
                    <Label htmlFor="m-rfp">Per Tender (USD8)</Label>
                    <Input
                      id="m-rfp"
                      type="number"
                      step="any"
                      min="0.01"
                      value={maxPerRfp}
                      onChange={(e) => setMaxPerRfp(e.target.value)}
                      className="font-mono"
                    />
                  </div>
                  <div>
                    <Label htmlFor="m-day">Daily Limit (USD8)</Label>
                    <Input
                      id="m-day"
                      type="number"
                      step="any"
                      min="0.01"
                      value={dailyCap}
                      onChange={(e) => setDailyCap(e.target.value)}
                      className="font-mono"
                    />
                  </div>
                  <div>
                    <Label htmlFor="m-tot">Total Limit (USD8)</Label>
                    <Input
                      id="m-tot"
                      type="number"
                      step="any"
                      min="0.01"
                      value={totalCap}
                      onChange={(e) => setTotalCap(e.target.value)}
                      className="font-mono"
                    />
                  </div>
                </div>

                <label className="flex items-center gap-2.5 text-sm text-[var(--fg-body)] cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={requireCoP}
                    onChange={(e) => setRequireCoP(e.target.checked)}
                    className="h-4 w-4 rounded accent-[var(--accent)]"
                  />
                  Only allow verified vendors to submit quotes
                </label>

                <Button type="submit" data-testid="mandate-save-btn" disabled={busy}>
                  Save Spending Limit
                </Button>
              </form>
            </CardContent>
          </Card>

          <Card className="lg:col-span-5">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <KeyRound className="h-4 w-4 text-[var(--accent)]" aria-hidden="true" />
                Backup Recovery Lock
              </CardTitle>
              <CardDescription>
                Offline emergency protection for your team limits.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3 text-xs leading-relaxed text-[var(--fg-body)]">
              <p>
                Every team spending limit is linked to your backup recovery key. If your primary
                device is ever lost, you can freeze all team spending immediately.
              </p>
              <div className="rounded-lg bg-[var(--surface-subtle)] px-3 py-2 font-mono text-[11px] text-[var(--muted)]">
                Recovery ID: <span className="text-[var(--fg)]">{shortHex(pqTree.root, 8, 6)}</span>
              </div>
              <Button type="button" variant="outline" size="sm" onClick={downloadRecoverySeed}>
                <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                Download offline recovery seed
              </Button>
            </CardContent>
          </Card>
        </div>
      )}

      <div className="space-y-3">
        <h2 className="text-sm font-semibold text-[var(--fg)]">
          {isBuyer
            ? `Active Team Limits (${ownedMandates.length})`
            : `Limits Assigned to You (${assignedMandates.length})`}
        </h2>

        {(isBuyer ? ownedMandates : assignedMandates).length === 0 ? (
          <Card className="p-6 text-sm text-[var(--muted)]">
            {isBuyer
              ? "No team spending limits added yet."
              : "No active spending limits have been assigned to this wallet."}
          </Card>
        ) : (
          <div className="space-y-3">
            {(isBuyer ? ownedMandates : assignedMandates).map((m) => (
              <Card
                key={m.id}
                data-testid={`mandate-row-${m.delegate_wallet}`}
                className="p-5 flex flex-wrap items-center justify-between gap-4"
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-sm font-semibold text-[var(--fg)]">
                      {isBuyer
                        ? `Delegate: ${shortHex(m.delegate_wallet, 8, 6)}`
                        : `Buyer: ${shortHex(m.buyer_wallet, 8, 6)}`}
                    </span>
                    <Badge
                      data-testid="mandate-status-badge"
                      variant={m.frozen ? "destructive" : "default"}
                    >
                      {m.frozen ? "Frozen" : "Active"}
                    </Badge>
                  </div>
                  <div className="font-mono text-xs text-[var(--muted)]">
                    Per tender {m.max_per_rfp} · Daily {m.daily_cap} · Total {m.total_cap} USD8
                  </div>
                </div>

                {isBuyer && m.buyer_wallet === wallet && (
                  <div className="flex flex-wrap gap-2">
                    {!m.frozen ? (
                      <>
                        <Button
                          type="button"
                          variant="destructive"
                          size="sm"
                          data-testid="mandate-freeze-btn"
                          disabled={busy}
                          onClick={() => handleToggleFreeze(m, true, false)}
                        >
                          <Power className="h-3.5 w-3.5" aria-hidden="true" />
                          Pause Access
                        </Button>
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          data-testid="mandate-recovery-freeze-btn"
                          disabled={busy}
                          onClick={() => handleToggleFreeze(m, true, true)}
                        >
                          Freeze with Recovery Key
                        </Button>
                      </>
                    ) : (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        data-testid="mandate-unfreeze-btn"
                        disabled={busy}
                        onClick={() => handleToggleFreeze(m, false, false)}
                      >
                        <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                        Resume Access
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      data-testid="mandate-revoke-btn"
                      disabled={busy}
                      onClick={() => handleRevoke(m)}
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      Remove
                    </Button>
                  </div>
                )}
              </Card>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
