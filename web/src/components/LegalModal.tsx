import { motion, AnimatePresence } from "framer-motion";

export type LegalDoc = "terms" | "privacy" | "cookies" | null;

interface LegalModalProps {
  doc: LegalDoc;
  onClose: () => void;
  onOpenCookiePrefs: () => void;
}

const DOCS: Record<
  Exclude<LegalDoc, null>,
  { title: string; updated: string; sections: { heading: string; body: string }[] }
> = {
  terms: {
    title: "Terms & Conditions",
    updated: "Last updated: December 9, 2026",
    sections: [
      {
        heading: "1. Non-Custodial Protocol",
        body: "Coffer provides a non-custodial interface for sealed-bid procurement tenders, vendor registries, and spending controls. Coffer never takes custody of your private keys or treasury balances.",
      },
      {
        heading: "2. Settlement Fee",
        body: "Creating tenders, registering vendor handles, and submitting bids carry no monthly subscription fee. A flat 0.50% protocol fee is deducted only when a tender is completed and payment is released to the winning vendor.",
      },
      {
        heading: "3. Bid Deposits & Slashing",
        body: "Vendors who commit a sealed bid with a refundable deposit must reveal their bid before the reveal deadline. Honest losing bidders recover 100% of their deposit via pull withdrawal. Unrevealed bids or missed delivery deadlines forfeit the deposit to the buyer.",
      },
      {
        heading: "4. Review Window & SLA",
        body: "Buyers confirm delivery once work is received. If a buyer takes no action past the configured review window (48 hours by default), the winning vendor may trigger automatic payout release.",
      },
      {
        heading: "5. Service Availability & Disclaimer",
        body: "Coffer is provided as-is without warranty of any kind. Users are solely responsible for safeguarding their signing credentials, bid secrets, and delivery deadlines.",
      },
    ],
  },
  privacy: {
    title: "Privacy Policy",
    updated: "Last updated: December 9, 2026",
    sections: [
      {
        heading: "1. Data Stored Locally",
        body: "Your session signature, organization display name, theme selection, cookie preferences, and secret bid salts are stored strictly in your browser localStorage. Coffer does not operate a centralized user database.",
      },
      {
        heading: "2. Sealed Bid Confidentiality",
        body: "During the commit phase, only a cryptographic hash of your quote is published. Your bid price and proposal text remain local until you choose to reveal them during the reveal window.",
      },
      {
        heading: "3. Public Ledger Transparency",
        body: "Once revealed and settled, tender outcomes, vendor handles, and settlement amounts are recorded on a public ledger for auditability. Do not include personally identifiable information inside tender titles or proposal text.",
      },
      {
        heading: "4. Third-Party Tracking",
        body: "Coffer does not sell user data or run third-party advertising trackers. Optional analytics remain disabled unless you explicitly enable them in Cookie Preferences.",
      },
    ],
  },
  cookies: {
    title: "Cookie Policy",
    updated: "Last updated: December 9, 2026",
    sections: [
      {
        heading: "1. Strictly Necessary Storage",
        body: "Required for core operation: saving your cryptographic sign-in session, storing your secret bid salt so you can reveal your bid later, and remembering your light or dark theme preference.",
      },
      {
        heading: "2. Functional Preferences",
        body: "Remembers your workspace filter selections and dismissed interface notices.",
      },
      {
        heading: "3. Analytics (Off by Default)",
        body: "Optional aggregated performance metrics. Disabled by default and never loaded unless you opt in via Cookie Preferences.",
      },
    ],
  },
};

export function LegalModal({ doc, onClose, onOpenCookiePrefs }: LegalModalProps) {
  const content = doc ? DOCS[doc] : null;

  return (
    <AnimatePresence>
      {doc && content && (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="legal-modal-title"
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="fixed inset-0 bg-black/60 backdrop-blur-xs"
          />
          <motion.div
            initial={{ opacity: 0, y: 16, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.98 }}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            className="relative z-10 max-h-[85vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 sm:p-8 text-[var(--fg)] shadow-xl"
          >
            <div className="flex items-start justify-between gap-4 border-b border-[var(--border)] pb-4">
              <div>
                <h2 id="legal-modal-title" className="text-2xl font-bold tracking-[-0.02em]">
                  {content.title}
                </h2>
                <p className="mt-1 font-mono text-xs text-[var(--muted)]">{content.updated}</p>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="min-h-9 rounded-full border border-[var(--border)] px-3.5 py-1 text-xs font-semibold hover:bg-[var(--surface-subtle)]"
              >
                Close
              </button>
            </div>

            <div className="mt-6 space-y-5">
              {content.sections.map((s) => (
                <div key={s.heading} className="space-y-1.5">
                  <h3 className="text-sm font-bold text-[var(--fg)]">{s.heading}</h3>
                  <p className="text-sm leading-relaxed text-[var(--fg-body)]">{s.body}</p>
                </div>
              ))}
            </div>

            <div className="mt-8 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border)] pt-4">
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenCookiePrefs();
                }}
                className="text-xs font-semibold text-[var(--accent)] hover:underline"
              >
                Manage Cookie Preferences
              </button>
              <button type="button" onClick={onClose} className="btn btn-primary py-2 px-5 text-xs">
                Understood
              </button>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
