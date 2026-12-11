import { useState } from "react";
import { Check, Copy, ShieldCheck, UserCircle2 } from "lucide-react";
import { shortHex } from "../lib/chain";
import { upsertProfile, type Profile } from "../lib/store";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "./ui/card";
import { Input } from "./ui/input";
import { Label } from "./ui/label";
import { Button } from "./ui/button";
import { Badge } from "./ui/badge";

interface ProfileViewProps {
  profile: Profile;
  onProfileUpdated: (next: Profile) => void;
}

const ROLE_CAPABILITIES: Record<Profile["role"], { title: string; items: string[] }> = {
  buyer: {
    title: "Buyer account permissions",
    items: [
      "Open new tenders with $0 locked upfront",
      "Unlock quotes, pick the winning vendor, and release payment",
      "Set team spending limits and freeze access anytime",
    ],
  },
  vendor: {
    title: "Vendor account permissions",
    items: [
      "Claim your verified vendor handle and payout wallet",
      "Submit private quotes on open tenders from buyers",
      "Unlock your quote and submit finished work for payment",
    ],
  },
  delegate: {
    title: "Team member (Delegate) permissions",
    items: [
      "Open and award tenders within the budget limits set by your buyer",
      "View your remaining spending limits (read-only)",
      "Automatically paused if the buyer freezes access",
    ],
  },
};

export function ProfileView({ profile, onProfileUpdated }: ProfileViewProps) {
  const [org, setOrg] = useState(profile.organization);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const initials = (profile.organization || "CO")
    .split(" ")
    .map((w) => w[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

  const roleLabel =
    profile.role === "buyer"
      ? "Buyer"
      : profile.role === "delegate"
      ? "Delegate"
      : profile.vendor_handle
      ? `Vendor (@${profile.vendor_handle})`
      : "Vendor";

  const caps = ROLE_CAPABILITIES[profile.role];

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!org.trim()) return;
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      const updated = await upsertProfile(profile.wallet_address, org.trim(), profile.role);
      onProfileUpdated(updated);
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save profile.");
    } finally {
      setSaving(false);
    }
  }

  function handleCopy() {
    navigator.clipboard?.writeText(profile.wallet_address).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-4">
        <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-[var(--accent)] text-lg font-bold text-[var(--accent-fg)]">
          {initials}
        </div>
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-2xl font-semibold tracking-tight text-[var(--fg)]">
              {profile.organization}
            </h1>
            <Badge data-testid="profile-role-badge">{roleLabel}</Badge>
          </div>
          <div className="flex items-center gap-2 text-xs text-[var(--muted)]">
            <span className="font-mono">{shortHex(profile.wallet_address, 10, 8)}</span>
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] hover:bg-[var(--surface-subtle)] hover:text-[var(--fg)] transition-colors"
            >
              {copied ? <Check className="h-3 w-3 text-[var(--accent)]" /> : <Copy className="h-3 w-3" />}
              {copied ? "Copied" : "Copy"}
            </button>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <Card className="lg:col-span-7">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <UserCircle2 className="h-4 w-4 text-[var(--accent)]" aria-hidden="true" />
              Account Details
            </CardTitle>
            <CardDescription>
              Your display name and connected wallet for this workspace.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSave} className="space-y-4">
              <div>
                <Label htmlFor="prof-org">Company or Display Name</Label>
                <Input
                  id="prof-org"
                  value={org}
                  onChange={(e) => setOrg(e.target.value)}
                  placeholder="Your company or display name"
                />
              </div>
              <div>
                <Label htmlFor="prof-wallet">Connected Wallet</Label>
                <Input id="prof-wallet" value={profile.wallet_address} disabled className="font-mono text-xs" />
              </div>
              {error && (
                <div role="alert" className="rounded-lg bg-[var(--danger-soft)] p-3 text-xs text-[var(--danger)]">
                  {error}
                </div>
              )}
              <div className="flex items-center gap-3 pt-1">
                <Button type="submit" disabled={saving}>
                  {saving ? "Saving..." : "Save Changes"}
                </Button>
                {saved && <span className="text-xs font-medium text-[var(--accent)]">Saved</span>}
              </div>
            </form>
          </CardContent>
        </Card>

        <Card className="lg:col-span-5">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-[var(--accent)]" aria-hidden="true" />
              {caps.title}
            </CardTitle>
            <CardDescription>
              Permissions are tied directly to your connected wallet.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="space-y-3 text-sm text-[var(--fg-body)]">
              {caps.items.map((item) => (
                <li key={item} className="flex items-start gap-2.5">
                  <Check className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent)]" aria-hidden="true" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
