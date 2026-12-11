import { useEffect, useState } from "react";
import { ExternalLink, RefreshCw } from "lucide-react";
import { AEVUM_EXPLORER_URL, shortHex } from "../lib/chain";
import { fetchActivityLogs, type ActivityLog } from "../lib/store";
import { Card } from "./ui/card";
import { Button } from "./ui/button";
import { Badge } from "./ui/badge";
import { Skeleton } from "./ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "./ui/table";

interface AuditLedgerProps {
  walletAddress: string;
}

const ACTION_LABELS: Record<string, string> = {
  "tender.created": "Tender Opened",
  "tender.reveal_opened": "Quotes Unlocked",
  "tender.awarded": "Winner Selected",
  "tender.delivered": "Work Delivered",
  "tender.completed": "Payout Released",
  "bid.committed": "Private Quote Sent",
  "bid.revealed": "Quote Unlocked",
  "bid.rejected_over_budget": "Over Budget Rejected",
  "vendor.registered": "Vendor Verified",
  "vendor.payout_queued": "Payout Queued",
  "vendor.payout_updated": "Payout Updated",
  "mandate.saved": "Limit Updated",
  "mandate.frozen": "Access Frozen",
  "mandate.unfrozen": "Access Resumed",
  "mandate.revoked": "Limit Removed",
};

export function AuditLedger({ walletAddress }: AuditLedgerProps) {
  const [logs, setLogs] = useState<ActivityLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const rows = await fetchActivityLogs(walletAddress);
      setLogs(rows);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load activity.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, [walletAddress]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[var(--fg)]">Activity</h1>
          <p className="mt-1 text-sm text-[var(--muted)]">
            History of tenders, quotes, spending limits, and payouts.
          </p>
        </div>

        <Button type="button" variant="outline" size="sm" onClick={load} disabled={loading}>
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
          Refresh
        </Button>
      </div>

      {error && (
        <div role="alert" className="rounded-lg bg-[var(--danger-soft)] p-3 text-xs text-[var(--danger)]">
          {error}
        </div>
      )}

      <Card className="overflow-hidden">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Event</TableHead>
              <TableHead>Details</TableHead>
              <TableHead>Account</TableHead>
              <TableHead>Receipt</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading ? (
              Array.from({ length: 6 }).map((_, i) => (
                <TableRow key={i}>
                  <TableCell><Skeleton className="h-5 w-28" /></TableCell>
                  <TableCell><Skeleton className="h-4 w-72" /></TableCell>
                  <TableCell><Skeleton className="h-4 w-24" /></TableCell>
                  <TableCell><Skeleton className="h-4 w-16" /></TableCell>
                </TableRow>
              ))
            ) : logs.length === 0 ? (
              <TableRow>
                <TableCell colSpan={4} className="py-10 text-center text-xs text-[var(--muted)]">
                  No activity recorded yet.
                </TableCell>
              </TableRow>
            ) : (
              logs.map((row) => (
                <TableRow key={row.id}>
                  <TableCell>
                    <Badge variant={row.action.includes("frozen") || row.action.includes("rejected") ? "destructive" : "default"}>
                      {ACTION_LABELS[row.action] ?? row.action}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-xs text-[var(--fg)]">{row.summary}</TableCell>
                  <TableCell className="font-mono text-xs text-[var(--muted)]">
                    {shortHex(row.actor_wallet, 6, 4)}
                  </TableCell>
                  <TableCell className="font-mono text-xs">
                    {row.tx_hash ? (
                      <a
                        href={`${AEVUM_EXPLORER_URL}/tx/${row.tx_hash}`}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-[var(--accent)] hover:underline"
                      >
                        View
                        <ExternalLink className="h-3 w-3" aria-hidden="true" />
                      </a>
                    ) : (
                      <span className="text-[var(--muted)]">Saved</span>
                    )}
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </Card>
    </div>
  );
}
