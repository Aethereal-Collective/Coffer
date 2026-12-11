import { useEffect, useState } from "react";
import { ShieldCheck, Search, Clock, Plus } from "lucide-react";
import { shortHex } from "../lib/chain";
import {
  executePayoutChangeOnchain,
  getRegistryOwner,
  getVendorOnchain,
  proposePayoutOnchain,
  registerVendorOnchain,
  setVendorVerifiedOnchain,
  type OnchainVendor,
} from "../lib/aevum";
import {
  fetchVendors,
  finalizePayoutChange,
  registerVendorHandle,
  requestPayoutChange,
  type Profile,
} from "../lib/store";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "./ui/card";
import { Input } from "./ui/input";
import { Label } from "./ui/label";
import { Button } from "./ui/button";
import { Badge } from "./ui/badge";
import { Skeleton } from "./ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "./ui/table";

interface VendorsDirectoryProps {
  profile: Profile;
  onProfileUpdated: (next: Profile) => void;
}

export function VendorsDirectory({ profile, onProfileUpdated }: VendorsDirectoryProps) {
  const [vendors, setVendors] = useState<Profile[]>([]);
  const [chainVendors, setChainVendors] = useState<Record<string, OnchainVendor | null>>({});
  const [registryOwner, setRegistryOwner] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [newHandle, setNewHandle] = useState("");
  const [payoutInput, setPayoutInput] = useState(profile.payout_wallet || profile.wallet_address);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const isVendor = profile.role === "vendor";
  const myOnchain = chainVendors[profile.wallet_address.toLowerCase()] ?? null;
  const payoutReadyAt =
    myOnchain && myOnchain.payoutChangeReadyAt > 0n
      ? Number(myOnchain.payoutChangeReadyAt)
      : profile.payout_unlock_at
      ? Math.floor(new Date(profile.payout_unlock_at).getTime() / 1000)
      : null;
  const payoutReady = payoutReadyAt !== null && Date.now() / 1000 >= payoutReadyAt;

  async function load() {
    setLoading(true);
    try {
      const list = await fetchVendors(profile.wallet_address);
      setVendors(list);
      const onchainEntries = await Promise.all(
        list.map(async (v) => {
          const vendor = await getVendorOnchain(v.wallet_address as `0x${string}`);
          return [v.wallet_address.toLowerCase(), vendor] as const;
        })
      );
      setChainVendors(Object.fromEntries(onchainEntries));
      const owner = await getRegistryOwner();
      setRegistryOwner(owner ? owner.toLowerCase() : null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load vendors.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, [profile.wallet_address]);

  const filtered = vendors.filter(
    (v) =>
      (v.vendor_handle || "").includes(query.toLowerCase()) ||
      v.wallet_address.toLowerCase().includes(query.toLowerCase())
  );

  async function handleRegister(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const cleanHandle = newHandle.trim().toLowerCase();
      const hash = await registerVendorOnchain({
        account: profile.wallet_address as `0x${string}`,
        handle: cleanHandle,
        agentCardURI: `https://silenttender.xyz/vendors/${cleanHandle}.json`,
      });
      const updated = await registerVendorHandle(
        profile.wallet_address,
        newHandle,
        payoutInput,
        hash
      );
      onProfileUpdated(updated);
      setNewHandle("");
      setNotice(`Registered @${updated.vendor_handle} on-chain. Awaiting registry verification.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not register handle.");
    } finally {
      setBusy(false);
    }
  }

  async function handlePayoutUpdate(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const hash = await proposePayoutOnchain({
        account: profile.wallet_address as `0x${string}`,
        payout: payoutInput.trim().toLowerCase() as `0x${string}`,
      });
      const updated = await requestPayoutChange(profile.wallet_address, payoutInput, hash);
      onProfileUpdated(updated);
      setNotice("Payout address change proposed on-chain with a 24-hour safety delay.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update payout wallet.");
    } finally {
      setBusy(false);
    }
  }

  async function handleFinalizePayout() {
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const hash = await executePayoutChangeOnchain({
        account: profile.wallet_address as `0x${string}`,
      });
      const updated = await finalizePayoutChange(profile.wallet_address, hash);
      onProfileUpdated(updated);
      setPayoutInput(updated.payout_wallet || updated.wallet_address);
      setNotice("Payout wallet change executed on-chain after the safety delay.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not finalize the payout wallet change.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSetVerified(vendor: Profile, verified: boolean) {
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      await setVendorVerifiedOnchain({
        account: profile.wallet_address as `0x${string}`,
        vendor: vendor.wallet_address as `0x${string}`,
        verified,
      });
      setNotice(
        `${verified ? "Verified" : "Unverified"} @${vendor.vendor_handle} on-chain.`
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update vendor verification.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-[var(--fg)]">Vendors</h1>
        <p className="mt-1 text-sm text-[var(--muted)]">
          {isVendor
            ? "Claim your vendor handle and manage where you receive payouts."
            : "Browse verified contractors before awarding a tender."}
        </p>
      </div>

      {isVendor && !profile.vendor_handle && (
        <Card>
          <CardHeader>
            <CardTitle>Claim your vendor handle</CardTitle>
            <CardDescription>
              Pick a unique lowercase handle so buyers can verify your identity.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form
              onSubmit={handleRegister}
              data-testid="vendor-register-form"
              className="grid grid-cols-1 gap-4 sm:grid-cols-12 items-end"
            >
              <div className="sm:col-span-5">
                <Label htmlFor="v-handle">Vendor Handle</Label>
                <Input
                  id="v-handle"
                  type="text"
                  data-testid="vendor-handle-input"
                  placeholder="e.g. delta-audit"
                  value={newHandle}
                  onChange={(e) => setNewHandle(e.target.value)}
                />
              </div>
              <div className="sm:col-span-5">
                <Label htmlFor="v-payout">Payout Address</Label>
                <Input
                  id="v-payout"
                  type="text"
                  placeholder="0x..."
                  value={payoutInput}
                  onChange={(e) => setPayoutInput(e.target.value)}
                  className="font-mono text-xs"
                />
              </div>
              <div className="sm:col-span-2">
                <Button
                  type="submit"
                  data-testid="vendor-register-submit"
                  disabled={busy}
                  className="w-full"
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  Register
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      {isVendor && profile.vendor_handle && (
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-[var(--accent)]" aria-hidden="true" />
                Your handle: <span className="font-mono">@{profile.vendor_handle}</span>
              </CardTitle>
              {profile.pending_payout_wallet && (
                <Badge>
                  <Clock className="h-3 w-3" aria-hidden="true" />
                  24h Safety Delay
                </Badge>
              )}
            </div>
            <CardDescription>
              Payout address changes take 24 hours to activate for security.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form
              onSubmit={handlePayoutUpdate}
              data-testid="vendor-payout-form"
              className="flex flex-col gap-3 sm:flex-row"
            >
              <Input
                type="text"
                value={payoutInput}
                onChange={(e) => setPayoutInput(e.target.value)}
                aria-label="Update payout wallet"
                className="flex-1 font-mono text-xs"
              />
              <Button type="submit" variant="outline" disabled={busy}>
                Update Payout (24h delay)
              </Button>
            </form>
            {profile.pending_payout_wallet && (
              <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg bg-[var(--surface-subtle)] px-3 py-2.5 text-xs">
                <span className="text-[var(--muted)]">
                  Pending payout:{" "}
                  <span className="font-mono text-[var(--fg)]">
                    {shortHex(profile.pending_payout_wallet, 8, 6)}
                  </span>
                  {payoutReadyAt !== null && !payoutReady && (
                    <> · unlocks {new Date(payoutReadyAt * 1000).toLocaleString()}</>
                  )}
                </span>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={busy || !payoutReady}
                  onClick={handleFinalizePayout}
                >
                  {payoutReady ? "Finalize on-chain" : "Cooldown active"}
                </Button>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-[var(--danger)]/30 bg-[var(--danger-soft)] px-4 py-3 text-xs text-[var(--danger)]"
        >
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-lg bg-[var(--accent-soft)] px-4 py-3 text-xs font-medium text-[var(--accent)]">
          {notice}
        </div>
      )}

      <div className="relative max-w-md">
        <Search
          className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--muted)]"
          aria-hidden="true"
        />
        <Input
          type="search"
          placeholder="Search vendor handle or address..."
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label="Search vendors"
          className="pl-10"
        />
      </div>

      <Card className="overflow-hidden">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Handle</TableHead>
              <TableHead>Payout Address</TableHead>
              <TableHead>Completed</TableHead>
              <TableHead>Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading ? (
              Array.from({ length: 4 }).map((_, i) => (
                <TableRow key={i}>
                  <TableCell><Skeleton className="h-4 w-32" /></TableCell>
                  <TableCell><Skeleton className="h-4 w-28" /></TableCell>
                  <TableCell><Skeleton className="h-4 w-16" /></TableCell>
                  <TableCell><Skeleton className="h-5 w-20" /></TableCell>
                </TableRow>
              ))
            ) : filtered.length === 0 ? (
              <TableRow>
                <TableCell colSpan={4} className="py-10 text-center text-xs text-[var(--muted)]">
                  No verified vendors registered yet.
                </TableCell>
              </TableRow>
            ) : (
              filtered.map((v) => {
                const chainVendor = chainVendors[v.wallet_address.toLowerCase()] ?? null;
                const payoutPending =
                  chainVendor != null &&
                  chainVendor.pendingPayoutWallet !== "0x0000000000000000000000000000000000000000";
                return (
                  <TableRow key={v.wallet_address}>
                    <TableCell className="font-mono font-semibold text-[var(--fg)]">
                      @{v.vendor_handle}
                      {v.wallet_address === profile.wallet_address && (
                        <Badge className="ml-2">You</Badge>
                      )}
                    </TableCell>
                    <TableCell className="font-mono text-xs text-[var(--muted)]">
                      {shortHex(
                        chainVendor?.payoutWallet || v.payout_wallet || v.wallet_address,
                        8,
                        6
                      )}
                    </TableCell>
                    <TableCell className="font-mono text-xs tabular-nums text-[var(--fg)]">
                      {chainVendor ? chainVendor.completedJobs : v.completed_jobs} jobs
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap items-center gap-2">
                        {payoutPending ? (
                          <Badge>
                            <Clock className="h-3 w-3" aria-hidden="true" />
                            Payout pending
                          </Badge>
                        ) : chainVendor?.verified ? (
                          <Badge>
                            <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                            Verified on-chain
                          </Badge>
                        ) : chainVendor ? (
                          <Badge variant="muted">Pending verification</Badge>
                        ) : (
                          <Badge variant="destructive">Not on-chain</Badge>
                        )}
                        {registryOwner === profile.wallet_address.toLowerCase() &&
                          chainVendor && (
                            <Button
                              type="button"
                              variant={chainVendor.verified ? "ghost" : "secondary"}
                              size="sm"
                              disabled={busy}
                              onClick={() => handleSetVerified(v, !chainVendor.verified)}
                            >
                              {chainVendor.verified ? "Revoke" : "Verify"}
                            </Button>
                          )}
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </Card>
    </div>
  );
}
