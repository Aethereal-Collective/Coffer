import { useEffect, useState } from "react";
import { motion, AnimatePresence, MotionConfig } from "framer-motion";
import { CofferMark } from "./CofferMark";
import type { LegalDoc } from "./LegalModal";
import { AEVUM_EXPLORER_URL } from "../lib/chain";
import { getOnchainRfp } from "../lib/aevum";

interface LandingPageProps {
  dark: boolean;
  onToggleDark: () => void;
  onSignIn: () => void;
  onOpenLegal: (doc: LegalDoc) => void;
  onOpenCookiePrefs: () => void;
}

const EASE: [number, number, number, number] = [0.16, 1, 0.3, 1];

const RFP_STATUS_LABELS = ["Open", "Awarded", "Delivered", "Completed", "Cancelled", "Refunded"];

function formatUsd8(value: bigint): string {
  return `${(Number(value) / 1_000_000).toFixed(2)} USD8`;
}

const ACTOR_CARDS = [
  {
    id: "buyer",
    role: "Buyer Owner",
    tag: "Treasury control",
    bg: "#14232d",
    fg: "#f4f1ea",
    accent: "#e8c547",
    headline: "Zero lockup until a winner is verified.",
    actions: [
      "Publish tenders with a hard max budget cap",
      "Grant per-tender, 24h, and lifetime delegate caps",
      "Revoke delegates in one click or reclaim on missed SLA",
    ],
  },
  {
    id: "delegate",
    role: "Delegate",
    tag: "Scoped operator",
    bg: "#d4d9f5",
    fg: "#141414",
    accent: "#141414",
    headline: "Automates procurement inside strict ceilings.",
    actions: [
      "Opens tenders and settles winners within allowed caps",
      "Cannot bypass verified-vendor or expiry rules",
      "Halts immediately on owner revoke or emergency freeze",
    ],
  },
  {
    id: "vendor",
    role: "Vendor",
    tag: "Verified contractor",
    bg: "#c8e4d8",
    fg: "#141414",
    accent: "#141414",
    headline: "Competes privately, gets paid on delivery.",
    actions: [
      "Registers a unique lowercase handle (anti-lookalike)",
      "Recovers 100% of bid deposit if honest and outbid",
      "Auto-claims payout if buyer stays silent past 48h review",
    ],
  },
  {
    id: "backup",
    role: "Backup Guardian",
    tag: "Offline recovery",
    bg: "#f4d5b6",
    fg: "#141414",
    accent: "#141414",
    headline: "Freezes spending without the primary wallet.",
    actions: [
      "Holds one-time offline recovery signatures",
      "Freezes compromised mandates immediately",
      "Seals finalized tender awards independently",
    ],
  },
];

const COMPARISON_ROWS = [
  {
    topic: "Quote privacy",
    openWay: "Visible to every rival; last bidder undercuts by $1",
    cofferWay: "Sealed behind a hash until the deadline closes",
  },
  {
    topic: "Capital efficiency",
    openWay: "Full max budget locked in escrow from day one",
    cofferWay: "$0.00 locked during bidding; exact winning bid pulled",
  },
  {
    topic: "Budget enforcement",
    openWay: "Manual review prone to over-budget slips",
    cofferWay: "Bids above max budget rejected automatically on reveal",
  },
  {
    topic: "Payout security",
    openWay: "Instant address swaps enable invoice hijacking",
    cofferWay: "Verified handles + 24-hour public payout cooldown",
  },
  {
    topic: "Delivery SLA",
    openWay: "Slow disputes when either party disappears",
    cofferWay: "Buyer reclaims on missed deadline; vendor auto-claims after 48h",
  },
];

const SAFEGUARD_MARQUEE = [
  { label: "Quote privacy", title: "Sealed until the reveal deadline", value: "commit-reveal", color: "#e8c547" },
  { label: "Capital", title: "Buyer balance during bidding", value: "$0.00 locked", color: "#c8e4d8" },
  { label: "Security", title: "Payout wallet change delay", value: "24h cooldown", color: "#d4d9f5" },
  { label: "SLA", title: "Silent-buyer vendor release", value: "48h window", color: "#f5c6c6" },
  { label: "Anti-Spam", title: "Honest losing vendor bond", value: "100% refunded", color: "#f4d5b6" },
];

const FAQS = [
  {
    q: "How much does Coffer cost to use?",
    a: "There is no monthly subscription and no fee to open tenders or submit bids. Coffer charges a flat 0.50% protocol fee only when a tender completes and payment is released to the winning vendor.",
  },
  {
    q: "Does Coffer hold our treasury balance while a tender is open?",
    a: "No. Your funds remain in your own account during both commit and reveal. Only the exact winning bid amount moves into delivery escrow once a valid winner is selected.",
  },
  {
    q: "Why do vendors lock a small refundable deposit when bidding?",
    a: "The refundable deposit stops spam and non-reveal griefing. Honest vendors who reveal before the deadline withdraw 100% of their deposit if outbid; unrevealed bids forfeit the deposit to the buyer.",
  },
  {
    q: "What happens if a vendor submits a quote above our budget cap?",
    a: "Any revealed quote exceeding your maximum budget is rejected automatically and logged. It can never be awarded or settled.",
  },
  {
    q: "What if a winning vendor misses delivery, or a buyer goes silent?",
    a: "If delivery is missed past the deadline, the buyer reclaims 100% of escrow plus the vendor deposit. If work is delivered and the buyer stays silent past the 48-hour review window, the vendor can trigger automatic payout release.",
  },
  {
    q: "How does the offline emergency freeze work?",
    a: "Treasury owners anchor a one-time backup recovery key onto their delegate mandate. If the primary signing device is lost or compromised, submitting a valid recovery signature freezes all spending immediately without needing the primary wallet.",
  },
];

function LiveTenderProof() {
  const [rfp, setRfp] = useState<Awaited<ReturnType<typeof getOnchainRfp>>>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    getOnchainRfp(1n)
      .then((result) => {
        if (!cancelled) setRfp(result);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const statusLabel = rfp ? RFP_STATUS_LABELS[rfp.status] ?? "Unknown" : "";
  const savings = rfp && rfp.winningBid > 0n ? rfp.maxBudget - rfp.winningBid : 0n;
  const hasWinner =
    rfp != null &&
    rfp.winningVendor !== "0x0000000000000000000000000000000000000000";

  return (
    <motion.div
      initial={{ opacity: 0, y: 26 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.8, delay: 0.52, ease: EASE }}
      className="mx-auto mt-14 max-w-[980px] overflow-hidden rounded-[32px] bg-[#13171d] ring-1 ring-[#f4f1ea]/10 shadow-card text-left"
    >
      <div className="p-6 md:p-8 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="font-mono text-[11px] uppercase tracking-wider text-[#a3a198]">
              Live on QDay Aevum Testnet · Chain 44005
            </div>
            <div className="mt-1 text-xl font-extrabold tracking-[-0.03em] text-[#f4f1ea]">
              {loading ? "Reading on-chain state..." : rfp ? rfp.title : "On-chain tender proof"}
            </div>
          </div>
          {rfp && (
            <span className="chip bg-[#e8c547] text-[#141414] font-mono">
              RFP #{String(rfp.id)} · {statusLabel}
            </span>
          )}
        </div>

        {rfp ? (
          <>
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              <div className="rounded-[16px] bg-[#c8e4d8] p-4 text-[#141414]">
                <div className="font-mono text-[10px] font-bold uppercase tracking-wider opacity-75">
                  Max Budget
                </div>
                <div className="mt-2 font-mono text-xl font-extrabold tabular-nums">
                  {formatUsd8(rfp.maxBudget)}
                </div>
                <div className="mt-0.5 text-[11px] font-medium opacity-80">Hard ceiling</div>
              </div>

              <div className="rounded-[16px] bg-[#f4d5b6] p-4 text-[#141414]">
                <div className="font-mono text-[10px] font-bold uppercase tracking-wider opacity-75">
                  Winning Bid
                </div>
                <div className="mt-2 font-mono text-xl font-extrabold tabular-nums">
                  {rfp.winningBid > 0n ? formatUsd8(rfp.winningBid) : "—"}
                </div>
                <div className="mt-0.5 text-[11px] font-medium opacity-80">
                  {hasWinner ? "Lowest valid bid" : "Not awarded"}
                </div>
              </div>

              <div className="rounded-[16px] bg-[#d4d9f5] p-4 text-[#141414]">
                <div className="font-mono text-[10px] font-bold uppercase tracking-wider opacity-75">
                  Sealed Commits
                </div>
                <div className="mt-2 font-mono text-xl font-extrabold tabular-nums">
                  {rfp.commitCount}
                </div>
                <div className="mt-0.5 text-[11px] font-medium opacity-80">
                  {rfp.revealCount} revealed
                </div>
              </div>

              <div className="rounded-[16px] bg-[#f5c6c6] p-4 text-[#141414]">
                <div className="font-mono text-[10px] font-bold uppercase tracking-wider opacity-75">
                  Buyer Savings
                </div>
                <div className="mt-2 font-mono text-xl font-extrabold tabular-nums">
                  {rfp.winningBid > 0n ? formatUsd8(savings) : "—"}
                </div>
                <div className="mt-0.5 text-[11px] font-medium opacity-80">Max minus winner</div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs">
              <a
                href={`${AEVUM_EXPLORER_URL}/address/0xD91406FC2B55259DaAB44763ce51b38E3783dD7B`}
                target="_blank"
                rel="noreferrer"
                className="font-mono text-[#e8c547] hover:underline"
              >
                View SilentTender contract
              </a>
              {hasWinner && (
                <a
                  href={`${AEVUM_EXPLORER_URL}/address/${rfp.winningVendor}`}
                  target="_blank"
                  rel="noreferrer"
                  className="font-mono text-[#a3a198] hover:text-[#f4f1ea]"
                >
                  Winner {rfp.winningVendor.slice(0, 6)}...{rfp.winningVendor.slice(-4)}
                </a>
              )}
            </div>
          </>
        ) : (
          <div className="rounded-2xl border border-[#f4f1ea]/10 bg-[#0f0f0f] p-6 text-sm text-[#a3a198]">
            {loading
              ? "Fetching live data from the QDay Aevum RPC..."
              : "No live tender found at RFP #1 yet. Open a tender in the workspace to create real on-chain data."}
          </div>
        )}
      </div>
    </motion.div>
  );
}

export function LandingPage({
  dark,
  onToggleDark,
  onSignIn,
  onOpenLegal,
  onOpenCookiePrefs,
}: LandingPageProps) {
  const [showSplash, setShowSplash] = useState(true);
  const [menuOpen, setMenuOpen] = useState(false);
  const [openFaq, setOpenFaq] = useState<number | null>(0);

  useEffect(() => {
    const t = window.setTimeout(() => setShowSplash(false), 1500);
    return () => window.clearTimeout(t);
  }, []);

  return (
    <MotionConfig reducedMotion="user">
      <div className="min-h-screen">
        {/* Splash Curtain */}
        {showSplash && (
          <div className="curtain fixed inset-0 z-[100] flex items-center justify-center bg-[#0b0d10] text-[#f4f1ea] pointer-events-none">
            <motion.div
              initial={{ opacity: 0, scale: 0.92 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ duration: 0.45, ease: EASE }}
              className="flex items-center gap-3"
            >
              <CofferMark className="h-9 w-9 text-[#e8c547]" />
              <span className="text-3xl font-extrabold tracking-[-0.04em]">coffer</span>
            </motion.div>
          </div>
        )}

        {/* Fixed Top Header */}
        <header className="fixed inset-x-0 top-0 z-50 bg-[hsl(var(--background)/0.84)] text-[hsl(var(--foreground))] backdrop-blur-md border-b border-[hsl(var(--border-hsl)/0.5)]">
          <div className="wrap flex h-[72px] items-center justify-between">
            <a href="#top" className="flex items-center gap-2.5">
              <span className="flex h-7 w-7 items-center justify-center rounded-full bg-[#e8c547] text-[#141414]">
                <CofferMark className="h-4 w-4" />
              </span>
              <span className="text-[19px] font-extrabold tracking-[-0.03em]">coffer</span>
            </a>

            <button
              type="button"
              onClick={() => setMenuOpen((o) => !o)}
              className="inline-flex min-h-9 items-center gap-2.5 rounded-full px-4 py-2 text-[14px] font-semibold ring-1 ring-current/20 hover:bg-current/5 transition-colors"
            >
              <span>{menuOpen ? "Close" : "Menu"}</span>
              <span className="flex flex-col gap-1">
                <span
                  className={`block h-[1.5px] w-3.5 bg-current transition-transform duration-200 ${
                    menuOpen ? "translate-y-[2.75px] rotate-45" : ""
                  }`}
                />
                <span
                  className={`block h-[1.5px] w-3.5 bg-current transition-transform duration-200 ${
                    menuOpen ? "-translate-y-[2.75px] -rotate-45" : ""
                  }`}
                />
              </span>
            </button>

            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={onToggleDark}
                className="hidden sm:inline-flex min-h-9 items-center rounded-full px-3.5 py-1.5 font-mono text-xs font-medium ring-1 ring-current/15 hover:bg-current/5 transition-colors"
              >
                {dark ? "Light" : "Dark"}
              </button>
              <button
                type="button"
                onClick={onSignIn}
                className="hidden sm:inline-flex text-[14px] font-semibold opacity-80 hover:opacity-100 px-2"
              >
                Sign in
              </button>
              <button type="button" onClick={onSignIn} className="btn btn-primary py-2 px-4 text-[13.5px]">
                Get started
              </button>
            </div>
          </div>
        </header>

        {/* Floating Menu Drawer */}
        <AnimatePresence>
          {menuOpen && (
            <>
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                onClick={() => setMenuOpen(false)}
                className="fixed inset-0 z-40 bg-black/45 backdrop-blur-sm"
              />
              <motion.div
                initial={{ opacity: 0, y: -24 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -20 }}
                transition={{ duration: 0.35, ease: EASE }}
                className="fixed left-1/2 top-[72px] z-50 w-[min(92vw,880px)] -translate-x-1/2 rounded-b-[32px] bg-[hsl(var(--popover))] text-[hsl(var(--foreground))] p-6 md:p-8 shadow-card border border-t-0 border-[hsl(var(--border-hsl))]"
              >
                <div className="grid gap-8 md:grid-cols-[1.2fr_1fr]">
                  <nav className="flex flex-col divide-y divide-[hsl(var(--border-hsl))]">
                    {[
                      { label: "Roles & Permissions", href: "#actors", num: "01" },
                      { label: "Open vs Sealed", href: "#compare", num: "02" },
                      { label: "Fees", href: "#fees", num: "03" },
                      { label: "FAQ", href: "#faq", num: "04" },
                    ].map((link) => (
                      <a
                        key={link.label}
                        href={link.href}
                        onClick={() => setMenuOpen(false)}
                        className="group flex items-center justify-between py-4 text-2xl font-bold tracking-[-0.03em] transition-transform hover:translate-x-2"
                      >
                        <span>{link.label}</span>
                        <span className="font-mono text-xs opacity-45 group-hover:opacity-100">
                          {link.num}
                        </span>
                      </a>
                    ))}
                  </nav>

                  <div className="flex flex-col justify-between rounded-[22px] bg-[#14232d] p-6 text-[#f4f1ea]">
                    <div className="flex items-center justify-between">
                      <span className="chip bg-[#e8c547] text-[#141414]">0.50% fee</span>
                      <span className="font-mono text-xs opacity-70">$0 upfront</span>
                    </div>
                    <div className="my-6 text-2xl font-extrabold tracking-[-0.03em]">
                      Sealed quotes, automatic delivery settlement.
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        onSignIn();
                      }}
                      className="btn btn-primary w-full"
                    >
                      Open workspace
                    </button>
                  </div>
                </div>
              </motion.div>
            </>
          )}
        </AnimatePresence>

        {/* HERO */}
        <section
          id="top"
          data-tone="dark"
          className="relative overflow-hidden pb-20 pt-[132px] md:pb-28 md:pt-[160px]"
        >
          <div className="wrap relative z-10 text-center">
            <h1 className="mx-auto max-w-[15ch] text-[clamp(2.8rem,7.8vw,6.4rem)] font-extrabold leading-[0.95] tracking-[-0.05em]">
              {["Sealed", "quotes,"].map((w, i) => (
                <span key={w} className="inline-block overflow-hidden mr-[0.22em]">
                  <motion.span
                    initial={{ y: "110%" }}
                    animate={{ y: "0%" }}
                    transition={{ duration: 0.8, delay: 0.12 + i * 0.08, ease: EASE }}
                    className="inline-block"
                  >
                    {w}
                  </motion.span>
                </span>
              ))}
              {["fair", "market", "price."].map((w, i) => (
                <span key={w} className="inline-block overflow-hidden mr-[0.22em] text-[#d4d9f5]">
                  <motion.span
                    initial={{ y: "110%" }}
                    animate={{ y: "0%" }}
                    transition={{ duration: 0.8, delay: 0.28 + i * 0.07, ease: EASE }}
                    className="inline-block"
                  >
                    {w}
                  </motion.span>
                </span>
              ))}
            </h1>

            <motion.p
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.7, delay: 0.42, ease: EASE }}
              className="mx-auto mt-6 max-w-[48ch] text-[16px] leading-relaxed text-[#a3a198] md:text-[19px]"
            >
              Open procurement tenders with zero upfront lockup, collect private vendor quotes, and
              settle the lowest valid bid automatically upon delivery.
            </motion.p>

            <motion.div
              initial={{ opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.65, delay: 0.5, ease: EASE }}
              className="mt-8 flex flex-wrap items-center justify-center gap-3"
            >
              <button type="button" onClick={onSignIn} className="btn btn-primary px-7 py-3.5">
                Open workspace
              </button>
              <a href="#actors" className="btn btn-ghost-light px-7 py-3.5">
                See roles &amp; rules
              </a>
            </motion.div>

            {/* Live on-chain tender proof, read directly from QDay Aevum */}
            <LiveTenderProof />
          </div>
        </section>

        {/* SPLIT-CONTRAST STATEMENT */}
        <section data-tone="dark" className="pb-24 pt-4 md:pb-32">
          <div className="wrap text-center">
            <motion.p
              initial={{ opacity: 0, y: 16 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.4 }}
              transition={{ duration: 0.7, ease: EASE }}
              className="mx-auto max-w-[23ch] text-[clamp(1.7rem,4.2vw,3.4rem)] font-bold leading-[1.12] tracking-[-0.03em]"
            >
              Open RFPs leak your price floor before bidding ends.{" "}
              <span className="text-[#a3a198]">
                Coffer seals every quote until reveal, then settles only the lowest valid bid.
              </span>
            </motion.p>
          </div>
        </section>

        {/* ACTORS & PERMISSIONS DECK (4 ORIGINAL KINETIC ROLE CARDS) */}
        <section id="actors" data-tone="light" className="py-24 md:py-32">
          <div className="wrap">
            <div className="max-w-2xl">
              <h2 className="text-[clamp(2rem,4.5vw,3.6rem)] font-extrabold leading-[1] tracking-[-0.04em]">
                Four actors.{" "}
                <span className="text-[hsl(var(--muted-fg-hsl))]">Zero ambiguity.</span>
              </h2>
            </div>

            <div className="mt-12 grid gap-5 md:grid-cols-2">
              {ACTOR_CARDS.map((card, i) => (
                <motion.div
                  key={card.id}
                  initial={{ opacity: 0, y: 20 }}
                  whileInView={{ opacity: 1, y: 0 }}
                  viewport={{ once: true, amount: 0.25 }}
                  transition={{ duration: 0.55, delay: i * 0.06, ease: EASE }}
                  style={{ backgroundColor: card.bg, color: card.fg }}
                  className="rounded-[28px] p-7 md:p-8 shadow-card transition-transform duration-300 hover:-translate-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs font-bold uppercase tracking-wider opacity-80">
                      0{i + 1} · {card.role}
                    </span>
                    <span className="chip bg-black/15 backdrop-blur-xs font-mono">
                      {card.tag}
                    </span>
                  </div>

                  <h3 className="mt-5 text-2xl font-extrabold leading-tight tracking-[-0.03em]">
                    {card.headline}
                  </h3>

                  <ul className="mt-6 space-y-2.5 border-t border-current/15 pt-5 text-sm font-medium opacity-90">
                    {card.actions.map((a) => (
                      <li key={a}>{a}</li>
                    ))}
                  </ul>
                </motion.div>
              ))}
            </div>
          </div>
        </section>

        {/* OPEN RFP VS COFFER SEALED TENDER COMPARISON */}
        <section id="compare" data-tone="light" className="pb-24 pt-4">
          <div className="wrap">
            <div className="overflow-hidden rounded-[32px] bg-[hsl(var(--card))] ring-1 ring-[hsl(var(--border-hsl))] shadow-card">
              <div className="border-b border-[hsl(var(--border-hsl))] p-6 md:p-8">
                <h2 className="text-2xl font-extrabold tracking-[-0.03em] md:text-3xl">
                  Traditional Open RFP vs. Coffer Sealed Tender
                </h2>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-[hsl(var(--border-hsl))] font-mono text-xs text-[hsl(var(--muted-fg-hsl))]">
                      <th className="px-6 py-4 font-medium">Dimension</th>
                      <th className="px-6 py-4 font-medium">Traditional Open RFP</th>
                      <th className="px-6 py-4 font-bold text-[hsl(var(--foreground))]">Coffer Sealed Tender</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[hsl(var(--border-hsl))]">
                    {COMPARISON_ROWS.map((row) => (
                      <tr key={row.topic} className="hover:bg-[hsl(var(--muted-hsl)/0.45)] transition-colors">
                        <td className="px-6 py-4 font-bold">{row.topic}</td>
                        <td className="px-6 py-4 text-[hsl(var(--muted-fg-hsl))]">{row.openWay}</td>
                        <td className="px-6 py-4 font-medium">{row.cofferWay}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </section>

        {/* REAL PROTOCOL SAFEGUARDS MARQUEE */}
        <section data-tone="dark" className="overflow-hidden py-24 md:py-28">
          <div className="wrap mb-10 flex flex-wrap items-end justify-between gap-4">
            <h2 className="text-[clamp(2rem,4.5vw,3.4rem)] font-extrabold leading-[1] tracking-[-0.04em]">
              Enforced in code.
            </h2>
            <p className="max-w-sm text-sm text-[#a3a198]">
              Hover any card to pause. Every safeguard below is enforced automatically on every tender.
            </p>
          </div>

          <div
            style={{
              maskImage: "linear-gradient(90deg, transparent, #000 6%, #000 94%, transparent)",
              WebkitMaskImage: "linear-gradient(90deg, transparent, #000 6%, #000 94%, transparent)",
            }}
          >
            <div className="marquee gap-4 px-4">
              {[...SAFEGUARD_MARQUEE, ...SAFEGUARD_MARQUEE].map((item, idx) => (
                <div
                  key={`${item.title}-${idx}`}
                  className="w-[310px] shrink-0 rounded-[24px] bg-[#13171d] p-6 ring-1 ring-[#f4f1ea]/10"
                >
                  <div className="flex items-center justify-between">
                    <span className="chip bg-[#f4f1ea]/10 text-[#f4f1ea]">{item.label}</span>
                    <span
                      style={{ color: item.color }}
                      className="font-mono text-xs font-bold tabular-nums"
                    >
                      {item.value}
                    </span>
                  </div>
                  <div className="mt-5 text-lg font-bold text-[#f4f1ea]">{item.title}</div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* HONEST FEE MODEL */}
        <section id="fees" data-tone="light" className="py-24 md:py-28">
          <div className="wrap">
            <div className="text-center">
              <h2 className="text-[clamp(2rem,4.5vw,3.6rem)] font-extrabold leading-[1] tracking-[-0.04em]">
                No subscriptions.{" "}
                <span className="text-[hsl(var(--muted-fg-hsl))]">Pay only on delivery.</span>
              </h2>
            </div>

            <div className="mx-auto mt-12 grid max-w-[960px] gap-4 md:grid-cols-[1.4fr_1fr]">
              <div className="relative rounded-[32px] bg-[#0b0d10] p-8 md:p-10 text-[#f4f1ea]">
                <span className="chip absolute -top-3 right-8 bg-[#e8c547] text-[#141414]">
                  Pay on completion
                </span>
                <div className="text-sm font-semibold text-[#a3a198]">Protocol Settlement Fee</div>
                <div className="mt-3 flex items-baseline gap-2">
                  <span className="font-mono text-5xl font-extrabold tabular-nums">0.50%</span>
                  <span className="text-sm text-[#a3a198]">flat on completed payout</span>
                </div>

                <ul className="mt-6 space-y-3 border-t border-[#f4f1ea]/10 pt-6 text-sm text-[#f4f1ea]/85">
                  <li>$0 monthly fee and $0 to open tenders</li>
                  <li>$0 charged if cancelled or if zero valid bids remain</li>
                  <li>100% of honest losing vendor deposits refunded</li>
                  <li>99.5% of winning bid released directly to vendor on delivery</li>
                </ul>

                <button type="button" onClick={onSignIn} className="btn btn-primary mt-8 w-full py-3.5">
                  Open workspace
                </button>
              </div>

              <div className="flex flex-col rounded-[32px] bg-[hsl(var(--card))] p-8 ring-1 ring-[hsl(var(--border-hsl))]">
                <div className="text-sm font-semibold text-[hsl(var(--muted-fg-hsl))]">
                  Upfront Capital Lockup
                </div>
                <div className="mt-3 flex items-baseline gap-2">
                  <span className="font-mono text-5xl font-extrabold tabular-nums">$0</span>
                  <span className="text-sm text-[hsl(var(--muted-fg-hsl))]">locked while bidding</span>
                </div>
                <p className="mt-5 text-sm leading-relaxed text-[hsl(var(--muted-fg-hsl))]">
                  Keep funds in your own account until a winning quote is verified and delivery
                  begins. Honest outbid vendors withdraw 100% of their deposit.
                </p>
                <button type="button" onClick={onSignIn} className="btn btn-ghost mt-auto w-full py-3.5">
                  Sign in now
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* FAQ ACCORDION */}
        <section id="faq" data-tone="light" className="pb-24 pt-4">
          <div className="wrap grid grid-cols-1 gap-10 border-t border-[hsl(var(--border-hsl))] pt-14 lg:grid-cols-12">
            <div className="lg:col-span-4">
              <h2 className="text-3xl font-extrabold tracking-[-0.03em]">
                Frequently asked questions
              </h2>
            </div>

            <div className="divide-y divide-[hsl(var(--border-hsl))] border-y border-[hsl(var(--border-hsl))] lg:col-span-8">
              {FAQS.map((item, idx) => {
                const open = openFaq === idx;
                return (
                  <div key={item.q}>
                    <button
                      type="button"
                      onClick={() => setOpenFaq(open ? null : idx)}
                      className="flex w-full items-center justify-between gap-4 py-5 text-left text-base font-semibold transition-colors hover:opacity-80"
                    >
                      <span>{item.q}</span>
                      <span className="font-mono text-lg opacity-60">{open ? "-" : "+"}</span>
                    </button>
                    <AnimatePresence initial={false}>
                      {open && (
                        <motion.div
                          initial={{ height: 0, opacity: 0 }}
                          animate={{ height: "auto", opacity: 1 }}
                          exit={{ height: 0, opacity: 0 }}
                          transition={{ duration: 0.25, ease: EASE }}
                          className="overflow-hidden"
                        >
                          <p className="pb-5 text-sm leading-relaxed text-[hsl(var(--muted-fg-hsl))]">
                            {item.a}
                          </p>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* FOOTER + LEGAL + COOKIE PREFERENCES + GIANT WATERMARK */}
        <footer data-tone="dark" className="relative overflow-hidden pt-20 md:pt-28">
          <div className="wrap">
            <div className="grid gap-12 md:grid-cols-12">
              <div className="md:col-span-6 space-y-4">
                <h2 className="text-3xl font-extrabold tracking-[-0.04em]">
                  Run your next tender with sealed quotes.
                </h2>
                <p className="max-w-md text-sm text-[#a3a198]">
                  Sign in to open tenders, review sealed quotes, and release payouts. No monthly
                  plans, zero upfront capital lockup.
                </p>
                <div className="pt-2">
                  <button type="button" onClick={onSignIn} className="btn btn-primary px-6 py-3">
                    Open workspace
                  </button>
                </div>
              </div>

              <div className="space-y-2.5 text-sm md:col-span-3">
                <div className="font-semibold text-[#f4f1ea]">Product</div>
                <a href="#actors" className="block text-[#a3a198] hover:text-[#e8c547]">Roles &amp; Permissions</a>
                <a href="#compare" className="block text-[#a3a198] hover:text-[#e8c547]">Open vs Sealed</a>
                <a href="#fees" className="block text-[#a3a198] hover:text-[#e8c547]">Fees</a>
                <a href="#faq" className="block text-[#a3a198] hover:text-[#e8c547]">FAQ</a>
                <a href="/docs/" className="block text-[#a3a198] hover:text-[#e8c547]">Docs</a>
              </div>

              <div className="space-y-2.5 text-sm md:col-span-3">
                <div className="font-semibold text-[#f4f1ea]">Legal &amp; Privacy</div>
                <button
                  type="button"
                  onClick={() => onOpenLegal("terms")}
                  className="block text-left text-[#a3a198] hover:text-[#e8c547]"
                >
                  Terms &amp; Conditions
                </button>
                <button
                  type="button"
                  onClick={() => onOpenLegal("privacy")}
                  className="block text-left text-[#a3a198] hover:text-[#e8c547]"
                >
                  Privacy Policy
                </button>
                <button
                  type="button"
                  onClick={() => onOpenLegal("cookies")}
                  className="block text-left text-[#a3a198] hover:text-[#e8c547]"
                >
                  Cookie Policy
                </button>
                <button
                  type="button"
                  onClick={onOpenCookiePrefs}
                  className="block text-left text-[#a3a198] hover:text-[#e8c547]"
                >
                  Cookie Preferences
                </button>
              </div>
            </div>

            <div
              style={{
                maskImage: "linear-gradient(#000 60%, transparent)",
                WebkitMaskImage: "linear-gradient(#000 60%, transparent)",
              }}
              className="mt-16 select-none text-center text-[clamp(5rem,22vw,19rem)] font-extrabold leading-[0.8] tracking-[-0.05em] text-[#f4f1ea]/[0.08]"
            >
              coffer
            </div>

            <div className="mt-8 flex flex-wrap items-center justify-between gap-4 border-t border-[#f4f1ea]/10 py-6 text-[12.5px] text-[#a3a198]">
              <div className="flex items-center gap-2">
                <CofferMark className="h-4 w-4 text-[#e8c547]" />
                <span>© 2026 Coffer</span>
              </div>
              <div className="flex flex-wrap gap-5">
                <button type="button" onClick={() => onOpenLegal("terms")} className="hover:text-[#f4f1ea]">
                  Terms
                </button>
                <button type="button" onClick={() => onOpenLegal("privacy")} className="hover:text-[#f4f1ea]">
                  Privacy
                </button>
                <button type="button" onClick={onOpenCookiePrefs} className="hover:text-[#f4f1ea]">
                  Cookies
                </button>
              </div>
            </div>
          </div>
        </footer>
      </div>
    </MotionConfig>
  );
}
