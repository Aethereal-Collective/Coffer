import { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { verifyMessage } from "viem";
import { Wallet, ArrowLeft, CheckCircle2 } from "lucide-react";
import { CofferMark } from "./CofferMark";
import { AEVUM_EXPLORER_URL, AEVUM_RPC_URL } from "../lib/chain";
import { fetchMandates, fetchProfile, upsertProfile, type Profile, type UserRole } from "../lib/store";
import { authenticateWallet } from "../lib/supabase";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "./ui/card";
import { Input } from "./ui/input";
import { Label } from "./ui/label";
import { Button } from "./ui/button";
import { Badge } from "./ui/badge";

export interface AuthSession {
  address: `0x${string}`;
  organization: string;
  method: "siwe-wallet";
  signature: `0x${string}`;
  nonce: string;
  signedAt: string;
  token: string;
  expiresAt: number;
}

interface AuthScreenProps {
  onBack: () => void;
  onAuthenticated: (session: AuthSession, profile: Profile) => void;
}

interface PendingWalletAuth {
  address: `0x${string}`;
  signature: `0x${string}`;
  nonce: string;
  signedAt: string;
  token: string;
  expiresAt: number;
  isPreAssignedDelegate: boolean;
}

function buildSignInMessage(address: string, nonce: string, issuedAt: string): string {
  return [
    "Sign in to Coffer",
    address,
    "",
    `URI: ${window.location.origin}`,
    `Nonce: ${nonce}`,
    `Issued At: ${issuedAt}`,
  ].join("\n");
}

function makeNonce(): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function AuthScreen({ onBack, onAuthenticated }: AuthScreenProps) {
  const [pending, setPending] = useState<PendingWalletAuth | null>(null);
  const [displayName, setDisplayName] = useState("");
  const [selectedRole, setSelectedRole] = useState<UserRole>("buyer");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");

  async function signInWithWallet() {
    setError("");
    setStatus("");
    const eth = (
      window as unknown as {
        ethereum?: { request: (a: { method: string; params?: unknown[] }) => Promise<unknown> };
      }
    ).ethereum;

    if (!eth) {
      setError("No browser wallet detected. Install MetaMask or a compatible wallet extension to sign in.");
      return;
    }

    setBusy(true);
    try {
      setStatus("Connecting wallet...");
      const accounts = (await eth.request({ method: "eth_requestAccounts" })) as `0x${string}`[];
      const rawAddress = accounts[0];
      if (!rawAddress) throw new Error("No wallet account returned.");

      try {
        await eth.request({ method: "wallet_switchEthereumChain", params: [{ chainId: "0xabe5" }] });
      } catch {
        try {
          await eth.request({
            method: "wallet_addEthereumChain",
            params: [
              {
                chainId: "0xabe5",
                chainName: "Coffer Network",
                nativeCurrency: { name: "tQDAY", symbol: "tQDAY", decimals: 18 },
                rpcUrls: [AEVUM_RPC_URL],
                blockExplorerUrls: [AEVUM_EXPLORER_URL],
              },
            ],
          });
        } catch {
          // Continue signing if network prompt is skipped
        }
      }

      const nonce = makeNonce();
      const issuedAt = new Date().toISOString();
      const message = buildSignInMessage(rawAddress, nonce, issuedAt);

      setStatus("Confirm sign-in in your wallet...");
      const signature = (await eth.request({
        method: "personal_sign",
        params: [message, rawAddress],
      })) as `0x${string}`;

      const valid = await verifyMessage({ address: rawAddress, message, signature });
      if (!valid) throw new Error("Signature verification failed.");

      const addr = rawAddress.toLowerCase() as `0x${string}`;
      setStatus("Verifying wallet with server...");
      const auth = await authenticateWallet({ address: addr, message, signature });

      setStatus("Checking account...");
      const existing = await fetchProfile(addr);

      // Returning user -> go straight into their account without asking for name/role again!
      if (existing) {
        onAuthenticated(
          {
            address: addr,
            organization: existing.organization,
            method: "siwe-wallet",
            signature,
            nonce,
            signedAt: issuedAt,
            token: auth.token,
            expiresAt: auth.expiresAt,
          },
          existing
        );
        return;
      }

      // First-time wallet -> check if already assigned as a Delegate by a Buyer
      const mandates = await fetchMandates(addr);
      const isDelegate = mandates.some((m) => m.delegate_wallet === addr);
      if (isDelegate) {
        setSelectedRole("delegate");
      }

      setPending({
        address: addr,
        signature,
        nonce,
        signedAt: issuedAt,
        token: auth.token,
        expiresAt: auth.expiresAt,
        isPreAssignedDelegate: isDelegate,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sign-in cancelled.");
    } finally {
      setBusy(false);
      setStatus("");
    }
  }

  async function completeOnboarding(e: React.FormEvent) {
    e.preventDefault();
    if (!pending) return;
    const cleanName = displayName.trim();
    if (!cleanName) {
      setError("Enter a company or display name.");
      return;
    }

    setBusy(true);
    setError("");
    try {
      const roleToSave: UserRole = pending.isPreAssignedDelegate ? "delegate" : selectedRole;
      const profile = await upsertProfile(pending.address, cleanName, roleToSave);
      onAuthenticated(
        {
          address: pending.address,
          organization: profile.organization,
          method: "siwe-wallet",
          signature: pending.signature,
          nonce: pending.nonce,
          signedAt: pending.signedAt,
          token: pending.token,
          expiresAt: pending.expiresAt,
        },
        profile
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not complete account setup.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--fg)] flex flex-col justify-center px-4 py-12">
      <div className="mx-auto w-full max-w-md space-y-5">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => (pending ? setPending(null) : onBack())}
          className="-ml-2"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back
        </Button>

        <AnimatePresence mode="wait">
          {!pending ? (
            <motion.div
              key="step-connect"
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            >
              <Card className="shadow-lg">
                <CardHeader className="space-y-3">
                  <div className="flex items-center gap-2 text-[var(--accent)]">
                    <CofferMark className="h-6 w-6" />
                    <span className="text-lg font-bold tracking-tight text-[var(--fg)]">Coffer</span>
                  </div>
                  <div>
                    <CardTitle className="text-2xl">Sign in</CardTitle>
                    <CardDescription className="mt-1">
                      Connect your wallet to continue. Returning accounts open automatically.
                    </CardDescription>
                  </div>
                </CardHeader>

                <CardContent className="space-y-4">
                  {status && (
                    <div className="rounded-lg bg-[var(--accent-soft)] px-3.5 py-2.5 text-xs font-medium text-[var(--accent)]">
                      {status}
                    </div>
                  )}
                  {error && (
                    <div
                      role="alert"
                      className="rounded-lg bg-[var(--danger-soft)] px-3.5 py-2.5 text-xs text-[var(--danger)]"
                    >
                      {error}
                    </div>
                  )}

                  <Button
                    type="button"
                    size="lg"
                    data-testid="wallet-signin-btn"
                    disabled={busy}
                    onClick={signInWithWallet}
                    className="w-full"
                  >
                    <Wallet className="h-4 w-4" aria-hidden="true" />
                    Continue with Wallet
                  </Button>
                </CardContent>
              </Card>
            </motion.div>
          ) : (
            <motion.div
              key="step-onboard"
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            >
              <Card className="shadow-lg">
                <CardHeader className="space-y-2">
                  <div className="flex items-center justify-between">
                    <Badge>First-time setup</Badge>
                    <span className="font-mono text-[11px] text-[var(--muted)]">
                      {pending.address.slice(0, 6)}...{pending.address.slice(-4)}
                    </span>
                  </div>
                  <CardTitle className="text-2xl">Set up your account</CardTitle>
                  <CardDescription>
                    This takes a few seconds and only happens once for your wallet.
                  </CardDescription>
                </CardHeader>

                <CardContent>
                  <form onSubmit={completeOnboarding} data-testid="onboarding-form" className="space-y-5">
                    <div>
                      <Label htmlFor="auth-org">Company or Display Name</Label>
                      <Input
                        id="auth-org"
                        type="text"
                        required
                        autoFocus
                        autoComplete="organization"
                        value={displayName}
                        onChange={(e) => setDisplayName(e.target.value)}
                        placeholder="e.g. Alpha Treasury or Beta Security"
                      />
                    </div>

                    {pending.isPreAssignedDelegate ? (
                      <div className="rounded-xl border border-[var(--accent)]/40 bg-[var(--accent-soft)] p-3.5 text-xs text-[var(--fg)] flex items-start gap-2.5">
                        <CheckCircle2 className="h-4 w-4 shrink-0 text-[var(--accent)] mt-0.5" aria-hidden="true" />
                        <div>
                          <div className="font-semibold">Delegate invite detected</div>
                          <div className="mt-0.5 text-[var(--muted)]">
                            A buyer has already assigned spending limits to this wallet.
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div>
                        <Label>Account Role</Label>
                        <div className="grid grid-cols-2 gap-2.5">
                          <button
                            type="button"
                            data-testid="role-buyer"
                            onClick={() => setSelectedRole("buyer")}
                            className={`rounded-xl border p-3 text-left transition-all cursor-pointer ${
                              selectedRole === "buyer"
                                ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--fg)]"
                                : "border-[var(--border)] bg-[var(--bg)] text-[var(--muted)] hover:text-[var(--fg)]"
                            }`}
                          >
                            <div className="text-xs font-semibold">Buyer</div>
                            <div className="mt-0.5 text-[11px] opacity-80">Open tenders &amp; pay winners</div>
                          </button>
                          <button
                            type="button"
                            data-testid="role-vendor"
                            onClick={() => setSelectedRole("vendor")}
                            className={`rounded-xl border p-3 text-left transition-all cursor-pointer ${
                              selectedRole === "vendor"
                                ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--fg)]"
                                : "border-[var(--border)] bg-[var(--bg)] text-[var(--muted)] hover:text-[var(--fg)]"
                            }`}
                          >
                            <div className="text-xs font-semibold">Vendor</div>
                            <div className="mt-0.5 text-[11px] opacity-80">Submit private quotes</div>
                          </button>
                        </div>
                      </div>
                    )}

                    {error && (
                      <div
                        role="alert"
                        className="rounded-lg bg-[var(--danger-soft)] px-3.5 py-2.5 text-xs text-[var(--danger)]"
                      >
                        {error}
                      </div>
                    )}

                    <Button
                      type="submit"
                      size="lg"
                      data-testid="onboarding-submit-btn"
                      disabled={busy}
                      className="w-full"
                    >
                      {busy ? "Creating account..." : "Complete Setup"}
                    </Button>
                  </form>
                </CardContent>
              </Card>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
